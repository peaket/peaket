// BAT-455 N-T22 ③: 발송 기록·신청·중복 키 정비 일이 실제 조립 목록에 들어가는지 본다(보존 90일·7일, notify §12·data §2 ⑥).
// F-01-11-s2 OPS-140: 기존 notification-delivery-partitions 일이 ensure 뒤에 partitions_ahead를 낸다(성공·실패 경로).
import { fakeClock, maintenanceMetrics, PlatformMetrics, systemClock, type Database } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { scriptedDatabase, sqlError, type Script } from '../../../packages/platform/test/scripted-postgres.js';
import { CORE_MAINTENANCE_TASK_NAMES, coreMaintenanceTasks } from '../src/maintenance-tasks.js';

const KST = (iso: string) => Date.parse(`${iso}+09:00`);
const CLOCK = () => fakeClock({ now: KST('2026-11-10T04:30:00') });

/** notification_delivery의 지금 달·뒤 3달 파티션이 붙어 있는 가짜 DB(만들 것 없음, 앞선 달 수 3) */
const partitionsAheadDb = (): Database =>
  ({
    db: {
      execute: async () => ({
        rows: ['202611', '202612', '202701', '202702'].map((ym) => ({ name: `notification_delivery_p${ym}`, attached: true, pending: false })),
      }),
    },
    transaction: async () => {
      throw new Error('파티션이 이미 있어 만들면 안 된다');
    },
  }) as unknown as Database;

describe('N-T22 알림 표 정비', () => {
  test('N-T22 ③ 발송 기록 파티션 만들기·지우기, 신청 만료, 중복 키 지우기가 정비 일 목록에 있다', () => {
    for (const name of ['notification-delivery-partitions', 'notification-delivery-purge', 'notification-subscription-expired', 'notification-dedup-purge']) {
      expect(CORE_MAINTENANCE_TASK_NAMES).toContain(name);
    }
    const names = coreMaintenanceTasks({ db: {} } as never, fakeClock({ now: systemClock.now() }), {}).tasks.map((t) => t.name);
    for (const name of ['notification-delivery-partitions', 'notification-delivery-purge', 'notification-subscription-expired', 'notification-dedup-purge']) {
      expect(names).toContain(name);
    }
  });

  test('F-06-3 NOTICE N-T38 ⑦ C-24 파트너 알림 지우기가 매일 도는 정비 일 목록에 있다', () => {
    expect(CORE_MAINTENANCE_TASK_NAMES).toContain('partner-notification-purge');
    const task = coreMaintenanceTasks(partitionsAheadDb(), CLOCK(), {}).tasks.find((t) => t.name === 'partner-notification-purge');
    expect(task?.when).toBe('daily');
  });

  test('OPS-140-S2-5 파티션 ensure가 DB 오류로 끝나면 partitions_ahead=0을 먼저 적고 원래 오류를 그대로 던진다', async () => {
    const boom = Object.assign(new Error('permission denied for table notification_delivery'), { name: 'DbError', code: '42501' });
    const database = {
      db: {
        execute: async () => {
          throw boom;
        },
      },
      transaction: async () => {
        throw boom;
      },
    } as unknown as Database;
    const registry = new PlatformMetrics('core-svc').registry;
    const metrics = maintenanceMetrics(registry, 'core-svc');
    const tasks = coreMaintenanceTasks(database, CLOCK(), {}, { maintenanceMetrics: metrics }).tasks;
    const task = tasks.find((t) => t.name === 'notification-delivery-partitions');
    expect(task).toBeDefined();
    await expect(task!.run()).rejects.toBe(boom);
    const text = await registry.metrics();
    expect(text).toContain('partitions_ahead{service="core-svc",table="notification_delivery"} 0');
  });

  test('OPS-140-S2-6 작업 이름은 그대로이고, ensure 뒤 partitions_ahead{service="core-svc",table="notification_delivery"} 3을 낸다', async () => {
    const registry = new PlatformMetrics('core-svc').registry;
    const metrics = maintenanceMetrics(registry, 'core-svc');
    const tasks = coreMaintenanceTasks(partitionsAheadDb(), CLOCK(), {}, { maintenanceMetrics: metrics }).tasks;
    const names = tasks.map((t) => t.name);
    expect(names).toContain('notification-delivery-partitions');
    expect(names).toContain('notification-delivery-purge');
    const task = tasks.find((t) => t.name === 'notification-delivery-partitions')!;
    await expect(task.run()).resolves.toEqual({ created: [] });
    expect(await registry.metrics()).toContain('partitions_ahead{service="core-svc",table="notification_delivery"} 3');
  });

  // 발송 기록 보존 90일(docs/data.md §2 '정비 역할의 파티션 함수' 허용 표). 시계 2026-11-10 04:30 KST의 90일 앞은 8월 12일이라 7월 파티션은 지울 때가 됐고 8월 파티션은 아니다
  test('BAS-060 F092F ⑤ 발송 기록 지우기가 실패하면 notification-delivery-purge가 파티션 이름과 SQLSTATE를 담아 실패하고(정비 역할·표 주인 모두), 아직 지울 때가 아니거나 다 지웠으면 성공한다', async () => {
    const lockTimeout = (): never => {
      throw sqlError('55P03', 'canceling statement due to lock timeout');
    };
    const purge = async (script: Script) => {
      const database = scriptedDatabase({ partitions: [{ name: 'notification_delivery_p202607' }, { name: 'notification_delivery_p202608' }], ...script });
      try {
        const task = coreMaintenanceTasks(database, CLOCK(), {}).tasks.find((t) => t.name === 'notification-delivery-purge')!;
        const outcome = await task.run().then(
          () => '성공',
          (error: unknown) => (error as Error).message,
        );
        return { outcome, calls: database.functionCalls() };
      } finally {
        await database.close();
      }
    };
    const failed = await purge({ owns: false, drop: lockTimeout });
    expect(failed.calls).toEqual([['drop', 'notification_delivery', '2026-07-01']]);
    expect(failed.outcome).toContain('notification_delivery_p202607(55P03)');
    expect(failed.outcome).not.toContain('notification_delivery_p202608');
    expect(failed.outcome).not.toContain('canceling statement');
    const ownerFailed = await purge({ owns: true, other: (text) => void (/\bdetach partition\b/i.test(text) && lockTimeout()) });
    expect(ownerFailed).toEqual({ outcome: expect.stringContaining('notification_delivery_p202607(55P03)'), calls: [] });

    expect(await purge({ owns: false })).toEqual({ outcome: '성공', calls: [['drop', 'notification_delivery', '2026-07-01']] });
    expect(await purge({ owns: false, partitions: [{ name: 'notification_delivery_p202608' }] })).toEqual({ outcome: '성공', calls: [] });
  });
});
