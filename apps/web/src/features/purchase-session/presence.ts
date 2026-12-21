'use client';
// 구매 세션 화면 프레즌스(서명된 PUT /v1/events/{eventId}/purchase-session, 본문 {visible}).
// 하트비트 주기와 서버 유예는 서로 다른 값이며, 이 모듈은 브라우저 타이머로 세션을 끝내지 않는다.
import { ApiError, OPERATIONS, type ApiClient, type Operation } from '@peaket/api-client';
import { PurchaseKeyError, type PurchaseSigner } from '@peaket/api-client/purchase';
import { startPresenceController, type PresenceDoc, type PresenceSendResult, type PresenceWin } from './controller';

const HEARTBEAT_MS = 20_000;
const PRESENCE_OP = OPERATIONS.putEventPurchaseSessionPresence as Operation;

export interface PurchasePresenceOptions {
  eventId: string;
  client: Pick<ApiClient, 'send'>;
  session: PurchaseSigner;
  refreshToken?: () => Promise<'ok' | 'rejected' | 'unavailable'>;
  onEnded?: () => void;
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

export function startPurchasePresence(o: PurchasePresenceOptions): () => void {
  const doc: PresenceDoc = o.doc ?? (document as unknown as PresenceDoc);
  const win: PresenceWin = o.win ?? (window as unknown as PresenceWin);
  const send = async (visible: boolean, keepalive: boolean): Promise<PresenceSendResult> => {
    try {
      await o.client.send(PRESENCE_OP, {
        params: { eventId: o.eventId },
        body: { visible },
        purchase: o.session,
        ...(keepalive ? { keepalive: true } : {}),
      });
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
