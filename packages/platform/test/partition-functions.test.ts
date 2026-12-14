// 정비 연결의 길 고르기와 파티션 함수 결과 옮기기(F-09-2, BAS-060, 계획 docs/review/plans/F-09-2-maintenance-functions.md §3.3·§5.1 ③④).
// 정본: docs/data.md §2 '정비 역할의 파티션 함수'(함수 이름·돌려주는 글·주인이 아닌 연결만 함수로), ADR-0458 결정 5.
// 함수 자체와 권한은 test-int/partition-functions.int.test.ts가 실제 PostgreSQL 18에서 본다.
import { afterEach, describe, expect, test } from 'vitest';
import {
  dropExpiredOutboxPartitions,
  dropMonthlyPartitions,
  ensureMonthlyPartitions,
  ensureOutboxPartitions,
  fakeClock,
  monthlyPartitionTasks,
  platformMaintenanceTasks,
} from '../src/index.js';
import { scriptedDatabase, sqlError, type Script, type ScriptedDatabase } from './scripted-postgres.js';

const at = (iso: string) => fakeClock({ now: Date.parse(iso) });
const opened: ScriptedDatabase[] = [];
const db = (script: Script): ScriptedDatabase => {
  const d = scriptedDatabase(script);
  opened.push(d);
  return d;
};
afterEach(async () => {
  await Promise.all(opened.splice(0).map((d) => d.close()));
});

/** 싸인 오류까지 따라가 SQLSTATE를 읽는다 */
const sqlstate = (error: unknown): unknown => (error as { code?: unknown }).code ?? (error as { cause?: { code?: unknown } }).cause?.code;
const rejection = (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    (v) => ({ resolved: v }),
    (e: unknown) => e,
  );

const seatHold = { table: 'seat_hold', key: 'uuidv7' } as const;
const delivery = { table: 'notification_delivery', key: 'timestamptz' } as const;
/** 한국 시각 12월 15일 04:30(정비 시간). UTC로는 전날이다 */
const WINDOW = '2026-12-14T19:30:00Z';

describe('F092F ③ 길 고르기', () => {
  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ③ 주인이 아닌 연결의 Outbox 만들기는 소유 확인 한 번 뒤 함수만 한국 시각 날짜로 부르고 DDL을 보내지 않으며, 만들 것이 없으면 소유 확인도 하지 않는다', async () => {
    // 한국 시각으로는 12월 15일 0시 5분, UTC로는 아직 14일이다
    const clock = at('2026-12-14T15:05:00Z');
    const d = db({ owns: false });
    expect(await ensureOutboxPartitions(d, clock, { daysAhead: 2 })).toEqual({ created: ['outbox_p20261215', 'outbox_p20261216', 'outbox_p20261217'] });
    expect(d.functionCalls()).toEqual([
      ['attach', 'outbox', '2026-12-15'],
      ['attach', 'outbox', '2026-12-16'],
      ['attach', 'outbox', '2026-12-17'],
    ]);
    expect(d.ownershipQueries()).toHaveLength(1);
    expect(d.directStatements()).toEqual([]);

    const full = db({ owns: false, partitions: [{ name: 'outbox_p20261215' }, { name: 'outbox_p20261216' }, { name: 'outbox_p20261217' }] });
    expect(await ensureOutboxPartitions(full, clock, { daysAhead: 2 })).toEqual({ created: [] });
    expect(full.sent).toHaveLength(1);
  });

  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ③ 주인이 아닌 연결의 월 파티션 만들기는 그달 1일로 함수만 부르고(해를 넘긴다) 하나라도 만들면 부모 통계를 모으며, 이미 붙은 달은 부르지 않는다', async () => {
    const d = db({ owns: false, partitions: [{ name: 'seat_hold_p202701' }] });
    // 한국 시각 12월 1일 0시 5분, UTC로는 11월 30일이다
    expect(await ensureMonthlyPartitions(d, at('2026-11-30T15:05:00Z'), seatHold)).toEqual({ created: ['seat_hold_p202612', 'seat_hold_p202702', 'seat_hold_p202703'] });
    expect(d.functionCalls()).toEqual([
      ['attach', 'seat_hold', '2026-12-01'],
      ['attach', 'seat_hold', '2027-02-01'],
      ['attach', 'seat_hold', '2027-03-01'],
    ]);
    expect(d.ownershipQueries()).toHaveLength(1);
    expect(d.directStatements()).toEqual([]);
    expect(d.sent.at(-1)!.text).toMatch(/^analyze "seat_hold"$/i);
  });

  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ③ 주인이 아닌 연결의 지우기는 기한이 지난 파티션만(떨어진 표 포함) 함수로 부르고 파티션을 직접 읽거나 떼지 않는다', async () => {
    // 끝이 오늘(12월 15일) 0시에서 3일 앞과 같거나 앞인 것은 12월 11일 파티션까지다
    const d = db({ owns: false, partitions: [{ name: 'outbox_p20261210', attached: false }, { name: 'outbox_p20261211' }, { name: 'outbox_p20261212' }, { name: 'outbox_p20261215' }] });
    expect(await dropExpiredOutboxPartitions(d, at(WINDOW))).toEqual({ dropped: ['outbox_p20261210', 'outbox_p20261211'], blocked: [], failed: [] });
    expect(d.functionCalls()).toEqual([
      ['drop', 'outbox', '2026-12-10'],
      ['drop', 'outbox', '2026-12-11'],
    ]);
    expect(d.ownershipQueries()).toHaveLength(1);
    expect(d.directStatements()).toEqual([]);

    const months = db({ owns: false, partitions: ['202607', '202608', '202612'].map((m) => ({ name: `notification_delivery_p${m}` })) });
    expect(await dropMonthlyPartitions(months, at(WINDOW), delivery, async (p) => p.name.endsWith('202607'))).toEqual({
      dropped: ['notification_delivery_p202607'],
      blocked: ['notification_delivery_p202608'],
      failed: [],
    });
    expect(months.functionCalls()).toEqual([['drop', 'notification_delivery', '2026-07-01']]);
    expect(months.directStatements()).toEqual([]);

    // 지울 것이 없으면 소유 확인도 하지 않는다
    const nothing = db({ owns: false, partitions: [{ name: 'outbox_p20261212' }] });
    expect(await dropExpiredOutboxPartitions(nothing, at(WINDOW))).toEqual({ dropped: [], blocked: [], failed: [] });
    expect(nothing.sent).toHaveLength(1);
  });

  test('BAS-060 F092F ③ 소유 확인의 답이 정확히 false일 때만 함수 길이고 true·null·빈 결과는 지금 길(직접 DDL)이다', async () => {
    const answers = [false, true, null, 'no-row'] as const;
    const seen: Record<string, unknown> = {};
    for (const owns of answers) {
      const make = db({ owns });
      await ensureOutboxPartitions(make, at(WINDOW), { daysAhead: 0 });
      const month = db({ owns });
      await ensureMonthlyPartitions(month, at(WINDOW), { ...seatHold, monthsAhead: 0 });
      const drop = db({ owns, partitions: [{ name: 'outbox_p20261201' }] });
      await dropExpiredOutboxPartitions(drop, at(WINDOW));
      const dropMonth = db({ owns, partitions: [{ name: 'notification_delivery_p202601' }] });
      await dropMonthlyPartitions(dropMonth, at(WINDOW), delivery, async () => true);
      seen[String(owns)] = [make, month, drop, dropMonth].map((d) => {
        const ddl = d.sent.filter((q) => /^(?:create|alter|drop) table\b/i.test(q.text)).length;
        return `함수 ${d.functionCalls().length}, DDL ${ddl}`;
      });
    }
    const viaFunction = Array.from({ length: 4 }, () => '함수 1, DDL 0');
    // 만들기는 CREATE·ATTACH, 지우기는 DETACH·DROP 두 문장이다(docs/data.md §2 '파티션 표 규칙')
    const direct = Array.from({ length: 4 }, () => '함수 0, DDL 2');
    expect(seen).toEqual({ false: viaFunction, true: direct, null: direct, 'no-row': direct });
  });
});

describe('F092F ④ 결과 옮기기', () => {
  test('BAS-060 F092F ④ 만들기는 created만 목록에 넣고 exists는 넣지 않으며, 모르는 글은 오류다', async () => {
    const d = db({ owns: false, attach: (_, start) => (start === '2026-12-16' ? 'exists' : 'created') });
    expect(await ensureOutboxPartitions(d, at(WINDOW), { daysAhead: 2 })).toEqual({ created: ['outbox_p20261215', 'outbox_p20261217'] });
    expect(d.functionCalls()).toHaveLength(3);

    const month = db({ owns: false, attach: (_, start) => (start === '2026-12-01' ? 'exists' : 'created') });
    expect(await ensureMonthlyPartitions(month, at(WINDOW), { ...seatHold, monthsAhead: 1 })).toEqual({ created: ['seat_hold_p202701'] });

    for (const word of ['CREATED', 'dropped', '']) {
      const odd = await rejection(ensureOutboxPartitions(db({ owns: false, attach: () => word }), at(WINDOW), { daysAhead: 0 }));
      expect(odd, `'${word}'`).toBeInstanceOf(Error);
    }
  });

  test('BAS-060 F092F ④ 지우기는 dropped·blocked만 저마다의 목록에 넣고 missing은 빼며, 한 파티션의 오류는 failed와 errors(SQLSTATE)에 남기고 나머지를 계속한다', async () => {
    const replies: Record<string, () => string> = {
      '2026-12-01': () => 'dropped',
      '2026-12-02': () => 'blocked',
      '2026-12-03': () => 'missing',
      '2026-12-04': () => {
        throw sqlError('55P03', 'canceling statement due to lock timeout');
      },
      '2026-12-05': () => {
        throw sqlError('42501', 'permission denied for function peaket_partition_drop');
      },
      '2026-12-06': () => 'dropped',
    };
    const days = Object.keys(replies);
    const d = db({ owns: false, partitions: days.map((day) => ({ name: `outbox_p${day.replaceAll('-', '')}` })), drop: (_, start) => replies[start]!() });
    expect(await dropExpiredOutboxPartitions(d, at(WINDOW))).toEqual({
      dropped: ['outbox_p20261201', 'outbox_p20261206'],
      blocked: ['outbox_p20261202'],
      failed: ['outbox_p20261204', 'outbox_p20261205'],
      errors: { outbox_p20261204: '55P03', outbox_p20261205: '42501' },
    });
    expect(d.functionCalls().map((c) => c[2])).toEqual(days);
    // 권한 오류가 나도 직접 떼거나 지우지 않는다
    expect(d.directStatements()).toEqual([]);

    const month = db({
      owns: false,
      partitions: [{ name: 'notification_delivery_p202606' }, { name: 'notification_delivery_p202607' }, { name: 'notification_delivery_p202608' }],
      drop: (_, start) => {
        if (start === '2026-06-01') throw sqlError('55000', 'object not in prerequisite state');
        return start === '2026-07-01' ? 'missing' : 'dropped';
      },
    });
    expect(await dropMonthlyPartitions(month, at(WINDOW), delivery, async () => true)).toEqual({
      dropped: ['notification_delivery_p202608'],
      blocked: [],
      failed: ['notification_delivery_p202606'],
      errors: { notification_delivery_p202606: '55000' },
    });
  });

  test('BAS-060 F092F ④ 실패가 없으면 errors 칸이 없고, 모르는 글이 오면 지운 것으로도 막힌 것으로도 세지 않는다', async () => {
    const ok = await dropExpiredOutboxPartitions(db({ owns: false, partitions: [{ name: 'outbox_p20261201' }], drop: () => 'blocked' }), at(WINDOW));
    expect(Object.keys(ok).sort()).toEqual(['blocked', 'dropped', 'failed']);
    expect(ok.blocked).toEqual(['outbox_p20261201']);
    // 던지든 failed에 넣든 '지우지 못했다'로 보여야 한다
    const odd = await dropExpiredOutboxPartitions(db({ owns: false, partitions: [{ name: 'outbox_p20261201' }], drop: () => 'DROPPED' }), at(WINDOW)).then(
      (r) => ({ failed: r.failed, counted: [...r.dropped, ...r.blocked] }),
      () => ({ failed: ['outbox_p20261201'], counted: [] }),
    );
    expect(odd).toEqual({ failed: ['outbox_p20261201'], counted: [] });
  });

  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ④ 함수가 없으면(42883) 만들기가 그 오류로 실패하고 직접 길로 물러나지 않으며 다음 파티션도 부르지 않는다', async () => {
    const missing = () => {
      throw sqlError('42883', 'function public.peaket_partition_attach(unknown, date) does not exist');
    };
    const day = db({ owns: false, attach: missing });
    expect(sqlstate(await rejection(ensureOutboxPartitions(day, at(WINDOW), { daysAhead: 2 })))).toBe('42883');
    expect(day.functionCalls()).toHaveLength(1);
    expect(day.directStatements()).toEqual([]);
    const month = db({ owns: false, attach: missing });
    expect(sqlstate(await rejection(ensureMonthlyPartitions(month, at(WINDOW), seatHold)))).toBe('42883');
    expect(month.functionCalls()).toHaveLength(1);
    expect(month.directStatements()).toEqual([]);
  });

  test('BAS-060 F092F ④ 정비 일은 실패한 파티션을 이름(SQLSTATE) 꼴로 던지고 DB 오류의 긴 글은 싣지 않는다. 주인 연결의 실패도 같다', async () => {
    const lockTimeout = () => {
      throw sqlError('55P03', 'canceling statement due to lock timeout');
    };
    for (const owns of [false, true]) {
      const script: Script = { owns, drop: lockTimeout, other: (text) => void (/^alter table\b.*\bdetach partition\b/i.test(text) && lockTimeout()) };
      const day = platformMaintenanceTasks(db({ ...script, partitions: [{ name: 'outbox_p20261210' }] }), at(WINDOW)).find((t) => t.name === 'outbox-partitions-drop')!;
      const dayError = await rejection(day.run());
      expect(dayError, `owns ${owns}`).toBeInstanceOf(Error);
      expect((dayError as Error).message).toContain('outbox_p20261210(55P03)');
      expect((dayError as Error).message).not.toContain('canceling statement');
      const month = monthlyPartitionTasks(db({ ...script, partitions: [{ name: 'notification_delivery_p202601' }] }), at(WINDOW), delivery, async () => true).find((t) => t.name === 'notification_delivery-partitions-drop')!;
      const monthError = await rejection(month.run());
      expect(monthError, `owns ${owns}`).toBeInstanceOf(Error);
      expect((monthError as Error).message).toContain('notification_delivery_p202601(55P03)');
      expect((monthError as Error).message).not.toContain('canceling statement');
    }
  });

  test('BAS-060 F092F ④ 정비 시간(04:00~06:00 KST) 밖에서는 지우기 함수를 부르지 않고, 안에서는 부른다', async () => {
    const calls: Record<string, number> = {};
    for (const time of ['03:59:59', '04:00:00', '05:59:59', '06:00:00']) {
      const day = db({ owns: false, partitions: [{ name: 'outbox_p20261201' }] });
      await dropExpiredOutboxPartitions(day, at(`2026-12-15T${time}+09:00`));
      const month = db({ owns: false, partitions: [{ name: 'notification_delivery_p202601' }] });
      await dropMonthlyPartitions(month, at(`2026-12-15T${time}+09:00`), delivery, async () => true);
      calls[time] = day.functionCalls().length + month.functionCalls().length;
    }
    expect(calls).toEqual({ '03:59:59': 0, '04:00:00': 2, '05:59:59': 2, '06:00:00': 0 });
  });
});
