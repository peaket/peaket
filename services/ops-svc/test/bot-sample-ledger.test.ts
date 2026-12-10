// 표본 후보 원장 사본 적재·배정 시점(BOT-080 잔여, FR-049, ADR-0406, 계획 F-11-2 '잔여 2026-12-03').
// 판정 사건·대기 기록 사건을 사본 표 행으로 바꾸는 규칙과 배정 시점 창을 본다. 실제 ClickHouse 왕복은 test-int/bot-sample-ledger.int.test.ts.
import { describe, expect, test } from 'vitest';
import { ASSIGN_AFTER_OPEN_MS, isAssignDue, queueCopyOf, verdictCopyOf } from '../src/modules/bot-review/application/bot-sample-ledger.js';

const EVENT = '0194b080-0000-7000-8000-0000000000e1';
const KEY = '0194b080-0000-7000-8000-00000000a001';
const PAIRED = '0194b080-0000-7000-8000-00000000a002';
const AT = Date.parse('2026-12-01T10:00:00.000Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const verdict = (o: Record<string, unknown> = {}): Record<string, unknown> => ({
  eventId: EVENT,
  queueEntryId: 'qe-1',
  pid: null,
  journeyId: '0194b080-0000-7000-8000-00000000f001',
  deviceRef: 'k1.device-ref',
  refMissing: false,
  category: 'PASS',
  action: 'ALLOW',
  source: 'REALTIME',
  shadow: false,
  reviewBatch: null,
  appliedVerdict: null,
  pairedEventKey: null,
  occurredAt: AT,
  eventKey: KEY,
  ...o,
});

describe('FR-049 BOT-080 표본 후보 원장 사본 적재', () => {
  test('FR-049 BOT-080 ① 판정 사본은 실시간 적용·그림자 판정과 근거 판정만 싣고 조사 칸은 버린다', () => {
    const applied = verdictCopyOf(verdict());
    expect(applied).toEqual({
      event_id: EVENT,
      event_key: KEY,
      queue_entry_id: 'qe-1',
      pid: '',
      category: 'PASS',
      source: 'REALTIME',
      shadow: 0,
      paired_event_key: '',
      occurred_at: '2026-12-01T10:00:00.000Z',
    });
    // 조사 칸(여정 ID·기기 가명)은 행에 없다
    expect(JSON.stringify(applied)).not.toMatch(/device-ref|f001/);

    // 그림자 판정은 짝 판정 키를 싣고, 시각이 Date·bigint로 와도 같은 글이 된다
    expect(verdictCopyOf(verdict({ shadow: true, category: 'CHALLENGED', action: 'NONE', pairedEventKey: PAIRED, occurredAt: new Date(AT) }))).toMatchObject({
      shadow: 1,
      category: 'CHALLENGED',
      paired_event_key: PAIRED,
      occurred_at: '2026-12-01T10:00:00.000Z',
    });
    expect(verdictCopyOf(verdict({ category: 'CHALLENGED', action: 'CHALLENGE', occurredAt: BigInt(AT) }))?.occurred_at).toBe('2026-12-01T10:00:00.000Z');

    // 근거가 되는 판정: 추가 검증 실패·허니팟·차단(대기 번호로 잇는다), 사후 봇 라벨(pid로 잇는다)
    expect(verdictCopyOf(verdict({ category: 'CHALLENGE_FAILED', action: 'BLOCK' }))?.category).toBe('CHALLENGE_FAILED');
    expect(verdictCopyOf(verdict({ category: 'HONEYPOT', source: 'HONEYPOT' }))?.category).toBe('HONEYPOT');
    expect(verdictCopyOf(verdict({ category: 'BLOCKED', action: 'BLOCK' }))?.category).toBe('BLOCKED');
    expect(verdictCopyOf(verdict({ category: 'LABELED_BOT', source: 'POST_LABEL', queueEntryId: null, pid: 'pid-7' }))).toMatchObject({ pid: 'pid-7', queue_entry_id: '', source: 'POST_LABEL' });

    // 싣지 않는 것: 표본 검토 라벨(원장이 만든 결과), 사람 라벨, 추가 검증 통과, 재평가 판정, 대기 번호 없는 실시간 적용 판정, 회차·키가 UUID가 아닌 것
    expect(verdictCopyOf(verdict({ category: 'LABELED_BOT', source: 'SAMPLE_REVIEW', pid: 'pid-1' }))).toBeUndefined();
    expect(verdictCopyOf(verdict({ category: 'LABELED_HUMAN', source: 'POST_LABEL', pid: 'pid-1' }))).toBeUndefined();
    expect(verdictCopyOf(verdict({ category: 'CHALLENGE_PASSED' }))).toBeUndefined();
    expect(verdictCopyOf(verdict({ source: 'REASSESS', pid: 'pid-1' }))).toBeUndefined();
    expect(verdictCopyOf(verdict({ queueEntryId: null }))).toBeUndefined();
    expect(verdictCopyOf(verdict({ shadow: true, category: 'CHALLENGED', pairedEventKey: null }))).toBeUndefined();
    expect(verdictCopyOf(verdict({ eventId: 'not-a-uuid' }))).toBeUndefined();
    expect(verdictCopyOf(verdict({ eventKey: 'x' }))).toBeUndefined();
    expect(verdictCopyOf(verdict({ occurredAt: 'yesterday' }))).toBeUndefined();
  });

  test('FR-049 BOT-080 ② 대기 기록 사본은 회차·대기 번호·pid·진입 시각만 싣는다', () => {
    const record = {
      eventId: EVENT.toUpperCase(),
      queueEntryId: 'qe-1',
      journeyId: '0194b080-0000-7000-8000-00000000f001',
      pid: 'pid-1',
      number: 42,
      entryMode: 'ONSALE',
      enteredAt: AT,
      firstEtaSec: 30,
      turnAt: AT + 60_000,
      admittedAt: AT + 90_000,
      admissionJti: 'jti-1',
      removedAt: null,
      removeReason: null,
      verifyRoute: 'NONE',
      eventKey: KEY,
    };
    expect(queueCopyOf(record)).toEqual({
      event_id: EVENT,
      queue_entry_id: 'qe-1',
      pid: 'pid-1',
      entered_at: '2026-12-01T10:00:00.000Z',
      event_key: KEY,
    });
    expect(queueCopyOf({ ...record, pid: '' })).toBeUndefined();
    expect(queueCopyOf({ ...record, queueEntryId: '' })).toBeUndefined();
    expect(queueCopyOf({ ...record, eventId: '' })).toBeUndefined();
    expect(queueCopyOf({ ...record, enteredAt: null })).toBeUndefined();
  });

  test('FR-049 BOT-080 ③ 배정 시점은 오픈 24시간 뒤부터 R2(오픈 + 7일) 전까지다', () => {
    expect(ASSIGN_AFTER_OPEN_MS).toBe(DAY);
    expect(isAssignDue(AT, AT + DAY - 1)).toBe(false);
    expect(isAssignDue(AT, AT + DAY)).toBe(true);
    expect(isAssignDue(AT, AT + 7 * DAY - 1)).toBe(true);
    expect(isAssignDue(AT, AT + 7 * DAY)).toBe(false);
    expect(isAssignDue(Number.NaN, AT)).toBe(false);
  });
});
