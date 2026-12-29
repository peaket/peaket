// 팬 조회의 원천 포트(F-06-5). 운영 어댑터는 저장소에 이미 있는 읽기 경로만 쓴다.
// 지금 저장소에는 팬 계정 요약·주문 목록·대기 참여 목록을 주는 내부 계약이 없다(계획 F-06-5 §4 '빠진 계약').
// 그래서 이 모듈은 포트를 먼저 두고, 아직 어댑터가 없는 환경은 UnavailableFanLookupSource로 503을 답한다.
import type { FanActor, FanCase, FanDetail, FanLookupKey, FanOrder, FanOrderRefundBasis, FanPage, FanQueueEntry, FanSearchHit, FanSearchKey, FanSearchTerm, FanSummary, FanTicket, FanTransfer, UnmaskField } from './fan-lookup.js';

export interface FanLookupInput {
  readonly orderNo?: string;
  readonly reservationNo?: string;
  readonly memberCode?: string;
}

/** 계정 요약 하나. accountIds는 대표 계정과 흡수 계정(주문·티켓을 함께 볼 계정 묶음)이다 */
export interface FanAccountRecord {
  readonly view: FanDetail;
  readonly accountIds: readonly string[];
}

export type FanUnmaskResult =
  | { readonly kind: 'unmasked'; readonly name: string | null; readonly phone: string | null; readonly email: string | null }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'order-not-found' }
  | { readonly kind: 'email-not-on-order' }
  | { readonly kind: 'retention-ended' };

export interface FanAccountSource {
  find(input: FanLookupInput): Promise<FanSummary | undefined>;
  /** 이름·전화·이메일 전체가 같은 계정을 limit개까지. 없으면 빈 목록 */
  search(term: FanSearchTerm, limit: number): Promise<readonly FanSearchHit[]>;
  detail(accountId: string): Promise<FanAccountRecord | undefined>;
  unmask(input: { readonly accountId: string; readonly fields: readonly UnmaskField[]; readonly orderId?: string }): Promise<FanUnmaskResult>;
}

export interface PageQuery {
  /** decodeCursor가 푼 마지막 정렬 키. null이면 첫 쪽 */
  readonly after: string | null;
  readonly limit: number;
}

export interface FanOrderSource {
  page(accountIds: readonly string[], q: PageQuery): Promise<FanPage<FanOrder>>;
}

/** 주문 하나의 남은 환급액. 셈은 purchase-svc가 하고, 결제자를 함께 받아 그 팬의 주문인지 가른다 */
export interface FanRefundSource {
  /** 없는 주문이면 undefined */
  refundBasis(orderId: string): Promise<{ readonly payerAccountId: string; readonly basis: FanOrderRefundBasis } | undefined>;
}

export interface FanTicketSource {
  page(accountIds: readonly string[], q: PageQuery): Promise<FanPage<FanTicket>>;
}

export interface FanTransferSource {
  page(accountIds: readonly string[], q: PageQuery): Promise<FanPage<FanTransfer>>;
}

export interface FanQueueSource {
  page(accountIds: readonly string[], caseId: string, q: PageQuery): Promise<FanPage<FanQueueEntry>>;
}

export interface FanCaseSource {
  page(accountIds: readonly string[], actor: FanActor, q: PageQuery): Promise<FanPage<FanCase>>;
}

/** 가린 값을 연 기록. 이 기록을 남기지 못하면 원문을 주지 않는다(openapi 503) */
export interface FanAccessEntry {
  readonly adminAccountId: string;
  readonly actorRole: string;
  readonly fanAccountId: string;
  readonly fields: readonly UnmaskField[];
  readonly orderId: string | null;
  readonly reason: string;
  readonly targetCount: number;
  readonly sourceIp: string;
  readonly occurredAtMs: number;
}

/** 이름·전화·이메일로 찾은 기록. 찾은 값은 싣지 않는다. 남기지 못하면 결과를 주지 않는다(openapi 503) */
export interface FanSearchAccessEntry {
  readonly adminAccountId: string;
  readonly actorRole: string;
  readonly searchedBy: FanSearchKey;
  /** 목록으로 준 계정 수 */
  readonly targetCount: number;
  readonly sourceIp: string;
  readonly occurredAtMs: number;
}

export interface FanAccessLog {
  record(entry: FanAccessEntry): Promise<void>;
  recordSearch(entry: FanSearchAccessEntry): Promise<void>;
}

/** 가림 열람 하루 상한의 공용 카운터(F-06-5 T2). 파드 여럿이 같은 Redis/DB를 보고 합산한다 */
export interface UnmaskDailyCounter {
  /** KST 날짜(day) 키에 관리 계정+팬 계정 시도 하나를 원자적으로 더하고 새 횟수를 돌려준다 */
  hit(adminAccountId: string, fanAccountId: string, day: number): Promise<number>;
}

/** 지표(FR-064 대량 조회 점검). 없으면 구조화 로그만 남긴다 */
export interface FanLookupSignals {
  lookup(role: string, kind: FanLookupKey | FanSearchKey, result: 'found' | 'not-found' | 'denied' | 'limited' | 'unavailable'): void;
  unmask(role: string, result: 'recorded' | 'denied' | 'retention-ended' | 'failed'): void;
  bulkLookup(role: string, count: number): void;
}
