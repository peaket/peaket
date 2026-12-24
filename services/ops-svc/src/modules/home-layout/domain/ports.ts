// 홈 구성 모듈의 포트(F-03-5 OPS-410). 저장소·감사·core 게시를 바깥으로 분리한다.
// 판매 승인 확인과 홈 캐시 무효화는 core-svc의 PublishHomeLayout 한 번으로 끝난다(2026-12, F-03-5 이어 붙이기).
import type { HomeLayoutRecord, HomeLayoutSnapshot, HomeBanner, HomeTheme } from './home-layout.js';

/** 도메인은 프레임워크를 모른다. 시각만 포트로 둔다 */
export interface HomeLayoutClock {
  now(): number;
}

export interface HomeLayoutStore {
  /** 한 행뿐이다. 저장한 적이 없으면 undefined */
  get(): Promise<HomeLayoutRecord | undefined>;
  /**
   * 판이 expectedVersion일 때만 저장한다. expectedVersion 0은 '아직 행이 없을 때 넣기'다.
   * 다른 요청이 먼저 넣거나 고쳤으면 false(응용이 412로 바꾼다)
   */
  save(next: HomeLayoutRecord, expectedVersion: number): Promise<boolean>;
  /**
   * core가 내용으로 거절한 저장을 되돌린다(ADR-0437 결정 4). 지금 판이 rejectedVersion일 때만 previous로 돌리고, previous가 없으면(첫 저장) 행을 지운다.
   * 그사이 다른 저장이 판을 올렸으면 건드리지 않고 false
   */
  revert(rejectedVersion: number, previous: HomeLayoutRecord | undefined): Promise<boolean>;
}

export interface HomeLayoutAuditInput {
  readonly layoutId: string;
  readonly actorId: string;
  readonly role: string;
  readonly version: number;
  /** 첫 저장이면 0 */
  readonly previousVersion: number;
  readonly reason: string;
  /** 첫 저장이면 null */
  readonly before: HomeLayoutSnapshot | null;
  readonly after: HomeLayoutSnapshot;
  readonly atMs: number;
}

/** 저장을 불변 감사 기록에 사유·전후 구성과 함께 남긴다(openapi putOpsHomeLayout 설명) */
export interface HomeLayoutAudit {
  record(input: HomeLayoutAuditInput): Promise<void>;
}

/** core-svc PublishHomeLayout의 problem(proto HomeLayoutProblem) */
export type HomeLayoutPublishProblem = 'PRODUCTION_NOT_APPROVED' | 'INVALID_PERIOD' | 'IMAGE_NOT_FOUND';

export interface HomeLayoutPublishIssue {
  readonly problem: HomeLayoutPublishProblem;
  /** 틀린 대상의 ID(공연·이미지·기간이 틀린 배너·테마). 새 항목이라 ID가 없으면 빈 글자 */
  readonly refId: string;
}

export interface HomeLayoutPublishInput {
  /** ops 감사 기록을 가리키는 멱등 키(지금은 홈 구성 행 ID + 새 판) */
  readonly requestId: string;
  /** core가 가진 판. 저장 전 로컬 판이다 */
  readonly expectedVersion: number;
  readonly banners: readonly HomeBanner[];
  readonly themes: readonly HomeTheme[];
  readonly reason: string;
  readonly actedBy: string;
}

export type HomeLayoutPublishResult =
  | { readonly result: 'APPLIED'; readonly version?: number }
  | { readonly result: 'VERSION_MISMATCH' }
  | { readonly result: 'INVALID_CONTENT'; readonly issues: readonly HomeLayoutPublishIssue[] };

/**
 * core-svc CatalogAdminService.PublishHomeLayout gRPC 게시자.
 * 성공하면 core가 home_banner·home_theme·home_theme_item을 교체하고 홈 캐시(home 태그)를 무효화한다.
 * 던지면 호출을 못 한 것이다(응용이 503 dependency-unavailable로 바꾼다).
 */
export interface HomeLayoutPublisher {
  publish(input: HomeLayoutPublishInput): Promise<HomeLayoutPublishResult>;
}

/** core-svc CatalogAdminService.CreateBannerUpload·CompleteBannerUpload를 묶은 포트(SCR-068, ADR-0148 결정 7) */
export interface HomeBannerImageUploadInput {
  /** ops-svc 감사 기록 ID. core가 이 값으로 이미지 ID를 정해 재시도에도 같다 */
  readonly requestId: string;
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly fileName: string;
  readonly actedBy: string;
}

export interface HomeBannerImageUploadResult {
  readonly imageId: string;
  readonly previewUrl: string;
}

/** core가 이미지를 받지 않았다(415·422) */
export class HomeBannerImageRejected extends Error {
  /** TOO_LARGE는 올린 파일이 10MB를 넘은 것이고(413), PIXEL_LIMIT은 화소 상한(422)이다 */
  constructor(readonly reason: 'TYPE' | 'TOO_LARGE' | 'PIXEL_LIMIT' | 'TOO_SMALL' | 'MALWARE' | 'UNKNOWN') {
    super(`banner image rejected: ${reason}`);
    this.name = 'HomeBannerImageRejected';
  }
}

/** core 처리 작업이 답하지 않았거나 올리기 주소를 쓸 수 없었다(503 '잠시 뒤 다시') */
export class HomeBannerImageUnavailable extends Error {
  constructor(readonly retryAfterSeconds = 30) {
    super('banner image unavailable');
    this.name = 'HomeBannerImageUnavailable';
  }
}

/** core-svc가 이미지 처리를 끈 환경이다(409 feature-off, D25-6). 기다려도 열리지 않는다 */
export class HomeBannerImageOff extends Error {
  constructor() {
    super('banner image off');
    this.name = 'HomeBannerImageOff';
  }
}

export interface HomeBannerImageUploader {
  upload(input: HomeBannerImageUploadInput): Promise<HomeBannerImageUploadResult>;
}

export interface HomeLayoutDeps {
  readonly store: HomeLayoutStore;
  readonly audit: HomeLayoutAudit;
  readonly clock: HomeLayoutClock;
  /** 없으면 core 게시를 건너뛰고 저장만 한다(주소 없는 local·ci). 그 사실은 warn으로 남긴다 */
  readonly publisher?: HomeLayoutPublisher;
  /** 게시를 건너뛰거나 실패했을 때 남긴다 */
  readonly warn?: (o: Record<string, unknown>, msg: string) => void;
}
