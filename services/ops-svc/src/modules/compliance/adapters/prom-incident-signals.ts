// 보안 사고 법정 기한 지표(FR-063, ADR-0049, docs/observability.md §5 '보안 사고 법정 기한 신호'). registers: [], register(registry)로 붙인다.
// - security_incident_open{kind}: 종결하지 않은 사고 수
// - security_incident_duty_due_seconds{duty}: 남은 의무마다 가장 이른 기한까지 남은 초(지났으면 음수, 남은 의무가 없으면 시계열 없음)
// - security_incident_duty_breached_total{duty}: 기한까지 기록하지 못한 의무 수의 누적(DB에서 세므로 파드를 다시 띄워도 이어진다)
// 긁힐 때 DB를 한 번 읽는다. 읽기에 실패하면 직전 값을 두고 onError만 부른다. 이름표에 사고 ID·요약은 없다.
// 같은 정본 줄의 attack_outage_seconds(공격으로 생긴 장애의 지속 시간)는 여기서 내지 않는다: 장애 시작·끝을 관제 지표에서 채우는 기능이 아직 없다.
import { Gauge, type Registry } from '@peaket/platform';
import { INCIDENT_DUTIES, INCIDENT_DUTY_SIGNALS, INCIDENT_KINDS, incidentSignalsOf, type IncidentSignalSnapshot } from '../domain/incident.js';
import type { IncidentStore } from '../domain/ports.js';

/** 긁기 한 번 안에서 세 지표가 같은 DB 읽기를 쓰는 시간(접속기록 점검 신호와 같다) */
const SNAPSHOT_REUSE_MS = 5_000;

export class PromIncidentSignals {
  readonly #open: Gauge<'kind'>;
  readonly #dueIn: Gauge<'duty'>;
  readonly #breached: Gauge<'duty'>;
  #pending: Promise<void> | undefined;
  #startedAtMs = 0;

  constructor(
    private readonly source: Pick<IncidentStore, 'listIncidents' | 'filingsOfIncidents'>,
    private readonly o: { readonly now?: () => number; readonly onError?: (err: unknown) => void } = {},
  ) {
    const refresh = () => this.#refresh();
    this.#open = new Gauge({ name: 'security_incident_open', help: '종결하지 않은 보안 사고 수', labelNames: ['kind'], registers: [], collect: refresh });
    this.#dueIn = new Gauge({ name: 'security_incident_duty_due_seconds', help: '남은 신고·통지 의무마다 가장 이른 법정 기한까지 남은 초(지났으면 음수)', labelNames: ['duty'], registers: [], collect: refresh });
    this.#breached = new Gauge({ name: 'security_incident_duty_breached_total', help: '법정 기한까지 기록하지 못한 신고·통지 의무의 누적 수', labelNames: ['duty'], registers: [], collect: refresh });
  }

  #refresh(): Promise<void> {
    const now = this.o.now?.() ?? Date.now();
    if (this.#pending && now - this.#startedAtMs < SNAPSHOT_REUSE_MS) return this.#pending;
    this.#startedAtMs = now;
    this.#pending = (async () => {
      try {
        const incidents = await this.source.listIncidents({});
        this.#apply(incidentSignalsOf(incidents, await this.source.filingsOfIncidents(incidents.map((i) => i.incidentId)), now));
      } catch (err) {
        this.o.onError?.(err);
      }
    })();
    return this.#pending;
  }

  #apply(s: IncidentSignalSnapshot): void {
    for (const kind of INCIDENT_KINDS) this.#open.set({ kind: kind.toLowerCase() }, s.open[kind]);
    for (const duty of INCIDENT_DUTIES) {
      const labels = { duty: INCIDENT_DUTY_SIGNALS[duty] };
      const left = s.dueInMs.get(duty);
      if (left === undefined) this.#dueIn.remove(labels);
      else this.#dueIn.set(labels, Math.floor(left / 1000));
      this.#breached.set(labels, s.breached[duty]);
    }
  }

  register(registry: Registry): this {
    registry.registerMetric(this.#open);
    registry.registerMetric(this.#dueIn);
    registry.registerMetric(this.#breached);
    return this;
  }
}
