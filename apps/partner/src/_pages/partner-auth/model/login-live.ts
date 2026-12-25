// SCR-020 파트너 로그인(1단계 이메일·비밀번호 → 2단계 TOTP)의 실제 호출과 실패 갈래.
// 정본: openapi POST /v1/partner/auth/sessions(createPartnerAuthSession), docs/features/identity.md §6, d5 §6.1.
// - 1단계 200은 { next: 'TOTP', loginStep, expiresInSeconds }이고 세션 쿠키는 아직 없다.
// - 2단계 200 { next: 'DONE' } 때만 gw-partner가 __Secure-peaket_partner_at·_rt 쿠키를 준다(본문에 토큰 없음).
// 실패는 계약에 있는 이름만 읽는다: admin-login-failed(401)·admin-login-code-invalid(401)·
// admin-login-step-invalid(401)·admin-account-locked(423)·human-check-required(428)·admin-login-busy(429)·
// human-check-unavailable·admin-login-unavailable(503). 화면 상태는 기존 디자인 상태(실패·반복 실패·시간 잠금·보호 잠금)로 모은다.
import { isProblem, problemName } from '@/shared/api/problem';
import type { PartnerLoginPasswordStep, PartnerLoginResponse, PartnerLoginSecondStep } from '@/shared/api/partner-live';
import { routes } from '@/shared/config/routes';
import { accountLockOf, lockBodyOf, lockMinutesOf, lockTitleOf, type AccountLock } from '@/shared/lib/account-lock';

/** ?state=가 없으면 실제 API, 있으면 기존 퍼블리싱 보드(다른 화면의 live 전환과 같은 규칙) */
export function loginModeOf(sp: { state?: string } | undefined): 'live' | 'preview' {
  return sp?.state === undefined ? 'live' : 'preview';
}

export type LoginLock = AccountLock['lock'];

/** 로그인 실패 한 갈래. 서버 오류 이름은 계약에 있는 것만 쓴다 */
export type LoginFailure =
  | { kind: 'credentials'; remainingAttempts: number | null; humanCheckRequired: boolean }
  | { kind: 'code'; remainingAttempts: number | null }
  | { kind: 'step-expired' }
  | { kind: 'locked'; lock: LoginLock; retryAfterSeconds: number | null }
  | { kind: 'human-check' }
  /** 서버가 사람 확인 서비스에 닿지 못했다. 사람 확인이 필요한 로그인만 받지 않는다(auth-controls §2.3) */
  | { kind: 'human-check-down' }
  | { kind: 'busy'; retryAfterSeconds: number | null }
  | { kind: 'unavailable'; retryAfterSeconds: number | null }
  | { kind: 'network' }
  | { kind: 'invalid' }
  | { kind: 'unknown'; status: number | null };

/** 기존 디자인 상태 가운데 로그인 응답이 고르는 것 */
export type LoginViewState = '실패' | '반복 실패' | '시간 잠금' | '보호 잠금';

function numberOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** API 오류 → 화면 갈래. 계약에 없는 이름은 unknown으로 두고 사유를 지어내지 않는다 */
export function loginFailureOf(e: unknown): LoginFailure {
  if (!isProblem(e)) {
    if (e instanceof TypeError) return { kind: 'network' };
    // api-client가 요청 한도를 넘겨 끊으면 DOMException(TimeoutError)이 올라온다(AbortError는 화면을 떠날 때)
    const name = typeof e === 'object' && e !== null && typeof (e as { name?: unknown }).name === 'string' ? (e as { name: string }).name : '';
    if (name === 'TimeoutError' || name === 'AbortError') return { kind: 'unavailable', retryAfterSeconds: null };
    return { kind: 'unknown', status: null };
  }
  const type = problemName(e);
  const ext = e.extensions ?? {};
  const remainingAttempts = numberOrNull(ext.remainingAttempts);
  const retryAfterSeconds = numberOrNull(ext.retryAfterSeconds);
  switch (e.status) {
    case 400:
      return { kind: 'invalid' };
    case 401:
      if (type === 'admin-login-failed') {
        return { kind: 'credentials', remainingAttempts, humanCheckRequired: ext.humanCheckRequired === true };
      }
      if (type === 'admin-login-code-invalid') return { kind: 'code', remainingAttempts };
      if (type === 'admin-login-step-invalid') return { kind: 'step-expired' };
      return { kind: 'unknown', status: 401 };
    case 423:
      return { kind: 'locked', ...accountLockOf(ext) };
    case 428:
      return { kind: 'human-check' };
    case 429:
      return { kind: 'busy', retryAfterSeconds };
    case 503:
      return type === 'human-check-unavailable' ? { kind: 'human-check-down' } : { kind: 'unavailable', retryAfterSeconds };
    default:
      return e.status >= 500 ? { kind: 'unavailable', retryAfterSeconds } : { kind: 'unknown', status: e.status };
  }
}

/** 실패 갈래 → 기존 디자인 상태. 잠금·자격 증명 실패가 아니면 null(폼 안 인라인 오류로 보인다) */
export function loginViewStateOf(f: LoginFailure): LoginViewState | null {
  switch (f.kind) {
    case 'credentials':
      return f.humanCheckRequired ? '반복 실패' : '실패';
    case 'human-check':
      return '반복 실패';
    case 'locked':
      return f.lock === 'PROTECT' ? '보호 잠금' : '시간 잠금';
    default:
      return null;
  }
}

/** 남은 시도 문구(서버 값이 없으면 숫자를 지어내지 않고 줄을 비운다) */
export function remainingAttemptsText(remainingAttempts: number | null): string {
  return remainingAttempts === null ? '' : `남은 시도 ${remainingAttempts}회`;
}

type LockedFailure = Extract<LoginFailure, { kind: 'locked' }>;

/** 시간 잠금 남은 분, 잠금 제목, 본문. 글은 잠금 풀기·비밀번호 바꾸기와 함께 쓴다(shared/lib/account-lock.ts) */
export const lockedMinutesOf = (f: LockedFailure): number | null => lockMinutesOf(f);
export const lockedTitleOf = (f: LockedFailure): string => lockTitleOf(f);
export const lockedBodyOf = (f: LockedFailure): string => lockBodyOf(f);

/** 폼 위 인라인 오류 한 줄. 서버 title·detail 원문은 그대로 보이지 않는다. 복구 코드 단계는 코드 이름을 바꾼다 */
export function loginFailureText(f: LoginFailure, mode: LoginCodeMode = 'totp'): string {
  const codeName = mode === 'recovery' ? '복구 코드' : '인증 앱 코드';
  switch (f.kind) {
    case 'credentials':
      return '이메일이나 비밀번호가 맞지 않습니다';
    case 'code':
      return f.remainingAttempts === null ? `${codeName}가 맞지 않습니다` : `${codeName}가 맞지 않습니다. ${remainingAttemptsText(f.remainingAttempts)}`;
    case 'step-expired':
      return '로그인 단계가 만료되었습니다. 처음부터 다시 로그인해 주세요';
    case 'locked':
      return lockedBodyOf(f);
    case 'human-check':
      return '사람 확인을 마친 뒤 다시 시도해 주세요';
    case 'human-check-down':
      return HUMAN_CHECK_DOWN_TEXT;
    case 'busy':
      return f.retryAfterSeconds === null
        ? '같은 계정의 다른 로그인을 처리하고 있습니다. 잠시 뒤 다시 시도해 주세요'
        : `같은 계정의 다른 로그인을 처리하고 있습니다. ${f.retryAfterSeconds}초 뒤 다시 시도해 주세요`;
    case 'unavailable':
      return '서버가 응답하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
    case 'network':
      return '서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
    case 'invalid':
      return '입력한 내용을 확인해 주세요';
    case 'unknown':
      return '로그인하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
  }
}

/** 이 실패 뒤의 로그인에는 새 사람 확인이 필요한가. 앞서 보낸 토큰은 서버가 한 번 받으면 끝이라 실패하면 늘 새로 받는다 */
export function needsHumanCheck(f: LoginFailure, sentToken: boolean): boolean {
  if (f.kind === 'locked') return false;
  if (f.kind === 'credentials') return f.humanCheckRequired;
  return f.kind === 'human-check' || f.kind === 'human-check-down' || sentToken;
}

/** 다시 시도 버튼을 두는 갈래(같은 요청을 그대로 다시 보내도 되는 것만) */
export function loginRetryable(f: LoginFailure): boolean {
  return f.kind === 'busy' || f.kind === 'unavailable' || f.kind === 'network';
}

/**
 * 로그인 뒤 갈 곳(파트너 홈). 로그인으로 보낼 때 붙인 next가 같은 출처 경로면 그리로 돌아간다.
 * 주소를 여는 쪽이 자기 경로만 실어 보내지만, 여기서도 다른 출처·제어 문자·로그인 순환은 거절한다.
 */
export function loginDestination(next?: string | null): string {
  const fallback = routes.events();
  if (typeof next !== 'string' || next.length === 0 || next.length > 512) return fallback;
  if (!next.startsWith('/') || next.startsWith('//') || next.includes('\\') || /[\u0000-\u001f\u007f]/.test(next)) return fallback;
  if (next === '/login' || next.startsWith('/login?') || next.startsWith('/login/')) return fallback;
  try {
    if (new URL(next, 'https://partner.peaket.example').origin !== 'https://partner.peaket.example') return fallback;
  } catch {
    return fallback;
  }
  return next;
}

/** 화면이 API를 부르는 통로. 시험은 fetch 대신 이 함수를 바꿔 끼운다 */
export interface LoginTransport {
  createSession(body: PartnerLoginPasswordStep | PartnerLoginSecondStep, signal?: AbortSignal): Promise<PartnerLoginResponse>;
}

/** 서버나 브라우저가 사람 확인 서비스에 닿지 못했을 때의 글 */
export const HUMAN_CHECK_DOWN_TEXT = '사람 확인 서비스에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요';

export type LoginSubmitResult =
  | { kind: 'totp'; loginStep: string; expiresInSeconds: number }
  | { kind: 'done' }
  | { kind: 'failed'; failure: LoginFailure };

function resultOf(r: PartnerLoginResponse): LoginSubmitResult {
  if (r.next === 'DONE') return { kind: 'done' };
  if (r.next === 'TOTP' && typeof r.loginStep === 'string' && r.loginStep !== '') {
    return { kind: 'totp', loginStep: r.loginStep, expiresInSeconds: r.expiresInSeconds };
  }
  return { kind: 'failed', failure: { kind: 'unknown', status: null } };
}

/** 1단계 제출(이메일·비밀번호) → TOTP 단계 또는 실패 */
export async function submitPassword(
  transport: LoginTransport,
  input: { email: string; password: string; deviceId?: string; humanCheckToken?: string },
  signal?: AbortSignal,
): Promise<LoginSubmitResult> {
  try {
    return resultOf(await transport.createSession(input, signal));
  } catch (e) {
    return { kind: 'failed', failure: loginFailureOf(e) };
  }
}

/** 2단계 제출(loginStep·TOTP 코드) → 완료(쿠키 발급) 또는 실패 */
export async function submitCode(
  transport: LoginTransport,
  input: { loginStep: string; code: string },
  signal?: AbortSignal,
): Promise<LoginSubmitResult> {
  try {
    return resultOf(await transport.createSession({ loginStep: input.loginStep, code: input.code }, signal));
  } catch (e) {
    return { kind: 'failed', failure: loginFailureOf(e) };
  }
}

/** 인증 앱 코드 6자리(띄어 쓴 꼴도) 또는 복구 코드 16자(Crockford base32, 붙임표·빈칸 허용) */
export type LoginCodeMode = 'totp' | 'recovery';

export function totpCodeValid(code: string): boolean {
  return /^\d{6}$/.test(code.replace(/\s/g, ''));
}

/** 복구 코드 꼴. 서버가 O→0·I/L→1을 맞추므로 화면은 대소문자·붙임표·빈칸만 너그럽게 받는다 */
export function recoveryCodeValid(code: string): boolean {
  const clean = code.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{16}$/.test(clean);
}

export function loginCodeValid(code: string, mode: LoginCodeMode = 'totp'): boolean {
  return mode === 'recovery' ? recoveryCodeValid(code) : totpCodeValid(code);
}
