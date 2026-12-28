// 현장 확인 결과('부정 의심'·'판단 불가')와 예외 통과의 사후 검토를 CS 처리함으로 넘기는 값(GAT-310, ADR-0532 결정 1·2, offline-gate §7.2·§9.1, transfer-refund §7.1).
// 공개키·keyId·스태프 계정·기기 ID는 이 값에 싣지 않는다. 키는 그 표 안의 차례 번호로만 가리킨다.
import { createHash } from 'node:crypto';
import type { GateFlagAwareness, GateFlagKind, GateFlagStatus } from './scanner-gate.js';

/** CS 처리함으로 보내는 건의 세부. 앞의 둘은 현장 확인 결과이고 OVERRIDE_REVIEW는 예외 통과의 사후 검토다 */
export type GateFlagCaseCategory = 'SUSPECT' | 'UNDETERMINED' | 'OVERRIDE_REVIEW';

/** 아직 CS 처리함에 보내지 않은 건 */
export interface PendingGateFlagCase {
  readonly flagId: string;
  readonly category: GateFlagCaseCategory;
  /** 3영업일 [가정] 기한을 세는 시작. 현장 확인은 결과를 적은 때, 사후 검토는 입장 기록 마감(마감 뒤에 올라온 기록은 표시를 만든 때)이다 */
  readonly dueBaseAtMs: number;
}

/** CS 담당자의 사후 검토 결과. OK는 '정상', SUSPECT는 '부적정'이다 */
export const OVERRIDE_REVIEW_RESULTS = ['OK', 'SUSPECT'] as const;
export type OverrideReviewResult = (typeof OVERRIDE_REVIEW_RESULTS)[number];
/** RECORDED는 이번에 적었거나 같은 결과가 이미 있다. CONFLICT는 다른 결과가 먼저 적혔거나 사후 검토 표시가 아니다 */
export type OverrideReviewOutcome = 'RECORDED' | 'NOT_FOUND' | 'CONFLICT';

/** 사후 검토가 보는 예외 통과. 책임자는 계정 대신 그 회차 안의 차례 번호로만 가른다 */
export interface OverridePassReview {
  readonly reason: string | null;
  readonly note: string | null;
  /** 그 회차에서 예외 통과를 한 책임자의 차례(1부터). 보존 기한이 지나 계정을 지웠으면 null */
  readonly leadNumber: number | null;
  /** 그 책임자가 이 회차에서 한 예외 통과 수와 그 가운데 같은 사유의 수. 책임자를 모르면 0 */
  readonly leadPasses: number;
  readonly leadSameReasonPasses: number;
}

/** 상세에 싣는 스캔·키·양도 요청 수 상한 [가정]. 표시에 든 스캔은 상한보다 오래돼도 싣는다 */
export const GATE_FLAG_REVIEW_SCANS_MAX = 50;
export const GATE_FLAG_REVIEW_KEYS_MAX = 20;
export const GATE_FLAG_REVIEW_TRANSFERS_MAX = 20;

export interface GateFlagReviewScan {
  readonly scannedAtMs: number;
  readonly gateZone: string;
  readonly direction: string;
  readonly method: string;
  readonly result: string;
  readonly reason: string | null;
  /** 이 스캔에 쓴 키의 차례 번호. 키가 없거나 그 표의 키가 아니면 null */
  readonly keyNumber: number | null;
  readonly inFlag: boolean;
}

export interface GateFlagReviewKey {
  readonly number: number;
  readonly reason: string;
  readonly registeredAtMs: number;
  readonly revokedAtMs: number | null;
  readonly bySuspect: boolean;
}

export interface GateFlagReviewTransfer {
  readonly status: string;
  readonly createdAtMs: number;
  readonly decidedAtMs: number | null;
}

/** 이상 표시 하나와 그 표의 이력 */
export interface GateFlagReview {
  readonly flagId: string;
  readonly eventId: string;
  readonly ticketId: string;
  readonly kind: GateFlagKind;
  readonly awareness: GateFlagAwareness;
  readonly status: GateFlagStatus;
  readonly note: string | null;
  readonly createdAtMs: number;
  readonly resolvedAtMs: number | null;
  /** 표를 찾지 못하면 null */
  readonly ticket: { readonly seatLabel: string; readonly gateZone: string; readonly status: string } | null;
  /** 남용 표시로 넘길 계정. 표를 찾지 못하면 null */
  readonly suspectAccountId: string | null;
  readonly scans: readonly GateFlagReviewScan[];
  readonly keys: readonly GateFlagReviewKey[];
  readonly transfers: readonly GateFlagReviewTransfer[];
  /** 예외 통과의 사후 검토 표시만. 그 밖의 표시면 null */
  readonly override: OverridePassReview | null;
}

/** 표시마다 하나인 건 요청 열쇠(`gate-flag-review:{표시 ID}`의 SHA-256 앞 16바이트). 다시 보내거나 결과를 고쳐도 건은 하나다 */
export function gateFlagCaseEventKey(flagId: string): string {
  const h = createHash('sha256').update(`gate-flag-review:${flagId}`).digest('hex').slice(0, 32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** 저장소가 읽은 그 표의 원본 줄(keyId는 견주는 데만 쓰고 밖으로 내지 않는다) */
export interface GateFlagReviewSource {
  readonly holderAccountId: string | null;
  /** 시각 차례(오래된 것부터) */
  readonly scans: readonly (Omit<GateFlagReviewScan, 'keyNumber'> & { readonly keyId: string | null })[];
  /** 등록 차례 */
  readonly keys: readonly { readonly keyId: string; readonly accountId: string | null; readonly reason: string; readonly registeredAtMs: number; readonly revokedAtMs: number | null }[];
}

/**
 * 넘길 계정과 키 차례 번호를 정한다(ADR-0532 결정 4). 표시에 든 가장 늦은 스캔부터 보아 그 키를 등록한 계정을 쓰고,
 * 키를 모르면 지금 보유자다. 보유자는 나중에 바뀔 수 있어(탈퇴로 결제자에게 돌아간 표) 키를 먼저 본다
 */
export function reviewHistoryOf(s: GateFlagReviewSource): Pick<GateFlagReview, 'suspectAccountId' | 'scans' | 'keys'> {
  const lastIndexOf = (keyId: string | null): number => (keyId === null ? -1 : s.keys.findLastIndex((k) => k.keyId === keyId));
  let suspect: string | null = null;
  for (const scan of s.scans.filter((x) => x.inFlag).toReversed()) {
    suspect = s.keys[lastIndexOf(scan.keyId)]?.accountId ?? null;
    if (suspect !== null) break;
  }
  const suspectAccountId = suspect ?? s.holderAccountId;
  return {
    suspectAccountId,
    scans: s.scans.map(({ keyId, ...scan }) => {
      const at = lastIndexOf(keyId);
      return { ...scan, keyNumber: at < 0 ? null : at + 1 };
    }),
    keys: s.keys
      .map((k, i) => ({ number: i + 1, reason: k.reason, registeredAtMs: k.registeredAtMs, revokedAtMs: k.revokedAtMs, bySuspect: k.accountId !== null && k.accountId === suspectAccountId }))
      .slice(-GATE_FLAG_REVIEW_KEYS_MAX),
  };
}
