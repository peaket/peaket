// 대형·중형 온세일 윈도우 게이지 onsale_window_active·onsale_window_upcoming(F-01-11-close 계획 §3.3)과
// 규모를 가리지 않는 onsale_open_active·onsale_open_checked_timestamp_seconds(ADR-0721, alerts/paging.yaml이 읽는다).
// 라벨이 없고 0/1만 낸다. ops-140.yaml의 자원 누수 SEV3/SEV2 규칙이 이 둘로 창 안/밖을 가른다.
import { Gauge, type Registry } from '@peaket/platform';
import type { OnsaleWindowGauge } from '../domain/onsale-window.js';

export class PromOnsaleWindowGauge implements OnsaleWindowGauge {
  readonly #active = new Gauge({
    name: 'onsale_window_active',
    help: '지금이 대형·중형 온세일 창 [T−10분, T+60분) 안이면 1(자원 누수 SEV2 규칙이 읽는다)',
    registers: [],
  });
  readonly #upcoming = new Gauge({
    name: 'onsale_window_upcoming',
    help: '지금부터 24시간 안에 대형·중형 온세일 창이 시작하면 1(자원 누수 SEV2 규칙이 읽는다)',
    registers: [],
  });

  readonly #open = new Gauge({
    name: 'onsale_open_active',
    help: '지금이 어느 회차든 오픈·추가 오픈 창 [T−10분, T+60분) 안이면 1',
    registers: [],
  });
  readonly #checked = new Gauge({
    name: 'onsale_open_checked_timestamp_seconds',
    help: 'onsale_open_active를 마지막으로 읽어 맞춘 시각(유닉스 초). 한 번도 읽지 못했으면 0',
    registers: [],
  });

  register(registry: Registry): this {
    registry.registerMetric(this.#open);
    registry.registerMetric(this.#checked);
    registry.registerMetric(this.#active);
    registry.registerMetric(this.#upcoming);
    return this;
  }

  set(active: 0 | 1, upcoming: 0 | 1): void {
    this.#active.set(active);
    this.#upcoming.set(upcoming);
  }

  setOpen(active: 0 | 1, checkedAtMs: number): void {
    this.#open.set(active);
    this.#checked.set(checkedAtMs / 1000);
  }
}
