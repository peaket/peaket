// 표마다 이 브라우저의 입장 기기 키가 이어졌는지 가르고, 입장 시작 뒤 첫 연결과 부스 재발급을 마치는 규칙(ADR-0685, docs/features/offline-gate.md §2 '표마다 이어진 기기').
// 스캐너는 표에 이어진 키의 QR만 받는다. 이어지지 않은 표에 QR을 그리면 관객은 게이트에서야 거절을 안다.
// 경로 별칭 없이 읽힌다(node 시험이 바로 읽는다).
import { pickupReauthToken } from '../../shared/lib/reauth-return.ts';
import { REAUTH_EXPIRED, REAUTH_UNAVAILABLE, reauthFailureText } from '../../shared/lib/reauth-failure.ts';
import { registerDeviceKey, type RegisterDeviceKeyInput } from './register.ts';
import { takeWalletReauth, writeWalletReauth, type TabStorageLike } from './reauth-return.ts';

/** ready: QR을 그린다 · connect: 다시 로그인하면 이 기기로 연다 · booth: 다른 기기에 이어져 부스로 간다 · standby: 이 기기가 예비 기기다 */
export type TicketQrState = 'ready' | 'connect' | 'booth' | 'standby';

export interface TicketQrFacts {
  /** 서버가 알려 준 그 표에 이어진 키. null은 이어진 기기가 없음, undefined는 그 칸이 없던 때 저장한 목록이다 */
  readonly boundKeyId: string | null | undefined;
  readonly deviceKeyId: string;
  readonly isActiveDevice: boolean;
  readonly entryStarted: boolean;
}

export function ticketQrStateOf({ boundKeyId, deviceKeyId, isActiveDevice, entryStarted }: TicketQrFacts): TicketQrState {
  if (boundKeyId === deviceKeyId) return 'ready';
  // 입장 전에는 서버가 활성 기기를 보유한 표 전부에 잇는다. 목록이 그보다 먼저 온 것일 수 있어 활성인지만 본다
  if (!entryStarted || boundKeyId === undefined) return isActiveDevice ? 'ready' : 'standby';
  return boundKeyId === null ? 'connect' : 'booth';
}

export type TicketConnectResult =
  /** 재인증에서 돌아온 것이 아니거나 다른 표의 것이다 */
  | { kind: 'none' }
  | { kind: 'connected' }
  /** 이미 다른 기기로 이어졌던 표다. 부스로 간다 */
  | { kind: 'booth' }
  /** 책임자가 아직 부스 코드를 찍지 않았다. 같은 요청으로 다시 이어 간다 */
  | { kind: 'booth-waiting'; boothRequestId: string }
  /** 다시 로그인해야 한다 */
  | { kind: 'again'; text: string };

export interface TicketConnectDeps {
  readonly key: { readonly keyId: string; readonly publicKeyJwk: JsonWebKey };
  readonly store: TabStorageLike;
  readonly now: () => number;
  readonly pickup?: () => ReturnType<typeof pickupReauthToken>;
  readonly origin?: string;
  readonly fetch?: RegisterDeviceKeyInput['fetch'];
}

/** 표 화면이 붙을 때 한 번 부른다. 이 표의 재인증에서 돌아왔으면 표시를 지우고 이 기기의 키를 한 번 보낸다 */
export async function finishTicketConnect(ticketId: string, d: TicketConnectDeps): Promise<TicketConnectResult> {
  const taken = takeWalletReauth(d.store, d.now());
  if (taken.kind === 'none') return { kind: 'none' };
  if (taken.kind === 'stale') return taken.ticketId === ticketId ? { kind: 'again', text: '다시 로그인한 지 오래되었습니다. 처음부터 다시 해 주세요' } : { kind: 'none' };
  const { reason, boothRequestId } = taken.marker;
  if (taken.marker.ticketId !== ticketId) return { kind: 'none' };

  const token = await (d.pickup ?? pickupReauthToken)();
  if (token.kind !== 'token') return { kind: 'again', text: `다시 로그인하지 못했습니다: ${reauthFailureText(token.reason)}` };

  const sent = await registerDeviceKey({
    ticketId,
    publicKeyJwk: d.key.publicKeyJwk,
    keyId: d.key.keyId,
    reason: reason === 'BOOTH' ? 'BOOTH' : 'ISSUE',
    reauthToken: token.token,
    ...(boothRequestId === undefined ? {} : { boothRequestId }),
    ...(d.origin === undefined ? {} : { origin: d.origin }),
    ...(d.fetch === undefined ? {} : { fetch: d.fetch }),
  });
  if (sent.kind === 'registered') return { kind: 'connected' };
  if (sent.kind === 'reissue-at-booth') return { kind: 'booth' };
  if (boothRequestId !== undefined && sent.kind === 'rejected' && sent.type === 'booth-not-authorized') {
    writeWalletReauth(d.store, { ticketId, reason: 'BOOTH', boothRequestId, at: d.now() });
    return { kind: 'booth-waiting', boothRequestId };
  }
  if (sent.kind === 'needs-reauth') return { kind: 'again', text: `${REAUTH_EXPIRED}. 다시 로그인해 주세요` };
  if (sent.kind === 'reauth-unavailable') return { kind: 'again', text: REAUTH_UNAVAILABLE };
  if (sent.kind === 'retry') return { kind: 'again', text: '인터넷 연결을 확인한 뒤 다시 로그인해 주세요' };
  return { kind: 'again', text: '이 기기로 열지 못했습니다. 잠시 뒤 다시 해 주세요' };
}
