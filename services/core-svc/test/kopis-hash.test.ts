// 공연예술통합전산망 원장 대조 해시(R-T16 ①, AC-01, docs/features/transfer-refund.md §2.4 '위험', ADR-0433 결정 3, 계획 docs/review/plans/F-07-16.md §5).
// 기대값은 시험이 node:crypto로 ADR-0433 결정 3의 줄 문자열을 따로 만들어 센 값(test/kopis-simulator.ts independentLedgerHash)과 고정 16진 값이다.
import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { ledgerHash } from '../src/modules/kopis/index.js';
import { EVENT_A, EVENT_B, totals } from './kopis-doubles.js';
import { independentLedgerHash } from './kopis-simulator.js';

const DAY = '2026-12-01';
const EVENT = '0193a5f0-0000-7000-8000-000000000001';

describe('R-T16 ① 원장 대조 해시 ledgerHash', () => {
  test('R-T16 ① 고정 입력의 값은 결정 3의 줄 문자열(끝 \\n 포함)을 UTF-8 SHA-256한 소문자 16진 64자다', () => {
    const t = totals(EVENT, { approvedCount: 3, ticketCount: 5, approvedAmount: 440_000, refundedCount: 1, refundedTicketCount: 1, refundedAmount: 88_000 });
    const line = `kopis-ledger-v1\n${DAY}\n${EVENT}\n3|5|440000|1|1|88000\n`;
    const expected = createHash('sha256').update(line, 'utf8').digest('hex');
    // 사람이 한 번 센 고정 값(입력 문자열이 바뀌면 이 줄이 먼저 깨진다)
    expect(expected).toBe('d0f5fbe5e8611a12889cc3a20013fc18f822d178c7e9754e8036631cb7fa9df4');
    expect(ledgerHash(DAY, t)).toBe(expected);
    expect(ledgerHash(DAY, t)).toMatch(/^[0-9a-f]{64}$/);
  });

  test('R-T16 ① 같은 숫자면 같은 값이고, 따로 옮긴 계산(independentLedgerHash)과 같다', () => {
    const a = totals(EVENT_A, { approvedCount: 12, ticketCount: 20, approvedAmount: 1_980_000, refundedCount: 2, refundedTicketCount: 3, refundedAmount: 297_000 });
    expect(ledgerHash(DAY, a)).toBe(ledgerHash(DAY, { ...a }));
    expect(ledgerHash(DAY, a)).toBe(independentLedgerHash(DAY, EVENT_A, a));
    // 환급이 없는 날(0)도 같은 꼴로 센다
    const zero = totals(EVENT_A, { refundedCount: 0, refundedTicketCount: 0, refundedAmount: 0 });
    expect(ledgerHash(DAY, zero)).toBe(createHash('sha256').update(`kopis-ledger-v1\n${DAY}\n${EVENT_A}\n3|5|440000|0|0|0\n`, 'utf8').digest('hex'));
  });

  test('R-T16 ① 숫자 하나(1원·1장·1건)가 달라지면 값이 다르다', () => {
    const base = totals(EVENT_A);
    const h = ledgerHash(DAY, base);
    const changed = ['approvedCount', 'ticketCount', 'approvedAmount', 'refundedCount', 'refundedTicketCount', 'refundedAmount'] as const;
    const seen = new Set([h]);
    for (const k of changed) {
      const other = ledgerHash(DAY, { ...base, [k]: base[k] + 1 });
      expect(other, k).not.toBe(h);
      expect(other, k).toBe(independentLedgerHash(DAY, EVENT_A, { ...base, [k]: base[k] + 1 }));
      seen.add(other);
    }
    expect(seen.size).toBe(changed.length + 1);
  });

  test('R-T16 ① 숫자의 차례가 바뀌면(승인 건수↔환급 건수 값 맞바꿈) 값이 다르다', () => {
    const base = totals(EVENT_A, { approvedCount: 7, refundedCount: 2 });
    const swapped = totals(EVENT_A, { approvedCount: 2, refundedCount: 7 });
    expect(ledgerHash(DAY, swapped)).not.toBe(ledgerHash(DAY, base));
    expect(ledgerHash(DAY, swapped)).toBe(independentLedgerHash(DAY, EVENT_A, swapped));
  });

  test('R-T16 ① 날짜나 회차가 바뀌면 값이 다르다', () => {
    const h = ledgerHash(DAY, totals(EVENT_A));
    expect(ledgerHash('2026-12-02', totals(EVENT_A))).not.toBe(h);
    expect(ledgerHash(DAY, totals(EVENT_B))).not.toBe(h);
    expect(ledgerHash('2026-12-02', totals(EVENT_A))).toBe(independentLedgerHash('2026-12-02', EVENT_A, totals(EVENT_A)));
    expect(ledgerHash(DAY, totals(EVENT_B))).toBe(independentLedgerHash(DAY, EVENT_B, totals(EVENT_B)));
  });
});
