// 두 AI 공급자에 보내는 요청의 모양과 답·오류를 읽는 규칙(docs/features/analytics.md §8.6.5·§8.6.6, A-T30 ⑮⑯, ADR-0716).
// 실제 회사로는 보내지 않는다. 이 시험이 띄운 HTTP 서버가 공식 문서(2026-12-31 확인)의 모양대로 답한다.
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ClaudeClient } from '../src/modules/analysis-assistant/adapters/claude-client.js';
import { DeepSeekClient } from '../src/modules/analysis-assistant/adapters/deepseek-client.js';
import { CHOICE_FORMATS, SQL_FORMAT } from '../src/modules/analysis-assistant/application/ai-formats.js';
import type { AiRequest } from '../src/modules/analysis-assistant/domain/ports.js';
import { assistantFromEnv } from '../src/modules/analysis-assistant/wiring.js';

interface Received {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: Record<string, unknown>;
}
let server: Server;
let baseUrl = '';
const received: Received[] = [];
let respond: (() => { status: number; body: unknown }) | undefined;

beforeAll(async () => {
  server = createServer((req, res) => {
    let text = '';
    req.setEncoding('utf8').on('data', (chunk: string) => (text += chunk));
    req.on('end', () => {
      received.push({ method: req.method!, url: req.url!, headers: req.headers, body: JSON.parse(text) as Record<string, unknown> });
      // respond가 없으면 답하지 않는다
      const answer = respond?.();
      if (answer) res.writeHead(answer.status, { 'content-type': 'application/json' }).end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  return new Promise<void>((resolve) => server.close(() => resolve()));
});
beforeEach(() => {
  received.length = 0;
  respond = undefined;
});

const request = (o: Partial<AiRequest> = {}): AiRequest => ({ rules: '늘 같은 앞부분', message: '질문', formats: CHOICE_FORMATS, signal: new AbortController().signal, timeoutMs: 5_000, ...o });
const deepseek = () => new DeepSeekClient({ baseUrl: `${baseUrl}/beta`, model: 'deepseek-flash', apiKey: 'test-router-key' });
const claude = () => new ClaudeClient({ baseUrl, model: 'claude-opus-5-6', apiKey: 'test-sql-key', effort: 'medium' });
const NO_USE = { input: 0, cachedInput: 0, cacheWrite: 0, output: 0 };

describe('DeepSeek', () => {
  const done = (o: { finish?: string; arguments?: string } = {}) => ({
    status: 200,
    body: {
      choices: [{ index: 0, finish_reason: o.finish ?? 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'use_metrics', arguments: o.arguments ?? '{"metrics":["orders"],"compare":"none","compareWords":""}' } }] } }],
      usage: { prompt_tokens: 900, completion_tokens: 30, prompt_cache_hit_tokens: 800, prompt_cache_miss_tokens: 100 },
    },
  });

  it('strict 도구 호출을 강제하고 생각 모드를 끈다. 누구인지 알리는 칸은 보내지 않는다', async () => {
    respond = () => done();
    expect(await deepseek().ask(request())).toEqual({ ok: true, format: 'use_metrics', value: { metrics: ['orders'], compare: 'none', compareWords: '' }, tokens: { input: 100, cachedInput: 800, cacheWrite: 0, output: 30 } });
    const [{ method, url, headers, body }] = received as [Received];
    expect([method, url, headers.authorization]).toEqual(['POST', '/beta/chat/completions', 'Bearer test-router-key']);
    expect([headers.traceparent, headers.baggage]).toEqual([undefined, undefined]);
    expect(Object.keys(body).sort()).toEqual(['max_tokens', 'messages', 'model', 'stream', 'temperature', 'thinking', 'tool_choice', 'tools']);
    expect(body).toMatchObject({ model: 'deepseek-flash', thinking: { type: 'disabled' }, temperature: 0, max_tokens: 2_000, tool_choice: 'required', stream: false, messages: [{ role: 'system', content: '늘 같은 앞부분' }, { role: 'user', content: '질문' }] });
    const tools = body.tools as { type: string; function: { name: string; strict: boolean; parameters: { additionalProperties: boolean } } }[];
    expect(tools.map((t) => [t.type, t.function.name, t.function.strict, t.function.parameters.additionalProperties])).toEqual(CHOICE_FORMATS.map((f) => ['function', f.name, true, false]));
  });

  it('답의 모양이 하나면 그 도구를 지정한다', async () => {
    respond = () => done();
    await deepseek().ask(request({ formats: [CHOICE_FORMATS[0]!] }));
    expect(received[0]!.body.tool_choice).toEqual({ type: 'function', function: { name: 'use_metrics' } });
  });

  it.each([
    ['잘린 답', () => done({ finish: 'length' }), 'UNUSABLE'],
    ['JSON이 아닌 답', () => done({ arguments: '{"metrics":' }), 'UNUSABLE'],
    ['내용 심사', () => done({ finish: 'content_filter' }), 'REFUSED'],
    ['도구를 부르지 않음', () => ({ status: 200, body: { choices: [{ finish_reason: 'stop', message: { content: '안녕' } }] } }), 'UNUSABLE'],
    ['키가 틀림', () => ({ status: 401, body: {} }), 'ACCOUNT'],
    ['잔액 없음', () => ({ status: 402, body: {} }), 'ACCOUNT'],
    ['붐빔', () => ({ status: 429, body: {} }), 'BUSY'],
    ['서버 오류', () => ({ status: 503, body: {} }), 'BUSY'],
  ])('A-T30 ⑫⑮ %s을(를) 저절로 다시 부르지 않고 종류로 알린다', async (_, answer, failure) => {
    respond = answer;
    expect(await deepseek().ask(request())).toMatchObject({ ok: false, failure });
    expect(received).toHaveLength(1);
  });
});

describe('Claude', () => {
  const done = (o: { stop?: string; text?: string } = {}) => ({
    status: 200,
    body: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason: o.stop ?? 'end_turn', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: o.text ?? '{"sql":"SELECT 1"}' }], usage: { input_tokens: 600, cache_read_input_tokens: 8_000, cache_creation_input_tokens: 0, output_tokens: 2_000 } },
  });
  const ask = (o: Partial<AiRequest> = {}) => claude().ask(request({ formats: [SQL_FORMAT], ...o }));

  it('구조화된 출력과 effort를 쓰고, 앞부분에만 캐시 표시를 단다. temperature·thinking·tools·fallbacks는 보내지 않는다', async () => {
    respond = () => done();
    expect(await ask()).toEqual({ ok: true, format: 'write_query', value: { sql: 'SELECT 1' }, tokens: { input: 600, cachedInput: 8_000, cacheWrite: 0, output: 2_000 } });
    const [{ url, headers, body }] = received as [Received];
    expect([url, headers['x-api-key'], headers['anthropic-version'], headers.traceparent]).toEqual(['/v1/messages', 'test-sql-key', '2026-10-21', undefined]);
    expect(body).toEqual({
      model: 'claude-opus-5-6',
      max_tokens: 8_000,
      system: [{ type: 'text', text: '늘 같은 앞부분', cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: '질문' }],
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: JSON.parse(JSON.stringify(SQL_FORMAT.schema)) } },
    });
  });

  it.each([
    ['schema_enforcement_failed', 'UNUSABLE'],
    ['max_tokens', 'UNUSABLE'],
    ['refusal', 'REFUSED'],
  ])('A-T30 ⑯ stop_reason이 %s이면 답을 읽지 않고 버리되 쓴 토큰은 센다', async (stop, failure) => {
    respond = () => done({ stop });
    expect(await ask()).toEqual({ ok: false, failure, tokens: { input: 600, cachedInput: 8_000, cacheWrite: 0, output: 2_000 } });
  });

  it.each([
    [401, {}, 'ACCOUNT'],
    [402, {}, 'ACCOUNT'],
    [403, {}, 'ACCOUNT'],
    [400, { error: { type: 'invalid_request_error' } }, 'ACCOUNT'],
    [429, { error: { type: 'rate_limit_error', details: { error_code: 'enforced_spend_limit_reached' } } }, 'ACCOUNT'],
    [429, { error: { type: 'rate_limit_error', details: { error_code: 'schema_compilation_rate_limit_exceeded' } } }, 'BUSY'],
    [500, {}, 'BUSY'],
    [529, { error: { type: 'overloaded_error' } }, 'BUSY'],
  ])('A-T30 ⑮ %i %j은(는) 한 번만 부르고 종류로 알린다', async (status, body, failure) => {
    respond = () => ({ status, body });
    expect(await ask()).toEqual({ ok: false, failure, tokens: NO_USE });
    expect(received).toHaveLength(1);
  });

  it('A-T30 ⑮ 답하지 않으면 시간 초과이고, A-T30 ⑭ 중지하면 곧바로 끊는다', async () => {
    expect(await ask({ timeoutMs: 200 })).toEqual({ ok: false, failure: 'TIMEOUT', tokens: NO_USE });
    const controller = new AbortController();
    const waiting = ask({ signal: controller.signal, timeoutMs: 60_000 });
    await expect.poll(() => received.length).toBe(2);
    controller.abort();
    expect(await waiting).toEqual({ ok: false, failure: 'CANCELLED', tokens: NO_USE });
  });
});

describe('환경 조립(ASVS v5.0.0-13.2.4)', () => {
  const log = { storeErrorText: () => undefined };
  const base = { PEAKET_ENV: 'prod', PEAKET_ANALYTICS_CLICKHOUSE_URL: 'http://clickhouse:8123', PEAKET_ASSISTANT_API_KEY: 'a', PEAKET_ASSISTANT_SQL_API_KEY: 'b' };
  const names = (env: Record<string, string>) => {
    const w = assistantFromEnv(env, log);
    return w && [w.router?.model, w.sqlWriter?.model, w.isRehearsal];
  };

  it('A-T30 ⑮ 키가 있는 AI만 켜고, 정한 주소가 아니면 끈다', () => {
    expect(names(base)).toEqual(['deepseek-flash', 'claude-opus-5-6', false]);
    expect(names({ ...base, PEAKET_ASSISTANT_SQL_API_KEY: ' ' })).toEqual(['deepseek-flash', undefined, false]);
    expect(names({ ...base, PEAKET_ASSISTANT_API_URL: 'https://evil.example', PEAKET_ASSISTANT_SQL_API_URL: 'http://api.anthropic.com' })).toEqual([undefined, undefined, false]);
    expect(names({ ...base, PEAKET_ASSISTANT_SQL_EFFORT: '많이', PEAKET_ASSISTANT_MODEL: 'x y' })).toEqual([undefined, undefined, false]);
  });

  it('꺼 두면 조립하지 않고, 흉내 AI는 운영에서 켤 수 없다', () => {
    expect(names({ ...base, PEAKET_ANALYSIS_ASSISTANT: 'off' })).toBeUndefined();
    expect(names({ ...base, PEAKET_ANALYSIS_ASSISTANT: 'rehearsal' })).toBeUndefined();
    expect(names({ PEAKET_ENV: 'local', PEAKET_ANALYTICS_CLICKHOUSE_URL: 'http://127.0.0.1:1', PEAKET_ANALYSIS_ASSISTANT: 'rehearsal' })).toEqual(['rehearsal', 'rehearsal', true]);
  });

  it('A-T30 ⑦ 한 달 상한은 자릿수를 잘못 적어도 풀리지 않는다', () => {
    const limitsOf = (env: Record<string, string>) => assistantFromEnv({ ...base, ...env }, log)!.limits;
    expect(limitsOf({})).toEqual({ totalMicros: 10_000_000, sqlMicros: 8_000_000 });
    expect(limitsOf({ PEAKET_ASSISTANT_MONTHLY_USD: '5' })).toEqual({ totalMicros: 5_000_000, sqlMicros: 5_000_000 });
    expect(limitsOf({ PEAKET_ASSISTANT_MONTHLY_USD: '100000', PEAKET_ASSISTANT_SQL_MONTHLY_USD: '-1' })).toEqual({ totalMicros: 10_000_000, sqlMicros: 8_000_000 });
  });
});
