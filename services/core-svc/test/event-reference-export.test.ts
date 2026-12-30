// A-T7 회차 기준 자료 내보내기(ADR-0664, docs/features/analytics.md §3.2). 폴더 수집 자리에 실제 파일을 쓴다.
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeClock } from '@peaket/platform';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { ExportEventReferences, analyticsIntakeFromEnv } from '../src/modules/catalog/index.js';

const EVENT = {
  event_id: '01a28a76-4104-7000-8000-000000000001', production_id: 'p-1', production_name: '겨울 음악회', genre: '콘서트', venue_id: 'v-1', venue_name: '피켓 홀',
  starts_at: '2027-01-11T10:00:00.000Z', open_at: '2027-01-02T11:00:00.000Z', sale_end_at: '2027-01-10T10:00:00.000Z', seat_count: 30, sale_policy: '{}', promoter_name: '피켓 기획', size_grade: 'SMALL',
};
const SEATS = [1, 2].map((n) => ({ event_id: EVENT.event_id, layout_version: 3, section_id: `S${n}`, section_name: `${n}구역`, tier_id: 'R', tier_name: 'R석', price: 90_000, seat_count: 15, seat_index_from: 1, seat_index_to: 15 }));

let dir = '';
beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), 'intake-'))));
afterEach(() => rm(dir, { recursive: true, force: true }));

const lines = async (sub: string) => Promise.all((await readdir(join(dir, sub))).map(async (name) => (await readFile(join(dir, sub, name), 'utf8')).trimEnd().split('\n').map((l) => JSON.parse(l) as object)));

test('A-T7 같은 회차 자료는 한 번만 쓰고, 내용이 바뀌면 새 파일을 더하며, 같은 좌석맵 판은 다시 쓰지 않는다', async () => {
  let event = EVENT;
  const intake = analyticsIntakeFromEnv({ PEAKET_ANALYTICS_INTAKE_DIR: dir })!;
  const exporter = () => new ExportEventReferences({ list: async () => [{ event, seats: SEATS }] }, intake, fakeClock());

  const first = exporter();
  expect(await first.run()).toBe(2);
  expect(await first.run()).toBe(0);
  // 프로세스가 다시 떠도 파일이 늘지 않는다
  await exporter().run();
  expect(await lines('ref-event')).toEqual([[EVENT]]);
  expect(await lines('ref-seat-map')).toEqual([SEATS]);

  event = { ...EVENT, starts_at: '2027-01-12T10:00:00.000Z' };
  await first.run();
  expect(await lines('ref-event')).toHaveLength(2);
  expect(await lines('ref-seat-map')).toHaveLength(1);
});

test('A-T7 오픈 30분 전부터 넘기고, 쓰지 못한 파일은 다음 바퀴에 다시 쓴다', async () => {
  const clock = fakeClock();
  const ranges: { openBefore: Date; startsAfter: Date }[] = [];
  let failing = true;
  const written: string[] = [];
  const exporter = new ExportEventReferences(
    { list: async (range) => (ranges.push(range), [{ event: EVENT, seats: [] }]) },
    { put: async (file) => { if (failing) throw new Error('수집 자리가 답하지 않는다'); written.push(file.path); } },
    clock,
  );
  await expect(exporter.run()).rejects.toThrow('수집 자리가 답하지 않는다');
  failing = false;
  expect(await exporter.run()).toBe(1);
  expect(written).toHaveLength(1);
  expect(ranges[0]!.openBefore.getTime() - clock.now()).toBe(30 * 60_000);
});

test('A-T7 버킷과 폴더를 함께 주면 시작하지 않고, 둘 다 없으면 내보내지 않는다', () => {
  expect(analyticsIntakeFromEnv({})).toBeUndefined();
  expect(() => analyticsIntakeFromEnv({ PEAKET_ANALYTICS_INTAKE_BUCKET: 'b', PEAKET_ANALYTICS_INTAKE_DIR: dir })).toThrow();
});
