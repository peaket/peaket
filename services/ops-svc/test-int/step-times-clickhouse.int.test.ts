// 단계 시각표의 조사 저장소 질의를 실제 ClickHouse에서 본다(FX-T25, ADR-0702). 답은 시드의 값에서 따로 구해 견준다.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { buildInvSeed, writeInvSeed } from '../../../tools/local/inv-seed/seed-inv.mjs';
import { migrateInv } from '../../inv-ingest/src/migrate.js';
import { ClickHouseGraphReader, ClickHouseStepTimes } from '../src/modules/investigations/index.js';
import { JOURNEY_STEPS } from '../src/modules/investigations/domain/step-times.js';
import { startClickHouse, type ClickHouseContainer } from './clickhouse.js';

const EVENT = '11111111-1111-7111-8111-111111111111';
const SHOW = '2030-01-01';
const FROZEN = Date.parse(`${SHOW}T10:00:00.000Z`);
const seed = buildInvSeed({ eventId: EVENT, performanceDate: SHOW });
const { accountIds, lateAccountId } = seed.bundles.together as { accountIds: string[]; lateAccountId: string };
const ACCOUNTS = [...accountIds, lateAccountId];

let ch: ClickHouseContainer;
let source: ClickHouseStepTimes;

beforeAll(async () => {
  ch = await startClickHouse();
  await migrateInv((sql) => ch.exec(sql), fileURLToPath(new URL('../../../data/clickhouse/inv', import.meta.url)), 'single', {
    inv_ingest_password: 'Ingest-Pa55word',
    inv_reader_password: 'Reader-Pa55word',
    inv_purger_password: 'Purger-Pa55word',
    inv_reducer_password: 'Reducer-Pa55word',
  });
  await writeInvSeed(seed, { url: ch.url, user: ch.user, password: ch.password });
  source = new ClickHouseStepTimes(new ClickHouseGraphReader({ baseUrl: ch.url, user: 'inv_reader', password: 'Reader-Pa55word', timeoutCapMs: 30_000 }));
}, 300_000);
afterAll(() => ch?.stop());

/** 시드에서 바로 구한 답: 계정의 여정에 든 다섯 단계와, 주문으로 이어지는 결제 시도 */
function expectedEvents(accounts: readonly string[]) {
  const journeyOwner = new Map<string, string>();
  for (const l of seed.links) if (accounts.includes(l.account_id) && l.journey_id) journeyOwner.set(l.journey_id, l.account_id);
  const orderJourney = new Map(seed.steps.filter((s) => s.order_id && s.journey_id).map((s) => [s.order_id, s.journey_id]));
  return seed.steps
    .filter((s) => (JOURNEY_STEPS as readonly string[]).includes(s.step))
    .map((s) => ({ step: s.step as string, atMs: Date.parse(s.ts), accountId: journeyOwner.get(s.journey_id || orderJourney.get(s.order_id)) }))
    .filter((e) => e.accountId !== undefined);
}
const keysOf = (events: readonly { accountId?: string; step: string; atMs: number }[]) => events.map((e) => `${e.accountId}:${e.step}:${e.atMs}`).sort();

test('FX-T25 ① 여정과 주문으로 이어 심어 둔 여섯 계정의 다섯 단계를 모두 읽고, 다른 계정의 것은 섞지 않는다', async () => {
  const events = await source.events({ eventId: EVENT, accountIds: ACCOUNTS, frozenAtMs: FROZEN });
  expect(keysOf(events)).toEqual(keysOf(expectedEvents(ACCOUNTS)));
  expect(new Set(events.map((e) => e.step))).toEqual(new Set(JOURNEY_STEPS));
  expect(await source.events({ eventId: EVENT, accountIds: ['없는 계정'], frozenAtMs: FROZEN })).toEqual([]);
});

test('FX-T25 고정한 뒤에 들어온 기록은 읽지 않고, 두 계정이 지난 여정은 누구의 것으로도 세지 않는다', async () => {
  const [one, two] = ACCOUNTS as [string, string];
  const before = await source.events({ eventId: EVENT, accountIds: [one, two], frozenAtMs: FROZEN });
  const late = { ...seed.steps.find((s) => s.step === 'HOLD_TRY' && before.some((e) => e.journeyId === s.journey_id))!, source_key: 'late:HOLD_TRY', ingested_at: new Date(FROZEN + 1).toISOString() };
  const journeyId = before[0]!.journeyId;
  const row = (table: string, value: object) => ch.exec(`INSERT INTO ${table} SETTINGS date_time_input_format = 'best_effort' FORMAT JSONEachRow\n${JSON.stringify(value)}\n`);
  await row('inv.inv_step', late);
  expect(keysOf(await source.events({ eventId: EVENT, accountIds: [one, two], frozenAtMs: FROZEN }))).toEqual(keysOf(before));
  const link = seed.links.find((l) => l.journey_id === journeyId && l.account_id)!;
  await row('inv.inv_link', { ...link, account_id: '다른 계정' });
  const after = await source.events({ eventId: EVENT, accountIds: [one, two], frozenAtMs: FROZEN });
  expect(after.some((e) => e.journeyId === journeyId)).toBe(false);
  expect(after.length).toBeGreaterThan(0);
});

test('FX-T25 ⑥ 행동 요약은 물은 여정의 것만 준다', async () => {
  const [sample] = seed.behaviors;
  const rows = await source.behaviors({ eventId: EVENT, journeyIds: [sample!.journey_id], frozenAtMs: FROZEN });
  expect(rows).toHaveLength(seed.behaviors.filter((b) => b.journey_id === sample!.journey_id).length);
  expect(rows[0]).toMatchObject({ journeyId: sample!.journey_id, screen: sample!.screen, atMs: Date.parse(sample!.ts), pointerMoves: sample!.pointer_moves });
  expect(await source.behaviors({ eventId: EVENT, journeyIds: [], frozenAtMs: FROZEN })).toEqual([]);
});
