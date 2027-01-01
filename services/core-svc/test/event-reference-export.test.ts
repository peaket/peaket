// A-T7 회차 기준 자료 내보내기(ADR-0664, docs/features/analytics.md §3.2). 폴더 수집 자리에 실제 파일을 쓴다.
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeClock } from '@peaket/platform';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { ExportEventReferences, HttpReservedSeatChanges, type ReservedSeatHistory, analyticsIntakeFromEnv } from '../src/modules/catalog/index.js';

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

const NEVER_RESERVED: ReservedSeatHistory = { eventId: EVENT.event_id, revision: 0, changes: [] };
const RESERVED_ONCE: ReservedSeatHistory = { eventId: EVENT.event_id, revision: 1, changes: [{ tierId: 'R', at: '2026-12-31T00:00:00.000Z', change: 3 }] };
/** 유보한 적이 있는지와 상관없이 늘 드는 첫 줄. 이 줄이 있으면 유보석을 셀 수 있는 회차다 */
const KNOWN = (revision: number) => ({ event_id: EVENT.event_id, revision, tier_id: '', changed_at: '1970-01-01T00:00:00.000Z', change: 0 });

test('A-T34 ① 유보석이 바뀐 기록을 판마다 한 파일로 넘긴다. 유보한 적이 없는 회차도 그렇다고 알린다', async () => {
  const intake = analyticsIntakeFromEnv({ PEAKET_ANALYTICS_INTAKE_DIR: dir })!;
  let history = NEVER_RESERVED;
  const asked: (readonly string[])[] = [];
  const exporter = new ExportEventReferences({ list: async () => [{ event: EVENT, seats: SEATS }] }, intake, fakeClock(), { read: async (ids) => (asked.push(ids), [history]) });
  expect(await exporter.run()).toBe(3);
  expect(await lines('ref-reserved-seat')).toEqual([[KNOWN(0)]]);
  expect(await exporter.run()).toBe(0);

  history = RESERVED_ONCE;
  expect(await exporter.run()).toBe(1);
  expect(await readdir(join(dir, 'ref-reserved-seat'))).toEqual([`${EVENT.event_id}-r0.jsonl`, `${EVENT.event_id}-r1.jsonl`]);
  expect((await lines('ref-reserved-seat'))[1]).toEqual([KNOWN(1), { event_id: EVENT.event_id, revision: 1, tier_id: 'R', changed_at: '2026-12-31T00:00:00.000Z', change: 3 }]);
  expect(asked).toEqual([[EVENT.event_id], [EVENT.event_id], [EVENT.event_id]]);
});

test('A-T34 ② 유보석을 읽지 못해도 다른 자료는 넘기고, 모른다고 적지 않은 채 실패로 알려 다음 바퀴에 다시 읽는다', async () => {
  const written: string[] = [];
  let answers = false;
  const exporter = new ExportEventReferences({ list: async () => [{ event: EVENT, seats: SEATS }] }, { put: async (file) => void written.push(file.path.split('/')[0]!) }, fakeClock(), {
    read: async () => {
      if (!answers) throw new Error('purchase-svc가 답하지 않는다');
      return [RESERVED_ONCE];
    },
  });
  await expect(exporter.run()).rejects.toThrow('purchase-svc가 답하지 않는다');
  expect(written).toEqual(['ref-event', 'ref-seat-map']);
  answers = true;
  await exporter.run();
  expect(written).toEqual(['ref-event', 'ref-seat-map', 'ref-reserved-seat']);
});

test('A-T34 ③ 유보석 기록은 50회차씩 내부 토큰과 함께 묻고, 모양이 틀리거나 거절한 답은 던진다', async () => {
  const requests: { path: string; eventIds: number; token: unknown }[] = [];
  let status = 200;
  const reader = new HttpReservedSeatChanges(
    {
      request: async (r) => {
        const ids = String(r.query?.eventIds).split(',');
        requests.push({ path: r.path, eventIds: ids.length, token: (r.headers as Record<string, string>)['x-peaket-internal-token'] });
        return new Response(JSON.stringify({ items: ids.map((eventId) => ({ eventId, revision: 0, changes: [] })) }), { status });
      },
    },
    'token',
  );
  const ids = Array.from({ length: 51 }, (_, n) => `01a28a76-4104-7000-8000-${String(n).padStart(12, '0')}`);
  expect((await reader.read(ids)).map((h) => h.eventId)).toEqual(ids);
  const path = '/internal/v1/seat-usage/reserved-changes';
  expect(requests).toEqual([{ path, eventIds: 50, token: 'token' }, { path, eventIds: 1, token: 'token' }]);
  status = 503;
  await expect(reader.read(ids.slice(0, 1))).rejects.toThrow('503');
});
