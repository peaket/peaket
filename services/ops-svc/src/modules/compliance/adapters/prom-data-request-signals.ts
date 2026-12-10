// 법정 자료 추출 지표(control-tower §16 '자료 추출' 줄, F-03-8-ops-retry 감독 결정 R-3). registers: [], register(registry)로 붙인다.
// - ops_data_request_extract_total{result}: 뽑기 결과별 누적 수(ok·source-error·out-of-scope·over-limit·storage-error, 0으로 미리 둔다)
// - ops_data_request_approved_waiting: 뽑지 못해 APPROVED에 머문 건 수
// - ops_data_request_approved_oldest_seconds: 그 가운데 가장 이른 승인 결정부터 지금까지(초, 없으면 0)
// - ops_data_request_approved_due_in_seconds: 그 가운데 가장 이른 제출 기한까지 남은 초(없으면 시계열 없음, 기한이 지났으면 음수)
// 게이지 셋은 긁힐 때 DB를 한 번 읽어 낸다(파드 여럿이 같은 값을 낸다, 경보가 max·min으로 묶는다).
// 이름표는 result뿐이다(요청 ID·기관·대상자 값 없음). 읽기에 실패하면 직전 값을 두고 onError만 부른다(긁기 실패로 번지지 않는다).
import { Counter, Gauge, type Registry } from '@peaket/platform';
import type { ApprovedExtractionBacklog, DataRequestExtractResult, DataRequestExtractSignals } from '../domain/ports.js';

const RESULTS: readonly DataRequestExtractResult[] = ['ok', 'source-error', 'out-of-scope', 'over-limit', 'storage-error'];
/** 긁기 한 번 안에서 세 게이지가 같은 DB 읽기를 쓰는 시간(접속기록 점검 신호와 같다) */
const SNAPSHOT_REUSE_MS = 5_000;

export interface ApprovedExtractionBacklogSource {
  approvedExtractionBacklog(): Promise<ApprovedExtractionBacklog>;
}

export class PromDataRequestSignals implements DataRequestExtractSignals {
  readonly #extracts = new Counter({ name: 'ops_data_request_extract_total', help: '법정 자료 뽑기 결과별 누적 수(승인 안 바로 뽑기와 다시 뽑기)', labelNames: ['result'] as const, registers: [] });
  readonly #waiting: Gauge;
  readonly #oldest: Gauge;
  readonly #dueIn: Gauge;
  #pending: Promise<void> | undefined;
  #startedAtMs = 0;

  constructor(
    private readonly source: ApprovedExtractionBacklogSource,
    private readonly o: { readonly now?: () => number; readonly onError?: (err: unknown) => void } = {},
  ) {
    for (const result of RESULTS) this.#extracts.inc({ result }, 0);
    const refresh = () => this.#refresh();
    this.#waiting = new Gauge({ name: 'ops_data_request_approved_waiting', help: '뽑지 못해 APPROVED에 머문 법정 자료 요청 수', registers: [], collect: refresh });
    this.#oldest = new Gauge({ name: 'ops_data_request_approved_oldest_seconds', help: 'APPROVED에 머문 요청 가운데 가장 이른 승인 결정부터 지난 초(없으면 0)', registers: [], collect: refresh });
    this.#dueIn = new Gauge({ name: 'ops_data_request_approved_due_in_seconds', help: 'APPROVED에 머문 요청 가운데 가장 이른 제출 기한까지 남은 초(없으면 시계열 없음)', registers: [], collect: refresh });
  }

  extracted(result: DataRequestExtractResult): void {
    this.#extracts.inc({ result });
  }

  /** 한 번 읽어 세 게이지에 넣는다. 한 번 긁는 동안(5초 안)의 다른 게이지 호출은 같은 읽기를 쓴다 */
  #refresh(): Promise<void> {
    const now = this.o.now?.() ?? Date.now();
    if (this.#pending && now - this.#startedAtMs < SNAPSHOT_REUSE_MS) return this.#pending;
    this.#startedAtMs = now;
    this.#pending = (async () => {
      try {
        this.#apply(await this.source.approvedExtractionBacklog(), now);
      } catch (err) {
        this.o.onError?.(err);
      }
    })();
    return this.#pending;
  }

  #apply(b: ApprovedExtractionBacklog, now: number): void {
    this.#waiting.set(b.count);
    this.#oldest.set(b.oldestApprovedAtMs === null ? 0 : Math.max(0, Math.floor((now - b.oldestApprovedAtMs) / 1000)));
    if (b.earliestDueAtMs === null) this.#dueIn.remove();
    else this.#dueIn.set(Math.floor((b.earliestDueAtMs - now) / 1000));
  }

  register(registry: Registry): this {
    for (const m of [this.#extracts, this.#waiting, this.#oldest, this.#dueIn]) registry.registerMetric(m);
    return this;
  }
}
