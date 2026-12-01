// 홈 구성 모듈의 포트(F-03-5 OPS-410). 저장소·감사·판매 승인 확인·홈 캐시 무효화를 바깥으로 분리한다.
import type { HomeLayoutRecord, HomeLayoutSnapshot } from './home-layout.js';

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

/**
 * 판매 승인된 공연 확인. 확인 원천이 없는 조립에서는 이 포트를 넘기지 않는다(그때 공연을 참조하는 구성은 503으로 닫힌다).
 * core-svc에 공연 판매 승인 여부를 읽는 내부 경로가 아직 없어(F-10-1 동결, proto CatalogAdminService.PublishHomeLayout 미구현),
 * 지금은 시험용 대역만 있고 운영 어댑터는 없다. 확인 실패는 던진다(저장하지 않는다)
 */
export interface HomeLayoutProductionApprovals {
  /** 판매 승인된 것만 돌려준다 */
  approved(productionIds: readonly string[]): Promise<ReadonlySet<string>>;
}

/** 저장 뒤 홈 캐시 태그를 비운다(openapi 설명 '홈 캐시 태그를 무효화한다'). 실패는 저장을 막지 않는다(best-effort) */
export interface HomeLayoutCache {
  invalidate(): Promise<void>;
}

export interface HomeLayoutDeps {
  readonly store: HomeLayoutStore;
  readonly audit: HomeLayoutAudit;
  readonly clock: HomeLayoutClock;
  readonly approvals?: HomeLayoutProductionApprovals;
  readonly cache?: HomeLayoutCache;
  /** 캐시 무효화 실패를 남긴다(응답은 그대로 200) */
  readonly warn?: (o: Record<string, unknown>, msg: string) => void;
}
