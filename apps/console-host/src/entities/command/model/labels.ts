// 운영 명령의 이름표: 유형·상태의 한국어 이름과 배지 색. 명령 화면(SCR-030)과 감사 화면(SCR-031)이 같은 이름을 쓴다.
import { consoleRoleLabel } from '@peaket/ds/console-roles';

export type CommandStateValue =
  | 'DRAFTED'
  | 'DRY_RUN'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'DISPATCHED'
  | 'ACKED'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'REVERT_PENDING'
  | 'REVERTED'
  | 'AUTO_EXPIRED';

/** 화면이 거를 수 있는 상태 값(계약 GET /v1/ops/commands의 state와 같다) */
export const COMMAND_STATES: readonly CommandStateValue[] = [
  'PENDING_APPROVAL',
  'REVERT_PENDING',
  'APPROVED',
  'DISPATCHED',
  'ACKED',
  'SUCCEEDED',
  'FAILED',
  'REJECTED',
  'REVERTED',
  'AUTO_EXPIRED',
  'DRAFTED',
  'DRY_RUN',
];

const TYPE_LABELS = {
  ADMISSION_TARGET: '동시 예매 인원',
  ADMISSION_PAUSE: '대기열 들여보내기 멈춤',
  KILL_SWITCH: '판매 일시정지',
  BLOCK_ASN_IP: '대역 차단',
  BOT_LEVEL: '봇 판정 강도',
  DEGRADED_MODE: '장애 대응 전환',
  LOBBY_BANNER: '대기실 공지',
  LOG_LEVEL: '로그 레벨',
  FEATURE_OFF: '비핵심 기능 끄기',
  TAKEDOWN: '게시물 노출 차단',
  AUTOMATION_STOP: '자동화 정지',
  PG_ASSIGN: '결제사 지정',
  EVENT_CANCEL: '회차 취소·일괄 환불',
  EVENT_REFUND_PAUSE: '일괄 환불 멈춤',
  EVENT_REFUND_RESUME: '일괄 환불 재개',
  SCALE_CHANGE: '회차 규모 올리기',
  SALE_STOP: '판매 중지',
  SALE_RESUME: '판매 재개',
} as const;

/** 화면이 거를 수 있는 유형 값(계약 GET /v1/ops/commands의 type) */
export const COMMAND_TYPES = Object.keys(TYPE_LABELS) as readonly (keyof typeof TYPE_LABELS)[];

/** 명령 6(Degraded 전환)의 모드 이름. 모드마다 하는 일이 달라 유형 이름만으로는 무엇을 켰는지 알 수 없다 */
const DEGRADED_MODE_LABELS: Record<string, string> = {
  PAYMENT_PG_FALLBACK: '대체 결제사 전환',
  PAYMENT_ENTRY_RELEASE: '멈춘 결제 바로 열기',
  ENTRY_DEGRADED: '몰릴 때 순번 나눠 주기',
  STATE_DEGRADED: '대기 상태 확인 늦추기',
  STATE_MIRROR_FIXED: '대기 상태를 사본으로 보이기',
  SOLD_OUT_STATIC: '매진 안내만 보이기',
};

export const typeLabel = (type: string): string => (TYPE_LABELS as Record<string, string>)[type] ?? '기타 명령';

/** 명령 하나의 이름. 명령 6은 모드 이름까지 본다(목록에는 매개변수가 없어 유형 이름으로 남는다) */
export function commandTitleOf({ type, params }: { type?: string | undefined; params?: unknown }): string {
  const mode = typeof params === 'object' && params !== null ? (params as { mode?: unknown }).mode : undefined;
  return (type === 'DEGRADED_MODE' && typeof mode === 'string' && DEGRADED_MODE_LABELS[mode]) || typeLabel(type ?? '');
}

const STATE_LABELS: Record<CommandStateValue, string> = {
  DRAFTED: '작성됨',
  DRY_RUN: '모의 실행',
  PENDING_APPROVAL: '승인 대기',
  APPROVED: '승인됨',
  REJECTED: '반려됨',
  DISPATCHED: '실행 중',
  ACKED: '적용 확인',
  SUCCEEDED: '성공',
  FAILED: '실패',
  REVERT_PENDING: '되돌리기 승인 대기',
  REVERTED: '되돌림',
  AUTO_EXPIRED: '자동 만료',
};

export const stateLabel = (state: string): string => (STATE_LABELS as Record<string, string>)[state] ?? '확인 필요';

export function stateTone(state: string): 'success' | 'danger' | 'warning' | 'outline' {
  if (state === 'SUCCEEDED' || state === 'ACKED' || state === 'REVERTED') return 'success';
  if (state === 'FAILED' || state === 'REJECTED') return 'danger';
  if (state === 'PENDING_APPROVAL' || state === 'DISPATCHED' || state === 'REVERT_PENDING') return 'warning';
  return 'outline';
}

/** 명령을 낸 사람의 역할. 자동 조치의 역할 값은 'system'이다 */
export const roleLabel = (role = ''): string => (role.toLowerCase() === 'system' ? '시스템' : (consoleRoleLabel(role) ?? (role || '역할 모름')));
