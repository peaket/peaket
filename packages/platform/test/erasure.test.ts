// 파기 기록 만들기와 대상 목록(ADR-0555, V-T32, FR-044). 실제 DB에 다시 지우는 시험은 services/ops-svc/test-int/erasure-reapply.int.test.ts다.
import { describe, expect, test } from 'vitest';
import { checkErasure, ERASURE_REFS_PER_RECORD, ERASURE_TARGETS, erasureRecords, fakeClock } from '../src/index.js';

const NOW = Date.parse('2026-12-24T03:00:00.000Z');
const clock = fakeClock({ now: NOW });
const id = (n: number) => `0194f065-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const account = (refs: string[]) => erasureRecords(clock, { service: 'identity-svc', target: 'account', basis: 'WITHDRAWAL', refs, erasedAt: NOW });

describe('V-T32 파기 기록', () => {
  test('V-T32 ④ 기록에는 표·지운 방식·ID·까닭·시각만 있고, ID는 소문자로 한 번씩만 든다', () => {
    const [r, ...rest] = account([id(1).toUpperCase(), id(1)]);
    expect(rest).toEqual([]);
    expect(r).toMatchObject({ service: 'identity-svc', target: 'account', basis: 'WITHDRAWAL', refKind: 'ACCOUNT', refs: [id(1)], erasedAt: '2026-12-24T03:00:00.000Z' });
    expect(Object.keys(r!).sort()).toEqual(['basis', 'erasedAt', 'eventKey', 'refKind', 'refs', 'service', 'tables', 'target']);
    expect(r!.tables).toContainEqual({ table: 'account', method: 'CLEAR' });
    expect(r!.tables).toContainEqual({ table: 'consent', method: 'DELETE' });
  });

  test('V-T32 ④-2 ID가 많으면 나누고, 지운 것이 없으면 기록하지 않는다', () => {
    const many = Array.from({ length: ERASURE_REFS_PER_RECORD + 1 }, (_, i) => id(i));
    const records = account(many);
    expect(records.map((r) => r.refs.length)).toEqual([ERASURE_REFS_PER_RECORD, 1]);
    expect(records.flatMap((r) => r.refs)).toEqual(many);
    expect(new Set(records.map((r) => r.eventKey)).size).toBe(2);
    expect(account([])).toEqual([]);
  });

  test('V-T32 ④-3 파티션은 지우기 전에 적으므로 다시 적어도 같은 키다', () => {
    const drop = (name: string) => erasureRecords(clock, { service: 'core-svc', target: 'notification-delivery', basis: 'RETENTION_EXPIRED', refs: [name], erasedAt: clock.now() })[0]!;
    expect(drop('notification_delivery_p202609').eventKey).toBe(drop('notification_delivery_p202609').eventKey);
    expect(drop('notification_delivery_p202609').eventKey).not.toBe(drop('notification_delivery_p202608').eventKey);
  });

  test('V-T32 ⑤ 목록에 없는 대상과 꼴이 틀린 ID를 거절하고, 거절한 값을 오류 글에 싣지 않는다', () => {
    const good = account([id(1)])[0]!;
    const bad = [
      { ...good, service: 'constructor' },
      { ...good, target: '__proto__' },
      { ...good, target: 'orders' },
      { ...good, refKind: 'ROW' as const },
      { ...good, refs: [] },
      { ...good, refs: ['kim@example.com'] },
      { service: 'core-svc', target: 'notification-delivery', refKind: 'PARTITION' as const, refs: ['notification_delivery'] },
      { service: 'core-svc', target: 'notification-delivery', refKind: 'PARTITION' as const, refs: ['notification_delivery_p202609; drop table review'] },
      { service: 'core-svc', target: 'notification-delivery', refKind: 'PARTITION' as const, refs: ['review_p202609'] },
      { service: 'ticket-svc', target: 'scan-event', refKind: 'PARTITION' as const, refs: ['scan_event_default_p202609'] },
    ];
    for (const r of bad) {
      expect(() => checkErasure(r), JSON.stringify(r)).toThrow(RangeError);
      try {
        checkErasure(r);
      } catch (err) {
        expect(String(err)).not.toMatch(/example\.com|drop table/);
      }
    }
  });

  test('V-T32 ⑤-2 다시 지우기의 모든 문장은 기록의 ID로 대상을 좁힌다', () => {
    for (const [service, targets] of Object.entries(ERASURE_TARGETS)) {
      for (const [name, target] of Object.entries(targets)) {
        for (const s of target.steps) {
          expect(s.pending, `${service} ${name} ${s.table}`).toMatch(/(any|unnest)\(\$1::/);
          if (s.method !== 'DROP_PARTITION') expect(s.apply, `${service} ${name} ${s.table}`).toMatch(/(any|unnest)\(\$1::/);
        }
      }
    }
  });
});
