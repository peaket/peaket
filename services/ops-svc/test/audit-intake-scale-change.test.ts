// 회차 규모 올리기의 감사 기록 받기(POL-030, C-T43 ⑭, ADR-0341 결정 7). 사유는 그대로 남고, 목록 밖 칸과 값은 400이며 아무것도 쓰지 않는다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterEach, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { FakeIdentity, quiet } from './support.js';

const opened: Array<Awaited<ReturnType<typeof createService>>> = [];
afterEach(async () => {
  for (const s of opened.splice(0)) await s.close();
  vi.unstubAllEnvs();
});

test('C-T43 ⑭ 규모 올리기의 사유와 한 사람이 감사 기록에 한 줄로 남고, 내리기·모르는 칸은 400이다', async () => {
  const token = `it-${randomUUID()}`;
  vi.stubEnv('PEAKET_INTERNAL_TOKEN', token);
  const audit = new MemoryAuditChain();
  const svc = await createService({ name: 'ops-svc', module: AppModule.register({ memory: true, auditChain: audit }), env: { PEAKET_ENV: 'ci' }, clock: fakeClock({ now: Date.parse('2026-12-25T01:00:00.000Z') }), logDestination: quiet(), adminAuthz: new FakeIdentity() });
  opened.push(svc);
  const recordId = randomUUID();
  const payload = { eventId: randomUUID(), promoterId: randomUUID(), actorAccountId: randomUUID(), role: 'commander', fromScale: 'MEDIUM', toScale: 'LARGE', reason: '구독자가 예상보다 많음', intervalException: true };
  const post = (p: Record<string, unknown>) =>
    svc.http.inject({ method: 'POST', url: '/internal/v1/ops/audit-records', headers: { 'x-peaket-internal-token': token, 'content-type': 'application/json' }, payload: JSON.stringify({ eventKey: `event-scale-change:${recordId}`, recordType: 'EVENT_SCALE_CHANGED', recordId, payload: p, occurredAt: '2026-12-25T00:59:00.000Z' }) });
  for (const bad of [{ ...payload, toScale: 'SMALL' }, { ...payload, reason: '' }, { ...payload, email: 'a@example.test' }]) expect((await post(bad)).statusCode).toBe(400);
  const first = await post(payload);
  expect(first.statusCode, first.payload).toBeLessThan(300);
  const again = await post(payload);
  expect(JSON.parse(again.payload)).toMatchObject({ accepted: true, duplicate: true, seq: JSON.parse(first.payload).seq });
  expect(audit.entries).toHaveLength(1);
  expect(audit.entries[0]!.record.payload).toMatchObject({ ...payload, actorRole: 'system' });
});

test('S-T62 ⑫ 오픈 미루기의 두 시각·사유·파트너 확인이 감사 기록에 한 줄로 남고, commander가 아니거나 확인이 비면 400이다(ADR-0706)', async () => {
  const token = `it-${randomUUID()}`;
  vi.stubEnv('PEAKET_INTERNAL_TOKEN', token);
  const audit = new MemoryAuditChain();
  const occurredAt = '2026-12-31T10:45:00.000Z';
  const svc = await createService({ name: 'ops-svc', module: AppModule.register({ memory: true, auditChain: audit }), env: { PEAKET_ENV: 'ci' }, clock: fakeClock({ now: Date.parse(occurredAt) }), logDestination: quiet(), adminAuthz: new FakeIdentity() });
  opened.push(svc);
  const recordId = randomUUID();
  const payload = { eventId: randomUUID(), promoterId: randomUUID(), actorAccountId: randomUUID(), role: 'commander', fromOpenAt: '2026-12-31T11:00:00.000Z', toOpenAt: '2026-12-31T11:30:00.000Z', reason: '결제사 장애', partnerConfirmation: '담당자 전화 확인' };
  const post = (p: Record<string, unknown>) =>
    svc.http.inject({
      method: 'POST',
      url: '/internal/v1/ops/audit-records',
      headers: { 'x-peaket-internal-token': token, 'content-type': 'application/json' },
      payload: JSON.stringify({ eventKey: `event-open-delay:${recordId}`, recordType: 'EVENT_OPEN_DELAYED', recordId, occurredAt, payload: p }),
    });
  for (const bad of [{ ...payload, role: 'operator' }, { ...payload, partnerConfirmation: '' }, { ...payload, toOpenAt: '내일' }]) expect((await post(bad)).statusCode).toBe(400);
  const r = await post(payload);
  expect(r.statusCode, r.payload).toBeLessThan(300);
  expect(audit.entries.map((e) => e.record.payload)).toEqual([expect.objectContaining(payload)]);
});

test('XO-T3 ④ 추가 오픈의 등록과 취소가 감사 기록에 한 줄씩 남고, 모르는 역할이나 시각이 아니면 400이다(ADR-0707)', async () => {
  const token = `it-${randomUUID()}`;
  vi.stubEnv('PEAKET_INTERNAL_TOKEN', token);
  const audit = new MemoryAuditChain();
  const occurredAt = '2026-12-31T10:45:00.000Z';
  const svc = await createService({ name: 'ops-svc', module: AppModule.register({ memory: true, auditChain: audit }), env: { PEAKET_ENV: 'ci' }, clock: fakeClock({ now: Date.parse(occurredAt) }), logDestination: quiet(), adminAuthz: new FakeIdentity() });
  opened.push(svc);
  const common = { eventId: randomUUID(), promoterId: randomUUID(), actorAccountId: randomUUID(), opensAt: '2027-01-02T11:00:00.000Z' };
  const scheduled = { ...common, role: 'partner_admin', change: 'SCHEDULED' };
  const cancelled = { ...common, role: 'commander', change: 'CANCELLED', reason: '결제사 점검' };
  const post = (p: Record<string, unknown>) => {
    const recordId = randomUUID();
    return svc.http.inject({
      method: 'POST',
      url: '/internal/v1/ops/audit-records',
      headers: { 'x-peaket-internal-token': token, 'content-type': 'application/json' },
      payload: JSON.stringify({ eventKey: `event-extra-open:${recordId}`, recordType: 'EVENT_EXTRA_OPEN_CHANGED', recordId, occurredAt, payload: p }),
    });
  };
  for (const bad of [{ ...scheduled, role: 'operator' }, { ...scheduled, change: 'MOVED' }, { ...cancelled, reason: '' }, { ...scheduled, opensAt: '내일' }]) expect((await post(bad)).statusCode).toBe(400);
  for (const p of [scheduled, cancelled]) expect((await post(p)).statusCode).toBeLessThan(300);
  expect(audit.entries.map((e) => e.record.payload)).toEqual([expect.objectContaining(scheduled), expect.objectContaining(cancelled)]);
});
