// 내 계정(/me) 패스키 줄의 조회·등록·지우기와 화면 글(openapi /v1/ops/auth/passkeys·/passkey-registrations, SCR-028, POL-020, 소유자 결정 D25-30).
// 재인증 토큰은 X-Reauth-Token 머리로만 보낸다. 서버는 맞든 틀리든 한 번만 받으므로 다시 하려면 재인증부터다.
import type { AdminPasskey } from '@peaket/api-client/model';
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { createPasskey, type CreationOptionsJson } from '@/features/admin-reauth/passkey-registration';
import { failureOf, readOps } from '@/shared/api/ops-read';

const PASSKEYS = '/v1/ops/auth/passkeys';
const withToken = (reauthToken: string) => ({ headers: { 'X-Reauth-Token': reauthToken } });

export const passkeysQuery = queryOptions({
  queryKey: apiKey(PASSKEYS),
  queryFn: ({ signal }) => readOps((ops) => ops.getOpsAuthPasskeys({ signal })),
  select: ({ items }) => (items ?? []).flatMap(passkeyViewOf),
  ...FRESHNESS.account,
});

/** 등록하거나 지웠거나, 목록이 낡은 것을 서버가 알려 줬다. 계정·세션 화면도 패스키 수를 보인다 */
export async function passkeysChanged(client: QueryClient): Promise<void> {
  await Promise.all([client.invalidateQueries({ queryKey: apiKey(PASSKEYS) }), client.invalidateQueries({ queryKey: apiKey('/v1/ops/admin-accounts') })]);
}

/** 등록 시작 → 브라우저의 패스키 창 → 등록 마치기. name이 null이면 서버가 이름을 붙인다 */
export async function registerPasskey(reauthToken: string, name: string | null): Promise<void> {
  const { registrationId, publicKey } = await readOps((ops) => ops.createOpsAuthPasskeyRegistration(withToken(reauthToken)));
  const credential = await createPasskey(publicKey as unknown as CreationOptionsJson);
  await readOps((ops) => ops.createOpsAuthPasskey({ registrationId, credential, ...(name === null ? {} : { name }) } as Parameters<typeof ops.createOpsAuthPasskey>[0]));
}

/** 다른 창에서 먼저 지웠으면(404) 지운 것으로 본다 */
export async function deletePasskey(passkeyId: string, reauthToken: string): Promise<void> {
  try {
    await readOps((ops) => ops.deleteOpsAuthPasskey(passkeyId, withToken(reauthToken)));
  } catch (e) {
    if (failureOf(e).status !== 404) throw e;
  }
}

export interface PasskeyView {
  id: string;
  name: string;
  registeredText: string;
  lastUsedText: string;
}

const KST_DAY = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short' });

/** 10/2(금) */
function dayText(iso: string): string {
  const part = Object.fromEntries(KST_DAY.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${part.month}/${part.day}(${part.weekday})`;
}

function passkeyViewOf({ passkeyId, name, createdAt, lastUsedAt }: AdminPasskey): PasskeyView[] {
  if (!passkeyId) return [];
  return [
    {
      id: passkeyId,
      name: name?.trim() || '패스키',
      registeredText: createdAt ? `${dayText(createdAt)} 등록` : '등록일 알 수 없음',
      lastUsedText: lastUsedAt ? `마지막 사용 ${dayText(lastUsedAt)}` : '사용한 적 없음',
    },
  ];
}

/** 패스키가 하나는 있어야 하는 관제 역할(POL-020). 막는 것은 서버(409 last-passkey)이고 여기서는 까닭을 미리 보인다 */
export const needsPasskey = (role: string): boolean => role === 'operator' || role === 'commander' || role === 'cs_lead';

export const LAST_PASSKEY_TEXT = '위험 명령이나 승인을 하는 역할은 패스키가 하나 이상 있어야 합니다. 다른 패스키를 먼저 등록하세요';
export const UNSUPPORTED_TEXT = '이 브라우저나 기기는 패스키를 지원하지 않습니다. 화면 잠금(지문·얼굴·PIN)을 켜거나 다른 기기에서 등록해 주세요';

const NAME_MAX = 30;

/** 적은 이름을 다듬는다. 비우면 null(서버가 이름을 붙인다), 길면 까닭 */
export function passkeyNameOf(input: string): { name: string | null } | { issue: string } {
  const name = input.trim();
  if ([...name].length > NAME_MAX) return { issue: '패스키 이름은 30자까지 쓸 수 있습니다' };
  return { name: name === '' ? null : name };
}

/** 브라우저의 패스키 창이 던진 오류 이름 */
const WINDOW_TEXT: Readonly<Record<string, string>> = {
  NotAllowedError: '패스키 등록을 마치지 못했습니다. 창을 닫았거나 시간이 지났습니다. 다시 인증한 뒤 등록해 주세요',
  AbortError: '패스키 등록을 마치지 못했습니다. 창을 닫았거나 시간이 지났습니다. 다시 인증한 뒤 등록해 주세요',
  InvalidStateError: '이 기기의 패스키는 이미 등록되어 있습니다. 다른 기기나 보안 키로 등록해 주세요',
  NotSupportedError: UNSUPPORTED_TEXT,
  ConstraintError: UNSUPPORTED_TEXT,
  SecurityError: '이 주소에서는 패스키를 만들 수 없습니다. 관제 콘솔의 정식 주소로 열어 주세요',
};

const SERVER_TEXT: Readonly<Record<string, string>> = {
  'passkey-exists': '이미 등록한 패스키입니다. 다른 기기나 보안 키로 등록해 주세요',
  'passkey-limit': '패스키는 10개까지 등록할 수 있습니다. 쓰지 않는 패스키를 지운 뒤 등록해 주세요',
  'passkey-registration-invalid': '패스키 등록 시간이 지났습니다. 다시 인증한 뒤 등록해 주세요',
  'passkey-attestation-invalid': '이 패스키는 등록할 수 없습니다. 다른 기기나 보안 키로 등록해 주세요',
  'last-passkey': LAST_PASSKEY_TEXT,
  'reauth-required': '다시 인증한 확인을 쓸 수 없습니다. 처음부터 다시 해 주세요',
};

/** 등록·지우기가 실패한 까닭. 서버 title·detail은 보이지 않는다(frontend §4.1) */
export function passkeyFailureText(e: unknown): string {
  if (e instanceof Error && e.message === 'passkey-unsupported') return UNSUPPORTED_TEXT;
  const { status, type } = failureOf(e);
  if (status === 0) {
    const name = e instanceof Error ? e.name : '';
    return WINDOW_TEXT[name] ?? '서버에 닿지 못했습니다. 목록을 확인한 뒤 다시 시도해 주세요';
  }
  const known = SERVER_TEXT[type?.split('/').pop() ?? ''];
  if (known) return known;
  if (status === 401) return '로그인이 만료되었습니다. 다시 로그인해 주세요';
  return '지금은 처리할 수 없습니다. 잠시 뒤 다시 시도해 주세요';
}
