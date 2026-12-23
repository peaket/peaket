// 소셜 로그인 세션의 업무 규칙(docs/features/identity.md §2·§4·§7.1, POL-019, ADR-0011·0119).
// 저장소·네트워크를 모르는 순수 함수와 상수만 둔다. 세션을 만드는 쪽(application)과 저장하는 쪽(adapters)이 함께 쓴다.
// 값은 정본의 초기값이다. 바꿀 때는 정본(identity §1·§4)을 먼저 고친다.

export const PROVIDERS = ['kakao', 'naver', 'google'] as const;
export type Provider = (typeof PROVIDERS)[number];

/** 재인증 강도(identity §7.1): 확인됨·요청만 함 */
export const REAUTH_STRENGTHS = ['verified', 'requested'] as const;
export type ReauthStrength = (typeof REAUTH_STRENGTHS)[number];

/** 팬 액세스 토큰 15분(identity §1) */
export const ACCESS_TOKEN_TTL_MS = 15 * 60_000;
/** 팬 세션 절대 만료 30일·유휴 만료 14일(POL-019) */
export const SESSION_ABSOLUTE_MS = 30 * 24 * 3_600_000;
export const SESSION_IDLE_MS = 14 * 24 * 3_600_000;
/** 동시 활성 기기 5대(POL-019) */
export const DEVICE_LIMIT = 5;
/** CreateSession 멱등 키를 기억하는 시간 10분 [가정](identity §2) */
export const CREATE_KEY_TTL_MS = 10 * 60_000;
/** 재인증 토큰 5분(identity §13) */
export const REAUTH_TOKEN_TTL_MS = 5 * 60_000;
/**
 * 팬 재인증 토큰을 받을 작업(토큰의 op)과 그 작업 묶음(act). 값 하나가 받는 API 작업 하나다
 * (docs/security/authz-matrix.md §6 '받는 쪽 작업 op의 값', ADR-0293 결정 2). 고위험(FAN_HIGH_RISK)은 양도 요청과 환급·배상 계좌 입력뿐이다
 */
export const FAN_REAUTH_OPS = Object.freeze({
  ACCOUNT_WITHDRAW: 'FAN_SENSITIVE',
  SESSION_END: 'FAN_SENSITIVE',
  SCANNER_SESSION_END: 'FAN_SENSITIVE',
  LOGIN_METHOD_ADD: 'FAN_SENSITIVE',
  LOGIN_METHOD_REMOVE: 'FAN_SENSITIVE',
  ACCOUNT_MERGE: 'FAN_SENSITIVE',
  CONTACT_CHANGE: 'FAN_SENSITIVE',
  TICKET_CANCEL: 'FAN_SENSITIVE',
  TICKET_CANCEL_REFUND_ACCOUNT: 'FAN_HIGH_RISK',
  DEVICE_KEY_ISSUE: 'FAN_SENSITIVE',
  TICKET_RETURN: 'FAN_SENSITIVE',
  TRANSFER_REQUEST: 'FAN_HIGH_RISK',
  REFUND_ACCOUNT: 'FAN_HIGH_RISK',
  COMPENSATION_ACCOUNT: 'FAN_HIGH_RISK',
  SHOP_CANCEL_REFUND_ACCOUNT: 'FAN_HIGH_RISK',
} as const satisfies Record<string, 'FAN_SENSITIVE' | 'FAN_HIGH_RISK'>);
export type ReauthOperation = keyof typeof FAN_REAUTH_OPS;
/**
 * 현장 스태프 계정만 받는 작업(ADR-0490·0541). 이 작업의 재인증 토큰은 스태프 키로 서명한 aud staff이고 팬 계정에는 주지 않는다.
 * 그 밖의 작업은 팬 계정만 받는다. 토큰을 주는 쪽과 확인하는 쪽이 같은 함수로 정해 둘이 어긋나지 않는다
 */
export const reauthAccountKind = (op: ReauthOperation): 'fan' | 'staff' => (op === 'SCANNER_SESSION_END' ? 'staff' : 'fan');
export const isReauthOperation = (v: unknown): v is ReauthOperation => typeof v === 'string' && Object.hasOwn(FAN_REAUTH_OPS, v);

export type LoginVerdict = 'ALLOW' | 'CHALLENGE' | 'UNKNOWN';

/** 고위험 재인증이 받는 본인확인 재통과: 같은 세션의 REVERIFY VERIFIED가 확정된 지 10분 [가정] 안(identity §5) */
export const REVERIFY_WINDOW_MS = 10 * 60_000;

/**
 * 고위험 재인증에 본인확인 재통과가 필요한가(identity §7 '로그인 판정의 처리', §7.1 ③): 작업의 act가 FAN_HIGH_RISK이고
 * 요청만 함 + 로그인 판정 CHALLENGE·UNKNOWN(ADR-0293 결정 4). UNKNOWN을 CHALLENGE와 같게 다루는 것은 이 작업들에서만이다
 */
export function needsReverification(op: ReauthOperation, strength: ReauthStrength, verdict: LoginVerdict): boolean {
  return FAN_REAUTH_OPS[op] === 'FAN_HIGH_RISK' && strength === 'requested' && verdict !== 'ALLOW';
}

/**
 * 세션이 끝나는 까닭(asyncapi SessionTerminated.reason 가운데 이 단계가 쓰는 것).
 * DELETE: 계정이 없어져 끝냄(팬 탈퇴, asyncapi control.sessions-terminated). LOGOUT은 다른 기기의 원격 로그아웃도 뜻한다.
 * LOGIN_METHOD_CHANGED: 로그인 수단이 바뀌어 그 일을 한 세션 말고 그 계정의 세션을 끝냄(ASVS 7.4.3, ADR-0209 결정 5)
 */
export type TerminationReason = 'LOGOUT' | 'DEVICE_LIMIT' | 'REFRESH_REUSE' | 'DELETE' | 'MERGED' | 'LOGIN_METHOD_CHANGED';

/** 화면이 받는 팬 세션 종료 사유(갱신 401의 ended, d5 §3.5, ADR-0235). 다른 값은 싣지 않는다 */
export const FAN_ENDED_REASONS: readonly string[] = ['LOGOUT', 'ADMIN_FORCE', 'REFRESH_REUSE', 'DEVICE_LIMIT', 'MERGED', 'DELETE', 'LOGIN_METHOD_CHANGED'];
export const fanEndedReason = (r: string | null | undefined): string | undefined => (r && FAN_ENDED_REASONS.includes(r) ? r : undefined);

/** 만 14세 미만 정리를 시작하고 끝내기까지 두는 틈 [가정](결과 대화상자를 보일 틈, identity §8 '탈퇴의 첫 구현') */
export const CLOSURE_GRACE_MS = 10 * 60_000;
/** 탈퇴 뒤 남은 본인확인 기록을 정비가 다시 지우는 기간 [가정](늦어도 5일 안, identity §8) */
export const WITHDRAWAL_SWEEP_MS = 7 * 86_400_000;
/**
 * 탈퇴 사건의 purgeBy: 탈퇴 + 5일(identity §8 '탈퇴 계정의 대기열 키 지우기', BOT-037). 대기열 키는 그 순간 만료되어 읽히지 않으므로
 * '5일 안에는 같은 회차에 다시 줄 서지 못한다'(I-T27)와 '5일 안에 지운다'(표준 개인정보 보호지침 §10①)를 함께 지킨다
 */
export const QUEUE_KEYS_PURGE_MS = 5 * 86_400_000;
/** 가입 때 연결 제안의 수명 10분(identity §2.1, docs/data.md id:link) */
export const LINK_PROPOSAL_TTL_MS = 10 * 60_000;
/** 연결 제안을 따라 다른 계정으로 로그인해도 되는 횟수. 이만큼 틀리면 제안을 지운다(SCR-039) */
export const LINK_MAX_ATTEMPTS = 3;
/** 이메일 맞추기: 앞뒤 공백을 빼고 소문자로(identity §2.1 '가입 때 연결 제안의 첫 구현') */
export const normalizeEmail = (email: string): string => email.trim().toLowerCase();
/** 팬 탈퇴의 재인증 작업 묶음(docs/security/authz-matrix.md §6) */
export const WITHDRAWAL_REAUTH_ACT = 'FAN_SENSITIVE';

export interface ActiveSession {
  sessionId: string;
  /** 기기 행 ID. 기기 가명을 못 구해 기기 행이 없으면 null(그 세션 혼자 한 대로 센다) */
  deviceId: string | null;
  /** 마지막 활동의 기준(유휴 만료 시각, ms) */
  idleExpiresAt: number;
}

/**
 * 새 세션을 더했을 때 기기 한도를 넘으면 끝낼 세션 ID(identity §2 '기기 한도', POL-019).
 * 기기는 기기 행이 같은 세션 묶음이다. 마지막 활동이 가장 이른 기기부터 그 기기의 세션을 모두 끝낸다. 새 세션의 기기는 끝내지 않는다.
 * 마지막 활동이 같으면 기기 키(기기 ID, 없으면 세션 ID) 순으로 앞선 기기를 먼저 끝낸다(결과가 실행마다 달라지지 않게).
 */
export function sessionsOverDeviceLimit(active: readonly ActiveSession[], newDeviceId: string | null): string[] {
  const groups = new Map<string, { last: number; ids: string[] }>();
  for (const s of active) {
    const key = s.deviceId ?? `session:${s.sessionId}`;
    const g = groups.get(key) ?? { last: Number.NEGATIVE_INFINITY, ids: [] };
    g.ids.push(s.sessionId);
    g.last = Math.max(g.last, s.idleExpiresAt);
    groups.set(key, g);
  }
  const devices = groups.size + (newDeviceId !== null && groups.has(newDeviceId) ? 0 : 1);
  if (devices <= DEVICE_LIMIT) return [];
  return [...groups.entries()]
    .filter(([key]) => key !== newDeviceId)
    .sort(([ka, a], [kb, b]) => a.last - b.last || (ka < kb ? -1 : ka > kb ? 1 : 0))
    .slice(0, devices - DEVICE_LIMIT)
    .flatMap(([, g]) => g.ids.sort());
}

/** 로그인한 기기 목록이 읽는 살아 있는 세션 하나(ADR-0209) */
export interface LiveSession {
  sessionId: string;
  /** 기기 행 ID. 없으면 그 세션 혼자 한 줄 */
  deviceId: string | null;
  /** 화면용 기기 이름('브라우저 · 운영체제'). 모르면 null */
  deviceLabel: string | null;
  /** 마지막 활동(로그인·토큰 갱신 시각, ms) */
  lastActiveAt: number;
}

/** 로그인한 기기 한 줄: 같은 기기의 살아 있는 세션 묶음 */
export interface DeviceRow {
  /** 대표 세션(지금 세션이 들어 있으면 지금 세션, 아니면 마지막 활동이 가장 늦은 세션) */
  sessionId: string;
  sessionIds: string[];
  deviceName: string | null;
  lastActiveAt: number;
  current: boolean;
  /** 그 줄에서 대표 세션 말고 살아 있는 세션 수(같은 기기의 다른 로그인). 지금 이 기기 줄에서는 [이 기기의 다른 로그인 끝내기]를 보일지 정한다 */
  otherSessions: number;
}

const rowKey = (s: { sessionId: string; deviceId: string | null }) => s.deviceId ?? `session:${s.sessionId}`;

/**
 * 살아 있는 세션을 기기마다 한 줄로 묶는다(identity §8 '로그인한 기기와 다른 세션 끝내기의 첫 구현', ADR-0209 결정 3). 기기 한도와 같은 묶음 규칙이다(sessionsOverDeviceLimit).
 * 지금 이 기기가 맨 앞이고, 나머지는 마지막 활동이 늦은 순(같으면 대표 세션 ID 순)이다
 */
export function deviceRows(live: readonly LiveSession[], currentSessionId: string): DeviceRow[] {
  const groups = new Map<string, LiveSession[]>();
  for (const s of live) groups.set(rowKey(s), [...(groups.get(rowKey(s)) ?? []), s]);
  const rows = [...groups.values()].map((g): DeviceRow => {
    const latest = [...g].sort((a, b) => b.lastActiveAt - a.lastActiveAt || (a.sessionId < b.sessionId ? -1 : 1))[0]!;
    const current = g.some((s) => s.sessionId === currentSessionId);
    const rep = current ? g.find((s) => s.sessionId === currentSessionId)! : latest;
    return { sessionId: rep.sessionId, sessionIds: g.map((s) => s.sessionId).sort(), deviceName: rep.deviceLabel ?? latest.deviceLabel, lastActiveAt: latest.lastActiveAt, current, otherSessions: g.length - 1 };
  });
  return rows.sort((a, b) => Number(b.current) - Number(a.current) || b.lastActiveAt - a.lastActiveAt || (a.sessionId < b.sessionId ? -1 : 1));
}

/**
 * 원격 로그아웃이 끝낼 세션(ADR-0209 결정 4): 대상 세션과 같은 기기의 살아 있는 세션(기기 행이 없으면 그 세션 하나)에서 지금 세션을 뺀 것.
 * 대상이 그 계정의 살아 있는 세션이 아니면 null. 지금 기기 줄이면 지금 세션만 남기고 같은 기기의 다른 로그인을 끝낸다(새 맥락 리뷰 중간 1)
 */
export function sessionsToEnd(active: readonly { sessionId: string; deviceId: string | null }[], targetId: string, currentId: string): string[] | null {
  const target = active.find((s) => s.sessionId === targetId);
  if (!target) return null;
  return active.filter((s) => (target.deviceId === null ? s.sessionId === target.sessionId : s.deviceId === target.deviceId)).map((s) => s.sessionId).filter((id) => id !== currentId);
}

/** 세션이 지금 살아 있는가(끝나지 않았고 절대·유휴 만료 전). 두 만료 시각은 같은 순간이어도 끝난 것으로 본다(`<` 비교) */
export function sessionAlive(s: { terminatedAt: number | null; absoluteExpiresAt: number; idleExpiresAt: number }, now: number): boolean {
  return s.terminatedAt === null && now < s.absoluteExpiresAt && now < s.idleExpiresAt;
}

/** 응답을 잃은 갱신의 재시도를 받아 주는 유예 30초 [가정](identity §3) */
export const REFRESH_RETRY_GRACE_MS = 30_000;

/** 갱신 판정(identity §3 '토큰 수명주기 구현' ①~④): 돌려주는 값의 뜻은 decideRefresh에 있다 */
export type RefreshDecision = 'rotate' | 'retry' | 'reuse' | 'invalid';

export interface RefreshState {
  /** 그 토큰이 세션의 무엇과 맞았나: 지금 토큰, 바로 앞 토큰, 그 패밀리가 예전에 받았던 토큰 */
  match: 'current' | 'previous' | 'history';
  rotatedAt: number | null;
  refreshUsed: boolean;
  alive: boolean;
}

/**
 * 받은 리프레시 토큰을 어떻게 다룰지 정한다.
 * 세션이 죽었으면 `invalid`, 지금 토큰이면 `rotate`(새 토큰 발급), 바로 앞 토큰이고 유예 30초 안이며 아직 재시도를 안 했으면
 * `retry`(응답을 잃은 갱신으로 본다), 그 밖의 옛 토큰은 `reuse`(탈취로 보고 세션을 끝낸다)다.
 */
export function decideRefresh(s: RefreshState, now: number): RefreshDecision {
  if (!s.alive) return 'invalid';
  if (s.match === 'current') return 'rotate';
  if (s.match === 'previous' && s.rotatedAt !== null && now - s.rotatedAt <= REFRESH_RETRY_GRACE_MS && !s.refreshUsed) return 'retry';
  return 'reuse';
}
