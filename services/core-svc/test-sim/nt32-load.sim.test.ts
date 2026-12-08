// 실측(PC) F-06-9-load L2: N-T32 ㉑ 예매 확정 2.5만 건을 실제 시간 15분에 열린 도착(초당 28건)으로 넣고 p99·백로그·재시도·DEAD·비용을 잰다.
// 정본: docs/features/notify.md §4.10.4('부하 시험'·'부하 시험 무대' ②: 측정 전용 설정, 다른 측정·시험과 겹치지 않게, 발생기가 예정보다 1% 넘게 늦으면 무효)·
//       §11('예매 확정 알림이 5분 안에 나간다')·§14 N-T32, docs/review/plans/F-06-9-load.md §2·§5·§6.
// 무대는 L1(test-int/notify-nt32-flow.int.test.ts)과 같은 test-int/nt32-harness.ts다. 다른 점: 실제 시계, 워커·예산 가드를 운영처럼 start(),
// SES 계정 버킷 용량은 1초 몫(초당 56통 [추정, §4.4])이고 파드별 우리 쪽 한도는 그 쿼터 ÷ 파드 수, Solapi 결과 보고는 접수 3초 뒤(kind 흉내 기본값), 예산은 넘지 않게 크게 둔다.
// 이 파일은 측정이다(CI에서 돌지 않는다). Docker 엔진이 있어야 하고 이 PC Docker를 혼자 쓰는 창(측정 갈래)에서만 돌린다.
// 쓰는 법(저장소 뿌리): corepack pnpm --filter @peaket/core-svc sim nt32-load
//   짧은 확인: SIM_SECONDS=60 corepack pnpm --filter @peaket/core-svc sim nt32-load (판정 숫자는 15분 실행만 유효하다)
// 결과는 test-sim/record.ts로 .cache/peaket-poc/out/에 쓴다(실행마다 새 번호, 성능 장부로 옮기는 것은 측정 갈래 몫).
import 'reflect-metadata';
import { expect, test } from 'vitest';
import {
  canonCostKrw,
  collectNt32,
  createNt32Stage,
  NT32_ARRIVALS_PER_SEC,
  NT32_LATENCY_TARGET_S,
  NT32_SES_RATE_PER_SEC,
  percentile,
  piiTokens,
  runReal,
  type Nt32Config,
} from '../test-int/nt32-harness.js';
import { startPostgres } from '../test-int/postgres.js';
import { nextRunId, saveRun, SIM_DAY } from './record.js';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
/** 정본 §4.10.4: 15분(2.5만 건 ÷ 초당 약 28건). 짧은 확인만 SIM_SECONDS로 줄인다 */
const SECONDS = Number(process.env.SIM_SECONDS ?? 900);
/** 무대를 세우는 동안(컨테이너·마이그레이션·로그인) 첫 도착을 미뤄 둔다. 모자라면 첫 도착들이 늦어 실행이 무효가 된다 */
const LEAD_MS = Number(process.env.SIM_LEAD_MS ?? 2 * MINUTE);
/** 예정보다 이만큼 넘게 늦게 넣은 도착을 '늦음'으로 센다 [시험 가정] */
const LATE_LIMIT_MS = 1_000;
/** 늦은 도착이 이 비율을 넘으면 무효(정본 §4.10.4 '1%') */
const INVALID_LATE_RATIO = 0.01;
const KRW_PER_USD = 1_400;
/** 발송 워커 파드 수(파드 둘 흉내, 계획 §2) */
const PODS = 2;
/** 파드별 우리 쪽 초당 한도: SES 운영 쿼터 [추정, §4.4] ÷ 파드 수 */
const PER_POD_RATE = Math.floor(NT32_SES_RATE_PER_SEC / PODS);

test(
  'N-T32 ㉑ 실제 시간 15분 2.5만 예매 부하의 p99·백로그·재시도·DEAD·비용(측정)',
  async () => {
    expect(Number.isFinite(SECONDS) && SECONDS > 0, 'SIM_SECONDS는 양수다').toBe(true);
    const startedAt = new Date().toISOString();
    const pg = await startPostgres();
    const start = Date.now() + LEAD_MS;
    const at = (fraction: number, seconds: number) => ({ fromMs: start + Math.round(SECONDS * fraction) * SECOND, untilMs: start + Math.round(SECONDS * fraction) * SECOND + seconds * SECOND });
    const cfg: Nt32Config = {
      clockMode: 'real',
      startMs: start,
      seconds: SECONDS,
      pods: PODS,
      // 파드별 우리 쪽 한도 = 계정 쿼터 ÷ 파드 수(시험 리뷰 RV-04). 실제 시계라 SES 계정 버킷이 1초 몫이므로, 파드마다 쿼터 전부를 주면
      // 파드 둘이 한 초에 쿼터의 두 배를 불러 SES 속도 429(ses_429_rate)를 무대가 스스로 만든다. 정본에 파드별로 나누는 규칙은 없다 [시험 무대 가정].
      // Solapi는 정본 값이 없어 같은 값을 쓴다 [시험 무대 가정]
      mailRatePerSec: PER_POD_RATE,
      smsRatePerSec: PER_POD_RATE,
      // 실제 시계: 계정 버킷 용량은 1초 몫(초당 쿼터 그대로)
      sesBurst: NT32_SES_RATE_PER_SEC,
      sesRejectEvery: 500,
      // 고장 창은 실행 길이에 비례해 둔다(짧은 확인에도 들어가게) [시험 무대 가정]
      sesThrottleWindows: [at(1 / 3, 10)],
      solapiFaults: [
        { kind: 'daily-limit', ...at(1 / 2, 10) },
        { kind: 'ip-denied', ...at(2 / 3, 5) },
      ],
      // 이 측정은 예산 차단을 보지 않는다(L1 ⑲ 몫). 2.5만 건 어림(§4.10.4 약 37만 원)보다 크게 둔다
      monthlyBudgetKrw: 2_000_000,
      krwPerUsd: KRW_PER_USD,
      redeliverEvery: 100,
      reportDelayMs: 3_000,
    };
    const stage = await createNt32Stage(pg, cfg);
    try {
      const run = await runReal(stage, { maxDrainMs: 10 * MINUTE, lateLimitMs: LATE_LIMIT_MS, pollMs: 5 * SECOND });
      const result = await collectNt32(stage);
      const n = stage.bookings.length;
      const lat = result.latencySeconds;
      const sent = result.deliveries.filter((d) => d.status === 'SENT');
      const dead = result.deliveries.filter((d) => d.status === 'DEAD');
      const injectedDead = stage.bookings.filter((b) => b.index % cfg.sesRejectEvery === 0).length;
      const metricCost = result.metrics('notify_cost_krw_total').reduce((s, m) => s + m.value, 0);
      const canonCost = canonCostKrw(result.deliveries, KRW_PER_USD);
      const ids = new Set(stage.bookings.flatMap((b) => [b.orderId.toLowerCase(), b.accountId.toLowerCase()]));
      const emails = new Set(stage.bookings.map((b) => b.email));
      const phones = new Set(stage.bookings.flatMap((b) => [b.phoneE164, `0${b.phoneE164.slice(3)}`]));
      const pii = piiTokens(result.metricsText);
      const labelPii = [...pii.emails].filter((e) => emails.has(e)).length + [...pii.phones].filter((p) => phones.has(p)).length + [...pii.uuids].filter((u) => ids.has(u)).length;
      const late = run.generatorLate!;
      const invalid = late.late / n > INVALID_LATE_RATIO;
      const r3 = (x: number) => Math.round(x * 1000) / 1000;
      const out = {
        test: 'N-T32 ㉑',
        seconds: SECONDS,
        arrivals_per_s: NT32_ARRIVALS_PER_SEC,
        bookings: n,
        pods: cfg.pods,
        ingested: run.ingested,
        generator: { late: late.late, late_ratio: r3(late.late / n), max_late_ms: Math.round(late.maxLateMs), late_limit_ms: LATE_LIMIT_MS, invalid },
        latency_s: lat.length ? { n: lat.length, p50: r3(percentile(lat, 0.5)), p95: r3(percentile(lat, 0.95)), p99: r3(percentile(lat, 0.99)), max: r3(Math.max(...lat)) } : null,
        backlog: { max_due: Math.max(0, ...run.rounds.map((r) => r.dueLeft)), max_jobs: Math.max(0, ...run.rounds.map((r) => r.jobsLeft)), drained_after_last_arrival_s: run.drainedAt === undefined ? null : r3((run.drainedAt - run.lastArrivalAt) / SECOND) },
        jobs_left: result.jobsLeft,
        deliveries: { total: result.deliveries.length, sent: sent.length, dead: dead.length, injected_dead: injectedDead, by_channel: Object.fromEntries([...new Set(sent.map((d) => d.channel))].map((c) => [c, sent.filter((d) => d.channel === c).length])) },
        provider_retries: { ses_429_window: stage.ses.throttled.filter((t) => t.reason === 'window').length, ses_429_rate: stage.ses.throttled.filter((t) => t.reason === 'rate').length, solapi_rejected: (stage.solapi.sim.rejected as { reason: string }[]).length },
        transport_errors: Object.fromEntries(stage.transportErrors.counts),
        cost_krw: { ledger: r3(result.ledgerCostKrw), metric: r3(metricCost), canon: r3(canonCost) },
        label_pii: labelPii,
        cs_cases: { total: result.csCases.length, done: result.csCases.filter((c) => c.status === 'DONE').length },
      };
      const pass =
        !invalid &&
        out.latency_s !== null &&
        out.latency_s.p99 <= NT32_LATENCY_TARGET_S &&
        result.jobsLeft === 0 &&
        dead.length === injectedDead &&
        Math.abs(result.ledgerCostKrw - metricCost) < 1e-6 &&
        Math.abs(result.ledgerCostKrw - canonCost) < 1e-6 &&
        labelPii === 0;
      const id = nextRunId(`${SIM_DAY}-nt32-load`);
      saveRun(
        id,
        { ...out, pass },
        {
          kpi: 'N-T32',
          duration: SECONDS,
          warmup: 0,
          scenario: 'services/core-svc/test-sim/nt32-load.sim.test.ts',
          scenarioArgs: `예매 확정 열린 도착 초당 ${NT32_ARRIVALS_PER_SEC}건 × ${SECONDS}초, 워커 파드 ${PODS}(연결 ${PODS}, 파드별 우리 쪽 한도 초당 ${PER_POD_RATE}통 = 쿼터 ÷ 파드 수), SES 흉내 계정 초당 ${NT32_SES_RATE_PER_SEC}통(1초 버킷)·0.2% 영구 거절·10초 막힘, Solapi 흉내 30% 문자 대체·일일 한도 10초·허용 IP 거절 5초`,
          notes: `N-T32 ㉑ ${invalid ? '무효(발생기 늦음)' : `판정 ${pass ? '통과' : '실패'}`}: 지연 ${JSON.stringify(out.latency_s)}초, 백로그 ${JSON.stringify(out.backlog)}, DEAD ${dead.length}/${injectedDead}, 비용 원장 ${out.cost_krw.ledger}·지표 ${out.cost_krw.metric}원, 라벨 개인정보 ${labelPii}`,
        },
        startedAt,
      );
      // 판정(측정): 무효면 판정하지 않는다
      expect(invalid, `발생기가 예정보다 ${LATE_LIMIT_MS}ms 넘게 늦은 도착이 ${late.late}/${n}건(1% 초과)이라 이 실행은 무효다`).toBe(false);
      expect(out.latency_s!.p99, `p99 ${out.latency_s!.p99}초`).toBeLessThanOrEqual(NT32_LATENCY_TARGET_S);
      expect(result.jobsLeft).toBe(0);
      expect(dead.length).toBe(injectedDead);
      expect(metricCost).toBeCloseTo(result.ledgerCostKrw, 6);
      expect(result.ledgerCostKrw).toBeCloseTo(canonCost, 6);
      expect(labelPii).toBe(0);
    } finally {
      await stage.close();
      pg.stop();
    }
  },
  // 앞 여유 + 부하 + 비우기 10분 + 세우기·모으기
  LEAD_MS + SECONDS * SECOND + 10 * MINUTE + 5 * MINUTE,
);
