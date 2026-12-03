// 접속기록 점검 지표(docs/observability.md §5 '접속기록 점검 신호', ADR-0405 결정 5·6).
// 하루 탐지는 CronJob 파드라 긁히지 않는다. 상시 ops-svc 파드가 긁힐 때 DB를 읽어 아래 값을 낸다(registers: [], register(registry)로 붙인다).
// - access_review_overdue: 말일이 지났는데 완료되지 않은 점검이 있으면 1
// - access_finding_open{rule}·access_finding_total{rule}: 규칙별 사후조치 전·전체 이상 건 수
// - access_review_sweep_runs_total{result}: 하루 탐지 실행 결과별 누적 수(success·failure·skipped)
// - access_review_sweep_last_success_timestamp_seconds: 마지막 성공 실행이 끝난 시각(없으면 0)
// - admin_data_access_purge_runs_total{result}·admin_data_access_purged_total·admin_data_access_purge_last_success_timestamp_seconds: 접속기록 보존 끝 파기(0056)
// 라벨은 규칙·결과뿐이다(계정·IP 없음, §8). DB 읽기에 실패하면 직전 값을 두고 경고만 남긴다(긁기 실패로 번지지 않는다).
import { Gauge, type Registry } from '@peaket/platform';
import { ACCESS_FINDING_RULE_NAMES } from '../domain/detect.js';
import type { AccessReviewRunResult, AccessReviewSignalSnapshot, AccessReviewSignalSource } from '../domain/ports.js';

const RESULTS: readonly AccessReviewRunResult[] = ['SUCCESS', 'FAILURE', 'SKIPPED'];
/** 긁기 한 번 안에서 다섯 지표가 같은 DB 읽기를 쓰는 시간 */
const SNAPSHOT_REUSE_MS = 5_000;

export class PromAccessReviewSignals {
  readonly #overdue: Gauge;
  readonly #open: Gauge<'rule'>;
  readonly #total: Gauge<'rule'>;
  readonly #runs: Gauge<'result'>;
  readonly #lastSuccess: Gauge;
  readonly #purgeRuns: Gauge<'result'>;
  readonly #purged: Gauge;
  readonly #purgeLastSuccess: Gauge;
  #pending: Promise<void> | undefined;
  #startedAtMs = 0;

  constructor(
    private readonly source: AccessReviewSignalSource,
    private readonly o: { readonly now?: () => number; readonly onError?: (err: unknown) => void } = {},
  ) {
    // 다섯 지표가 한 번 긁는 동안 같은 스냅샷을 쓰도록 첫 지표의 collect가 읽고 나머지는 그 결과를 기다린다
    const refresh = () => this.#refresh();
    this.#overdue = new Gauge({ name: 'access_review_overdue', help: '말일까지 끝나지 않은 접속기록 정기 점검이 있으면 1(FR-064)', registers: [], collect: refresh });
    this.#open = new Gauge({ name: 'access_finding_open', help: '사후조치가 끝나지 않은 접속기록 이상 건 수', labelNames: ['rule'], registers: [], collect: refresh });
    this.#total = new Gauge({ name: 'access_finding_total', help: '접속기록 이상 건 전체 수', labelNames: ['rule'], registers: [], collect: refresh });
    this.#runs = new Gauge({ name: 'access_review_sweep_runs_total', help: '접속기록 하루 탐지 실행 결과별 누적 수', labelNames: ['result'], registers: [], collect: refresh });
    this.#lastSuccess = new Gauge({ name: 'access_review_sweep_last_success_timestamp_seconds', help: '접속기록 하루 탐지가 마지막으로 성공한 시각(초, 없으면 0)', registers: [], collect: refresh });
    this.#purgeRuns = new Gauge({ name: 'admin_data_access_purge_runs_total', help: '접속기록 보존 끝 파기 실행 결과별 누적 수(드라이런 포함)', labelNames: ['result'], registers: [], collect: refresh });
    this.#purged = new Gauge({ name: 'admin_data_access_purged_total', help: '보존 끝으로 파기한 접속기록 행 수 누적', registers: [], collect: refresh });
    this.#purgeLastSuccess = new Gauge({ name: 'admin_data_access_purge_last_success_timestamp_seconds', help: '접속기록 보존 끝 파기가 마지막으로 성공한 시각(초, 없으면 0)', registers: [], collect: refresh });
  }

  /** 한 번 읽어 다섯 지표에 넣는다. 한 번 긁는 동안(5초 안)의 다른 지표 호출은 같은 읽기를 쓴다 */
  #refresh(): Promise<void> {
    const now = this.o.now?.() ?? Date.now();
    if (this.#pending && now - this.#startedAtMs < SNAPSHOT_REUSE_MS) return this.#pending;
    this.#startedAtMs = now;
    this.#pending = (async () => {
      try {
        this.#apply(await this.source.snapshot(now));
      } catch (err) {
        this.o.onError?.(err);
      }
    })();
    return this.#pending;
  }

  #apply(s: AccessReviewSignalSnapshot): void {
    this.#overdue.set(s.overdue ? 1 : 0);
    for (const rule of ACCESS_FINDING_RULE_NAMES) {
      const f = s.findings.find((x) => x.rule === rule);
      this.#open.set({ rule }, f?.open ?? 0);
      this.#total.set({ rule }, f?.total ?? 0);
    }
    for (const result of RESULTS) this.#runs.set({ result: result.toLowerCase() }, s.runs[result] ?? 0);
    this.#lastSuccess.set(s.lastSuccessAtMs === null ? 0 : Math.floor(s.lastSuccessAtMs / 1000));
    if (s.purge) {
      this.#purgeRuns.set({ result: 'success' }, s.purge.runs.SUCCESS);
      this.#purgeRuns.set({ result: 'failure' }, s.purge.runs.FAILURE);
      this.#purged.set(s.purge.purged);
      this.#purgeLastSuccess.set(s.purge.lastSuccessAtMs === null ? 0 : Math.floor(s.purge.lastSuccessAtMs / 1000));
    }
  }

  register(registry: Registry): this {
    for (const m of [this.#overdue, this.#open, this.#total, this.#runs, this.#lastSuccess, this.#purgeRuns, this.#purged, this.#purgeLastSuccess]) registry.registerMetric(m);
    return this;
  }
}
