// ops-svc → purchase-svc·queue-svc 재승인 판매 중지 표시 풀기 어댑터(F-07-4, ADR-0123 결정 5).
// core-svc가 재승인 커밋 뒤 아직 오픈 전인 회차 ID를 보내면, 기존 내부 RESUME 경로를 purchase → queue 차례로 부른다.
// 아직 오픈 전인 회차라 '숨겨졌는데 살 수 있는' 순간이 없고, 같은 회차를 다시 풀어도 상태는 그대로다(멱등).
// 한 곳이라도 실패하면 던진다. core는 경고만 남기고 정비 일 sale-config-publish가 다시 부른다.
import { createHash } from 'node:crypto';
import type { ExternalHttpClient } from '@peaket/platform';
import type { SaleReopenPort } from '../modules/commands/domain/ports.js';

export const SALE_REOPEN_TIMEOUT_MS = 5_000;
/** purchase-svc 내부 판매 중지 경로는 사유가 1자 이상이어야 한다. 사람 사유가 아니라 재승인 자동 해제임을 남긴다 */
export const SALE_REOPEN_REASON = 'SALE_REAPPROVED';
/** 재개 명령 ID 이름공간(UUIDv5). 같은 공연·회차의 재개는 늘 같은 명령 ID라 purchase 저장소가 두 번째 쓰기를 하지 않는다 */
const REOPEN_NAMESPACE = '6f2f8e0a-9d4b-5c71-8a3e-2b1d4c5e7f90';

/**
 * (공연, 회차)로 정하는 재개 명령 ID(UUIDv5, RFC 9562 §5.5). core가 정비 일로 같은 회차를 다시 보내도
 * purchase-svc `sale_control`의 조건부 upsert가 명령 ID·상태가 같아 행을 바꾸지 않는다(멱등).
 */
export function saleReopenCommandId(productionId: string, eventId: string): string {
  const ns = Buffer.from(REOPEN_NAMESPACE.replaceAll('-', ''), 'hex');
  const h = createHash('sha1').update(ns).update(`${productionId.toLowerCase()}:${eventId.toLowerCase()}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export class HttpSaleReopen implements SaleReopenPort {
  constructor(
    private readonly purchase: Pick<ExternalHttpClient, 'request'>,
    private readonly queue: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async reopen(q: { productionId: string; eventIds: readonly string[] }): Promise<void> {
    const headers = { 'content-type': 'application/json', ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) };
    const path = '/internal/v1/event-sales/{eventId}/suspensions';
    for (const eventId of q.eventIds) {
      // (공연, 회차)로 정하는 명령 ID: 같은 회차를 다시 풀어도 purchase가 같은 명령의 재시도로 보고 바꾸지 않는다
      const commandId = saleReopenCommandId(q.productionId, eventId);
      const purchase = await this.purchase.request({
        method: 'POST',
        path,
        params: { eventId },
        headers,
        body: JSON.stringify({ action: 'RESUME', commandId, reason: SALE_REOPEN_REASON }),
        timeoutCapMs: SALE_REOPEN_TIMEOUT_MS,
      });
      if (!purchase.ok) throw new Error(`purchase-svc sale reopen ${purchase.status}`);
      const revision = await readRevision(purchase);
      const queue = await this.queue.request({
        method: 'POST',
        path,
        params: { eventId },
        headers,
        body: JSON.stringify({ action: 'RESUME', commandId, reason: SALE_REOPEN_REASON, ...(revision !== undefined ? { revision } : {}) }),
        timeoutCapMs: SALE_REOPEN_TIMEOUT_MS,
      });
      if (!queue.ok) throw new Error(`queue-svc sale reopen ${queue.status}`);
      await queue.text().catch(() => '');
    }
  }
}

/** purchase 답의 revision(모르는 모양이면 undefined). 답을 읽지 못해도 재개는 성공이다 */
async function readRevision(res: Response): Promise<number | undefined> {
  try {
    const v: unknown = await res.json();
    if (typeof v !== 'object' || v === null) return undefined;
    const revision = (v as { revision?: unknown }).revision;
    return typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0 ? revision : undefined;
  } catch {
    return undefined;
  }
}
