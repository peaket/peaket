// 퍼널 단계 admitted(입장 확정)의 셈(OPS-140-S4-S1, F-01-11-s4).
// 정본: docs/observability.md §5 '처리량 급감 신호'(funnel_stage_total{event_id, stage}를 queue-svc가 admitted로 낸다), ADR-0070.
// 계획: docs/review/plans/F-01-11-s4.md §3.2 표의 admitted 줄(처음 입장 확정이 정해질 때 한 번, 다시 부름·차례 전 거절·실패는 세지 않음)·§5.4 S1.
// 시험이 정한 연결 자리: AppModule.register의 admission.funnel(@peaket/platform FunnelStageSignals, 단계 ['admitted']).
// 받는 층(HTTP POST /v1/queues/{eventId}/admission)으로 부르고, 서비스 레지스트리 긁기 글의 funnel_stage_total 줄로 정확한 값을 본다.
// FunnelStageSignals는 UUID 꼴이 아닌 회차를 세지 않으므로(계획 §3.1) 회차 ID는 UUID다.
import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { createService, FunnelStageSignals, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAdmissionStore } from '../src/modules/admission/adapters/memory-admission-store.js';
import { MemoryEventSchedules } from '../src/modules/entry/adapters/memory-entry-store.js';
import { signer } from './admission-cases.js';
import { ACCOUNT, DEVICE, JNY, openSchedule, OTHER_ACCOUNT, PID, recordingRisk, tokens } from './support.js';

let svc: Awaited<ReturnType<typeof createService>>;
const quiet = new Writable({ write: (_c, _e, cb) => cb() });
const schedules = new MemoryEventSchedules();
const store = new MemoryAdmissionStore(systemClock);
const funnel = new FunnelStageSignals({ stages: ['admitted'] });

beforeAll(async () => {
  svc = await createService({
    name: 'queue-svc',
    module: AppModule.register({ memory: true, schedules, tokens, risk: recordingRisk(), state: { autoTick: false }, admission: { store, signer, funnel } }),
    env: { PEAKET_ENV: 'ci' },
    clock: systemClock,
    logDestination: quiet,
  });
  funnel.register(svc.metrics.registry);
});
afterAll(async () => {
  await svc?.close();
});

const fan = (account: string, pid: string) => ({ 'x-user-id': account, 'x-session-id': 's-1', 'x-user-aud': 'fan', 'x-user-scope': 'ticket:buy', 'x-user-pid': pid, 'content-type': 'application/json' });

/** 차례가 serving까지 turnAgoMs 전에 온 새 회차(UUID) */
async function world(serving = 200, turnAgoMs = 60_000) {
  const eventId = crypto.randomUUID();
  const now = Date.now();
  await schedules.set(eventId, openSchedule(now));
  store.db.ev(eventId).set('serving', serving);
  store.db.servingLog(eventId).set(String(Math.floor((now - turnAgoMs) / 1000)), serving);
  const ticket = (seq: number, account = ACCOUNT) => tokens.ticket({ e: eventId, a: account, d: DEVICE, s: seq, g: 1, seg: 0, rq: crypto.randomUUID(), jny: JNY });
  const confirm = async (t: string, account = ACCOUNT, pid = PID) => {
    const res = await svc.http.inject({ method: 'POST', url: `/v1/queues/${eventId}/admission`, headers: fan(account, pid), payload: JSON.stringify({ queueTicket: t }) });
    return { code: res.statusCode, status: (JSON.parse(res.payload) as { status?: string }).status };
  };
  return { eventId, ticket, confirm };
}

/** 그 회차의 funnel_stage_total 줄(라벨 전부, 값). 없으면 빈 배열 */
async function admittedLines(eventId: string): Promise<Array<{ labels: Record<string, string>; value: number }>> {
  const out: Array<{ labels: Record<string, string>; value: number }> = [];
  for (const line of (await svc.metrics.registry.metrics()).split('\n')) {
    const m = /^funnel_stage_total\{([^}]*)\} (\S+)$/.exec(line);
    if (!m) continue;
    const labels = Object.fromEntries([...m[1]!.matchAll(/(\w+)="([^"]*)"/g)].map((x) => [x[1]!, x[2]!]));
    if (labels.event_id === eventId) out.push({ labels, value: Number(m[2]) });
  }
  return out;
}
const one = (eventId: string, value: number) => [{ labels: { event_id: eventId, stage: 'admitted' }, value }];

describe('OPS-140-S4-S1 queue-svc admitted', () => {
  test('OPS-140-S4-S1 ① 처음 입장 확정(ADMITTED)에 admitted가 1이고 같은 대기표의 다시 부름은 그대로다', async () => {
    const w = await world();
    const t = w.ticket(150);
    expect(await w.confirm(t)).toEqual({ code: 200, status: 'ADMITTED' });
    expect(await admittedLines(w.eventId)).toEqual(one(w.eventId, 1));
    // 같은 대기표로 다시 오면 같은 자리를 다시 줄 뿐 새 입장이 아니다
    expect(await w.confirm(t)).toEqual({ code: 200, status: 'ADMITTED' });
    expect(await w.confirm(t)).toEqual({ code: 200, status: 'ADMITTED' });
    expect(await admittedLines(w.eventId)).toEqual(one(w.eventId, 1));
    // 다른 사람의 처음 입장은 하나 더 센다
    expect(await w.confirm(w.ticket(151, OTHER_ACCOUNT), OTHER_ACCOUNT, 'pid-other-s1')).toEqual({ code: 200, status: 'ADMITTED' });
    expect(await admittedLines(w.eventId)).toEqual(one(w.eventId, 2));
  });

  test('OPS-140-S4-S1 ② 다른 회차는 그 회차 시계열에 따로 센다', async () => {
    const a = await world();
    const b = await world();
    expect((await a.confirm(a.ticket(150))).status).toBe('ADMITTED');
    expect((await b.confirm(b.ticket(150))).status).toBe('ADMITTED');
    expect(await admittedLines(a.eventId)).toEqual(one(a.eventId, 1));
    expect(await admittedLines(b.eventId)).toEqual(one(b.eventId, 1));
  });

  test('OPS-140-S4-S1 ③ 차례 전(NOT_YET)·위조 대기표(403)·차례 뒤 15분 지남(410)은 세지 않는다', async () => {
    const w = await world();
    // 차례 전: 번호 250 > serving 200
    const early = await w.confirm(w.ticket(250));
    expect(early).toEqual({ code: 200, status: 'NOT_YET' });
    // 위조 대기표
    const forged = await w.confirm(`${w.ticket(150).slice(0, -2)}xx`);
    expect(forged.code).toBe(403);
    expect(await admittedLines(w.eventId)).toEqual([]);
    // 차례가 16분 전에 온 회차(15분 유예, docs/features/queue-admission.md)
    const late = await world(200, 16 * 60_000);
    expect((await late.confirm(late.ticket(150))).code).toBe(410);
    expect(await admittedLines(late.eventId)).toEqual([]);
    // 같은 회차의 정상 입장은 여전히 1부터 센다(위 실패가 시계열을 미리 만들지 않았다)
    expect((await w.confirm(w.ticket(150))).status).toBe('ADMITTED');
    expect(await admittedLines(w.eventId)).toEqual(one(w.eventId, 1));
  });

  test('OPS-140-S4-S1 ④ 시작 파일(start.ts)이 admitted 단계 FunnelStageSignals를 서비스 레지스트리에 붙이고 입장 확정에 넘긴다', () => {
    const code = readFileSync(new URL('../src/start.ts', import.meta.url), 'utf8')
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('//'))
      .join('\n');
    const decl = /const (\w+) = new FunnelStageSignals\(\{\s*stages:\s*\[([^\]]*)\]/.exec(code);
    expect(decl, 'new FunnelStageSignals({ stages: [...] }) 선언').not.toBeNull();
    const [, name, list] = decl!;
    expect([...list!.matchAll(/'(\w+)'/g)].map((x) => x[1])).toEqual(['admitted']);
    expect(code).toContain(`${name}.register(service.metrics.registry)`);
    // AppModule.register의 admission 선택지에 funnel로 넘긴다
    const passed = name === 'funnel' ? /admission:\s*\{[^}]*\bfunnel\b/ : new RegExp(`admission:\\s*\\{[^}]*\\bfunnel:\\s*${name}\\b`);
    expect(code).toMatch(passed);
  });
});
