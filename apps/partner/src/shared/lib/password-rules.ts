// 관리 계정 비밀번호의 안내·거절 글과 보내기 전 길이 검사(auth-controls §4.3, d5 §6.1 '비밀번호 거절').
// 초대 수락과 비밀번호 바꾸기가 함께 쓴다. 흔한 비밀번호·유출·맥락 말 대조는 서버만 한다. 유출 횟수는 보이지 않는다.

/** 서버가 새 비밀번호를 받지 않은 이유(openapi password-rejected의 reason) */
export type PasswordRejection = 'COMMON' | 'BREACHED' | 'CONTEXT' | 'TOO_SHORT' | 'TOO_LONG';

export const PASSWORD_REJECTION_TEXT: Readonly<Record<PasswordRejection, string>> = {
  COMMON: '너무 흔한 비밀번호입니다',
  BREACHED: '유출된 적이 있는 비밀번호입니다',
  CONTEXT: '서비스·회사·계정 이름에 숫자나 기호만 붙인 비밀번호는 쓸 수 없습니다',
  TOO_SHORT: '15자 이상이어야 합니다',
  TOO_LONG: '비밀번호가 너무 깁니다. 256자까지 쓸 수 있습니다',
};

export const PASSWORD_HINT = '15자 이상 · 문자 조합 규칙 없음 · 유출된 적 있는 비밀번호는 쓸 수 없습니다';
export const PASSWORD_REJECT_HINT = '서로 관계없는 낱말 여러 개를 이은 문장이나 비밀번호 관리자가 만든 값을 쓰세요';
/** 유출 목록에 닿지 못해 새 비밀번호를 받지 않았다(503) */
export const PASSWORD_UNCHECKED_TEXT = '지금은 비밀번호를 확인할 수 없습니다. 잠시 뒤 다시 시도해 주세요';

const PASSWORD_MIN = 15;
const PASSWORD_MAX = 256;

export function isPasswordRejection(reason: unknown): reason is PasswordRejection {
  return typeof reason === 'string' && Object.hasOwn(PASSWORD_REJECTION_TEXT, reason);
}

/** 길이가 맞지 않는 까닭. 서버와 같게 NFC로 맞춘 글자 수로 센다 */
export function passwordLengthIssue(password: string): string | null {
  const length = [...password.normalize('NFC')].length;
  if (length < PASSWORD_MIN) return PASSWORD_REJECTION_TEXT.TOO_SHORT;
  if (length > PASSWORD_MAX || password.length > PASSWORD_MAX) return PASSWORD_REJECTION_TEXT.TOO_LONG;
  return null;
}
