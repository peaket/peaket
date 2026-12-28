// SCR-028 운영자 로그인 흐름(F-03-…, FR-028, POL-020). 보드의 두 단계 그림을 실제 계약으로 옮긴다.
// - 1단계: POST /v1/ops/auth/sessions {email, password} → {next:'TOTP', loginStep, expiresInSeconds}
// - 2단계: 같은 경로 {loginStep, code} → {next:'DONE'}과 함께 Set-Cookie(__Host-peaket_ops_at·__Host-peaket_ops_rt)
// - 세션: GET /v1/ops/auth/sessions/me → 역할·표시 이름·살아 있는 지정(openapi AdminSessionSelf)
// 토큰은 본문에 없고 화면이 만질 수 없다. loginStep·코드·비밀번호는 성공·실패 뒤에 저장하지 않는다(ASVS 3.3.4).
// 서버 오류 코드는 전부 계약(docs/api/openapi.yaml createOpsAuthSession)에 있는 것만 화면 상태로 옮긴다.
import type { Operator } from '@/entities/operator';
import { operatorOfSession } from '@/entities/operator';
import { ensureConsoleApi } from '@/shared/api';
import { forgetSession } from '@peaket/api-client/query/session';
import { PASSWORD_CHANGE_REQUIRED } from '@/shared/api/password-gate';
import { readNewOpsSession } from '@/shared/api/session-query';
import { markSessionTouched } from '@/shared/lib/session-clock';
import type { LoginState } from '../states';

/** 실패를 그릴 화면 상태(보드 SCR-028의 상태 이름)와 우리 문구 */
export interface LoginFailure {
  kind: 'fail';
  state: LoginState;
  message: string;
  /** 0이면 서버에 닿지 못함(네트워크·설정) */
  status: number;
  /** 문제 type의 끝 경로(admin-login-failed 등) 또는 network·config */
  type: string;
  retryAfterSeconds?: number;
  remainingAttempts?: number;
  humanCheckRequired?: boolean;
  lock?: 'TIMED' | 'PROTECT';
}

export type PasswordResult = { kind: 'totp'; loginStep: string; expiresInSeconds: number } | LoginFailure;
export type TotpResult = { kind: 'done' } | LoginFailure;

/** 로그인 뒤 세션을 받아 갈 곳(시험에서 갈아 끼운다) */
export interface LoginIo {
  setSession(session: Operator | null): void;
  navigate(path: string): void;
}

const MESSAGE = {
  failed: '이메일 또는 비밀번호가 맞지 않습니다. 다시 확인해 주세요',
  codeInvalid: '인증 앱 코드가 맞지 않습니다. 다시 확인해 주세요',
  stepInvalid: '로그인이 만료되었습니다. 이메일과 비밀번호부터 다시 입력해 주세요',
  lockedTimed: '로그인 실패가 반복되어 계정이 잠겼습니다. 업무 이메일로 보낸 링크에서 인증 앱 코드를 넣어야 풀립니다',
  lockedHere: '로그인 실패가 반복되어 이 브라우저가 잠시 막혔습니다. 바로 로그인하려면 다른 브라우저나 다른 기기를 쓰세요.',
  lockedProtect: '보안을 위해 계정을 잠갔습니다. 운영자에게 재초대를 요청하세요',
  busy: '지금은 다른 로그인 시도가 처리 중입니다. 잠시 뒤 다시 시도해 주세요',
  unavailable: '지금은 로그인할 수 없습니다. 잠시 뒤 다시 시도해 주세요',
  humanCheck: '사람 확인을 마친 뒤 다시 시도해 주세요',
  invalidInput: '입력한 값을 확인해 주세요',
  network: '서버에 닿지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요',
  config: '지금은 로그인할 수 없습니다. 관리자에게 알려 주세요',
  noRole: '로그인은 되었지만 이 계정에는 관제 역할이 없습니다. 계정·세션 관리를 맡은 운영자에게 역할을 요청해 주세요',
  ended: '세션이 끝났습니다. 비밀번호와 인증 앱 코드로 다시 로그인해 주세요',
  unexpected: '로그인 응답을 알아보지 못했습니다. 잠시 뒤 다시 시도해 주세요',
} as const;

type Phase = 'password' | 'totp';
type FailureExtras = Partial<Pick<LoginFailure, 'retryAfterSeconds' | 'remainingAttempts' | 'humanCheckRequired' | 'lock'>>;

const fail = (state: LoginState, message: string, status: number, type: string, extras: FailureExtras = {}): LoginFailure => ({
  kind: 'fail',
  state,
  message,
  status,
  type,
  ...extras,
});

const secondsOf = (v: unknown): number | undefined => {
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
  if (typeof v === 'string' && /^\d+$/.test(v)) return Number(v);
  return undefined;
};

/** ApiError(또는 그와 같은 모양의 시험 값)에서 확장 칸을 읽는다 */
function failureOf(e: unknown, phase: Phase): LoginFailure {
  const p = (typeof e === 'object' && e !== null ? e : {}) as {
    status?: unknown;
    type?: unknown;
    extensions?: unknown;
    body?: unknown;
    retryAfter?: unknown;
  };
  const status = typeof p.status === 'number' ? p.status : 0;
  const type = typeof p.type === 'string' ? p.type : status === 0 ? 'network' : `http-${status}`;
  const ext = (typeof p.extensions === 'object' && p.extensions !== null ? p.extensions : typeof p.body === 'object' && p.body !== null ? p.body : {}) as Record<string, unknown>;
  const current: LoginState = phase === 'totp' ? 'TOTP 단계' : '로그인';
  const retryAfterSeconds = secondsOf(ext.retryAfterSeconds ?? p.retryAfter);
  const remainingAttempts = secondsOf(ext.remainingAttempts);
  const extras: FailureExtras = {
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    ...(remainingAttempts !== undefined ? { remainingAttempts } : {}),
    ...(typeof ext.humanCheckRequired === 'boolean' ? { humanCheckRequired: ext.humanCheckRequired } : {}),
  };

  if (status === 0) return fail(current, type === 'config' ? MESSAGE.config : MESSAGE.network, status, type, extras);
  if (status === 400) return fail(current, MESSAGE.invalidInput, status, type, extras);
  if (status === 401) {
    if (type === 'admin-login-code-invalid') return fail('TOTP 단계', MESSAGE.codeInvalid, status, type, extras);
    if (type === 'admin-login-step-invalid') return fail('로그인', MESSAGE.stepInvalid, status, type, extras);
    const human = extras.humanCheckRequired === true ? ' 사람 확인을 마친 뒤 다시 시도해 주세요' : '';
    return fail('로그인', `${MESSAGE.failed}${human}`, status, type, extras);
  }
  if (status === 403 && type === 'password-change-required') {
    return fail('비밀번호를 바꿔 주세요', '비밀번호를 바꾼 뒤 다시 로그인해 주세요', status, type, extras);
  }
  if (status === 423) {
    const lock = ext.lock === 'PROTECT' ? 'PROTECT' : 'TIMED';
    return lock === 'PROTECT'
      ? fail('보호 잠금', MESSAGE.lockedProtect, status, type, { ...extras, lock })
      : fail('반복 실패·시간 잠금', extras.retryAfterSeconds === undefined ? MESSAGE.lockedTimed : MESSAGE.lockedHere, status, type, { ...extras, lock });
  }
  if (status === 428) return fail(current, MESSAGE.humanCheck, status, type, extras);
  if (status === 429) {
    const retry = extras.retryAfterSeconds;
    return fail(current, retry === undefined ? MESSAGE.busy : `지금은 다른 로그인 시도가 처리 중입니다. ${retry}초 뒤 다시 시도해 주세요`, status, type, extras);
  }
  if (status === 503) return fail(current, MESSAGE.unavailable, status, type, extras);
  return fail(current, MESSAGE.unexpected, status, type, extras);
}

async function ops() {
  if (!ensureConsoleApi()) throw Object.assign(new Error(MESSAGE.config), { status: 0, type: 'config' });
  return import('@peaket/api-client/endpoints/ops');
}

const isLoginStep = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v);

/** 1단계: 이메일·비밀번호. 맞으면 loginStep을 받아 TOTP 단계로 간다 */
export async function submitPassword(input: { email: string; password: string; deviceId?: string; humanCheckToken?: string }): Promise<PasswordResult> {
  try {
    const { createOpsAuthSession } = await ops();
    const r = await createOpsAuthSession({
      email: input.email.trim(),
      password: input.password,
      ...(input.deviceId === undefined ? {} : { deviceId: input.deviceId }),
      ...(input.humanCheckToken === undefined ? {} : { humanCheckToken: input.humanCheckToken }),
    });
    const d = (typeof r.data === 'object' && r.data !== null ? r.data : {}) as { next?: unknown; loginStep?: unknown; expiresInSeconds?: unknown };
    if (d.next === 'TOTP' && isLoginStep(d.loginStep)) {
      return { kind: 'totp', loginStep: d.loginStep, expiresInSeconds: typeof d.expiresInSeconds === 'number' ? d.expiresInSeconds : 0 };
    }
    return fail('로그인', MESSAGE.unexpected, r.status, 'unexpected');
  } catch (e) {
    return failureOf(e, 'password');
  }
}

/** 2단계: loginStep·인증 앱 코드(또는 복구 코드). 성공하면 서버가 세션 쿠키를 준다 */
export async function submitTotp(input: { loginStep: string; code: string }): Promise<TotpResult> {
  try {
    const { createOpsAuthSession } = await ops();
    const r = await createOpsAuthSession({ loginStep: input.loginStep, code: input.code.trim() });
    const d = (typeof r.data === 'object' && r.data !== null ? r.data : {}) as { next?: unknown };
    if (d.next === 'DONE') return { kind: 'done' };
    return fail('TOTP 단계', MESSAGE.unexpected, r.status, 'unexpected');
  } catch (e) {
    return failureOf(e, 'totp');
  }
}

/**
 * 2단계를 마친 뒤 세션을 읽어 호스트 저장소에 넣고 화면을 옮긴다. 갈 곳은 대시보드이고, 돌아갈 화면이 있으면 부르는 쪽이 바꾼다.
 * /me가 401이면 세션이 끝난 것이라 '유휴 만료' 카드로 돌려보낸다. 관제 역할이 없으면 '역할 없음' 카드다.
 */
export async function completeLogin(input: { loginStep: string; code: string }, io: LoginIo): Promise<{ kind: 'done' } | LoginFailure> {
  const second = await submitTotp({ loginStep: input.loginStep, code: input.code });
  if (second.kind === 'fail') return second;
  markSessionTouched();
  // 앞 세션에서 받아 둔 값을 버린다. 다른 사람의 값이 새 화면에 보이지 않게
  forgetSession();
  const me = await readNewOpsSession();
  if (me.kind === 'unauthorized') {
    io.setSession(null);
    return fail('유휴 만료', MESSAGE.ended, 401, 'session-ended');
  }
  // 비밀번호를 바꿔야 하는 세션이다. 셸이 열리며 바꾸기 카드를 보인다(ADR-0605)
  if (me.kind === 'error' && me.status === 403 && me.type === PASSWORD_CHANGE_REQUIRED) {
    io.setSession(null);
    io.navigate('/dashboard');
    return { kind: 'done' };
  }
  if (me.kind === 'error') {
    io.setSession(null);
    return fail('TOTP 단계', me.status === 0 ? MESSAGE.network : MESSAGE.unexpected, me.status, me.type);
  }
  const operator = operatorOfSession(me.session);
  if (!operator) {
    io.setSession(null);
    return fail('역할 없음', MESSAGE.noRole, 200, 'role-not-allowed');
  }
  io.setSession(operator);
  io.navigate('/dashboard');
  return { kind: 'done' };
}

export { MESSAGE as LOGIN_MESSAGES };
