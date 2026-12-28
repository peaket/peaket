// 정비 일 `sale-config-publish`(판매 승인 LCH-080): 승인된 공연의 회차 판매 설정 사본을 다시 쓴다.
// 판매 승인은 같은 일을 승인 직후에 부르고, 이 일은 승인 때 쓰지 못한 사본(장애·재시작)을 하루 한 번 복구한다.
// 판매 열기를 부르지 못한 회차가 남으면 일을 실패로 끝낸다. 그래야 정비 러너가 다음 날이 아니라 다음에 깨어날 때 다시 한다(ADR-0636).
import type { MaintenanceTask } from '@peaket/platform';
import type { SaleConfigMaintenanceStore } from '../domain/sale-config-ports.js';
import type { PublishSaleConfigs } from './publish-sale-configs.js';

type Log = { info?(o: object, msg?: string): void; warn(o: object, msg?: string): void };

/** 한 번에 훑는 승인 공연 수 [가정] */
const PRODUCTION_BATCH = 500;

export function saleConfigMaintenanceTasks(store: SaleConfigMaintenanceStore, publish: Pick<PublishSaleConfigs, 'run'>, logger?: Log): MaintenanceTask[] {
  const warn = (o: object, msg: string) => {
    try {
      logger?.warn(o, msg);
    } catch {
      // 기록 실패는 정비를 바꾸지 않는다
    }
  };
  return [
    {
      name: 'sale-config-publish',
      when: 'daily',
      run: async (signal) => {
        const rows = await store.approvedProductions(PRODUCTION_BATCH);
        let published = 0;
        let failed = 0;
        let openFailed = 0;
        for (const r of rows) {
          if (signal?.aborted) break;
          try {
            const out = await publish.run({ productionId: r.productionId, tenantId: r.promoterId });
            published++;
            openFailed += out.openFailed;
          } catch (e) {
            failed++;
            warn({ event: 'sale_config_publish_failed', productionId: r.productionId, err: (e as Error).name }, '회차 판매 설정 사본을 다시 쓰지 못했다(다음 정비가 다시 쓴다)');
          }
        }
        if (failed > 0 || openFailed > 0) throw new Error(`승인 공연 ${published}개를 훑었고 ${failed}개는 사본을 쓰지 못했다. 판매 열기를 부르지 못한 회차는 ${openFailed}개다`);
        return { published, failed };
      },
    },
  ];
}
