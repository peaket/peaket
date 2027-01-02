// 판매 시작 시간대의 단계별 목표 내보내기(ADR-0726, A-T28 ⑨). 지표 창고의 답만 바꿔 끼우고 읽기·계산·파일 쓰기는 진짜다.
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { PrometheusQuery } from '../src/modules/live/index.js';
import { exportSloRecords, FileOpsRecordIntake, type OnsaleOpens, PrometheusSloSource } from '../src/modules/ops-records/index.js';

const MIN = 60_000;
const NOW = Date.parse('2027-01-02T12:00:00.000Z');
const OPENS = NOW - 90 * MIN;
const EVENT = '0194f726-0000-7000-8000-000000000001';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'peaket-slo-export-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

type Answers = Record<'requests' | 'errors' | 'budget', Record<string, string>>;
/** 쿼리마다 단계별 값을 돌려주는 지표 창고. 물은 시각과 창도 적는다 */
function prometheus(answers: Answers, asked: { query: string; time: number }[] = []) {
  return new PrometheusQuery({
    request: async ({ query }) => {
      const q = query as { query: string; time: number };
      asked.push(q);
      const values = answers[q.query.includes('slo_requests') ? 'requests' : q.query.includes('slo_errors') ? 'errors' : 'budget'];
      return new Response(JSON.stringify({ status: 'success', data: { result: Object.entries(values).map(([journey, v]) => ({ metric: { journey }, value: [q.time, v] })) } }), { status: 200 });
    },
  });
}
const opensOf = (...rows: Awaited<ReturnType<OnsaleOpens['opensBetween']>>): OnsaleOpens => ({ opensBetween: async (from, to) => rows.filter((r) => r.opensAtMs >= from && r.opensAtMs < to) });
const written = async () => {
  const folder = join(dir, 'ops-slo');
  const files = await readdir(folder).catch(() => []);
  return Promise.all(files.map(async (f) => (await readFile(join(folder, f), 'utf8')).trimEnd().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>)));
};
const run = (opens: OnsaleOpens, query: PrometheusQuery, errors: string[] = []) =>
  exportSloRecords({ opens, slo: new PrometheusSloSource(query), intake: new FileOpsRecordIntake(dir), nowMs: NOW, onError: (eventId) => errors.push(eventId) });

test('A-T28 ⑨ 창이 끝난 회차만, 판매 시작 10분 전부터 60분 뒤까지의 요청·실패·목표를 단계마다 한 줄로 쓴다', async () => {
  const asked: { query: string; time: number }[] = [];
  const query = prometheus({ requests: { hold: '9999.6', queue_entry: '1000', detail: '50' }, errors: { hold: '2.2', queue_entry: '0' }, budget: { hold: '0.0005', queue_entry: '0.001', detail: '0.01' } }, asked);
  const stillRunning = { eventId: '0194f726-0000-7000-8000-000000000002', opensAtMs: NOW - 59 * MIN };
  const extraOpen = { eventId: EVENT, opensAtMs: NOW - 80 * MIN, extra: true };
  expect(await run(opensOf({ eventId: EVENT, opensAtMs: OPENS }, stillRunning, extraOpen), query)).toEqual({ events: 1, failed: 0 });

  const window = { event_id: EVENT, window_from: new Date(OPENS - 10 * MIN).toISOString(), window_to: new Date(OPENS + 60 * MIN).toISOString() };
  // detail은 실패 기록이 없어 모르는 단계다. 0으로 쓰지 않는다
  expect(await written()).toEqual([[{ ...window, journey: 'hold', requests: 10_000, errors: 2, target: 0.9995 }, { ...window, journey: 'queue_entry', requests: 1_000, errors: 0, target: 0.999 }]]);
  expect(asked.map((a) => a.time)).toEqual([0, 0, 0].map(() => (OPENS + 60 * MIN) / 1_000));
  expect(asked[0]!.query).toContain('[70m]');
});

test('A-T28 ⑨ 지표 창고에 기록이 없으면 파일을 쓰지 않고, 닿지 못하면 실패로 세어 다음 실행이 다시 한다', async () => {
  const opens = opensOf({ eventId: EVENT, opensAtMs: OPENS });
  expect(await run(opens, prometheus({ requests: {}, errors: {}, budget: { hold: '0.0005' } }))).toEqual({ events: 1, failed: 0 });
  expect(await written()).toEqual([]);

  const errors: string[] = [];
  const down = new PrometheusQuery({ request: async () => { throw new Error('ECONNREFUSED'); } });
  expect(await run(opens, down, errors)).toEqual({ events: 1, failed: 1 });
  expect(errors).toEqual([EVENT]);
});
