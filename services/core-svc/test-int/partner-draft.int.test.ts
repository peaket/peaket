// 임시저장(ADR-0607)을 실제 PostgreSQL 18과 운영과 같은 DB 역할로 본다. 공용 사례에 더해 행 보안, 5만 석 크기, 90일 정비를 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, type Database, ensureOutboxPartitions, fakeClock, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { DrizzlePartnerDraftImageLeftovers, MemoryImageObjectStore, sweepDraftImages } from '../src/modules/catalog/index.js';
import { coreMaintenanceTasks } from '../src/maintenance-tasks.js';
import { bodyOf, CONTENT, draftCalls, draftCases, type DraftDriver, processingInto } from '../test/partner-draft-contract.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const DAY = 86_400_000;
let container: PostgresContainer | undefined;
let admin: Database;
const roles: Database[] = [];
let d: DraftDriver;
const clock = fakeClock({ now: Date.parse('2026-12-27T00:00:00Z') });
const maintenanceNow = fakeClock({ now: clock.now() });

const role = async (name: Parameters<typeof loginFor>[3]) => {
  const db = await loginFor(admin, container!, `${name}_login`, name, 4);
  roles.push(db);
  return db;
};

beforeAll(async () => {
  container = await startPostgres();
  await migrateCore(container.url);
  admin = createDatabase({ url: container.url, applicationName: 'core-partner-draft-admin', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  const identity = new FakeIdentity();
  const objects = new MemoryImageObjectStore();
  const placeId = randomUUID();
  await admin.pool.query("insert into place (id, name, address, region, created_by) values ($1, '피켓홀', '서울 어딘가 1', '서울', $2)", [placeId, randomUUID()]);
  const [database, partnerDatabase, opsDatabase, notifyDatabase] = [await role('core_app'), await role('core_partner'), await role('core_ops'), await role('core_notify')];
  const svc = await createService({ name: 'core-svc', module: AppModule.register({ database, notifyDatabase, partnerDatabase, opsDatabase, media: testMedia({ store: objects, processing: processingInto(objects) }) }), env: { PEAKET_ENV: 'ci' }, clock, logDestination: quiet(), adminAuthz: identity });
  const seller = async () => {
    const id = randomUUID();
    await admin.pool.query("insert into promoter (id, legal_name) values ($1, '해오름컴퍼니')", [id]);
    return id;
  };
  const production = async (promoterId: string) => {
    const id = randomUUID();
    await admin.pool.query("insert into production (id, promoter_id, place_id, title, genre, sale_review) values ($1, $2, $3, '겨울 콘서트', '콘서트', 'DRAFT')", [id, promoterId, placeId]);
    return id;
  };
  d = { svc, identity, objects, seller, production };
}, 240_000);
afterAll(async () => {
  await d?.svc.close();
  await Promise.allSettled([...roles, admin].map((x) => x?.close()));
  container?.stop();
});

describe('ADR-0607 임시저장(실제 PostgreSQL)', () => {
  test.each(draftCases)('$name', ({ run }) => run(d), 60_000);

  test('PD-36 테넌트를 걸지 않은 연결과 팬·관제 역할은 초안을 읽지 못한다 [ASVS v5.0.0-8.4.1]', async () => {
    const seller = await d.seller();
    await draftCalls(d).put(d.identity.partner(seller), randomUUID(), 0);
    const [app, partner, ops] = roles;
    expect((await partner!.pool.query('select id from partner_draft where promoter_id = $1', [seller])).rows).toEqual([]);
    for (const db of [app!, ops!]) await expect(db.pool.query('select id from partner_draft')).rejects.toMatchObject({ code: '42501' });
  });

  test('PD-37 5만 석 좌석맵도 저장하고 그대로 연다', async () => {
    const me = d.identity.partner(await d.seller());
    const id = randomUUID();
    const [section] = CONTENT.seatmap.layout.sections;
    const seats = Array.from({ length: 50_000 }, (_, i) => ({ seatId: randomUUID(), row: String(Math.floor(i / 100) + 1), number: (i % 100) + 1, x: i % 500, y: i % 300 }));
    const content = { seatmap: { ...CONTENT.seatmap, layout: { ...CONTENT.seatmap.layout, sections: [{ ...section, seats }] } } };
    const saved = await draftCalls(d).put(me, id, 0, bodyOf({ content }));
    expect(saved.statusCode, saved.payload.slice(0, 300)).toBe(200);
    expect((await draftCalls(d).get(me, id)).json().content).toEqual(content);
  }, 60_000);

  test('PD-38 정비 일은 마지막 저장 뒤 90일이 지난 초안만 지운다', async () => {
    const me = d.identity.partner(await d.seller());
    const [old, fresh] = [randomUUID(), randomUUID()];
    await draftCalls(d).put(me, old, 0);
    clock.advance(DAY);
    await draftCalls(d).put(me, fresh, 0);
    maintenanceNow.advance(90 * DAY + 1);
    const task = coreMaintenanceTasks(await role('core_maintenance'), maintenanceNow, {}).tasks.find((t) => t.name === 'partner-draft-purge')!;
    await task.run();
    expect((await draftCalls(d).list(me)).json().items.map((x: { draftId: string }) => x.draftId)).toEqual([fresh]);
  });

  test('PD-39 정비 일은 담다가 끊긴 이미지와 초안이 지워진 이미지의 파일을 지우고, 쓰는 이미지는 남긴다', async () => {
    const maintenance = roles.at(-1)!;
    const sweep = (now: number) => sweepDraftImages(new DrizzlePartnerDraftImageLeftovers(maintenance), d.objects, now);
    // 앞 사례가 정비로 지운 초안의 이미지부터 치운다
    await sweep(clock.now());
    const me = d.identity.partner(await d.seller());
    const [kept, gone] = [randomUUID(), randomUUID()];
    const { put, putImage } = draftCalls(d);
    for (const id of [kept, gone]) {
      await put(me, id, 0, bodyOf());
      expect((await putImage(me, id, 'k1')).statusCode).toBe(200);
    }
    const idOf = async (draftId: string) => (await admin.pool.query('select id from partner_draft_image where draft_id = $1', [draftId])).rows[0].id as string;
    const [keptImage, goneImage] = [await idOf(kept), await idOf(gone)];
    // 요청이 파일을 지우지 못하고 초안만 지워진 것(90일 정비도 이렇다)
    await admin.pool.query('delete from partner_draft where id = $1', [gone]);
    const broken = randomUUID();
    await admin.pool.query("insert into partner_draft_image (id, promoter_id, account_id, draft_id, image_key, kind, width, height, created_at) select $1, promoter_id, account_id, id, 'k9', 'DETAIL', 1280, 1600, $2 from partner_draft where id = $3", [broken, new Date(clock.now()), kept]);
    await d.objects.putHidden(`hidden/draft/${broken}/640.webp`, new Uint8Array(1));
    expect(await sweep(clock.now())).toBe(1);
    expect(await sweep(clock.now() + DAY + 1)).toBe(1);
    const files = [...d.objects.hidden.keys()].join();
    expect([files.includes(keptImage), files.includes(goneImage), files.includes(broken)]).toEqual([true, false, false]);
  });
});
