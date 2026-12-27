// 외부 게시물 수집본의 보존 끝 파기(docs/data.md §6 '외부 되팔이 게시물 수집본', ADR-0627, FX-T19). 실제 PostgreSQL 18, 앱 역할로 돈다.
// 지우면 안 되는 수집본을 남기는지를 먼저 본다.
import { randomUUID } from 'node:crypto';
import { createDatabase, DATA_ERASED_TOPIC, type Database } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { seedRow } from '../../../packages/platform/test-int/seed-row.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { DrizzleFraudEvidenceStore } from '../src/modules/investigations/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let pg: PostgresContainer;
let admin: Database;
let app: Database;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateOps(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'external-post-admin', max: 2 });
  await admin.pool.query("create role it_post_app login password 'it' in role ops_app");
  app = createDatabase({ url: pg.urlFor('it_post_app', 'it'), applicationName: 'external-post-app', max: 2 });
}, 300_000);
afterAll(async () => {
  await Promise.allSettled([app?.close(), admin?.close()]);
  pg?.stop();
});

const post = async (eventId: string): Promise<string> => {
  const id = randomUUID();
  await seedRow(admin, 'external_post', { id, event_id: eventId, source: 'MANUAL', scan_status: 'CLEAN' });
  return id;
};
/** 게시물 하나가 쓰인 사건. bundles는 그 사건의 증거 묶음 상태들이다 */
const usedBy = async (eventId: string, status: string, bundles: string[]): Promise<string> => {
  const [postId, caseId, clusterId] = [await post(eventId), randomUUID(), randomUUID()];
  await seedRow(admin, 'fraud_cluster', { id: clusterId, event_id: eventId });
  await seedRow(admin, 'fraud_case', { id: caseId, cluster_id: clusterId, event_id: eventId, status });
  await seedRow(admin, 'fraud_case_event', { case_id: caseId, seq: 1, kind: 'POST_MATCHED', detail: JSON.stringify({ postId }) });
  for (const s of bundles) await seedRow(admin, 'evidence_bundle', { id: randomUUID(), case_id: caseId, event_id: eventId, status: s });
  return postId;
};

test('FX-T19 ㉒ 진행 중인 사건, 증거 묶음이 남은 사건, 묶음을 아직 만들지 못한 조치 사건의 수집본은 남긴다', async () => {
  const eventId = randomUUID();
  await usedBy(eventId, 'INVESTIGATING', []);
  await usedBy(eventId, 'ACTIONED', ['DISPOSED', 'SEALED']);
  await usedBy(eventId, 'REVERSED', []);
  const free = [await post(eventId), await usedBy(eventId, 'CLEARED', []), await usedBy(eventId, 'ACTIONED', ['DISPOSED'])];
  const store = new DrizzleFraudEvidenceStore(app);
  expect((await store.listDisposablePosts(eventId, 10)).map((p) => p.postId).sort()).toEqual(free.sort());
  // 봉인 전 묶음은 그 회차의 게시물을 모두 옮겨 담아야 하므로 하나라도 있으면 아무것도 지우지 않는다
  await usedBy(eventId, 'ACTIONED', ['BUILDING']);
  expect(await store.listDisposablePosts(eventId, 10)).toEqual([]);
});

test('FX-T19 ㉓ V-T32 행과 파기 기록이 함께 남고, 둘이 함께 지워도 기록은 하나다', async () => {
  const eventId = randomUUID();
  const [gone, stays] = [await post(eventId), await post(eventId)];
  const store = new DrizzleFraudEvidenceStore(app);
  expect(await store.listPostEvents()).toContain(eventId);
  const both = await Promise.all([store.erasePost(gone, Date.now()), store.erasePost(gone, Date.now())]);
  expect(both.sort()).toEqual([false, true]);
  expect((await admin.pool.query('select id from external_post where event_id = $1', [eventId])).rows).toEqual([{ id: stays }]);
  const { rows } = await admin.pool.query("select convert_from(payload, 'UTF8')::jsonb -> 'refs' as refs from outbox where topic = $1", [DATA_ERASED_TOPIC]);
  expect(rows).toEqual([{ refs: [gone] }]);
});
