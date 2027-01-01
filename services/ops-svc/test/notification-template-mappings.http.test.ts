// 발송기가 읽는 알림톡 템플릿 번호 경로(GET /internal/v1/notification-template-mappings, ADR-0394, ADR-0660, notify §4.12.4).
// 응답 모양은 core-svc test/alimtalk-templates.test.ts의 LEDGER와 같아야 한다(두 서비스가 같은 칸을 읽고 쓴다).
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { CodeNotificationTemplateCatalog } from '../src/modules/notice-templates/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-30T03:00:00.000Z');
const HOUR = 3_600_000;
const TOKEN = 'ops-internal-template-mappings';
const PATH = '/internal/v1/notification-template-mappings';
const CHECKS = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10'];
const identity = new FakeIdentity();

async function open() {
  const clock = fakeClock({ now: NOW });
  const svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, auditChain: new MemoryAuditChain() }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  const post = async (path: string, role: Parameters<FakeIdentity['ops']>[0], body: unknown = {}) => {
    const res = await svc.http.inject({
      method: 'POST',
      url: `/v1/ops/notification-templates${path}`,
      headers: { ...identity.ops(role), 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      payload: JSON.stringify(body),
    });
    if (res.statusCode >= 300) throw new Error(`${path} ${res.statusCode} ${res.payload}`);
    return JSON.parse(res.payload) as { templateId: string; providerTemplateId: string | null };
  };
  /** 등록 → 검토 → 제출 → 승인 → 활성. 제공자가 준 번호를 돌려준다 */
  const activate = async (kind: string, version = 1) => {
    const { templateId } = await post('', 'operator', { kind, locale: 'ko', version });
    await post(`/${templateId}/internal-review`, 'cs_lead', { decision: 'APPROVED', checklistVersion: 'v1', checks: CHECKS });
    await post(`/${templateId}/submissions`, 'operator');
    await post(`/${templateId}/provider-refresh`, 'operator');
    const active = await post(`/${templateId}/activation`, 'commander');
    return { templateId, providerTemplateId: active.providerTemplateId };
  };
  const read = (headers: Record<string, string> = { 'x-peaket-internal-token': TOKEN }) => svc.http.inject({ method: 'GET', url: PATH, headers });
  return { clock, svc, post, activate, read };
}

let h: Awaited<ReturnType<typeof open>>;
beforeEach(async () => {
  vi.stubEnv('PEAKET_INTERNAL_TOKEN', TOKEN);
  h = await open();
});
afterEach(async () => {
  await h.svc.close();
  vi.unstubAllEnvs();
});

describe('알림톡 템플릿 번호 읽기', () => {
  test('N-T36 ㉓ 내부 토큰이 없거나 틀리면 403이고, 활성한 적이 없으면 빈 목록이다', async () => {
    expect((await h.read({})).statusCode).toBe(403);
    expect((await h.read({ 'x-peaket-internal-token': 'wrong' })).statusCode).toBe(403);
    await h.post('', 'operator', { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 });
    const res = await h.read();
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(JSON.parse(res.payload)).toEqual({ items: [], managed: [] });
  });

  test('N-T36 ㉔ 사용 중 버전을 바꾸면 새 번호가 ACTIVE로, 앞 번호는 24시간 동안만 RETIRED로 나온다', async () => {
    const v1 = await h.activate('BOOKING_CONFIRMED', 1);
    h.clock.advance(HOUR);
    const v2 = await h.activate('BOOKING_CONFIRMED', 2);
    expect(v2.providerTemplateId).not.toBe(v1.providerTemplateId);
    const active = { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 2, providerTemplateId: v2.providerTemplateId, status: 'ACTIVE', retiredAt: null };
    const managed = [{ kind: 'BOOKING_CONFIRMED', locale: 'ko' }];

    const body = JSON.parse((await h.read()).payload) as { items: { version: number }[]; managed: unknown };
    expect({ ...body, items: body.items.sort((a, b) => a.version - b.version) }).toEqual({
      items: [{ kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1, providerTemplateId: v1.providerTemplateId, status: 'RETIRED', retiredAt: '2026-12-30T04:00:00.000Z' }, active],
      managed,
    });

    h.clock.advance(24 * HOUR);
    expect(JSON.parse((await h.read()).payload)).toEqual({ items: [active], managed });
  });

  test('N-T36 ㉕ 긴급 중지한 번호는 바로 빠지고, 그 종류는 장부가 맡은 종류로 남는다', async () => {
    const cancelled = await h.activate('EVENT_CANCELLATION_CONFIRMED');
    const booking = await h.activate('BOOKING_CONFIRMED');
    await h.post(`/${cancelled.templateId}/retirement`, 'commander', { reason: '환불 안내가 틀렸습니다', emergency: true });
    await h.post(`/${booking.templateId}/retirement`, 'commander', { reason: '문구를 다시 정합니다', emergency: false });

    const body = JSON.parse((await h.read()).payload) as { items: unknown[]; managed: { kind: string }[] };
    expect(body.items).toEqual([
      { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1, providerTemplateId: booking.providerTemplateId, status: 'RETIRED', retiredAt: '2026-12-30T03:00:00.000Z' },
    ]);
    expect(body.managed.map((m) => m.kind).sort()).toEqual(['BOOKING_CONFIRMED', 'EVENT_CANCELLATION_CONFIRMED']);
  });

  test('N-T35 ⑨ 등록할 수 있는 종류의 이름은 발송기가 쓰는 이름(core-svc FanNoticeKind)과 같다', () => {
    const kinds = new Set(CodeNotificationTemplateCatalog.fromEnv({}).list().map((d) => d.kind));
    expect([...kinds].sort()).toEqual(['BOOKING_CONFIRMED', 'EVENT_CANCELLATION_CONFIRMED', 'TICKET_EXCHANGED_TO_PAPER']);
  });
});
