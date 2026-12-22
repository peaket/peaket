// '내 계정' 패스키 줄의 화면 모델(d5 §6.1 ⑦, SCR-020, POL-020). 계약의 값과 실패를 화면 글로 바꾼다.
import type { AdminPasskey } from '@peaket/api-client/model';
import type { PasskeyFailureReason } from '@/shared/api/passkey-registration';
import { isProblem, problemName } from '@/shared/api/problem';
import { kstDayText } from '@/shared/lib/kst';
import { accountSecurityProblemMessage } from './account-live';

export interface PasskeyView {
  id: string;
  name: string;
  registeredText: string;
  lastUsedText: string;
}

export function passkeyViewsOf(items: readonly AdminPasskey[]): PasskeyView[] {
  return items.flatMap(({ passkeyId, name, createdAt, lastUsedAt }) =>
    passkeyId
      ? [
          {
            id: passkeyId,
            name: name?.trim() || '패스키',
            registeredText: createdAt ? `${kstDayText(createdAt)} 등록` : '등록일 알 수 없음',
            lastUsedText: lastUsedAt ? `마지막 사용 ${kstDayText(lastUsedAt)}` : '사용한 적 없음',
          },
        ]
      : [],
  );
}

export const LAST_PASSKEY_TEXT = '파트너 관리자는 패스키가 하나 이상 있어야 합니다. 다른 패스키를 먼저 등록하세요';

const NAME_MAX = 30;

/** 적은 이름을 다듬는다. 비우면 null(서버가 이름을 붙인다), 길면 까닭 */
export function passkeyNameOf(input: string): { name: string | null } | { issue: string } {
  const name = input.trim();
  if ([...name].length > NAME_MAX) return { issue: '패스키 이름은 30자까지 쓸 수 있습니다' };
  return { name: name === '' ? null : name };
}

export const PASSKEY_UNSUPPORTED_TEXT = '이 브라우저나 기기는 패스키를 지원하지 않습니다. 화면 잠금(지문·얼굴·PIN)을 켜거나 다른 기기에서 등록해 주세요';

const EXISTS_TEXT = '이미 등록된 패스키입니다. 다른 기기나 보안 키로 등록해 주세요';

const WINDOW_TEXT: Readonly<Record<PasskeyFailureReason, string>> = {
  cancelled: '패스키 등록을 마치지 못했습니다. 브라우저 창을 닫았다면 다시 인증한 뒤 등록해 주세요',
  registered: '이 기기의 패스키는 이미 등록되어 있습니다',
  unsupported: PASSKEY_UNSUPPORTED_TEXT,
  'wrong-address': '이 주소에서는 패스키를 만들 수 없습니다. 파트너 콘솔의 정식 주소로 열어 주세요',
};

const SERVER_TEXT: Readonly<Record<string, string>> = {
  'passkey-exists': EXISTS_TEXT,
  'passkey-limit': '패스키는 10개까지 등록할 수 있습니다. 쓰지 않는 패스키를 지운 뒤 등록해 주세요',
  'passkey-registration-invalid': '패스키 등록 시간이 지났습니다. 다시 인증한 뒤 등록해 주세요',
  'passkey-attestation-invalid': '이 패스키는 등록하지 못했습니다. 다른 기기나 보안 키로 등록해 주세요',
  'last-passkey': LAST_PASSKEY_TEXT,
};

/** 등록·지우기가 실패한 까닭 */
export function passkeyFailureText(e: unknown): string {
  if (isProblem(e)) return SERVER_TEXT[problemName(e) ?? ''] ?? accountSecurityProblemMessage(e);
  const reason = windowReasonOf(e);
  if (reason) return WINDOW_TEXT[reason];
  return '서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}

/** PasskeyCreateError인가. 그 모듈은 등록할 때만 늦게 가져오므로 이름으로 가린다 */
function windowReasonOf(e: unknown): PasskeyFailureReason | null {
  const { name, reason } = (e ?? {}) as { name?: unknown; reason?: unknown };
  return name === 'PasskeyCreateError' && typeof reason === 'string' && Object.hasOwn(WINDOW_TEXT, reason) ? (reason as PasskeyFailureReason) : null;
}
