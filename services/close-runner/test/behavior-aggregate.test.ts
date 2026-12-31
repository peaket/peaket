// 행동의 장기 집계를 쓰는 날 고르기와 다시 하기(docs/data.md §6 '사용자 행동 신호 원시 데이터', LCH-330).
// 실제 ClickHouse로 센 값은 services/ops-svc/test-int/behavior-aggregate.int.test.ts가 본다.
import { expect, it } from 'vitest';
import { type AggregateStore, aggregateDays, writeBehaviorAggregates } from '../src/behavior-aggregate.js';

it('LCH-330 행동 집계 ① 하루가 끝나고 오전 6시(한국 시각)부터 그날을 세고, 최근 7일까지만 거슬러 본다', () => {
  const at = (kst: string) => aggregateDays(new Date(`${kst}+09:00`));
  expect(at('2026-12-31T05:59:59.999').at(-1)).toBe('2026-12-29');
  expect(at('2026-12-31T06:00:00.000')).toEqual(['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30']);
});

it('LCH-330 행동 집계 ② 파일이 없는 날만 한국 날짜의 하루로 묻고, 중간에 실패하면 다음 실행이 남은 날부터 다시 한다', async () => {
  const files = new Map<string, Uint8Array>();
  for (const day of ['24', '25', '26', '27', '28']) files.set(`behavior-aggregate/dt=2026-12-${day}/part-0.parquet`, new Uint8Array());
  const store: AggregateStore = { has: async (k) => files.has(k), put: async (k, v) => void files.set(k, v) };
  const asked: Record<string, string | number>[] = [];
  let down = true;
  const ch = {
    async parquet(_sql: string, params: Record<string, string | number>) {
      asked.push(params);
      if (down && asked.length === 2) throw new Error('끊김');
      return new Uint8Array([1]);
    },
  };
  const now = new Date('2026-12-31T00:00:00Z');
  await expect(writeBehaviorAggregates({ ch, store, now })).rejects.toThrow('끊김');
  down = false;
  expect(await writeBehaviorAggregates({ ch, store, now })).toEqual(['2026-12-30']);
  expect(asked[0]).toEqual({ from: '2026-12-28 15:00:00.000', to: '2026-12-29 15:00:00.000' });
  expect(files.size).toBe(7);
  expect(await writeBehaviorAggregates({ ch, store, now })).toEqual([]);
});
