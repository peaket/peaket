// 내 계정(/me)의 비밀번호·인증 앱·복구 코드·로그인한 기기의 조회, 요청, 화면 글(openapi /v1/ops/auth/security-settings·sessions·totp-*·recovery-codes·password-changes, SCR-028, ADR-0602).
// 설정 키와 복구 코드는 부른 부품에 돌려주기만 한다. 서버 값 캐시·저장소·주소에 넣지 않는다(ASVS 14.3.3). 그래서 useMutation도 쓰지 않는다(결과가 캐시에 남는다).
import type { PartnerDeviceSession } from '@peaket/api-client/model';
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { failureOf, readOps } from '@/shared/api/ops-read';
import { refreshOpsToken } from '@/shared/api/refresh';
import { passwordIssue, passwordRejectionText } from './invite';
import { type TotpEnrollment, totpEnrollmentOf } from './totp-setup';

const SETTINGS = '/v1/ops/auth/security-settings';
const DEVICES = '/v1/ops/auth/sessions';
const withToken = (reauthToken: string) => ({ headers: { 'X-Reauth-Token': reauthToken } });

export const securitySettingsQuery = queryOptions({
  queryKey: apiKey(SETTINGS),
  queryFn: ({ signal }) => readOps((ops) => ops.getOpsAuthSecuritySettings({ signal })),
  ...FRESHNESS.account,
});

export const signedInDevicesQuery = queryOptions({
  queryKey: apiKey(DEVICES),
  queryFn: ({ signal }) => readOps((ops) => ops.getOpsAuthSessions({ signal })),
  select: ({ items }) => items.map(deviceViewOf),
  ...FRESHNESS.account,
});

export async function securityChanged(client: QueryClient): Promise<void> {
  await Promise.all([client.invalidateQueries({ queryKey: apiKey(SETTINGS) }), client.invalidateQueries({ queryKey: apiKey(DEVICES) })]);
}

export interface DeviceView {
  sessionId: string;
  name: string;
  lastActiveText: string;
  isCurrent: boolean;
  /** 지금 이 기기에서 지금 로그인 말고 더 열린 로그인 */
  otherLogins: number;
}

const KST = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** 12/26 14:05 KST */
function kstText(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '알 수 없음';
  const part = Object.fromEntries(KST.formatToParts(at).map((p) => [p.type, p.value]));
  return `${part.month}/${part.day} ${part.hour}:${part.minute} KST`;
}

function deviceViewOf({ sessionId, deviceName, lastActiveAt, current, otherSessions }: PartnerDeviceSession): DeviceView {
  return { sessionId, name: deviceName?.trim() || '알 수 없는 기기', lastActiveText: kstText(lastActiveAt), isCurrent: current, otherLogins: current ? otherSessions : 0 };
}

/** 인증 앱 다시 등록을 시작한다. 확인할 때까지 지금 인증 앱이 그대로 쓰인다 */
export async function beginTotp(reauthToken: string): Promise<TotpEnrollment> {
  return totpEnrollmentOf((await readOps((ops) => ops.createOpsAuthTotpEnrollment(withToken(reauthToken)))).otpauthUri);
}

/** 새 인증 앱의 코드로 등록을 마치고 새 복구 코드를 받는다 */
export async function confirmTotp(code: string): Promise<string[]> {
  return (await readOps((ops) => ops.createOpsAuthTotpConfirmation({ code }))).recoveryCodes;
}

export async function recreateRecoveryCodes(reauthToken: string): Promise<string[]> {
  return (await readOps((ops) => ops.createOpsAuthRecoveryCodes(withToken(reauthToken)))).recoveryCodes;
}

/** 이미 끝난 로그인이면(404) 끊은 것으로 본다 */
export async function endDevice(sessionId: string, reauthToken: string): Promise<void> {
  try {
    await readOps((ops) => ops.deleteOpsAuthSession(sessionId, withToken(reauthToken)));
  } catch (e) {
    if (failureOf(e).status !== 404) throw e;
  }
}

export interface PasswordEntry {
  current: string;
  next: string;
  again: string;
}
export interface PasswordFailure {
  field: keyof PasswordEntry | 'form';
  text: string;
}

/** 보내기 전에 화면이 아는 잘못 */
export function passwordEntryIssue({ current, next, again }: PasswordEntry): PasswordFailure | null {
  if (current === '') return { field: 'current', text: '지금 비밀번호를 넣어 주세요' };
  const issue = passwordIssue(next, again);
  if (issue === null) return null;
  return { field: passwordIssue(next, next) === null ? 'again' : 'next', text: issue };
}

/** 지금 비밀번호가 틀리면 422이므로 401은 접근 토큰이 끝난 것이다. 한 번 갱신해 다시 보낸다(ADR-0519 결정 3과 같다) */
export async function changePassword({ current, next }: PasswordEntry): Promise<void> {
  const send = () => readOps((ops) => ops.createOpsAuthPasswordChange({ currentPassword: current, newPassword: next }));
  try {
    await send();
  } catch (e) {
    if (failureOf(e).status !== 401) throw e;
    const refreshed = await refreshOpsToken();
    if (refreshed === 'unauthorized') throw e;
    if (refreshed === 'failed') throw Object.assign(new Error('관제 토큰 갱신이 일시 장애로 끝났다'), { status: 503, type: 'refresh-unavailable' });
    await send();
  }
}

const nameOf = (type: string | undefined) => type?.split('/').pop() ?? '';
const extensionsOf = (e: unknown) => ((typeof e === 'object' && e !== null ? (e as { extensions?: unknown }).extensions : undefined) ?? {}) as { reason?: unknown; remainingAttempts?: unknown; lock?: unknown };

const RETRY = '지금은 처리할 수 없습니다. 잠시 뒤 다시 시도해 주세요';
const SESSION_ENDED = '로그인이 만료되었습니다. 다시 로그인해 주세요';

export function passwordFailureOf(e: unknown): PasswordFailure {
  const { status, type } = failureOf(e);
  const { reason, lock } = extensionsOf(e);
  if (status === 0) return { field: 'form', text: '서버에 닿지 못해 바뀌었는지 알 수 없습니다. 새 비밀번호로 먼저 로그인해 보고, 되지 않으면 다시 바꿔 주세요' };
  if (status === 401) return { field: 'form', text: SESSION_ENDED };
  if (status === 422 && nameOf(type) === 'current-password-invalid') return { field: 'current', text: '지금 비밀번호가 맞지 않습니다' };
  if (status === 422 && reason === 'SAME_AS_CURRENT') return { field: 'next', text: '지금 비밀번호와 다른 비밀번호를 정해 주세요' };
  if (status === 422) return { field: 'next', text: passwordRejectionText(reason) };
  if (status === 423) {
    return { field: 'form', text: lock === 'PROTECT' ? '보안을 위해 계정을 잠갔습니다. 운영자에게 재초대를 요청하세요' : '비밀번호를 여러 번 틀려 계정이 잠겼습니다. 업무 이메일로 보낸 링크에서 풀어 주세요' };
  }
  if (status === 429) return { field: 'form', text: '이 계정의 다른 요청을 처리하고 있습니다. 잠시 뒤 다시 시도해 주세요' };
  return { field: 'form', text: RETRY };
}

/** 확인 코드가 거절된 까닭. isOver면 받은 설정 키를 더 쓸 수 없다 */
export function confirmFailureOf(e: unknown): { text: string; isOver: boolean } {
  const { status, type } = failureOf(e);
  if (status === 0) return { text: '서버에 닿지 못해 등록이 끝났는지 알 수 없습니다. 새 코드를 한 번 더 넣어 주세요', isOver: false };
  if (status === 401) return { text: SESSION_ENDED, isOver: true };
  if (status === 410) return { text: '코드를 여러 번 틀렸거나 등록이 이미 끝났습니다. 새 인증 앱의 코드로 복구 코드를 다시 만들 수 있으면 등록된 것입니다. 되지 않으면 다시 등록해 주세요', isOver: true };
  if (status === 422 && nameOf(type) === 'reauth-code-invalid') {
    const left = extensionsOf(e).remainingAttempts;
    return { text: typeof left === 'number' ? `코드가 맞지 않습니다. ${left}번 더 시도할 수 있습니다` : '코드가 맞지 않습니다. 인증 앱의 지금 코드를 넣어 주세요', isOver: false };
  }
  return { text: RETRY, isOver: false };
}

/** 재인증한 뒤의 요청이 실패한 까닭. 응답을 받지 못했으면 job마다 서버에서 이미 된 일이 다르다 */
export function securityFailureText(e: unknown, job: 'totp' | 'recovery' | 'device'): string {
  const { status, type } = failureOf(e);
  if (status === 0) {
    return job === 'recovery' ? '서버에 닿지 못해 새 복구 코드를 받지 못했습니다. 옛 코드는 이미 쓸 수 없을지 모르니 다시 만들어 주세요' : '서버에 닿지 못했습니다. 다시 시도해 주세요';
  }
  if (status === 401) return SESSION_ENDED;
  if (status === 403) return '다시 인증한 확인을 쓸 수 없습니다. 처음부터 다시 해 주세요';
  if (status === 409 && nameOf(type) === 'totp-not-registered') return '등록된 인증 앱이 없습니다. 인증 앱을 먼저 등록해 주세요';
  return RETRY;
}
