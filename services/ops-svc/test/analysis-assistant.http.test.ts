// 분석 도우미의 HTTP 경계(openapi /v1/ops/analysis-*, SCR-029, ADR-0669·0714): 역할, 계약 모양, 머리, 이름 붙은 오류.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { dollars } from '../src/modules/analysis-assistant/domain/spend.js';
import { FakeEvents, FakeReader, NOW, OWN, ScriptedAi } from './analysis-fakes.js';
import { FakeIdentity, quiet } from './support.js';

const identity = new FakeIdentity();
const reader = new FakeReader();
const wiring = { reader, events: new FakeEvents(), router: new ScriptedAi('r'), sqlWriter: new ScriptedAi('s'), limits: { totalMicros: dollars(10), sqlMicros: dollars(8) }, isRehearsal: true, warnings: [] };
const [commander, viewer, cs] = [identity.ops('commander'), identity.ops('viewer'), identity.ops('cs_agent')];
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  svc = await createService({ name: 'ops-svc-analysis-assistant', module: AppModule.register({ memory: true, analysisAssistant: wiring }), env: { PEAKET_ENV: 'ci' }, clock: fakeClock({ now: NOW }), logDestination: quiet(), adminAuthz: identity });
}, 60_000);
afterAll(() => svc.close());

const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, headers: Record<string, string>, payload?: object) => svc.app.getHttpAdapter().getInstance().inject({ method, url, headers, ...(payload ? { payload } : {}) });
const problemOf = (body: string): string => (JSON.parse(body) as { type: string }).type.replace(/^.*\//, '');

describe('분석 도우미 API', () => {
  test('A-T30 ⑦ 처음에는 꺼져 있고, 총괄 책임자가 켜면 묻는다. 도는 동안 둘째 질문은 409다', async () => {
    expect((await call('GET', '/v1/ops/analysis-assistant', viewer)).json()).toMatchObject({ state: 'NOT_OPENED', canUseSql: false, canManage: false });
    const closed = await call('POST', `/v1/ops/events/${OWN}/analysis-questions`, viewer, { text: '매출은?' });
    expect([closed.statusCode, problemOf(closed.body)]).toEqual([503, 'analysis-assistant-closed']);

    const change = { isOpen: true, sqlMode: 'PILOT' };
    const unversioned = await call('PATCH', '/v1/ops/analysis-settings', commander, change);
    expect([unversioned.statusCode, problemOf(unversioned.body)]).toEqual([428, 'precondition-required']);
    const etag = String((await call('GET', '/v1/ops/analysis-settings', commander)).headers.etag);
    const opened = await call('PATCH', '/v1/ops/analysis-settings', { ...commander, 'if-match': etag }, change);
    const late = await call('PATCH', '/v1/ops/analysis-settings', { ...commander, 'if-match': etag }, { isOpen: false });
    expect([late.statusCode, problemOf(late.body)]).toEqual([412, 'precondition-failed']);
    expect([opened.statusCode, opened.headers.etag, opened.json()]).toEqual([200, '"2"', expect.objectContaining({ version: 2, isOpen: true, sqlMode: 'PILOT', canPilot: true, spentUsd: 0, limitUsd: 10 })]);
    // 답하지 않는 AI. 질문이 도는 상태로 남는다
    wiring.router.add(() => new Promise(() => undefined));
    const asked = await call('POST', `/v1/ops/events/${OWN}/analysis-questions`, commander, { text: '010-1234-5678이 산 표는?' });
    expect([asked.statusCode, asked.headers['cache-control'], asked.json()]).toEqual([202, 'no-store', expect.objectContaining({ status: 'RUNNING', step: 'UNDERSTANDING', text: '[전화번호]이 산 표는?', answer: null })]);
    const second = await call('POST', `/v1/ops/events/${OWN}/analysis-questions`, commander, { text: '또' });
    expect([second.statusCode, problemOf(second.body)]).toEqual([409, 'analysis-question-running']);

    const { questionId } = asked.json() as { questionId: string };
    expect((await call('GET', `/v1/ops/analysis-questions/${questionId}`, viewer)).statusCode).toBe(404);
    expect((await call('POST', `/v1/ops/analysis-questions/${questionId}/cancellation`, commander)).json()).toMatchObject({ status: 'CANCELLED' });
  });

  test('A-T31 공연 리포트를 보지 못하는 역할은 403이고, 설정은 총괄 책임자만 본다', async () => {
    expect((await call('GET', '/v1/ops/analysis-assistant', cs)).statusCode).toBe(403);
    expect((await call('POST', `/v1/ops/events/${OWN}/analysis-questions`, cs, { text: 'x' })).statusCode).toBe(403);
    expect((await call('GET', '/v1/ops/analysis-settings', viewer)).statusCode).toBe(403);
    const reviews = await call('GET', '/v1/ops/analysis-reviews', commander);
    expect([reviews.statusCode, problemOf(reviews.body)]).toEqual([403, 'analysis-review-not-assigned']);
  });

  test('본문은 닫혀 있다: 정한 칸 밖과 긴 질문을 400으로 거절한다', async () => {
    const url = `/v1/ops/events/${OWN}/analysis-questions`;
    expect((await call('POST', url, commander, { text: 'x', sql: 'SELECT 1' })).statusCode).toBe(400);
    expect((await call('POST', url, commander, { text: '가'.repeat(501) })).statusCode).toBe(400);
    expect((await call('POST', url, commander, { text: '   ' })).statusCode).toBe(400);
    expect((await call('DELETE', `/v1/ops/analysis-pins/${OWN}`, commander)).statusCode).toBe(404);
    const before = await call('GET', '/v1/ops/analysis-settings', commander);
    const etag = String(before.headers.etag);
    expect((await call('PATCH', '/v1/ops/analysis-settings', { ...commander, 'if-match': etag }, {})).statusCode).toBe(400);
    expect((await call('GET', '/v1/ops/analysis-settings', commander)).headers.etag).toBe(etag);
  });
});
