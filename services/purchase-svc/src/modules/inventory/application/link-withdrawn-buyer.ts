// 탈퇴를 마치는 계정이 판매 중인 회차에서 산 좌석이 남아 있으면, 그 사람(pid)과 회차를 판매가 끝날 때까지 잇는다(ADR-0633).
// 미사용 티켓은 이 앞에서 모두 취소되므로 남는 것은 양도가 끝난 표다. 판매가 끝난 회차와 본인확인하지 않은 계정은 남기지 않는다.
import type { Clock, MaintenanceTask } from '@peaket/platform';
import type { SeatMap } from '../domain/ports.js';
import type { WithdrawnBuyerStore } from '../domain/withdrawn-buyer.js';

/** 켜기·끄기. 탈퇴한 사람의 식별값을 남기는 일이라 출시 전 법률 검토에서 근거를 확인할 때까지 운영에서는 꺼 둔다(ADR-0633) */
export const REJOIN_QUOTA_ENV = 'PEAKET_REJOIN_QUOTA';

/** 값이 없으면 local·ci·demo만 켠다. 모르는 값이면 던진다(조용히 켜지거나 꺼지지 않게) */
export function rejoinQuotaEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  const value = env[REJOIN_QUOTA_ENV];
  if (value === 'on') return true;
  if (value === 'off') return false;
  if (value !== undefined && value !== '') throw new Error(`${REJOIN_QUOTA_ENV}는 on이나 off다`);
  return ['local', 'ci', 'demo'].includes(env.PEAKET_ENV ?? '');
}

export class LinkWithdrawnBuyer {
  constructor(
    private readonly d: {
      readonly store: Pick<WithdrawnBuyerStore, 'eventsBoughtBy' | 'link'>;
      readonly seatMap: Pick<SeatMap, 'config'>;
      readonly clock: Clock;
    },
  ) {}

  /** 회차 판매 설정이나 DB를 읽지 못하면 던진다(탈퇴는 미뤄지고 다시 온다). 여러 번 불러도 결과가 같다 */
  async run(i: { accountId: string; pids: readonly string[] }): Promise<void> {
    if (i.pids.length === 0) return;
    const now = this.d.clock.now();
    const events = [];
    for (const eventId of await this.d.store.eventsBoughtBy(i.accountId)) {
      const config = await this.d.seatMap.config(eventId);
      if (config && config.saleEndsAtMs > now) events.push({ eventId, deleteAtMs: config.saleEndsAtMs });
    }
    await this.d.store.link({ ...i, events });
  }
}

/** 정비: 판매가 끝난 회차의 연결을 하루 한 번 지운다. 기능을 꺼도 남은 연결은 지운다 */
export const withdrawnBuyerPurgeTask = (store: Pick<WithdrawnBuyerStore, 'purge'>, clock: Clock): MaintenanceTask => ({
  name: 'withdrawn-buyer-purge',
  when: 'daily',
  run: () => store.purge(clock.now()),
});
