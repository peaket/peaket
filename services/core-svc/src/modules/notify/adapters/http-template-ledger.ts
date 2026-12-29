// ops-svc `GET /internal/v1/notification-template-mappings` 클라이언트(알림톡 템플릿 장부, ADR-0394 결정 2·3).
// 2xx가 아니거나 모양이 틀리면 던진다. 무엇으로 대신 보낼지는 부르는 쪽(AlimtalkTemplates)이 정한다.
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import { z } from 'zod';
import type { AlimtalkTemplateLedger, AlimtalkTemplateLedgerReader } from '../domain/alimtalk-template.js';

export const TEMPLATE_LEDGER_TIMEOUT_MS = 2_000;

const Body = z.object({
  items: z.array(
    z.object({
      kind: z.string(),
      locale: z.string(),
      version: z.number().int().positive(),
      // 설정의 템플릿 번호와 같은 모양만 받는다(config.ts parseTemplates)
      providerTemplateId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
      status: z.enum(['ACTIVE', 'RETIRED']),
      retiredAt: z.iso.datetime().nullable(),
    }),
  ),
  managed: z.array(z.object({ kind: z.string(), locale: z.string() })),
});

export class HttpTemplateLedger implements AlimtalkTemplateLedgerReader {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken: string,
  ) {}

  async read(): Promise<AlimtalkTemplateLedger> {
    const res = await this.client.request({
      method: 'GET',
      path: '/internal/v1/notification-template-mappings',
      headers: { 'x-peaket-internal-token': this.internalToken },
      timeoutCapMs: TEMPLATE_LEDGER_TIMEOUT_MS,
    });
    if (!res.ok) {
      await res.text().catch(() => undefined);
      throw new Error(`ops-svc 알림 템플릿 번호 조회 ${res.status}`);
    }
    const { items, managed } = Body.parse(await res.json());
    return {
      items: items.map(({ retiredAt, ...item }) => ({ ...item, retiredAtMs: retiredAt === null ? null : Date.parse(retiredAt) })),
      managed,
    };
  }
}

/** 장부를 읽을 ops-svc 주소와 내부 토큰. 하나라도 없으면 undefined */
export function templateLedgerEndpointFromEnv(env: Readonly<Record<string, string | undefined>>): { readonly url: string; readonly token: string } | undefined {
  const url = env.PEAKET_OPS_HTTP_URL?.trim();
  const token = env.PEAKET_INTERNAL_TOKEN?.trim();
  return url && token ? { url, token } : undefined;
}

export function templateLedgerFromEnv(env: Readonly<Record<string, string | undefined>>): HttpTemplateLedger | undefined {
  const endpoint = templateLedgerEndpointFromEnv(env);
  if (!endpoint) return undefined;
  return new HttpTemplateLedger(createExternalHttpClient({ provider: 'ops-svc', baseUrl: endpoint.url, timeoutCapMs: TEMPLATE_LEDGER_TIMEOUT_MS }), endpoint.token);
}
