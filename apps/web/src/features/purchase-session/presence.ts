'use client';
// 구매 세션 화면 프레즌스(서명된 PUT /v1/events/{eventId}/purchase-session, 본문 {visible}).
// 하트비트 주기와 서버 유예는 서로 다른 값이며, 이 모듈은 브라우저 타이머로 세션을 끝내지 않는다.
import { ApiError, FAN_OPERATIONS as OPERATIONS, type ApiClient, type Operation } from '@peaket/api-client';
import { PurchaseKeyError, type PurchaseSigner } from '@peaket/api-client/purchase';
import { startPresenceController, type PresenceDoc, type PresenceHandle, type PresenceSendResult, type PresenceWin } from './controller';

const HEARTBEAT_MS = 20_000;
const PRESENCE_OP = OPERATIONS.putEventPurchaseSessionPresence as Operation;

export interface PurchasePresenceOptions {
  eventId: string;
  client: Pick<ApiClient, 'send'>;
  session: PurchaseSigner;
  refreshToken?: () => Promise<'ok' | 'rejected' | 'unavailable'>;
  onEnded?: () => void;
  /** 답에 든 세션 끝 시각(보정한 서버 시각 ms). 답마다 부른다 */
  onSessionExpires?: (atMs: number) => void;
  onError?: (result: PresenceSendResult) => void;
  /** 시험용 바꾸기 */
  doc?: PresenceDoc;
  win?: PresenceWin;
  heartbeatMs?: number;
}

function errorResult(e: unknown): PresenceSendResult {
  if (e instanceof PurchaseKeyError) return e.reason === 'storage' ? 'error' : 'ended';
  if (e instanceof ApiError) {
    if (e.status === 401) return !e.type || e.type === 'about:blank' || e.type.startsWith('http-') ? 'refresh' : 'ended';
    if (e.status === 403) return 'ended';
  }
  return 'error';
}

/** 구매 세션이 끝나는 시각(ms)을 한 번 묻는다. 세션이 끝났거나 답이 없으면 null이다(저장된 시한이 다 된 채 화면을 다시 열 때, ADR-0546) */
export async function readSessionEnd(o: Pick<PurchasePresenceOptions, 'eventId' | 'client' | 'session'>): Promise<number | null> {
  try {
    const res = await o.client.send<{ sessionExpiresAt?: string } | undefined>(PRESENCE_OP, { params: { eventId: o.eventId }, body: { visible: true }, purchase: o.session });
    const at = Date.parse(res?.data?.sessionExpiresAt ?? '');
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}

export function startPurchasePresence(o: PurchasePresenceOptions): PresenceHandle {
  const doc: PresenceDoc = o.doc ?? (document as unknown as PresenceDoc);
  const win: PresenceWin = o.win ?? (window as unknown as PresenceWin);
  const send = async (visible: boolean, keepalive: boolean): Promise<PresenceSendResult> => {
    try {
      const res = await o.client.send<{ sessionExpiresAt?: string } | undefined>(PRESENCE_OP, {
        params: { eventId: o.eventId },
        body: { visible },
        purchase: o.session,
        ...(keepalive ? { keepalive: true } : {}),
      });
      const at = Date.parse(res?.data?.sessionExpiresAt ?? '');
      if (Number.isFinite(at)) o.onSessionExpires?.(at);
      return 'ok';
    } catch (e) {
      return errorResult(e);
    }
  };
  return startPresenceController({
    doc,
    win,
    heartbeatMs: o.heartbeatMs ?? HEARTBEAT_MS,
    send,
    ...(o.refreshToken ? { refreshToken: o.refreshToken } : {}),
    ...(o.onEnded ? { onEnded: o.onEnded } : {}),
    ...(o.onError ? { onError: o.onError } : {}),
  });
}
