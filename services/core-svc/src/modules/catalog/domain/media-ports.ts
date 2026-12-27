// 도메인 층: 공연 이미지·좌석맵 가져오기가 쓰는 바깥 포트(ADR-0257 결정 1·5·8). 어댑터가 구현한다.
import type { OnceSteps, RequestOnce } from './ports.js';
import type { ImageKind, ProductionImageRow } from './production-image.js';
import type { CheckedLayout, SeatmapFormat, SeatmapIssue, TooMany } from './seatmap-import.js';

/** 이미지 처리 작업에 맡기는 종류(공연 포스터·상세, 후기 사진) */
export type ProcessImageKind = ImageKind | 'REVIEW_PHOTO';

/** image-worker ProcessImage의 최종 결과(SCAN_PENDING은 최종 결과가 아니다, ADR-0257 결정 1) */
export type ProcessOutcome =
  | { status: 'ACCEPTED'; width: number; height: number; derivativeKeys: string[] }
  | { status: 'REJECTED'; reason: 'UNSUPPORTED_TYPE' | 'TOO_LARGE' | 'TOO_SMALL' | 'MALWARE' | 'UNKNOWN' }
  | { status: 'SCAN_PENDING'; keepSource?: boolean }
  | { status: 'UNKNOWN' };

/**
 * 처리 작업이 답하지 않았다(데드라인 초과·연결 실패·그 밖의 gRPC 오류). fail-closed로 503이다.
 * 작업 원장 어댑터는 작업이 남아 다시 맡길 수 있으므로 keepSource=true로 원본을 남긴다.
 */
export class ImageProcessingUnavailable extends Error {
  constructor(
    readonly detail: string = '',
    readonly keepSource = false,
  ) {
    super(detail);
  }
}

/** 디코딩·다시 인코딩 포트(HOT-190은 ImageService.ProcessImage를 요청 안에서 바로 부르는 어댑터, HOT-200이 작업 원장 어댑터로 바꾼다) */
export type ProcessableImageKind = ImageKind | 'HOME_BANNER' | 'REVIEW_PHOTO';

export interface ImageProcessing {
  /** 바깥 값이 없어 끈 기능이면 true(409 feature-off, D25-6) */
  readonly off?: boolean;
  /** timeoutMs는 이 호출의 데드라인(요청의 남은 시간에서 계산한다, ADR-0257 결정 2) */
  process(q: { sourceKey: string; kind: ProcessableImageKind; timeoutMs: number }): Promise<ProcessOutcome>;
  /** 작업 원장 어댑터만 있다. 커밋 뒤 옛 파생본 정리를 작업으로 맡긴다. */
  enqueueCleanup?(q: { sourceKey: string; kind: 'PRODUCTION' | 'HOME_BANNER' | 'REVIEW_PHOTO'; derivativeKeys: string[] }): Promise<void>;
}

/** 원본과 파생본을 두는 곳(격리 원본 쓰기·지우기, 준비 위치 읽기·지우기, 공개 위치 쓰기·지우기). 키는 서버가 만든 이미지 ID로만 만든다 */
export interface ImageObjectStore {
  putQuarantine(key: string, bytes: Uint8Array): Promise<void>;
  /** 격리 원본의 크기(바이트, 읽지 않고 본다). 없으면 undefined */
  quarantineSize(key: string): Promise<number | undefined>;
  deleteQuarantine(key: string): Promise<void>;
  /** 없으면 undefined */
  readStaging(key: string): Promise<Uint8Array | undefined>;
  /** 준비 위치 객체의 크기(바이트, 읽지 않고 본다). 없으면 undefined */
  stagingSize(key: string): Promise<number | undefined>;
  deleteStaging(key: string): Promise<void>;
  putPublic(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** 공개 위치에 이미 있는가(재시도 게시의 멱등 확인). 어댑터가 없으면 putPublic이 중복을 막는다 */
  publicExists?(key: string): Promise<boolean>;
  deletePublic(key: string): Promise<void>;
  /** 공개 파생본 읽기(비공개 자리로 옮길 때만, ADR-0581·0582). 없으면 undefined */
  readPublic(key: string): Promise<Uint8Array | undefined>;
  /** 비공개 자리: 가린 후기의 사진(hidden/review/…)과 팬에게 보인 뒤 지운 공연 그림(hidden/production/…), 임시저장에 담은 그림(hidden/draft/…). 같은 키는 덮어쓴다 */
  putHidden(key: string, bytes: Uint8Array): Promise<void>;
  readHidden(key: string): Promise<Uint8Array | undefined>;
  deleteHidden(key: string): Promise<void>;
}

/** CDN 무효화(태그 단위, 실제 CDN 어댑터는 배포 단계) */
export interface CdnInvalidation {
  invalidate(tags: string[]): Promise<void>;
  /** 경로 무효화(검색 경로 `/v1/search*`, ADR-0271 결정 8). 무효화 요청 ID를 돌려준다(운영은 CloudFront Invalidation.Id, 계획 BAT-165 §12). BAT-165 웨이브 7 시험 담당이 둔 빈 뼈대 */
  invalidatePaths(paths: string[]): Promise<{ requestId: string }>;
}

/** 공연 이미지 저장소(파트너 경로, 행 보안 대상 사용자로 접속하고 트랜잭션에 테넌트를 건다) */
export interface PartnerProductionMedia {
  /** 그 테넌트의 공연인가(없는 공연과 남의 공연은 같은 false) */
  owns(productionId: string, tenantId: string): Promise<boolean>;
  /** 상세 이미지 장수(처리 전에 미리 본다. 잠금 안에서 다시 본다) */
  detailCount(productionId: string, tenantId: string): Promise<number>;
  /** 앞에서 끝난 같은 올리기의 이미지 ID. 없으면 undefined(처리 중인 것은 보이지 않는다. 쓸 때 ProductionImageTx.once로 다시 본다) */
  findOnce(once: RequestOnce, tenantId: string): Promise<string | undefined>;
  /** 공연 행을 잠근 트랜잭션에서 fn을 부른다. 공연이 없거나 남의 것이면 'not-found'이고 fn을 부르지 않는다 */
  withLockedProduction<T>(productionId: string, tenantId: string, fn: (tx: ProductionImageTx) => Promise<T>): Promise<T | 'not-found'>;
}

export interface ProductionImageTx {
  /** 멱등 기록을 이 트랜잭션에 함께 적는다. 트랜잭션의 첫 쓰기로 부른다 */
  once<T>(once: RequestOnce, steps: OnceSteps<T>): Promise<T>;
  /** 그 공연의 이미지 전부 */
  images(): Promise<ProductionImageRow[]>;
  insert(row: ProductionImageRow): Promise<void>;
  remove(imageId: string): Promise<void>;
  update(imageId: string, patch: { alt?: string; order?: number; version: number; updatedAt: Date }): Promise<void>;
}

/** 해석 작업의 답. PARSED면 core-svc가 먼저 개수 상한을 보고(tooMany, 스키마보다 먼저) 그다음 계약 스키마로 본 배치다(맞지 않으면 'invalid') */
export type SeatmapParse =
  | { status: 'PARSED'; layout: CheckedLayout | 'invalid'; tooMany?: TooMany; errors: SeatmapIssue[]; ignored: string[] }
  | { status: 'REJECTED'; errors: SeatmapIssue[] };

/** seatmap-worker가 답하지 않았거나 쓸 수 없다(UNAVAILABLE·RESOURCE_EXHAUSTED·DEADLINE_EXCEEDED 등) */
export class SeatmapWorkerUnavailable extends Error {
  constructor(readonly grpcCode: string) {
    super(`seatmap-worker를 쓸 수 없다: ${grpcCode}`);
  }
}

export interface SeatmapParser {
  /** 바깥 값이 없어 끈 기능이면 true(409 feature-off, D25-6) */
  readonly off?: boolean;
  parse(file: Uint8Array, format: SeatmapFormat): Promise<SeatmapParse>;
}

export const IMAGE_PROCESSING = Symbol('IMAGE_PROCESSING');
export const IMAGE_OBJECT_STORE = Symbol('IMAGE_OBJECT_STORE');
export const CDN_INVALIDATION = Symbol('CDN_INVALIDATION');
export const PARTNER_PRODUCTION_MEDIA = Symbol('PARTNER_PRODUCTION_MEDIA');
export const SEATMAP_PARSER = Symbol('SEATMAP_PARSER');
/** 이미지 출처(PEAKET_IMAGE_BASE_URL, 운영 https://img.peaket.example) */
export const IMAGE_ORIGIN = Symbol('IMAGE_ORIGIN');
