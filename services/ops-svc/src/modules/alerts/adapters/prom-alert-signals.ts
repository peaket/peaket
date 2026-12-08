// 경보 기록 어댑터의 지표(계획 §3.7, F-01-11-s5). 카운터 둘은 라벨이 없고 시작 때 0으로 나온다(규칙 ops_alert_runbook_missing이 읽는다).
// registers: []로 만들어 서비스 레지스트리에 register(registry)로 붙인다(기존 Prom*Signals와 같은 꼴).
import { Counter, type Registry } from '@peaket/platform';

export class PromAlertSignals {
  readonly #runbookMissing = new Counter({
    name: 'ops_alert_runbook_missing_total',
    help: '런북·대시보드가 비었거나 허용 밖인 경보를 새로 기록한 수(행마다 한 번, docs/observability.md §5 432행)',
    registers: [],
  });

  readonly #syncFailures = new Counter({
    name: 'ops_alertmanager_sync_failures_total',
    help: 'Alertmanager 경보 목록 읽기가 실패한 횟수(연결·5xx·시간 초과·JSON 틀림, F-01-11-s5 계획 §3.5 [가정])',
    registers: [],
  });

  readonly runbookMissing = { inc: (): void => this.#runbookMissing.inc() };
  readonly syncFailures = { inc: (): void => this.#syncFailures.inc() };

  constructor() {
    // 처음 경보 전에도 0 시계열이 보여야 R1 (b)의 '0에서 시작하는 증가'를 셀 수 있다
    this.#runbookMissing.inc(0);
    this.#syncFailures.inc(0);
  }

  /** 서비스 레지스트리에 붙이고 자신을 돌려준다 */
  register(registry: Registry): this {
    registry.registerMetric(this.#runbookMissing);
    registry.registerMetric(this.#syncFailures);
    return this;
  }
}
