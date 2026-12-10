// 조사 적재 지연 표본 시험(F-04-10-partition, F0410P ①-2, LCH-240).
// lagSamples는 진행 표의 (topic, partition)별 가장 늦은 ingested_at과 지금 시각의 차를 초로 만든다.
// 정본: docs/features/forensic-replay.md 운영 확인 표, docs/verification.md V-T52 ⑬, 계획 docs/review/plans/F-04-10-partition.md §3.1.
import { describe, expect, test } from 'vitest';
import { lagSamples } from '../src/lag.js';

const NOW = Date.parse('2026-12-10T12:00:00.000Z');
type Row = { topic: string; partition: string; at_ms: string | number };
type Sample = { topic: string; partition: string; seconds: number };
/** 표본 차례는 계약이 아니다(진행 표 질의의 행 차례를 그대로 따를 수 있다). 토픽·파티션으로 정렬해 견준다 */
const sorted = (samples: Sample[]): Sample[] =>
  [...samples].sort((a, b) => a.topic.localeCompare(b.topic) || a.partition.localeCompare(b.partition));

describe('조사 적재 지연 표본', () => {
  test('F0410P ①-2 (topic, partition)마다 표본 하나를 내고 partition은 문자열이다', () => {
    const rows: Row[] = [
      { topic: 'trade.orders', partition: '0', at_ms: NOW - 12_000 },
      { topic: 'trade.orders', partition: '1', at_ms: String(NOW - 301_000) },
    ];
    const samples = sorted(lagSamples(rows, NOW));
    expect(samples).toEqual([
      { topic: 'trade.orders', partition: '0', seconds: 12 },
      { topic: 'trade.orders', partition: '1', seconds: 301 },
    ]);
    for (const sample of samples) expect(typeof sample.partition).toBe('string');
  });

  test('F0410P ①-2 같은 토픽의 다른 파티션과 다른 토픽의 같은 파티션 번호를 섞지 않는다', () => {
    const rows: Row[] = [
      { topic: 'trade.orders', partition: '0', at_ms: NOW - 301_000 },
      { topic: 'trade.orders', partition: '1', at_ms: NOW - 5_000 },
      { topic: 'trade.payments', partition: '0', at_ms: NOW - 7_000 },
      { topic: 'trade.payments', partition: '1', at_ms: NOW - 400_000 },
    ];
    expect(sorted(lagSamples(rows, NOW))).toEqual([
      { topic: 'trade.orders', partition: '0', seconds: 301 },
      { topic: 'trade.orders', partition: '1', seconds: 5 },
      { topic: 'trade.payments', partition: '0', seconds: 7 },
      { topic: 'trade.payments', partition: '1', seconds: 400 },
    ]);
  });

  test('F0410P ①-2 ingested_at이 지금보다 미래면 0으로 자른다', () => {
    expect(lagSamples([{ topic: 'trade.orders', partition: '0', at_ms: NOW + 5_000 }], NOW)).toEqual([
      { topic: 'trade.orders', partition: '0', seconds: 0 },
    ]);
  });

  test('F0410P ①-2 입력이 비면 빈 배열이다', () => {
    expect(lagSamples([], NOW)).toEqual([]);
  });
});
