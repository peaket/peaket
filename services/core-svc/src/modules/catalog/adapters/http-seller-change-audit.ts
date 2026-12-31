// core-svc → ops-svc 감사 기록 받기(POST /internal/v1/ops/audit-records, ADR-0341 결정 7)로 판매자 정보 변경 결정을 보낸다(F-07-9-audit).
// 응답 가르기는 payment-svc OpsIntakeHttp(ADR-0370 결정 5)와 같은 뜻이다(guidelines §8.1 'ops-svc 감사 기록 받기(core-svc …)' 행):
// 2xx이고 본문 accepted가 참이면 끝, 202 accepted:false·400·422는 거절(SellerChangeAuditRefused), 연결 실패·시간 초과·그 밖 상태·읽을 수 없는 본문은 일시 실패(Error).
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import { z } from 'zod';
import { SellerChangeAuditRefused, type SellerChangeAuditRefusal, type SellerChangeAuditSink } from '../domain/promoter-ports.js';
import type { ExtraOpenAuditRecord } from '../domain/extra-open.js';
import type { OpenDelayAuditRecord } from '../domain/open-delay.js';
import type { ScaleChangeAuditRecord } from '../domain/scale-change-audit.js';
import type { SellerChangeAuditRecord } from '../domain/seller-change-audit.js';

/** 시간 상한. 값은 정본 guidelines §8.1 같은 행·settlement §12의 2초 [가정](결정 직후 보내기가 운영자 응답을 오래 붙잡지 않게) */
export const SELLER_CHANGE_AUDIT_TIMEOUT_MS = 2_000;
const PATH = '/internal/v1/ops/audit-records';
const Answer = z.object({ accepted: z.boolean() }).passthrough();

const refusalOfStatus = (status: number): SellerChangeAuditRefusal | undefined => (status === 400 ? 'HTTP_400' : status === 422 ? 'HTTP_422' : undefined);

export class HttpSellerChangeAuditSink implements SellerChangeAuditSink {
  readonly #client: Pick<ExternalHttpClient, 'request'>;

  constructor(
    opsBaseUrl: string,
    private readonly internalToken: string,
    o: { fetch?: typeof fetch } = {},
  ) {
    this.#client = createExternalHttpClient({ provider: 'ops-svc', baseUrl: opsBaseUrl, timeoutCapMs: SELLER_CHANGE_AUDIT_TIMEOUT_MS, ...(o.fetch ? { fetch: o.fetch } : {}) });
  }

  async send(record: SellerChangeAuditRecord | ScaleChangeAuditRecord | OpenDelayAuditRecord | ExtraOpenAuditRecord): Promise<void> {
    const res = await this.#client.request({
      method: 'POST',
      path: PATH,
      headers: { 'content-type': 'application/json', 'x-peaket-internal-token': this.internalToken },
      body: JSON.stringify({ eventKey: record.eventKey, recordType: record.recordType, recordId: record.recordId, payload: record.payload, occurredAt: record.occurredAt.toISOString() }),
      timeoutCapMs: SELLER_CHANGE_AUDIT_TIMEOUT_MS,
    });
    const text = await res.text();
    const refusal = refusalOfStatus(res.status);
    if (refusal) throw new SellerChangeAuditRefused(refusal);
    if (!res.ok) throw new Error(`ops-svc 감사 받기 ${res.status}`);
    let accepted: boolean;
    try {
      accepted = Answer.parse(JSON.parse(text)).accepted;
    } catch {
      throw new Error('ops-svc 감사 받기 응답을 읽지 못했다');
    }
    if (!accepted) throw new SellerChangeAuditRefused('NOT_ACCEPTED');
  }
}

/** PEAKET_OPS_HTTP_URL·PEAKET_INTERNAL_TOKEN이 없을 때: 늘 일시 실패다(행은 미전송으로 남고 설정을 고치면 재전송 고리가 보낸다) */
export class UnconfiguredSellerChangeAuditSink implements SellerChangeAuditSink {
  async send(_record: SellerChangeAuditRecord | ScaleChangeAuditRecord | OpenDelayAuditRecord | ExtraOpenAuditRecord): Promise<never> {
    throw new Error('PEAKET_OPS_HTTP_URL·PEAKET_INTERNAL_TOKEN이 없어 판매자 정보 결정 감사 기록을 보낼 수 없다');
  }
}

/** 환경 값으로 감사 보내기를 고른다(API·relay가 같은 함수를 쓴다) */
export function sellerChangeAuditSinkFromEnv(env: Record<string, string | undefined>): SellerChangeAuditSink {
  const url = env.PEAKET_OPS_HTTP_URL;
  const token = env.PEAKET_INTERNAL_TOKEN;
  return url && token ? new HttpSellerChangeAuditSink(url, token) : new UnconfiguredSellerChangeAuditSink();
}
