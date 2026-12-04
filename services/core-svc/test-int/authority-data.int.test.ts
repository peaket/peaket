// core-svc 수사기관 자료 원천 AuthorityDataService 통합 시험(실제 PostgreSQL 18, C-T77 ②④, docs/features/control-tower.md §9·§14 C-T77,
// ADR-0430 결정 2~5, 계획 docs/review/plans/F-03-8-src-b.md §4.2·§5, 감독 결정 T-2).
// - 짝 시험 묶음(test/authority-store-contract.ts)을 DB 저장소(DrizzleAuthorityPosts)로 돈다. 저장소는 운영과 같은 앱 역할(core_app) 로그인으로 잇고
//   (계획 §4.2: 후기 모듈이 쓰는 것과 같은 core_app 연결), 씨앗은 관리자 연결의 SQL로 넣는다(유스케이스를 거치지 않는다).
// - DB에만 있는 칸(작성자 표시·안내 표시·내용 지문·주문 참조, 신고 표의 신고 계정·신고 내용, 조치 표의 조치 사유·지문)의 카나리아가
//   응답에 없는지 처리기를 DB 저장소로 올려 본다(ADR-0173 결정 6, proto 머리 주석).
// - 시작 파일(main.ts) 조립은 test/core-grpc-services.test.ts가 목록·소스 경계로 본다(main.ts를 띄우는 시험은 무거워 -stage).
// 데드라인(57014 → DEADLINE_EXCEEDED)은 업무 SQL을 바꾸지 않고 결정적으로 재현할 길이 없어 넣지 않았다(F-03-8-src-a와 같음, '실패 확인' 절).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { DrizzleAuthorityPosts } from '../src/modules/authority-data/index.js';
import {
  BASE_MS,
  type CoreSeed,
  closeAllServed,
  DAY,
  describeAuthorityStoreContract,
  POSTS,
  post,
  postRow,
  requestId,
  serveAuthority,
} from '../test/authority-store-contract.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

let pg: PostgresContainer;
let admin: Database;
let app: Database;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-authority-data-test-admin', max: 4 });
  app = await loginFor(admin, pg, 'ct77_core_app', 'core_app', 4);
}, 180_000);

afterAll(async () => {
  await closeAllServed();
  await app?.close();
  await admin?.close();
  pg?.stop();
});

afterEach(closeAllServed);

/** DB에만 있는 review 칸. 주지 않으면 평범한 값을 채운다 */
interface DbOnly {
  authorDisplay?: string;
  notice?: 'RIGHTS_TEMP' | 'POLICY' | null;
  contentFingerprint?: string;
  basisOrderId?: string;
}

/** 메모리 씨앗과 같은 값을 review 표에 넣는다(필수 칸은 따로 채운다). 지운 후기는 지운 시각을 함께 넣는다 */
async function seedDb(seed: CoreSeed, dbOnly: ReadonlyMap<string, DbOnly> = new Map()): Promise<void> {
  const x = seed.map((p) => dbOnly.get(p.id) ?? {});
  await admin.pool.query(
    `insert into review (id, event_id, account_id, basis_order_id, rating, body, status, notice, content_fingerprint, author_display, created_at, updated_at, deleted_at)
     select id, event_id, account_id, basis_order_id, 4, body, status, notice, fingerprint, author_display, created_at, created_at,
            case when status = 'DELETED' then created_at end
     from unnest($1::uuid[], $2::uuid[], $3::uuid[], $4::uuid[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::timestamptz[])
       as t(id, event_id, account_id, basis_order_id, body, status, notice, fingerprint, author_display, created_at)`,
    [
      seed.map((p) => p.id),
      seed.map((p) => p.eventId),
      seed.map((p) => p.accountId),
      x.map((d) => d.basisOrderId ?? randomUUID()),
      seed.map((p) => p.body),
      seed.map((p) => p.status),
      x.map((d) => d.notice ?? null),
      seed.map((p, i) => x[i]!.contentFingerprint ?? `fp-${p.id}`),
      x.map((d) => d.authorDisplay ?? '김**'),
      seed.map((p) => p.createdAt.toISOString()),
    ],
  );
}

describeAuthorityStoreContract('PostgreSQL 저장소(core_app)', async (seed) => {
  await seedDb(seed);
  return new DrizzleAuthorityPosts(app);
});

describe('C-T77 core DB 저장소', () => {
  test('C-T77 ④ core 금지 칸(DB에만 있는 칸): 작성자 표시·안내 표시·내용 지문·주문 참조, 신고 계정·신고 내용, 조치 사유의 카나리아가 응답 어디에도 없고 행은 후기 칸 그대로다', async () => {
    const tag = () => randomUUID().slice(0, 8);
    const A = randomUUID();
    const reported = post({ accountId: A, createdAt: new Date(BASE_MS), status: 'HIDDEN', body: '신고를 받아 숨겨진 후기 본문.' });
    const plain = post({ accountId: A, createdAt: new Date(BASE_MS + DAY), body: '평범한 후기 본문.' });
    const reviewCanary: DbOnly = { authorDisplay: `CANARY-AUTHOR-${tag()}`, notice: 'RIGHTS_TEMP', contentFingerprint: `CANARY-FP-${tag()}`, basisOrderId: randomUUID() };
    await seedDb([reported, plain], new Map([[reported.id, reviewCanary]]));
    // 신고(신고 계정·신고 내용)와 운영 조치(조치 사유·지문)
    const reporter = randomUUID();
    const reportDetail = `CANARY-REPORT-${tag()}`;
    const takedownFp = `CANARY-TAKEDOWN-${tag()}`;
    await admin.pool.query(
      `insert into content_report (id, target_id, reporter_account_id, category, detail, created_at, purge_at)
       values ($1, $2, $3, 'ILLEGAL_FILMING', $4, $5, $6)`,
      [randomUUID(), reported.id, reporter, reportDetail, new Date(BASE_MS + 1_000), new Date(BASE_MS + 365 * DAY)],
    );
    await admin.pool.query(`insert into takedown_action (id, review_id, reason, content_fingerprint, hidden_at) values ($1, $2, 'FILMING_HOLD', $3, $4)`, [
      randomUUID(),
      reported.id,
      takedownFp,
      new Date(BASE_MS + 2_000),
    ]);
    const s = await serveAuthority(new DrizzleAuthorityPosts(app));

    const page = await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: [A], item: POSTS, cursor: '' });
    expect(page).toEqual({ rows: [reported, plain].map(postRow), next_cursor: '' });
    const body = JSON.stringify(page);
    for (const v of ['CANARY', reviewCanary.basisOrderId!, reporter, 'ILLEGAL_FILMING', 'FILMING_HOLD', 'RIGHTS_TEMP']) expect(body).not.toContain(v);
  });
});
