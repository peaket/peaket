// BAT-455 N-T22 ③: 발송 기록·신청·중복 키 정비 일이 실제 조립 목록에 들어가는지 본다(보존 90일·7일, notify §12·data §2 ⑥).
// F-01-11-s2 OPS-140: 기존 notification-delivery-partitions 일이 ensure 뒤에 partitions_ahead를 낸다(성공·실패 경로).
import { fakeClock, maintenanceMetrics, PlatformMetrics, systemClock, type Database } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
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
});
