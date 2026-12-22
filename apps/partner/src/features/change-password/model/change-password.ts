// 비밀번호 바꾸기의 호출과 실패 갈래(openapi POST /v1/partner/auth/password-changes, d5 §6.1 '비밀번호 거절', auth-controls §3.5·§4.3).
// 실패는 어느 칸의 것인지로 가른다. 서버의 title·detail 원문은 보이지 않는다.
import { isProblem, problemName } from '@/shared/api/problem';
import { accountLockOf, lockBodyOf, lockTitleOf } from '@/shared/lib/account-lock';
import { isPasswordRejection, passwordLengthIssue, PASSWORD_REJECTION_TEXT, PASSWORD_UNCHECKED_TEXT } from '@/shared/lib/password-rules';

export interface PasswordChange {
  current: string;
  next: string;
  again: string;
}

/** 실패 한 갈래. field가 form이면 어느 칸의 잘못도 아니다 */
export interface ChangeFailure {
  field: 'current' | 'next' | 'again' | 'form';
  text: string;
  /** 서버가 새 비밀번호를 거절했다. 좋은 비밀번호를 고르는 법을 함께 보인다 */
  isRejected?: boolean;
}

export type ChangeResult = { kind: 'changed' } | { kind: 'failed'; failure: ChangeFailure };

const RETRY_TEXT = '서버가 응답하지 못했습니다. 잠시 뒤 다시 시도해 주세요';

/** 보내기 전에 화면이 아는 잘못. 없으면 null */
export function issueBeforeSending({ current, next, again }: PasswordChange): ChangeFailure | null {
  if (current === '') return { field: 'current', text: '지금 비밀번호를 적어 주세요' };
  const length = passwordLengthIssue(next);
  if (length) return { field: 'next', text: length };
  return next === again ? null : { field: 'again', text: '두 비밀번호가 다릅니다' };
}

function rejectionOf(reason: unknown): ChangeFailure {
  if (isPasswordRejection(reason)) return { field: 'next', text: PASSWORD_REJECTION_TEXT[reason], isRejected: true };
  if (reason === 'SAME_AS_CURRENT') return { field: 'next', text: '지금 비밀번호와 다른 비밀번호를 정해 주세요' };
  return { field: 'next', text: '쓸 수 없는 비밀번호입니다', isRejected: true };
}

export function changeFailureOf(e: unknown): ChangeFailure {
  if (!isProblem(e)) return { field: 'form', text: e instanceof TypeError ? '서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요' : RETRY_TEXT };
  const name = problemName(e);
  switch (e.status) {
    case 400:
      return { field: 'form', text: '입력한 내용을 확인해 주세요' };
    case 422:
      return name === 'current-password-invalid' ? { field: 'current', text: '지금 비밀번호가 맞지 않습니다' } : rejectionOf(e.extensions?.reason);
    case 423: {
      const lock = accountLockOf(e.extensions);
      return { field: 'form', text: `${lockTitleOf(lock)} ${lockBodyOf(lock)}` };
    }
    case 429:
      return { field: 'form', text: '같은 계정의 다른 요청을 처리하고 있습니다. 잠시 뒤 다시 시도해 주세요' };
    case 503:
      // 유출 목록에 닿지 못하면 비밀번호를 받지 않는다. 토큰 갱신이 안 된 것(refresh-unavailable)은 비밀번호와 상관없다
      return name === 'admin-login-unavailable' ? { field: 'next', text: PASSWORD_UNCHECKED_TEXT } : { field: 'form', text: RETRY_TEXT };
    default:
      return { field: 'form', text: e.status >= 500 ? RETRY_TEXT : '비밀번호를 바꾸지 못했습니다. 잠시 뒤 다시 시도해 주세요' };
  }
}

export async function changePassword({ current, next }: PasswordChange): Promise<ChangeResult> {
  const { partnerApi, OPERATIONS } = await import('@/shared/api');
  try {
    await partnerApi().request(OPERATIONS.createPartnerAuthPasswordChange, { body: { currentPassword: current, newPassword: next }, timeoutMs: 20_000 });
    return { kind: 'changed' };
  } catch (e) {
    return { kind: 'failed', failure: changeFailureOf(e) };
  }
}
