// 운영자·CS 초대 수락의 화면 모델(d5 §7.1 '초대 수락', openapi /v1/ops/auth/invitation-*, POL-020).
// 비밀번호 → 인증 앱 → 패스키 → 복구 코드 순서이고 다음 단계는 서버가 정한다(next). 단계 토큰·비밀번호·복구 코드는 메모리에만 둔다.
export type InviteStage = 'PASSWORD' | 'TOTP' | 'PASSKEY' | 'COMPLETE';
export const INVITE_STEPS: readonly { stage: InviteStage; label: string }[] = [
  { stage: 'PASSWORD', label: '비밀번호 만들기' },
  { stage: 'TOTP', label: '인증 앱 등록' },
  { stage: 'PASSKEY', label: '패스키 등록' },
  { stage: 'COMPLETE', label: '복구 코드 확인' },
];

export const stageOf = (v: unknown): InviteStage | null => (v === 'PASSWORD' || v === 'TOTP' || v === 'PASSKEY' || v === 'COMPLETE' ? v : null);

const PASSWORD_MIN = 15;
const PASSWORD_MAX = 256;

/** 보내기 전 검사. 흔한 비밀번호·유출 대조는 서버만 한다 */
export function passwordIssue(password: string, again: string): string | null {
  const n = [...password].length;
  if (n < PASSWORD_MIN) return '15자 이상이어야 합니다';
  if (n > PASSWORD_MAX) return '256자까지 쓸 수 있습니다';
  return password === again ? null : '두 비밀번호가 서로 다릅니다';
}

/** otpauth 주소의 설정 키(base32)를 네 글자씩 띄워 보인다. 못 읽으면 null */
export function setupKeyOf(otpauthUri: string): string | null {
  try {
    const url = new URL(otpauthUri);
    const secret = url.protocol === 'otpauth:' ? url.searchParams.get('secret') : null;
    return secret && /^[A-Z2-7]+=*$/i.test(secret) ? secret.replace(/=+$/, '').toUpperCase() : null;
  } catch {
    return null;
  }
}

/** 서버의 비밀번호 거절 이유(d5 §6.1 '비밀번호 거절', identity-svc AdminPasswordRejection) */
const REJECTED: Readonly<Record<string, string>> = {
  COMMON: '너무 흔한 비밀번호입니다',
  BREACHED: '유출된 적이 있는 비밀번호입니다',
  CONTEXT: '서비스·회사·계정 이름에 숫자나 기호만 붙인 비밀번호는 쓸 수 없습니다',
  TOO_SHORT: '15자 이상이어야 합니다',
  TOO_LONG: '비밀번호가 너무 깁니다',
};
/** 새 비밀번호를 서버가 받지 않은 까닭과 고르는 법. 내 계정의 비밀번호 바꾸기도 쓴다 */
export function passwordRejectionText(reason: unknown): string {
  return `${(typeof reason === 'string' ? REJECTED[reason] : undefined) ?? '쓸 수 없는 비밀번호입니다'}. ${ADVICE}`;
}
const ADVICE = '서로 관계없는 낱말 여러 개를 이은 문장이나 비밀번호 관리자가 만든 값을 쓰세요';

export interface InviteProblem {
  text: string;
  /** 링크나 단계가 끝나 처음 링크부터 다시 열어야 한다 */
  ended: boolean;
}

/** 실패 → 우리 글. 서버 title·detail은 싣지 않는다(frontend §4.1) */
export function inviteProblem(e: unknown): InviteProblem {
  if (e instanceof Error && e.message === 'passkey-unsupported') return { text: '이 브라우저에서는 패스키를 만들 수 없습니다. 최신 브라우저에서 초대 링크를 다시 열어 주세요', ended: false };
  const p = (typeof e === 'object' && e !== null ? e : {}) as { name?: unknown; status?: unknown; type?: unknown; extensions?: { reason?: unknown; remainingAttempts?: unknown } };
  if (p.name === 'NotAllowedError' || p.name === 'AbortError') return { text: '패스키 등록을 마치지 못했습니다. 다시 눌러 주세요', ended: false };
  if (p.name === 'InvalidStateError') return { text: '이 기기의 패스키는 이미 등록되어 있습니다. 다른 기기나 보안 키로 등록해 주세요', ended: false };
  const status = typeof p.status === 'number' ? p.status : 0;
  const type = typeof p.type === 'string' ? (p.type.split('/').pop() ?? '') : '';
  if (status === 410 && type === 'passkey-registration-invalid') return { text: '패스키 등록 시간이 지났습니다. 다시 눌러 주세요', ended: false };
  if (status === 410 && type === 'invitation-invalid') return { text: '이 초대 링크는 더 쓸 수 없습니다. 만료됐거나 이미 썼거나 새 초대를 보낸 링크입니다. 초대한 운영자에게 다시 요청해 주세요', ended: true };
  if (status === 410) return { text: '초대 수락 시간이 지났습니다. 메일의 초대 링크를 다시 열어 처음부터 해 주세요', ended: true };
  if (status === 422 && type === 'password-rejected') {
    return { text: passwordRejectionText(p.extensions?.reason), ended: false };
  }
  if (status === 422 && type === 'reauth-code-invalid') {
    const left = p.extensions?.remainingAttempts;
    return { text: `코드가 맞지 않습니다${typeof left === 'number' ? `. ${left}번 더 시도할 수 있습니다` : '. 인증 앱의 지금 코드를 넣어 주세요'}`, ended: false };
  }
  if (status === 422) return { text: '이 패스키는 등록할 수 없습니다. 다른 기기나 보안 키로 등록해 주세요', ended: false };
  if (status === 409 && type === 'passkey-not-registered') return { text: '이 역할은 패스키를 등록해야 계정이 활성화됩니다', ended: false };
  if (status === 409 && type === 'passkey-exists') return { text: '이미 등록한 패스키입니다. 다른 기기나 보안 키로 등록해 주세요', ended: false };
  if (status === 409) return { text: '앞 단계를 마치지 않았습니다. 메일의 초대 링크를 다시 열어 처음부터 해 주세요', ended: true };
  if (status === 429) return { text: '다른 요청을 처리하고 있습니다. 잠시 뒤 다시 시도해 주세요', ended: false };
  if (status === 400) return { text: '입력한 값을 다시 확인해 주세요', ended: false };
  if (status === 503) return { text: '지금은 처리할 수 없습니다. 잠시 뒤 다시 시도해 주세요', ended: false };
  return { text: '서버에 닿지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요', ended: false };
}
