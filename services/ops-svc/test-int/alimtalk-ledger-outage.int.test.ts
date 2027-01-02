// 관제가 꺼졌을 때 발송기가 앞서 읽은 알림톡 템플릿으로 계속 보내는지(ADR-0660, notify §4.12.4, N-T36 ㉛)와 긴급 중지한 회차 취소 템플릿이 문자로 가는지(ADR-0661, N-T45 ②).
// 장부는 실제 PostgreSQL에 붙은 진짜 ops-svc(HTTP 포트를 연다)이고, 읽는 쪽은 core-svc 원본의 장부 읽개와 고르기다. 시계와 카카오 심사만 가짜다.
import 'reflect-metadata';
import { createDatabase, createExternalHttpClient, createService, fakeClock, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { AlimtalkTemplates, HttpTemplateLedger } from '../../core-svc/src/modules/notify/index.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { MemoryNotificationTemplateProvider } from '../src/modules/notice-templates/index.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2027-01-02T03:00:00.000Z');
const TOKEN = 'ops-internal-alimtalk-outage';
const CHECKS = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10'];
const identity = new FakeIdentity();
const clock = fakeClock({ now: NOW });

let container: PostgresContainer | undefined;
let db: Database;
let svc: Awaited<ReturnType<typeof createService>> | undefined;
let baseUrl: string;

beforeAll(async () => {
  vi.stubEnv('PEAKET_INTERNAL_TOKEN', TOKEN);
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-alimtalk-outage-it', max: 4 });
  svc = await createService({ name: 'ops-svc', module: AppModule.register({ database: db, background: false, noticeTemplates: { provider: new MemoryNotificationTemplateProvider() } }), env: { PEAKET_ENV: 'ci' }, clock, logDestination: quiet(), adminAuthz: identity });
  baseUrl = await svc.http.listen({ host: '127.0.0.1', port: 0 });
}, 180_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await svc?.close().catch(() => undefined);
  await db?.close().catch(() => undefined);
  container?.stop();
});

const post = async (path: string, role: Parameters<FakeIdentity['ops']>[0], body: unknown = {}) => {
  const res = await svc!.http.inject({
    method: 'POST',
    url: `/v1/ops/notification-templates${path}`,
    headers: { ...identity.ops(role), 'content-type': 'application/json', 'idempotency-key': randomUUID() },
    payload: JSON.stringify(body),
  });
  if (res.statusCode >= 300) throw new Error(`${path} ${res.statusCode} ${res.payload}`);
  return JSON.parse(res.payload) as { templateId: string; providerTemplateId: string | null };
};

/** 등록 → 검토 → 제출 → 승인 → 사용 시작 */
async function activate(kind: string): Promise<{ templateId: string; providerTemplateId: string }> {
  const { templateId } = await post('', 'operator', { kind, locale: 'ko', version: 1 });
  await post(`/${templateId}/internal-review`, 'cs_lead', { decision: 'APPROVED', checklistVersion: 'v1', checks: CHECKS });
  await post(`/${templateId}/submissions`, 'operator');
  await post(`/${templateId}/provider-refresh`, 'operator');
  const { providerTemplateId } = await post(`/${templateId}/activation`, 'commander');
  return { templateId, providerTemplateId: providerTemplateId! };
}

describe('관제 장부와 발송기를 실제 HTTP로 잇는다', () => {
  test('N-T36 ㉛ N-T45 ② 긴급 중지한 취소 템플릿은 1분 뒤 알림톡에서 빠지고, 관제가 꺼져도 예매 확정은 앞서 읽은 템플릿으로 간다', async () => {
    const logs: Record<string, unknown>[] = [];
    const chooser = new AlimtalkTemplates({
      ledger: new HttpTemplateLedger(createExternalHttpClient({ provider: 'ops-svc', baseUrl, timeoutCapMs: 2_000 }), TOKEN),
      defaults: {},
      clock,
      log: (line) => logs.push(line),
    });
    // 문자로 가는 것은 고른 템플릿이 없다는 뜻이다(발송기의 문자 대체는 core-svc test/notify-cancellation-alimtalk.test.ts가 본다)
    const chosen = async (kind: string) => (await chooser.choose({ kind, locale: 'ko' }))?.templateId ?? '문자';

    const booking = await activate('BOOKING_CONFIRMED');
    const cancelled = await activate('EVENT_CANCELLATION_CONFIRMED');
    expect([await chosen('BOOKING_CONFIRMED'), await chosen('EVENT_CANCELLATION_CONFIRMED')]).toEqual([booking.providerTemplateId, cancelled.providerTemplateId]);

    await post(`/${cancelled.templateId}/retirement`, 'commander', { reason: '환불 안내가 틀렸습니다', emergency: true });
    clock.advance(60_000);
    expect([await chosen('BOOKING_CONFIRMED'), await chosen('EVENT_CANCELLATION_CONFIRMED')]).toEqual([booking.providerTemplateId, '문자']);

    // 관제를 끈다. 앞서 읽은 값의 수명(1분)이 지나 다시 읽으려 해도 연결되지 않는다
    await svc!.close();
    svc = undefined;
    clock.advance(60_000);
    expect([await chosen('BOOKING_CONFIRMED'), await chosen('EVENT_CANCELLATION_CONFIRMED')]).toEqual([booking.providerTemplateId, '문자']);
    expect(logs).toEqual([expect.objectContaining({ kind: 'notify-template-ledger-unreadable', using: 'last-read' })]);
  });
});
