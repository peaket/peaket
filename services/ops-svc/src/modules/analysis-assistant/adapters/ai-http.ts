// 두 AI 공급자를 부르는 공통 틀(docs/api/guidelines.md §8, docs/features/analytics.md §8.6.6). 저절로 다시 부르지 않는다.
// 접속 키는 이 파일 밖으로 나가지 않고, 오류 글과 답의 글은 기록하지 않는다.
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import type { AiFailure, AiReply, AiRequest } from '../domain/ports.js';
import { NO_TOKENS, type TokenUse } from '../domain/spend.js';

export interface AiProviderOptions {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey: string;
  readonly fetch?: typeof fetch;
}

const CAP_MS = 60_000;

export const providerClient = (provider: string, o: AiProviderOptions): ExternalHttpClient => createExternalHttpClient({ provider, baseUrl: o.baseUrl, timeoutCapMs: CAP_MS, ...(o.fetch ? { fetch: o.fetch } : {}) });

export const failed = (failure: AiFailure, tokens: TokenUse = NO_TOKENS): AiReply => ({ ok: false, failure, tokens });

export type JsonObject = Readonly<Record<string, unknown>>;
export const objectOf = (v: unknown): JsonObject => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as JsonObject) : {});
export const listOf = (v: unknown): readonly JsonObject[] => (Array.isArray(v) ? v.map(objectOf) : []);
export const countOf = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0);

export function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export interface ProviderCall {
  readonly client: ExternalHttpClient;
  readonly path: '/chat/completions' | '/v1/messages';
  readonly headers: Readonly<Record<string, string>>;
  readonly body: JsonObject;
  /** 상태 코드와 오류 본문으로 실패의 종류를 가른다 */
  readonly failureOf: (status: number, body: JsonObject) => AiFailure;
  readonly read: (body: JsonObject) => AiReply;
}

export async function callProvider(request: AiRequest, call: ProviderCall): Promise<AiReply> {
  try {
    const response = await call.client.request({
      method: 'POST',
      path: call.path,
      headers: { 'content-type': 'application/json', ...call.headers },
      body: JSON.stringify(call.body),
      timeoutCapMs: Math.max(1, Math.floor(request.timeoutMs)),
      signal: request.signal,
    });
    const body = objectOf(jsonOf(await response.text()));
    return response.ok ? call.read(body) : failed(call.failureOf(response.status, body));
  } catch (error) {
    if (request.signal.aborted) return failed('CANCELLED');
    return failed((error as { name?: unknown } | undefined)?.name === 'TimeoutError' ? 'TIMEOUT' : 'BUSY');
  }
}
