// 대형·중형 온세일 윈도우 게이지 onsale_window_active·onsale_window_upcoming(F-01-11-close 계획 §3.3).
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

  register(registry: Registry): this {
    registry.registerMetric(this.#active);
    registry.registerMetric(this.#upcoming);
    return this;
  }

  set(active: 0 | 1, upcoming: 0 | 1): void {
    this.#active.set(active);
    this.#upcoming.set(upcoming);
  }
}
