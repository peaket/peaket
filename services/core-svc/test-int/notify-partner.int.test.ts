// F-06-3-notice N-T38 ①②③⑥ C-14·C-20~C-23: 파트너 알림 원장·권한·워커 겹침을 실제 PostgreSQL 18에서 본다(시험 담당, 2026-12-14).
// 정본: docs/features/notify.md §4.16·§14 N-T38 ⑥, docs/data.md partner_notification·§5, docs/security/asvs/notify.md '설계 상태(2026-12-14, F-06-3-notice)', ADR-0468. 계획 §2.1·§4.1.
// 운영과 같은 그룹 역할의 로그인 사용자로 붙는다. 판매자 행은 관리자가 넣는다. 가짜는 메일 대행과 시계뿐이고, C-23은 파일 대역을 쓴다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, createService, type Database, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { DrizzlePartnerNoticeStore, FakeMailTransport, PartnerNotificationWorker, type FanNotifyWiring } from '../src/modules/notify/index.js';
import type { MailMessage } from '../src/modules/notify/domain/fan-notify-ports.js';
import { OPTOUT_KEY } from '../test/fan-notify-support.js';
import { partnerNoticeCases } from '../test/partner-notice-store-contract.js';
import { INTERNAL_TOKEN, NOW, noticeBody, noticeIdOf, PATH } from '../test/partner-notice-support.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

let pg: PostgresContainer | undefined;
let admin: Database;
let notify: Database;
let notifyB: Database;
const role = {} as Record<'core_app' | 'core_partner' | 'core_ops' | 'core_maintenance', Database>;
const closing: (() => Promise<unknown>)[] = [];

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-notice-int-admin', max: 4 });
  notify = await loginFor(admin, pg, 'core_notify_notice_a', 'core_notify', 4);
  notifyB = await loginFor(admin, pg, 'core_notify_notice_b', 'core_notify', 4);
  for (const name of ['core_app', 'core_partner', 'core_ops', 'core_maintenance'] as const) role[name] = await loginFor(admin, pg, `${name}_notice`, name, 2);
}, 240_000);
afterAll(async () => {
  for (const close of closing.reverse()) await close().catch(() => undefined);
  await Promise.allSettled([notify?.close(), notifyB?.close(), ...Object.values(role).map((d) => d.close()), admin?.close()]);
  pg?.stop();
});
beforeEach(async () => {
  await admin.pool.query('delete from partner_notification');
});

/** 이름·전화·주소까지 든 판매자 한 명 */
const seller = async (email: string | null = 'owner@seller.example'): Promise<string> => {
  const id = randomUUID();
  await admin.pool.query("insert into promoter (id, legal_name, representative, address, phone, email, business_reg_no) values ($1, '(주)비밀상호', '김대표', '서울시 중구 1', '02-1234-5678', $2, '123-45-67890')", [id, email]);
  return id;
};
const insertNotice = async (promoterId: string): Promise<string> => {
  const key = noticeIdOf(randomUUID(), promoterId);
  await admin.pool.query(
    "insert into partner_notification (dedup_key, kind, promoter_id, vars, status, attempts, next_attempt_at, expires_at, created_at) values ($1, 'PAYOUT_POSTPONED', $2, $3, 'PENDING', 0, $4, $5, $4)",
    [key, promoterId, JSON.stringify({ payoutDate: '2026-12-02' }), new Date(NOW), new Date('2026-12-02T15:00:00Z')],
  );
  return key;
};
/** 쿼리의 결과: 바뀐 행 수, 또는 거부된 SQLSTATE. DB 오류가 아니면 그 글을 돌려 단언 차이에 드러낸다 */
const run = (db: Database, text: string, params: unknown[] = []): Promise<number | null | string> =>
  db.pool.query(text, params).then(
    (r) => r.rowCount,
    (e: unknown) => (e as { code?: string }).code ?? `DB 오류 아님: ${String(e)}`,
  );
const DENIED = '42501';

async function service(o: { mail?: FakeMailTransport; mailDir?: string }) {
  const env = {
    PEAKET_ENV: 'ci',
    PEAKET_INTERNAL_TOKEN: INTERNAL_TOKEN,
    ...(o.mailDir ? { PEAKET_NOTIFY_MAIL_PROVIDER: 'file', PEAKET_NOTIFY_MAIL_DIR: o.mailDir } : {}),
  };
  const fanNotify: FanNotifyWiring = { optOutKey: OPTOUT_KEY, ...(o.mail ? { mail: o.mail } : {}) };
  const svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ database: role.core_app, notifyDatabase: notify, partnerDatabase: role.core_partner, media: testMedia(), notify: { fanNotify, env } }),
    env,
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
  closing.push(() => svc.close());
  const post = (body: unknown) => svc.http.inject({ method: 'POST', url: PATH, headers: { 'content-type': 'application/json', 'x-peaket-internal-token': INTERNAL_TOKEN }, payload: JSON.stringify(body) });
  return { svc, post, worker: svc.app.get(PartnerNotificationWorker) };
}

describe('F-06-3 NOTICE N-T38 파트너 알림 원장(실제 PostgreSQL)', () => {
  test.each(partnerNoticeCases)('F-06-3 NOTICE N-T38 ①②③ C-14 $name', async ({ run: runCase }) => {
    await runCase({ store: new DrizzlePartnerNoticeStore(notify), seller });
  });

  test('F-06-3 NOTICE N-T38 ⑥ C-20 발송기 역할은 판매자의 ID·이메일만 읽고 고치지 못한다 [ASVS v5.0.0-8.4.1]', async () => {
    const id = await seller();
    expect(await run(notify, 'select id, email from promoter where id = $1', [id])).toBe(1);
    for (const column of ['legal_name', 'representative', 'address', 'phone', 'business_reg_no', 'mail_order_report_no', 'commission_rate_bp', '*']) {
      expect({ column, got: await run(notify, `select ${column} from promoter where id = $1`, [id]) }).toEqual({ column, got: DENIED });
    }
    expect(await run(notify, "update promoter set email = 'x@example.com' where id = $1", [id])).toBe(DENIED);
    expect(await run(notify, 'delete from promoter where id = $1', [id])).toBe(DENIED);
  });

  test('F-06-3 NOTICE N-T38 ⑥ C-20 발송기 역할은 결과 칸만 고치고, 열쇠·종류·판매자·변수·기한은 고치거나 지우지 못한다 [ASVS v5.0.0-8.4.1]', async () => {
    const key = await insertNotice(await seller());
    const set: Record<string, unknown> = { status: 'RETRYING', attempts: 1, next_attempt_at: new Date(NOW), lease_until: new Date(NOW), last_error: 'retryable', provider_message_id: 'ses-1' };
    for (const [column, value] of Object.entries(set)) expect({ column, got: await run(notify, `update partner_notification set ${column} = $2 where dedup_key = $1`, [key, value]) }).toEqual({ column, got: 1 });
    expect(await run(notify, "update partner_notification set status = 'SENT', finished_at = $2 where dedup_key = $1", [key, new Date(NOW)])).toBe(1);

    const fixed: Record<string, unknown> = { dedup_key: 'other', kind: 'OTHER', promoter_id: await seller(), vars: '{}', expires_at: new Date(NOW), created_at: new Date(NOW) };
    for (const [column, value] of Object.entries(fixed)) expect({ column, got: await run(notify, `update partner_notification set ${column} = $2 where dedup_key = $1`, [key, value]) }).toEqual({ column, got: DENIED });
    expect(await run(notify, 'delete from partner_notification')).toBe(DENIED);
  });

  test('F-06-3 NOTICE N-T38 ⑥ C-20 팬·파트너·운영 역할은 원장을 읽지도 쓰지도 못하고, 정비 역할은 읽고 지우기만 한다 [ASVS v5.0.0-8.4.1]', async () => {
    const promoterId = await seller();
    await insertNotice(promoterId);
    const insert = "insert into partner_notification (dedup_key, kind, promoter_id, vars, status, attempts, next_attempt_at, expires_at, created_at) values ('payout-postponed:x', 'PAYOUT_POSTPONED', $1, '{\"payoutDate\":\"2026-12-02\"}', 'PENDING', 0, now(), now(), now())";
    for (const name of ['core_app', 'core_partner', 'core_ops'] as const) {
      const got = {
        select: await run(role[name], 'select dedup_key from partner_notification'),
        insert: await run(role[name], insert, [promoterId]),
        update: await run(role[name], "update partner_notification set status = 'SENT'"),
        delete: await run(role[name], 'delete from partner_notification'),
      };
      expect({ name, ...got }).toEqual({ name, select: DENIED, insert: DENIED, update: DENIED, delete: DENIED });
    }
    expect(await run(role.core_maintenance, 'select dedup_key from partner_notification')).toBe(1);
    expect(await run(role.core_maintenance, "update partner_notification set status = 'SENT'")).toBe(DENIED);
    expect(await run(role.core_maintenance, insert, [promoterId])).toBe(DENIED);
    expect(await run(role.core_maintenance, 'delete from partner_notification')).toBe(1);
    const rls = await admin.pool.query<{ relrowsecurity: boolean }>("select relrowsecurity from pg_class where oid = 'partner_notification'::regclass");
    expect(rls.rows).toEqual([{ relrowsecurity: true }]);
  });

  test('F-06-3 NOTICE N-T38 ⑥ C-21 두 워커가 함께 돌아도 행 스무 개에 메일 스무 통이고 같은 열쇠가 두 번 나가지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    const ids = await Promise.all(Array.from({ length: 20 }, async () => insertNotice(await seller(`owner-${randomUUID()}@seller.example`))));
    // 먼저 보내기 시작한 워커는 다른 워커도 보내기 시작했거나 바퀴를 끝낼 때까지 멈춰 있다. 임대가 없으면 둘 다 같은 행을 들고 만난다
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sending = new Set<string>();
    const sent: MailMessage[] = [];
    const workerOf = (name: string, db: Database) =>
      new PartnerNotificationWorker({
        store: new DrizzlePartnerNoticeStore(db),
        clock: fakeClock({ now: NOW }),
        mail: {
          send: async (m) => {
            sending.add(name);
            if (sending.size === 2) release();
            await released;
            sent.push(m);
            return { providerMessageId: `it-${sent.length}` };
          },
        },
      });
    await Promise.all([['a', notify], ['b', notifyB]].map(([name, db]) => workerOf(name as string, db as Database).processRound(new Date(NOW)).finally(release)));
    expect(sent.map((m) => m.messageKey).sort()).toEqual([...ids].sort());
    const rows = await admin.pool.query<{ status: string; n: number }>('select status, count(*)::int as n from partner_notification group by status');
    expect(rows.rows).toEqual([{ status: 'SENT', n: 20 }]);
  });

  test('F-06-3 NOTICE N-T38 ⑥ C-22 같은 열쇠의 요청 열 개가 함께 와도 행 하나이고 모두 202다 [ASVS v5.0.0-2.3.4]', async () => {
    const { post } = await service({ mail: new FakeMailTransport() });
    const body = noticeBody(await seller());
    const replies = await Promise.all(Array.from({ length: 10 }, () => post(body)));
    expect(replies.map((r) => r.statusCode)).toEqual(Array.from({ length: 10 }, () => 202));
    const parsed = replies.map((r) => JSON.parse(r.payload) as { created: number; duplicate: number });
    expect({ created: parsed.reduce((n, r) => n + r.created, 0), duplicate: parsed.reduce((n, r) => n + r.duplicate, 0) }).toEqual({ created: 1, duplicate: 9 });
    expect(await run(admin, 'select 1 from partner_notification')).toBe(1);
    // 실제 표에서도 없는 판매자는 422이고 행이 없다
    const unknown = await post(noticeBody(randomUUID()));
    expect(unknown.statusCode, unknown.payload).toBe(422);
    expect(await run(admin, 'select 1 from partner_notification')).toBe(1);
  });

  test('BX-T17 ⑨ 끝나지 않은 매표소 판매 알림은 알림함과 메일 원장에 한 줄씩 들어간다', async () => {
    const { post } = await service({ mail: new FakeMailTransport() });
    const promoterId = await seller();
    const [placeId, productionId, eventId] = [randomUUID(), randomUUID(), randomUUID()];
    await admin.pool.query("insert into place (id, name, address, region, created_by) values ($1, '피켓홀', '서울 어딘가 1', '서울', $2)", [placeId, randomUUID()]);
    await admin.pool.query("insert into production (id, promoter_id, place_id, title, genre) values ($1, $2, $3, '겨울 콘서트', '콘서트')", [productionId, promoterId, placeId]);
    await admin.pool.query("insert into event (id, production_id, promoter_id, open_at, starts_at, ends_at) values ($1, $2, $3, '2027-01-20T11:00:00Z', '2027-02-24T10:00:00Z', '2027-02-24T12:00:00Z')", [eventId, productionId, promoterId]);
    const body = { noticeId: `box-office-unsettled:${eventId}:${promoterId}`, type: 'BOX_OFFICE_UNSETTLED', promoterId, eventId };
    for (const _ of [1, 2]) expect((await post(body)).statusCode).toBe(202);
    const rows = async (columns: string, table: string) => (await admin.pool.query(`select ${columns} from ${table} where promoter_id = $1`, [promoterId])).rows;
    expect(await rows('kind, target_id', 'partner_inbox')).toEqual([{ kind: 'BOX_OFFICE_UNSETTLED', target_id: productionId }]);
    expect(await rows('kind, vars', 'partner_notification')).toEqual([{ kind: 'BOX_OFFICE_UNSETTLED', vars: { eventTitle: '겨울 콘서트' } }]);
  });

  test('F-06-3 NOTICE N-T38 ②④ C-23 입구에서 메일 파일까지 한 줄이 가고, 원장의 어느 칸에도 주소가 없다 [ASVS v5.0.0-14.2.4]', async () => {
    const mailDir = mkdtempSync(join(tmpdir(), 'notice-mail-'));
    try {
      const { post, worker } = await service({ mailDir });
      const body = noticeBody(await seller('owner.park@seller.example'));
      expect((await post(body)).statusCode).toBe(202);
      await worker.processRound(new Date(NOW));
      await worker.processRound(new Date(NOW + 60_000));
      const lines = readFileSync(join(mailDir, 'notification-mail.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as MailMessage);
      expect(lines.map((m) => ({ to: m.to, messageKey: m.messageKey }))).toEqual([{ to: 'owner.park@seller.example', messageKey: body['noticeId'] }]);
      const [row] = (await admin.pool.query<{ status: string; whole: string }>('select status, partner_notification::text as whole from partner_notification')).rows;
      expect(row!.status).toBe('SENT');
      for (const leaked of ['owner.park', 'seller.example', '비밀상호', '정산 지급일이']) expect(row!.whole, leaked).not.toContain(leaked);
    } finally {
      rmSync(mailDir, { recursive: true, force: true });
    }
  });
});
