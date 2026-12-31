// 인시던트 선언과 포스트모템 초안(C-T34, POL-022, ADR-0704, docs/features/control-tower.md §7).
// 선언할 일과 초안은 응용(Incidents)과 메모리 저장소로 본다. 역할·계약은 HTTP로, SQL은 test-int/incidents.int.test.ts가 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { CreateOpsIncidentResponse, ListOpsIncidentsResponse } from '@peaket/contracts/openapi/ops';
import { describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { AlertmanagerIncidentAlarm, Incidents, MemoryIncidentStore, SendIncidentAlarms, type TriggerCommand } from '../src/modules/incidents/index.js';
import type { TimelineLine } from '../src/modules/reports/index.js';
import { EVENT_A, T0 } from './decision-support.js';
import { FakeIdentity, quiet } from './support.js';

const MINUTE = 60_000;
const COMMANDER = '0194f041-0000-7000-8000-0000000000a1';
const KILL: TriggerCommand = { commandId: '0194f041-0000-7000-8000-0000000000d1', type: 'KILL_SWITCH', eventId: EVENT_A, requestedAtMs: T0 - 10 * MINUTE };
const iso = (ms: number) => new Date(ms).toISOString();
const alertAt = (ms: number, severity = 'SEV1'): TimelineLine => ({ kind: 'ALERT', at: iso(ms), severity, title: '결제 승인이 느림' });
const commandLine: TimelineLine = { kind: 'COMMAND', at: iso(KILL.requestedAtMs), commandId: KILL.commandId, commandType: 'KILL_SWITCH', stage: 'CREATED', actorRole: 'commander' };

function world(o: { alerts?: TimelineLine[]; triggers?: TriggerCommand[] } = {}) {
  const triggers = o.triggers ?? [KILL];
  const audit = new MemoryAuditChain();
  const store = new MemoryIncidentStore(audit);
  const incidents = new Incidents({
    store,
    commands: { triggers: async () => triggers, trigger: async (id) => triggers.find((t) => t.commandId === id), events: async () => [commandLine] },
    // 실제 기록처럼 앞서 울려 아직 풀리지 않은 경보도 준다(recorded-alerts.ts)
    alerts: { overlapping: async (q) => (o.alerts ?? []).filter((a) => Date.parse(a.at) < q.toMs && (a.endedAt === undefined || Date.parse(a.endedAt) >= q.fromMs)) },
    events: { nameOf: async () => '겨울 콘서트' },
    clock: fakeClock({ now: T0 }),
  });
  let n = 0;
  const declare = (input: Partial<Parameters<Incidents['declare']>[0]> = {}, key = `k${(n += 1)}`) =>
    incidents.declare({ summary: '결제가 멈춤', isReportedFromOutside: false, ...input }, COMMANDER, { accountRef: COMMANDER, operation: 'CREATE_OPS_INCIDENT', key, requestHash: Buffer.from(JSON.stringify(input)) });
  return { audit, store, incidents, declare };
}

describe('C-T34 인시던트 선언', () => {
  test('C-T34 ① 판매 일시정지를 실행하면 선언할 일이 생기고, 선언하면 할 일이 사라지고 첫 경보 시각이 채워진다', async () => {
    const first = KILL.requestedAtMs - 4 * MINUTE;
    const w = world({ alerts: [alertAt(first - 2 * MINUTE, 'SEV3'), alertAt(first), alertAt(first + MINUTE)] });
    expect(await w.incidents.list(EVENT_A)).toEqual([{ status: 'TODO', origin: 'COMMAND', eventId: EVENT_A, commandId: KILL.commandId, commandType: 'KILL_SWITCH', occurredAt: iso(KILL.requestedAtMs) }]);

    const declared = await w.declare({ commandId: KILL.commandId });
    expect(declared).toMatchObject({ status: 'DECLARED', origin: 'COMMAND', detectionPath: 'ALERT', firstAlertAt: iso(first), noticedAt: iso(KILL.requestedAtMs), declaredAt: iso(T0) });
    expect((await w.incidents.list(EVENT_A)).map((i) => i.status)).toEqual(['DECLARED']);
    const [record] = w.audit.entries;
    expect(record).toMatchObject({ recordType: 'OPS_INCIDENT_DECLARED', payload: { actorId: COMMANDER, commandId: KILL.commandId } });
    expect(JSON.stringify(record!.payload)).not.toContain('결제가 멈춤');
  });

  test('C-T34 ② 경보가 울리기 전에 사람이 알았으면 탐지 경로가 사람이고, 밖에서 먼저 알렸으면 외부다', async () => {
    const w = world({ alerts: [alertAt(KILL.requestedAtMs - MINUTE)], triggers: [KILL, { ...KILL, commandId: '0194f041-0000-7000-8000-0000000000d2' }] });
    expect((await w.declare({ commandId: KILL.commandId, noticedAtMs: KILL.requestedAtMs - 5 * MINUTE })).detectionPath).toBe('HUMAN');
    expect((await w.declare({ commandId: '0194f041-0000-7000-8000-0000000000d2', isReportedFromOutside: true })).detectionPath).toBe('EXTERNAL');
    expect((await world().declare({ eventId: EVENT_A })).detectionPath).toBe('HUMAN');
  });

  test('C-T34 ②-1 사흘 전에 울려 아직 풀리지 않은 경보는 이 일의 첫 경보가 아니다', async () => {
    const old = alertAt(KILL.requestedAtMs - 3 * 24 * 60 * MINUTE, 'SEV2');
    const alone = await world({ alerts: [old] }).declare({ commandId: KILL.commandId });
    expect(alone).toMatchObject({ detectionPath: 'HUMAN' });
    expect(alone).not.toHaveProperty('firstAlertAt');
    const fresh = KILL.requestedAtMs - 60 * MINUTE;
    expect(await world({ alerts: [old, alertAt(fresh, 'SEV2')] }).declare({ commandId: KILL.commandId })).toMatchObject({ detectionPath: 'ALERT', firstAlertAt: iso(fresh) });
  });

  test('C-T34 ③ 같은 명령은 한 번만 선언하고, 할 일이 아닌 명령은 404, 앞날에 알았다는 요청은 400이다', async () => {
    const w = world();
    await w.declare({ commandId: KILL.commandId }, 'same');
    expect((await w.declare({ commandId: KILL.commandId }, 'same')).status).toBe('DECLARED');
    await expect(w.declare({ commandId: KILL.commandId })).rejects.toMatchObject({ status: 409 });
    await expect(w.declare({ commandId: COMMANDER })).rejects.toMatchObject({ status: 404 });
    await expect(w.declare({ noticedAtMs: T0 + 1 })).rejects.toMatchObject({ status: 400 });
    await expect(w.declare({ summary: ' \n ' })).rejects.toMatchObject({ status: 400 });
  });

  test('C-T34 ④ 초안에는 첫 경보·탐지 경로·쓴 명령·시간순 기록이 채워지고, 판단할 칸은 비어 있다 [ASVS v5.0.0-1.3.5]', async () => {
    const w = world({ alerts: [alertAt(KILL.requestedAtMs - 4 * MINUTE)] });
    const { incidentId } = await w.declare({ commandId: KILL.commandId, summary: '결제 <script>가 멈춤' });
    const draft = await w.incidents.draft(incidentId!);
    for (const text of ['- 공연 회차: 겨울 콘서트', '- 탐지 경로: 경보', '첫 경보부터 사람이 알 때까지 4분입니다.', '| 판매 일시정지 |', '경보 SEV1 · 결제 승인이 느림', '- 구성 요소: (지휘관이 적습니다)', '| 할 일 | 맡은 사람 | GitHub 이슈 | P0 |']) expect(draft, text).toContain(text);
    expect(draft).not.toMatch(/<script>|KILL_SWITCH/);
    await expect(w.incidents.draft(COMMANDER)).rejects.toMatchObject({ status: 404 });
  });

  test('C-T34 ⑤ 선언하면 증거 수집기가 기다리는 이름의 경보를 한 번 보내고, 보내지 못하면 다음에 다시 보낸다', async () => {
    const w = world();
    const declared = await w.declare({ commandId: KILL.commandId, summary: '비밀 메모' });
    const bodies: string[] = [];
    let isDown = true;
    const alarm = new AlertmanagerIncidentAlarm({
      baseUrl: 'http://alertmanager.test:9093',
      fetch: async (_url, init) => {
        if (isDown) return new Response('', { status: 500 });
        bodies.push(String(init?.body));
        return new Response('', { status: 200 });
      },
    });
    const sender = new SendIncidentAlarms(w.store, alarm, () => T0);
    await expect(sender.runOnce()).rejects.toThrow('alertmanager-post-500');
    isDown = false;
    expect([await sender.runOnce(), await sender.runOnce()]).toEqual([1, 0]);
    const [alert] = JSON.parse(bodies[0]!);
    expect(alert.labels).toEqual({ alertname: 'IncidentDeclared', kind: 'incident', incident_id: declared.incidentId, event_id: EVENT_A });
    expect(bodies[0]).not.toContain('비밀 메모');
  });

  test('C-T34 ⑥ 선언은 총괄 책임자만 하고 목록과 초안은 열람자도 본다. 응답은 계약 모양이다 [ASVS v5.0.0-8.2.1]', async () => {
    const identity = new FakeIdentity();
    const svc = await createService({ name: 'ops-svc-incidents', module: AppModule.register({ memory: true }), env: { PEAKET_ENV: 'ci' }, clock: fakeClock({ now: T0 }), logDestination: quiet(), adminAuthz: identity });
    try {
      const post = (role: 'operator' | 'commander') => svc.http.inject({ method: 'POST', url: '/v1/ops/incidents', headers: { ...identity.ops(role), 'idempotency-key': randomUUID() }, payload: { summary: '좌석이 두 번 팔린 듯함', eventId: EVENT_A } });
      expect((await post('operator')).statusCode).toBe(403);
      const made = await post('commander');
      expect(made.statusCode, made.payload).toBe(201);
      const incident = CreateOpsIncidentResponse.parse(JSON.parse(made.payload));
      const list = await svc.http.inject({ method: 'GET', url: `/v1/ops/incidents?eventId=${EVENT_A}`, headers: identity.ops('viewer') });
      expect(ListOpsIncidentsResponse.parse(JSON.parse(list.payload)).items).toHaveLength(1);
      const draft = await svc.http.inject({ method: 'GET', url: `/v1/ops/incidents/${incident.incidentId}/postmortem`, headers: identity.ops('viewer') });
      expect(draft.headers['content-type']).toContain('text/markdown');
      expect(draft.headers['content-disposition']).toBe(`attachment; filename="postmortem-${incident.incidentId}.md"`);
      expect(draft.payload).toContain('# 포스트모템 초안: 좌석이 두 번 팔린 듯함');
    } finally {
      await svc.close();
    }
  });
});
