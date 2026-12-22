// SCR-020 ④ 파트너 초대 수락의 실제 호출과 실패 갈래.
// 정본: openapi /v1/partner/auth/invitation-*(일곱), docs/features/identity.md §6 '관리 계정 초대 수락의 첫 구현', d5 §6.1 ④, POL-020.
// - 순서는 비밀번호 → 인증 앱 → 패스키 → 복구 코드 보관이고, 다음 단계는 서버의 next를 따른다. 마쳐도 세션은 생기지 않는다.
// - 단계 토큰(acceptanceStep)이 뒤 단계의 자격이다. 초대 토큰·단계 토큰·설정 키·복구 코드는 화면 메모리에만 둔다.
// - 처음부터 다시 시작하면 서버가 앞서 넣은 비밀번호·인증 앱·패스키·복구 코드를 지운다. 활성화하기 전까지는 같은 링크로 다시 시작할 수 있다.
// 실패는 계약에 있는 이름만 읽고, 서버의 title·detail 원문은 보이지 않는다(docs/frontend.md §4.1).
import type {
  AdminInvitationAcceptance,
  AdminInvitationProgress,
  AdminInvitationTotpConfirmed,
  AdminInvitationTotpEnrollment,
  AdminPasskeyRegistration,
  WebAuthnAttestation,
} from '@peaket/api-client/model';
import type { QrMatrix } from '@peaket/ds/RotatingQR';
import { PasskeyCreateError, type PasskeyFailureReason } from '@/shared/api/passkey-registration';
import { isProblem } from '@/shared/api/problem';
import { totpSecretOf } from '@/shared/lib/otpauth';
import { PASSWORD_REJECT_MESSAGES } from './messages';

export type InviteStage = 'PASSWORD' | 'TOTP' | 'PASSKEY' | 'COMPLETE';

/** 단계 막대의 이름(d5 §6.1 ④, 보드 SCR-020). 차례가 곧 번호다 */
export const INVITE_STEPS: readonly { stage: InviteStage; label: string }[] = [
  { stage: 'PASSWORD', label: '비밀번호 만들기' },
  { stage: 'TOTP', label: '인증 앱 등록' },
  { stage: 'PASSKEY', label: '패스키 등록' },
  { stage: 'COMPLETE', label: '복구 코드 보관' },
];

export function inviteStepNumber(stage: InviteStage): number {
  return INVITE_STEPS.findIndex((s) => s.stage === stage) + 1;
}

function stageOf(next: unknown): InviteStage | null {
  return INVITE_STEPS.find((s) => s.stage === next)?.stage ?? null;
}

/** 초대받은 사람에게 보일 값과 뒤 단계의 자격 */
export interface Invitee {
  acceptanceStep: string;
  emailMasked: string;
  roleLabel: string;
  promoterName: string | null;
  /** 참이면 패스키 단계를 건너뛸 수 없다(서버가 역할로 정한다) */
  passkeyRequired: boolean;
}

const ROLE_LABEL: Readonly<Record<string, string>> = { partner_admin: '파트너 관리자', partner_member: '파트너 실무자' };

/* ---------- 실패 갈래 ---------- */

export type PasswordRejection = 'COMMON' | 'BREACHED' | 'CONTEXT' | 'TOO_SHORT' | 'TOO_LONG';

export type InviteFailure =
  /** 초대 링크 자체를 더 쓸 수 없다(만료·이미 씀·새 초대로 바뀜·지운 계정. 서버는 까닭을 가르지 않는다) */
  | { kind: 'link-dead' }
  /** 이번 진행만 끝났다. 같은 링크로 처음부터 다시 할 수 있다 */
  | { kind: 'restart'; reason: 'step-ended' | 'code-attempts' | 'out-of-order' }
  /** 활성화 답을 받지 못한 뒤 단계가 사라졌다. 이미 활성화됐을 수 있다 */
  | { kind: 'maybe-active' }
  | { kind: 'password'; reason: PasswordRejection | null }
  | { kind: 'code'; remainingAttempts: number | null }
  /** 패스키가 필수인 역할인데 서버에 등록한 패스키가 없다 */
  | { kind: 'passkey-required' }
  | { kind: 'passkey'; reason: PasskeyFailureReason | 'timed-out' | 'rejected' | 'exists' | 'limit' }
  | { kind: 'busy' }
  | { kind: 'unavailable' }
  | { kind: 'network' }
  | { kind: 'invalid' }
  | { kind: 'unknown' };

function numberOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

const REJECTIONS: readonly string[] = ['COMMON', 'BREACHED', 'CONTEXT', 'TOO_SHORT', 'TOO_LONG'] satisfies PasswordRejection[];

/** 오류 이름(ApiError.type은 끝 조각이지만 전체 주소로 와도 같은 이름으로 읽는다) */
function nameOf(type: string | undefined): string {
  return type?.split('/').filter(Boolean).pop() ?? '';
}

/** API·패스키 창 오류 → 화면 갈래 */
export function inviteFailureOf(e: unknown): InviteFailure {
  if (e instanceof PasskeyCreateError) return { kind: 'passkey', reason: e.reason };
  if (!isProblem(e)) {
    if (e instanceof TypeError) return { kind: 'network' };
    // api-client가 시간 한도를 넘겨 끊으면 TimeoutError가 올라온다. 서버가 끝냈는지는 모른다
    return (e as { name?: unknown } | null)?.name === 'TimeoutError' ? { kind: 'unavailable' } : { kind: 'unknown' };
  }
  const name = nameOf(e.type);
  const ext = e.extensions ?? {};
  switch (e.status) {
    case 400:
      return { kind: 'invalid' };
    case 409:
      if (name === 'passkey-not-registered') return { kind: 'passkey-required' };
      if (name === 'passkey-exists') return { kind: 'passkey', reason: 'exists' };
      if (name === 'passkey-limit') return { kind: 'passkey', reason: 'limit' };
      return { kind: 'restart', reason: 'out-of-order' };
    case 410:
      if (name === 'invitation-invalid') return { kind: 'link-dead' };
      if (name === 'passkey-registration-invalid') return { kind: 'passkey', reason: 'timed-out' };
      return { kind: 'restart', reason: 'step-ended' };
    case 422: {
      if (name === 'password-rejected') return { kind: 'password', reason: REJECTIONS.includes(String(ext.reason)) ? (ext.reason as PasswordRejection) : null };
      if (name === 'passkey-attestation-invalid') return { kind: 'passkey', reason: 'rejected' };
      if (name !== 'reauth-code-invalid') return { kind: 'unknown' };
      const remainingAttempts = numberOrNull(ext.remainingAttempts);
      // 남은 횟수가 0이면 서버가 이번 진행의 자격을 이미 끊었다. 코드를 더 받지 않는다
      return remainingAttempts !== null && remainingAttempts <= 0 ? { kind: 'restart', reason: 'code-attempts' } : { kind: 'code', remainingAttempts };
    }
    case 429:
      return { kind: 'busy' };
    default:
      return e.status >= 500 ? { kind: 'unavailable' } : { kind: 'unknown' };
  }
}

const PASSWORD_TEXT: Readonly<Record<PasswordRejection, string>> = {
  COMMON: PASSWORD_REJECT_MESSAGES['비밀번호 거절 · 흔한 비밀번호']!,
  BREACHED: PASSWORD_REJECT_MESSAGES['비밀번호 거절 · 유출']!,
  CONTEXT: PASSWORD_REJECT_MESSAGES['비밀번호 거절 · 금칙어']!,
  TOO_SHORT: PASSWORD_REJECT_MESSAGES['비밀번호 거절 · 길이']!,
  TOO_LONG: '비밀번호가 너무 깁니다. 256자까지 쓸 수 있습니다',
};

const PASSKEY_TEXT: Readonly<Record<Extract<InviteFailure, { kind: 'passkey' }>['reason'], string>> = {
  cancelled: '패스키 등록을 마치지 못했습니다. 창을 닫았다면 다시 눌러 주세요',
  registered: '이 기기의 패스키는 이미 등록했습니다',
  unsupported: '이 브라우저나 기기에서는 패스키를 만들 수 없습니다. 화면 잠금(지문·얼굴·PIN)을 켜거나 다른 기기에서 초대 링크를 다시 열어 주세요',
  'wrong-address': '이 주소에서는 패스키를 만들 수 없습니다. 이메일의 초대 링크로 다시 열어 주세요',
  'timed-out': '패스키 등록 시간이 지났습니다. 다시 눌러 주세요',
  rejected: '이 패스키는 등록할 수 없습니다. 다른 기기나 보안 키로 등록해 주세요',
  exists: '이미 다른 계정에 등록한 패스키입니다. 다른 기기나 보안 키로 등록해 주세요',
  limit: '패스키는 10개까지 등록할 수 있습니다',
};

/** 그 단계 안에서 보일 오류 한 줄. 끝 화면으로 가는 갈래는 inviteEndOf가 맡는다 */
export function inviteFailureText(f: InviteFailure, stage: InviteStage | null = null): string {
  switch (f.kind) {
    case 'password':
      return f.reason === null ? '쓸 수 없는 비밀번호입니다' : PASSWORD_TEXT[f.reason];
    case 'code':
      return f.remainingAttempts === null ? '코드가 맞지 않습니다. 인증 앱에 지금 보이는 코드를 넣어 주세요' : `코드가 맞지 않습니다. ${f.remainingAttempts}번 더 시도할 수 있습니다`;
    case 'passkey-required':
      return '패스키를 등록해야 계정을 활성화할 수 있습니다';
    case 'passkey':
      return PASSKEY_TEXT[f.reason];
    case 'busy':
      return '다른 요청을 처리하고 있습니다. 잠시 뒤 다시 시도해 주세요';
    case 'unavailable':
      // 유출 목록에 닿지 못하면 비밀번호를 저장하지 않는다(d5 §6.1 '비밀번호 거절' 행의 503 문구)
      return stage === 'PASSWORD' ? '지금은 비밀번호를 확인할 수 없습니다. 잠시 뒤 다시 시도해 주세요' : '서버가 응답하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
    case 'network':
      return '서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
    case 'invalid':
      return '입력한 내용을 확인해 주세요';
    case 'link-dead':
    case 'restart':
    case 'maybe-active':
      return inviteEndOf(f)!.title;
    case 'unknown':
      return '요청을 마치지 못했습니다. 잠시 뒤 다시 시도해 주세요';
  }
}

/** 더 이어 갈 수 없을 때의 화면 */
export interface InviteEnd {
  title: string;
  body: string;
  /** 같은 링크로 처음부터 다시 할 수 있다 */
  canRestart: boolean;
}

const RESTART_BODY: Readonly<Record<Extract<InviteFailure, { kind: 'restart' }>['reason'], string>> = {
  'step-ended': '시작한 지 30분이 지났거나 다른 창에서 초대를 다시 열었습니다. 비밀번호부터 새로 정합니다.',
  'code-attempts': '인증 앱 코드를 여러 번 틀렸습니다. 비밀번호부터 새로 정하고 인증 앱도 다시 등록합니다.',
  'out-of-order': '앞 단계의 결과를 확인하지 못했습니다. 비밀번호부터 새로 정합니다.',
};

/** 주소에 쓸 수 있는 초대 링크가 없을 때(새로 고침 포함) */
export const NO_LINK_END: InviteEnd = {
  title: '초대 링크를 다시 열어 주세요',
  body: '화면을 새로 고쳤거나 링크의 일부가 빠졌습니다. 업무용 이메일로 받은 초대 링크를 그대로 열면 처음부터 다시 할 수 있습니다.',
  canRestart: false,
};

export function inviteEndOf(f: InviteFailure): InviteEnd | null {
  switch (f.kind) {
    case 'link-dead':
      return { title: '초대가 만료되었습니다. 운영자에게 다시 요청하세요', body: '초대 링크는 24시간 동안 한 번 쓸 수 있습니다. 이미 계정을 만들었으면 로그인해 주세요.', canRestart: false };
    case 'restart':
      return { title: '처음부터 다시 진행해 주세요', body: RESTART_BODY[f.reason], canRestart: true };
    case 'maybe-active':
      return { title: '계정이 이미 활성화되었을 수 있습니다', body: '활성화 결과를 받지 못했습니다. 먼저 로그인해 보고, 로그인되지 않으면 처음부터 다시 진행해 주세요.', canRestart: true };
    default:
      return null;
  }
}

/* ---------- 보내기 전 검사 ---------- */

const PASSWORD_MIN = 15;
const PASSWORD_MAX = 256;

/** 서버와 같게 NFC로 맞춘 글자 수로 센다. 흔한 비밀번호·유출 대조는 서버만 한다 */
export function passwordIssue(password: string, again: string): string | null {
  const length = [...password.normalize('NFC')].length;
  if (length < PASSWORD_MIN) return PASSWORD_TEXT.TOO_SHORT;
  if (length > PASSWORD_MAX || password.length > PASSWORD_MAX) return PASSWORD_TEXT.TOO_LONG;
  return password === again ? null : '두 비밀번호가 서로 다릅니다';
}

/** 인증 앱 코드 6자리. '123 456'처럼 띄어 붙여 넣은 것도 받는다. 꼴이 틀리면 null */
export function setupCodeOf(input: string): string | null {
  const code = input.replace(/\s/g, '');
  return /^\d{6}$/.test(code) ? code : null;
}

/* ---------- 단계마다의 호출 ---------- */

/** 화면이 API를 부르는 통로. 시험은 이 함수들을 바꿔 끼운다 */
export interface InviteTransport {
  start(invitationToken: string): Promise<AdminInvitationAcceptance>;
  setPassword(acceptanceStep: string, password: string): Promise<AdminInvitationProgress>;
  beginTotp(acceptanceStep: string): Promise<AdminInvitationTotpEnrollment>;
  confirmTotp(acceptanceStep: string, code: string): Promise<AdminInvitationTotpConfirmed>;
  beginPasskey(acceptanceStep: string): Promise<AdminPasskeyRegistration>;
  finishPasskey(acceptanceStep: string, registrationId: string, credential: WebAuthnAttestation): Promise<unknown>;
  complete(acceptanceStep: string): Promise<void>;
}

export interface InviteFailed {
  kind: 'failed';
  failure: InviteFailure;
}

const failed = (failure: InviteFailure): InviteFailed => ({ kind: 'failed', failure });

/** 실패를 값으로 바꾼다. 부르는 화면은 던져진 오류를 따로 다루지 않는다 */
async function attempt<T>(work: () => Promise<T | InviteFailed>): Promise<T | InviteFailed> {
  try {
    return await work();
  } catch (e) {
    return failed(inviteFailureOf(e));
  }
}

export interface InviteNext {
  kind: 'next';
  stage: InviteStage;
}

function nextOf(next: unknown): InviteNext | InviteFailed {
  const stage = stageOf(next);
  return stage ? { kind: 'next', stage } : failed({ kind: 'unknown' });
}

export type InviteStarted = { kind: 'started'; invitee: Invitee; stage: InviteStage };

export function startInvite(transport: InviteTransport, invitationToken: string): Promise<InviteStarted | InviteFailed> {
  return attempt(async () => {
    const r = await transport.start(invitationToken);
    const stage = stageOf(r.next);
    if (!stage || !r.acceptanceStep) return failed({ kind: 'unknown' });
    return {
      kind: 'started',
      stage,
      invitee: {
        acceptanceStep: r.acceptanceStep,
        emailMasked: r.emailMasked,
        roleLabel: ROLE_LABEL[r.role] ?? '',
        promoterName: r.promoterName ?? null,
        // 값이 빠지면 필수로 본다. 건너뛰게 두면 마지막 단계에서야 거절된다
        passkeyRequired: r.passkeyRequired !== false,
      },
    };
  });
}

export function submitInvitePassword(transport: InviteTransport, acceptanceStep: string, password: string): Promise<InviteNext | InviteFailed> {
  return attempt(async () => nextOf((await transport.setPassword(acceptanceStep, password)).next));
}

/** 인증 앱에 넣을 값. QR을 그리지 못하면 qr이 null이고 설정 키만 보인다 */
export type TotpSetup = { kind: 'setup'; setupKey: string; qr: QrMatrix | null };

/** 부를 때마다 서버가 새 설정 키로 바꾸고 옛것은 무효로 한다. 그래서 단계에 들어올 때 한 번만 부른다 */
export function beginInviteTotp(
  transport: InviteTransport,
  acceptanceStep: string,
  drawQr: (otpauthUri: string) => Promise<QrMatrix | null>,
): Promise<TotpSetup | InviteFailed> {
  return attempt(async () => {
    const { otpauthUri } = await transport.beginTotp(acceptanceStep);
    const setupKey = totpSecretOf(otpauthUri);
    if (setupKey === '') return failed({ kind: 'unknown' });
    return { kind: 'setup', setupKey, qr: await drawQr(otpauthUri) };
  });
}

/** 복구 코드는 이 답에서 한 번만 온다. 화면이 메모리에 두었다가 패스키 단계 뒤에 보인다 */
export type TotpConfirmed = { kind: 'confirmed'; stage: InviteStage; recoveryCodes: string[] };

export function confirmInviteTotp(transport: InviteTransport, acceptanceStep: string, code: string): Promise<TotpConfirmed | InviteFailed> {
  return attempt(async () => {
    const r = await transport.confirmTotp(acceptanceStep, code);
    const stage = stageOf(r.next);
    // 코드는 맞았는데 복구 코드를 받지 못했으면 서버가 다시 주지 않는다. 처음부터 새로 받는다
    if (!stage || !Array.isArray(r.recoveryCodes) || r.recoveryCodes.length === 0) return failed({ kind: 'restart', reason: 'out-of-order' });
    return { kind: 'confirmed', stage, recoveryCodes: r.recoveryCodes };
  });
}

export function registerInvitePasskey(
  transport: InviteTransport,
  acceptanceStep: string,
  createPasskey: (options: AdminPasskeyRegistration['publicKey']) => Promise<WebAuthnAttestation>,
): Promise<InviteNext | InviteFailed> {
  return attempt(async () => {
    const registration = await transport.beginPasskey(acceptanceStep);
    let credential: WebAuthnAttestation;
    try {
      credential = await createPasskey(registration.publicKey);
    } catch (e) {
      // 서버는 시작할 때 앞 패스키를 모두 지우므로, '이미 등록한 것'은 이번 진행에서 등록하고 답만 받지 못한 패스키다. 다음으로 간다
      if (e instanceof PasskeyCreateError && e.reason === 'registered') return { kind: 'next', stage: 'COMPLETE' };
      throw e;
    }
    await transport.finishPasskey(acceptanceStep, registration.registrationId, credential);
    return { kind: 'next', stage: 'COMPLETE' };
  });
}

/**
 * 계정 활성화. previousAnswerLost는 앞선 활성화 요청의 답을 받지 못했다는 뜻이다(activationAnswerLost).
 * 그때 단계가 사라졌으면 서버가 이미 활성화하고 단계를 지운 것일 수 있어 '처음부터'라고 단정하지 않는다.
 */
export function completeInvite(transport: InviteTransport, acceptanceStep: string, previousAnswerLost: boolean): Promise<{ kind: 'done' } | InviteFailed> {
  return attempt(async () => {
    await transport.complete(acceptanceStep);
    return { kind: 'done' as const };
  }).then((r) => (r.kind === 'failed' && previousAnswerLost && r.failure.kind === 'restart' && r.failure.reason === 'step-ended' ? failed({ kind: 'maybe-active' }) : r));
}

/** 서버가 활성화를 끝냈는지 알 수 없는 실패인가 */
export function activationAnswerLost(f: InviteFailure): boolean {
  return f.kind === 'network' || f.kind === 'unavailable';
}
