// 명령 상세 + 본 시각 → 명령 카드 상태(F-03-4 T9·T10, C-T4·C-T7 ②). 그리는 글은 d5 §7.3 CMP-036 상태 표, 이 파일은 칸만 정한다.
// 상태의 정본은 REST 상세다(ADR-0100). 흐름 사건 본문으로 카드 상태를 만들지 않는다.
// 설정형 명령의 적용 확인(delivery.kind APPLY_CHECK, F-02-5 잔여 2026-12-03)은 applyStatus 값마다 d5 상태 표의 글·배지를 정한다(applyStatusView).

/** 전파 지연 기준: ack가 3초를 넘으면 명령 카드에 '전파 지연'(docs/features/control-tower.md §4 전이 표 T10) */
export const PROPAGATION_DELAY_MS = 3_000;

export interface CardDelivery {
  kind?: 'ACK' | 'APPLY_CHECK' | (string & {});
  ackedCount?: number;
  targetCount?: number;
  unackedTargets?: readonly string[];
  /** openapi CommandState.delivery.applyStatus(APPLY_CHECK일 때만). 계약 밖 값은 '확인할 수 없음'으로 본다 */
  applyStatus?: string | null;
}

export interface CardDetail {
  type?: string;
  state?: string;
  approvalExpiresAt?: string | null;
  delivery?: CardDelivery | null;
}

/** 적용 확인 카드 종류(d5 §7.3 CMP-036 apply-checking·apply-confirmed·apply-unconfirmed·outbox-waiting, Prometheus에 닿지 못하면 apply-unknown) */
export type ApplyKind = 'outbox-waiting' | 'apply-checking' | 'apply-confirmed' | 'apply-unconfirmed' | 'apply-unknown';

/** 적용 확인 한 줄의 표시(배지 글·색·덧붙임). 배지 글이 값마다 달라 색만으로 나누지 않는다 */
export interface ApplyView {
  kind: ApplyKind;
  /** 배지 글(d5 상태 표 글) */
  label: string;
  /** ds Badge 색. 글과 함께만 쓴다 */
  tone: 'success' | 'warning' | 'danger' | 'primary' | 'outline';
  /** 덧붙이는 안내 글(없으면 없음) */
  note?: string;
  /** 적용 판 이상인 파드 수 / 본 파드 수(서버가 줄 때만) */
  acked?: number;
  target?: number;
  /** 판에 못 미친 파드 수(UNCONFIRMED만) */
  behindCount?: number;
  /** 판에 못 미친 파드와 그 파드의 판(받지 못했으면 null). unackedTargets '<파드>:<판>'·'<파드>:-'(계획 F-02-5 14절 4) */
  behind: { pod: string; version: string | null }[];
}

export type CardKind =
  | 'pending-approval'
  | 'rejected'
  | 'propagating'
  | 'propagating-delayed'
  | 'failed'
  | 'acked'
  | 'revert-pending'
  | 'reverted'
  | 'auto-expired'
  | ApplyKind
  | 'done';

export interface CardState {
  kind: CardKind;
  remainingMs?: number;
  acked?: number;
  target?: number;
  unacked?: string[];
  retryable?: boolean;
  /** 설정형 명령의 적용 확인(delivery APPLY_CHECK일 때만). 되돌림·자동 만료 카드도 그 단계의 확인을 싣는다 */
  apply?: ApplyView;
}

/** d5 §7.3 outbox-waiting 둘째 문장(추천 적용 2026-10-29) */
export const OUTBOX_WAITING_NOTE = '카프카가 돌아오면 이어 보냅니다. 판매 일시정지와 대체 결제사 전환은 그대로 낼 수 있습니다';

/** 서버가 아직 다시 보는 값(ops-svc ACTIVE_APPLY_STATUSES와 같은 넷). 이 동안 화면도 상세를 다시 읽는다 */
const MOVING_APPLY = new Set(['OUTBOX_WAITING', 'CHECKING', 'UNCONFIRMED', 'UNKNOWN']);

const isApplyCheck = (d: CardDelivery | null | undefined): d is CardDelivery => d?.kind === 'APPLY_CHECK';

/** '<파드>:<판>'·'<파드>:-'를 마지막 ':'로 나눈다. ':'가 없으면 판 없음 */
function behindOf(targets: readonly string[] | undefined): { pod: string; version: string | null }[] {
  return (targets ?? []).map((t) => {
    const i = t.lastIndexOf(':');
    if (i < 0) return { pod: t, version: null };
    const v = t.slice(i + 1);
    return { pod: t.slice(0, i), version: v === '-' || v === '' ? null : v };
  });
}

/** 적용 확인 값 → 카드 표시(순수 함수). 정본 글: d5 §7.3 CMP-036 상태 표, control-tower §5 '설정형 명령의 적용 확인' */
export function applyStatusView(d: CardDelivery): ApplyView {
  const counts = {
    ...(typeof d.ackedCount === 'number' ? { acked: d.ackedCount } : {}),
    ...(typeof d.targetCount === 'number' ? { target: d.targetCount } : {}),
  };
  const behind = behindOf(d.unackedTargets);
  switch (d.applyStatus) {
    case 'OUTBOX_WAITING':
      return { kind: 'outbox-waiting', label: '보냄 · 전파 대기', tone: 'warning', note: OUTBOX_WAITING_NOTE, ...counts, behind };
    case 'CHECKING':
      return { kind: 'apply-checking', label: '적용 확인 중', tone: 'primary', note: '받는 파드가 낸 적용 판 번호를 최대 30초 동안 확인합니다', ...counts, behind };
    case 'CONFIRMED':
      return { kind: 'apply-confirmed', label: '적용 확인됨', tone: 'success', ...counts, behind: [] };
    case 'UNCONFIRMED': {
      const fromCounts = counts.acked !== undefined && counts.target !== undefined && counts.target > 0 ? counts.target - counts.acked : undefined;
      return {
        kind: 'apply-unconfirmed',
        label: '적용 확인 안 됨',
        tone: 'danger',
        note: '같은 명령을 다시 내지 않습니다. 파드가 설정을 따라잡으면 10분 동안 1분마다 다시 확인합니다',
        ...counts,
        behindCount: fromCounts !== undefined && fromCounts > 0 ? fromCounts : behind.length,
        behind,
      };
    }
    default:
      // UNKNOWN·null·없음·계약 밖 값: 적용 판 번호 지표에 닿지 못했다
      return { kind: 'apply-unknown', label: '확인할 수 없음', tone: 'outline', note: '적용 판 번호 지표를 읽지 못해 적용 여부를 확인할 수 없습니다', ...counts, behind };
  }
}

/** 적용 확인이 아직 움직이는가(화면이 상세를 다시 읽을 값). ACK 갈래·확인됨·값 없음은 아니다 */
export function applyCheckMoving(d: CardDelivery | null | undefined): boolean {
  return isApplyCheck(d) && typeof d.applyStatus === 'string' && MOVING_APPLY.has(d.applyStatus);
}

function remaining(expiresAt: string | null | undefined, nowMs: number): { remainingMs?: number } {
  const t = expiresAt ? Date.parse(expiresAt) : Number.NaN;
  return Number.isFinite(t) ? { remainingMs: Math.max(0, t - nowMs) } : {};
}

function ackOf(d: CardDelivery | null | undefined): { acked?: number; target?: number; unacked?: string[] } {
  if (!d || d.kind !== 'ACK') return {};
  return {
    ...(typeof d.ackedCount === 'number' ? { acked: d.ackedCount } : {}),
    ...(typeof d.targetCount === 'number' ? { target: d.targetCount } : {}),
    unacked: [...(d.unackedTargets ?? [])],
  };
}

/** 되돌림·자동 만료 카드에 그 단계의 적용 확인을 싣는다(ADR-0365 결정 14, 계획 F-02-5 잔여 [가정] 2) */
const applyOf = (d: CardDelivery | null | undefined): { apply?: ApplyView } => (isApplyCheck(d) ? { apply: applyStatusView(d) } : {});

/**
 * at.nowMs: 지금. at.dispatchSeenAtMs: 화면이 이 명령의 DISPATCHED를 처음 본 시각(없으면 지금 본 것으로 센다).
 * 본 뒤 3초 0ms까지는 전파 중, 넘으면 전파 지연이다.
 */
export function commandCardState(detail: CardDetail, at: { nowMs: number; dispatchSeenAtMs?: number }): CardState {
  // 설정형 명령(APPLY_CHECK)은 ack가 아니라 적용 판 번호로 본다: 실행·전파 중·ACKED 카드는 적용 확인 값이 정한다(d5 §7.3 '⑥ 자리에 ack 대신')
  if ((detail.state === 'APPROVED' || detail.state === 'DISPATCHED' || detail.state === 'ACKED') && isApplyCheck(detail.delivery)) {
    const apply = applyStatusView(detail.delivery);
    return { kind: apply.kind, apply };
  }
  switch (detail.state) {
    case 'PENDING_APPROVAL':
      return { kind: 'pending-approval', ...remaining(detail.approvalExpiresAt, at.nowMs) };
    case 'REJECTED':
      return { kind: 'rejected' };
    case 'APPROVED':
    case 'DISPATCHED': {
      const late = at.nowMs - (at.dispatchSeenAtMs ?? at.nowMs) > PROPAGATION_DELAY_MS;
      return { kind: late ? 'propagating-delayed' : 'propagating', ...ackOf(detail.delivery) };
    }
    case 'FAILED':
      return { kind: 'failed', retryable: true, ...ackOf(detail.delivery) };
    case 'ACKED':
      return { kind: 'acked', ...ackOf(detail.delivery) };
    case 'REVERT_PENDING':
      return { kind: 'revert-pending', ...remaining(detail.approvalExpiresAt, at.nowMs) };
    case 'REVERTED':
      return { kind: 'reverted', ...applyOf(detail.delivery) };
    case 'AUTO_EXPIRED':
      return { kind: 'auto-expired', ...applyOf(detail.delivery) };
    default:
      return { kind: 'done' };
  }
}
