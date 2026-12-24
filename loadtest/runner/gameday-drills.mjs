// 이 PC에서 돌릴 수 있는 Game Day 훈련의 정의: 무대·장애·관측·판정.
//
// 정본: docs/observability.md §12(기대 알림·기대 대응), docs/verification.md §5.2(실행 방식).
// 33종 전체의 표와 돌리지 못하는 훈련의 까닭은 docs/review/plans/GAMEDAY-prep-2026-12-24.md에 있다.
//
// notCovered는 정본이 바라지만 이 무대나 지금 코드가 보여 주지 못하는 것이다. 하나라도 있으면 나머지가 다 맞아도 '판정 못 함'이다.
import { fail, ok, read, unknown } from './gameday-engine.mjs';

const V1 = 'v1';
const w = (ns, name) => ({ ns, name });
const SPLIT = [w(V1, 'bundle'), w(V1, 'payment-svc'), w(V1, 'purchase-svc'), w(V1, 'admission-ctrl'), w(V1, 'gd-router')];
const V1_STORES = [w(V1, 'valkey-queue'), w(V1, 'valkey-seat'), w(V1, 'postgres')];

const rate = (selector, window = '20s') => `sum(rate(http_server_request_duration_seconds_count{${selector}}[${window}]))`;
const HOLD = 'service="purchase-svc",route="/v1/events/{eventId}/holds",method="POST"';
const ENTRY = 'service="queue-svc",route="/v1/queues/{eventId}/entries",method="POST"';

/** 핵심 규칙 셋. 값을 읽지 못하면 0으로 보지 않고 '모름'으로 둔다 */
const INVARIANT_METRICS = {
  oversoldSeats: { db: 'purchase', sql: "select count(*) from (select 1 from seat_sale where status in ('PENDING','SOLD') group by event_id, seat_id having count(*) > 1) x" },
  doublePayments: { db: 'payment', sql: "select count(*) from (select 1 from payment where status = 'APPROVED' group by order_id having count(*) > 1) x" },
  admitBeforeTurn: 'sum(queue_admit_before_turn_total) or vector(0)',
};
const zero = (key, what) => ({
  name: what,
  judge: ({ baseline, during, after }) => {
    const seen = [...during, ...after].map((s) => s.metrics?.[key]).filter(Number.isFinite);
    const worst = read.max(read.metric([...baseline, ...during, ...after], key));
    if (worst > 0) return fail(`${worst}건`);
    return seen.length ? ok('0건') : unknown('장애 중·복구 뒤 값을 읽지 못했다');
  },
});
const SEAT_INVARIANTS = [zero('oversoldSeats', '오버셀'), zero('doublePayments', '이중 결제')];

/** 장애 중 어느 표본에서든 값이 기준을 넘지 않았다 */
const staysAtMost = (key, limit, what) => ({
  name: what,
  judge: ({ during }) => {
    const v = read.metric(during, key);
    if (!v.length) return unknown('장애 중 값을 읽지 못했다');
    const max = read.max(v);
    return max <= limit ? ok(`최대 ${max}`) : fail(`최대 ${max}(기준 ${limit} 이하)`);
  },
});
/** 장애 중 한 번이라도 0보다 컸다 */
const happens = (key, what) => ({
  name: what,
  judge: ({ during, after }) => {
    const v = read.metric([...during, ...after], key);
    if (!v.length) return unknown('값을 읽지 못했다');
    return read.max(v) > 0 ? ok(`최대 ${read.max(v)}`) : fail('한 번도 일어나지 않았다');
  },
});
/** 평소 마지막 값에서 장애 중 바뀌지 않았다 */
const unchanged = (key, what) => ({
  name: what,
  judge: ({ baseline, during }) => {
    const before = read.metric(baseline, key).at(-1);
    const v = read.metric(during, key);
    if (before === undefined || !v.length) return unknown('평소나 장애 중 값을 읽지 못했다');
    const moved = v.find((x) => x !== before);
    return moved === undefined ? ok(`${before} 그대로`) : fail(`${before} → ${moved}`);
  },
});
/** 복구 뒤 다시 처리된다 */
const returns = (key, what) => ({
  name: what,
  judge: ({ after }) => {
    const v = read.metric(after, key);
    if (!v.length) return unknown('복구 뒤 값을 읽지 못했다');
    return v.at(-1) > 0 ? ok(`마지막 ${v.at(-1).toFixed(2)}`) : fail('복구 뒤에도 0이다');
  },
});
/** 준비 상태 파드 수가 줄지 않고 다시 뜨지 않았다(공유 의존성이 죽어도 파드를 내리지 않는다, ADR-0070) */
const podsSteady = (names) => ({
  name: `${names.join('·')}의 준비 파드·재시작 변화 0`,
  judge: ({ baseline, during }) => {
    for (const n of names) {
      const before = baseline.map((s) => s.workloads?.[n]).filter(Boolean).at(-1);
      const seen = during.map((s) => s.workloads?.[n]).filter(Boolean);
      if (!before || !seen.length) return unknown(`${n}의 파드 상태를 읽지 못했다`);
      const bad = seen.find((s) => s.ready < before.ready || s.restarts !== before.restarts);
      if (bad) return fail(`${n}: 준비 ${before.ready}→${bad.ready}, 재시작 ${before.restarts}→${bad.restarts}`);
    }
    return ok('그대로');
  },
});

const HOLD_METRICS = {
  ...INVARIANT_METRICS,
  holdRate: rate(HOLD),
  holdOk: rate(`${HOLD},status_class="2xx"`),
  holdDeferred: 'sum(rate(seat_hold_deferred_total{reason="store_unavailable"}[20s]))',
};
const ENTRY_METRICS = { ...INVARIANT_METRICS, entryRate: rate(ENTRY), entryErrors: rate(`${ENTRY},status_class="5xx"`), admissionTarget: 'max(admission_target)' };
const LOAD = {
  seat: 'node loadtest/run.mjs v1 seat-hold --users 12000 --rate 20 --warm 60 --main 600',
  queue: 'node loadtest/run.mjs v1 queue --users 12000 --entry-rate 20 --admit-per-second 20 --warm 30 --main 600',
  payment: 'node loadtest/run.mjs v1 payment --users 6400 --rate 10 --warm 30 --main 600',
  sdkBlock: 'node loadtest/run.mjs v1 payment --users 7600 --rate 10 --warm 30 --main 720 --sdk-block-at 90 --sdk-block-s 480',
};
const BROKER_RULE = '브로커 경보 규칙이 CloudWatch 지표(aws_kafka_*)만 읽어 로컬 브로커 정지를 보지 못한다';

const RAW = [
  {
    id: 'G-01', title: '대기열 Redis CPU 75% 초과', stage: 'v1', load: 'queue', minutes: 14, burden: '중간',
    fault: { kind: 'redis-cpu', ns: V1, name: 'valkey-queue', percent: 75 },
    holdSec: 90, requires: [{ kind: 'plainRedis', ns: V1, name: 'valkey-queue' }],
    watch: [...SPLIT, ...V1_STORES], traffic: 'entryRate',
    metrics: { ...ENTRY_METRICS, entryP99: `histogram_quantile(0.99, sum by (le) (rate(http_server_request_duration_seconds_bucket{${ENTRY}}[20s])))`, arrivalSlots: 'sum(increase(admission_arrival_slots_closed_total[1m]))' },
    k8: true, alerts: ['slo_onsale_fast_burn:queue_entry'], invariants: [zero('admitBeforeTurn', '차례 전 입장')],
    checks: [staysAtMost('entryP99', 1, '진입 p99 1초 이내'), happens('arrivalSlots', '도착 시각 쿠키 진입으로 바뀜'), unchanged('admissionTarget', '동시 입장 목표 변화 0')],
  },
  {
    id: 'G-02', title: '좌석 Redis 주 노드 장애 조치', stage: 'v1', load: 'seat', minutes: 15, burden: '중간',
    fault: { kind: 'redis-failover', ns: V1, name: 'valkey-seat' },
    holdSec: 90, requires: [{ kind: 'plainRedis', ns: V1, name: 'valkey-seat' }],
    watch: [...SPLIT, ...V1_STORES], traffic: 'holdRate',
    metrics: { ...HOLD_METRICS, unavailable: 'max(seat_store_unavailable)', seatCuts: 'sum(admission_target_decrease_total{reason="seat_store"}) or vector(0)' },
    k8: true, alerts: ['slo_onsale_fast_burn:hold'], invariants: SEAT_INVARIANTS,
    checks: [
      happens('holdDeferred', '구매 요청을 503으로 미룸'),
      happens('unavailable', '그 회차의 seat_store_unavailable이 1이 됨'),
      { name: '동시 입장 목표를 한 번 줄임', judge: ({ baseline, during, after }) => { const b = read.metric(baseline, 'seatCuts').at(-1); const v = read.metric([...during, ...after], 'seatCuts'); if (b === undefined || !v.length) return unknown('감축 수를 읽지 못했다'); const n = read.max(v) - b; return n >= 1 ? ok(`${n}회`) : fail('줄이지 않았다'); } },
      { name: '회복 뒤 0으로 돌아옴', judge: ({ after }) => { const v = read.metric(after, 'unavailable'); return !v.length ? unknown('값을 읽지 못했다') : v.at(-1) === 0 ? ok('0') : fail('아직 1이다'); } },
      {
        name: '미룬 시간 30초 이하',
        judge: ({ during, run }) => {
          const good = during.filter((s) => Number.isFinite(s.metrics?.holdOk));
          if (!good.length) return unknown('장애 중 홀드 성공률을 읽지 못했다');
          // 20초 창의 비율이라 멈춘 시각을 창 길이만큼 늦게 본다. 실제보다 길게 나올 수는 있어도 짧게 나오지는 않는다
          const last = good.findLast((s) => s.metrics.holdOk <= 0);
          if (!last) return ok('성공이 끊긴 표본이 없다');
          const sec = Math.round((last.atMs - run.injection.atMs) / 1000);
          return sec <= 30 ? ok(`${sec}초`) : fail(`${sec}초`);
        },
      },
      returns('holdOk', '승격한 쪽에서 홀드가 다시 됨'),
    ],
  },
  {
    id: 'G-05', title: '결제사 승인 지연 5초 초과', stage: 'v1', load: 'payment', minutes: 16, burden: '중간',
    fault: { kind: 'sim-delay', ns: V1, ms: 6_000, proof: 'histogram_quantile(0.5, sum by (le) (rate(payment_confirm_resolution_seconds_bucket[20s])))' },
    proofTimeoutSec: 60, holdSec: 120, watch: [...SPLIT, ...V1_STORES, w(V1, 'pg-simulator')], traffic: 'confirmRate',
    metrics: { ...INVARIANT_METRICS, confirmRate: 'sum(rate(payment_confirm_resolution_seconds_count[20s]))' },
    k8: true, alerts: ['slo_onsale_fast_burn:payment_confirm'], invariants: SEAT_INVARIANTS,
    checks: [returns('confirmRate', '지연을 푼 뒤 결제 확정이 이어짐')],
    notCovered: ['새 결제 진입 완충과 홀드 시간 늘리기', '결제사 전환 후보 추천과 운영자 2인 승인'],
  },
  {
    id: 'G-08', title: 'ops-svc 전면 종료', stage: 'demo', minutes: 6, burden: '작음',
    fault: { kind: 'scale-zero', targets: [w('core', 'ops-svc')] },
    holdSec: 90, watch: [w('core', 'ops-svc'), w('purchase', 'bundle'), w('core', 'identity-svc'), w('core', 'core-svc')],
    k8: true, alerts: ['ops_svc_unavailable'], checks: [podsSteady(['bundle', 'identity-svc', 'core-svc'])],
    notCovered: ['비상 런북 명령의 전파 p99 10초(데모 합본이 제어 gRPC 50061을 열지 않는다)'],
  },
  {
    id: 'G-09', title: 'admission-ctrl 리더 강제 종료', stage: 'v1', load: 'queue', minutes: 12, burden: '중간', oneShot: true,
    fault: { kind: 'leader-kill', ns: V1, name: 'admission-ctrl', lease: 'admission-ctrl' },
    holdSec: 60, requires: [{ kind: 'pods', what: '준비된 admission-ctrl 파드', ns: V1, selector: 'app.kubernetes.io/name=admission-ctrl,app.kubernetes.io/part-of=peaket-gameday', min: 2 }],
    watch: [...SPLIT, ...V1_STORES], traffic: 'entryRate',
    metrics: { ...ENTRY_METRICS, leaders: 'sum(admission_leader)' },
    // 정본 경보는 리더 부재가 30초를 넘을 때다. 대기 파드가 그 안에 이어받는 것이 기대 대응이므로 울리지 않아야 맞다
    quietAlerts: ['admission_leader_absent'],
    invariants: [zero('admitBeforeTurn', '차례 전 입장')],
    checks: [
      staysAtMost('leaders', 1, '리더가 둘이 된 적 없음'),
      {
        name: '30초 안에 새 리더',
        judge: ({ during, run }) => {
          const found = during.find((s) => s.atMs - run.injection.atMs > 5_000 && s.metrics?.leaders === 1);
          if (!read.metric(during, 'leaders').length) return unknown('리더 지표를 읽지 못했다');
          const sec = found ? Math.round((found.atMs - run.injection.atMs) / 1000) : null;
          return sec !== null && sec <= 30 ? ok(`${sec}초`) : fail(sec === null ? '새 리더가 없다' : `${sec}초`);
        },
      },
      returns('entryRate', '진입이 이어짐'),
    ],
  },
  {
    id: 'G-10', title: 'Kafka 브로커 1대 오프라인', stage: 'v1', load: 'payment', minutes: 15, burden: '큼(브로커 셋, 메모리 6GiB)',
    fault: { kind: 'process-stop', ns: 'kafka', kafka: 'peaket', selector: 'strimzi.io/cluster=peaket,strimzi.io/kind=Kafka,strimzi.io/broker-role=true', container: 'kafka', only: 1 },
    holdSec: 90, requires: [
      { kind: 'pods', what: 'Kafka 브로커', ns: 'kafka', selector: 'strimzi.io/cluster=peaket,strimzi.io/kind=Kafka,strimzi.io/broker-role=true', min: 3 },
      { kind: 'livenessRoom', ns: 'kafka', selector: 'strimzi.io/cluster=peaket,strimzi.io/kind=Kafka', container: 'kafka', seconds: 100 },
    ],
    watch: [...SPLIT, ...V1_STORES], traffic: 'confirmRate',
    metrics: { ...INVARIANT_METRICS, confirmRate: 'sum(rate(payment_confirm_resolution_seconds_count[20s]))', outboxLag: 'max(outbox_relay_lag_seconds)' },
    k8: true, alertGap: BROKER_RULE, invariants: SEAT_INVARIANTS,
    checks: [
      { name: '결제 확정이 멈추지 않음', judge: ({ during }) => { const v = read.metric(during, 'confirmRate'); return !v.length ? unknown('값을 읽지 못했다') : read.min(v) > 0 ? ok(`최소 ${read.min(v).toFixed(2)}건/초`) : fail('확정이 0인 때가 있었다'); } },
      { name: 'Outbox 밀림이 5초 아래로 돌아옴', judge: ({ after }) => { const v = read.metric(after, 'outboxLag'); return !v.length ? unknown('값을 읽지 못했다') : v.at(-1) <= 5 ? ok(`${v.at(-1).toFixed(1)}초`) : fail(`${v.at(-1).toFixed(1)}초`); } },
    ],
  },
  {
    id: 'G-11', title: '관측 스택 전체 정지', stage: 'v1', load: 'queue', minutes: 10, burden: '작음',
    fault: { kind: 'scale-zero', targets: [w('observability', 'prometheus'), w('observability', 'grafana')] },
    holdSec: 90, watch: [...SPLIT, w('observability', 'prometheus'), w('observability', 'grafana')],
    metrics: {
      directTarget: { ns: V1, deploy: 'admission-ctrl', metric: 'admission_target' },
      directStale: { ns: V1, deploy: 'admission-ctrl', metric: 'admission_control_input_stale' },
    },
    alertGap: '바깥 데드맨 호출은 외부 계정이 있어야 한다(이 PC에서 하지 않는다)',
    checks: [unchanged('directTarget', '입장 목표 유지'), happens('directStale', '제어 입력 없음으로 판정'), podsSteady(['bundle', 'purchase-svc', 'payment-svc', 'admission-ctrl'])],
    notCovered: ['외부 합성 점검과 상태 페이지'],
  },
  {
    id: 'G-13', title: '잘못 낸 입장 일시정지와 되돌리기', stage: 'v1', load: 'queue', minutes: 10, burden: '작음', oneShot: true,
    fault: { kind: 'runbook-command', ns: V1, preset: 'admission-pause', undo: 'admission-resume' },
    holdSec: 20, watch: [...SPLIT, w(V1, 'gd-runbook')], traffic: 'entryRate', metrics: { ...ENTRY_METRICS, admitted: 'sum(rate(funnel_stage_total{stage="admitted"}[20s]))' },
    quietAlerts: ['admission_leader_absent'], invariants: [zero('admitBeforeTurn', '차례 전 입장')],
    checks: [
      {
        name: '명령과 되돌리기가 3초 안에 반영됨',
        judge: ({ run }) => {
          const undo = run.recovery?.results?.find((r) => r.op === 'runbook')?.value;
          const took = [run.injection.handle, undo].map((r) => (r?.applied?.length ? Math.max(...r.applied.map((a) => a.appliedAtMs)) - r.issuedAt : null));
          if (took.some((ms) => ms === null)) return unknown('받은 답이 없다');
          // 만들고 서명하는 시간까지 든 값이라 실제 전파보다 길다
          return Math.max(...took) <= 3_000 ? ok(`${took.join('·')}ms`) : fail(`${took.join('·')}ms`);
        },
      },
      { name: '멈춘 동안 새 입장이 0이 됨', judge: ({ during }) => { const v = read.metric(during, 'admitted'); return !v.length ? unknown('값을 읽지 못했다') : v.at(-1) === 0 ? ok('0') : fail(`${v.at(-1).toFixed(2)}건/초`); } },
      returns('admitted', '되돌린 뒤 입장이 이어짐'),
    ],
    notCovered: ['관제 콘솔에서 내는 명령과 감사 체인(비상 런북 길로 대신한다)'],
  },
  {
    id: 'G-14', title: 'purchase-svc 전면 장애', stage: 'v1', load: 'queue', minutes: 12, burden: '중간',
    fault: { kind: 'scale-zero', targets: [w(V1, 'purchase-svc')] },
    holdSec: 90, watch: [...SPLIT, ...V1_STORES], traffic: 'entryRate', metrics: ENTRY_METRICS,
    alerts: ['purchase_journey_down'],
    invariants: SEAT_INVARIANTS,
    checks: [staysAtMost('entryErrors', 0, '대기열 진입 5xx 0'), { name: '진입이 멈추지 않음', judge: ({ during }) => { const v = read.metric(during, 'entryRate'); return !v.length ? unknown('값을 읽지 못했다') : read.min(v) > 0 ? ok('이어짐') : fail('진입이 0인 때가 있었다'); } }, podsSteady(['bundle', 'admission-ctrl'])],
    notCovered: ['관제 콘솔이 정상인지(이 무대에 ops-svc가 없다)'],
  },
  {
    id: 'G-15', title: '결제 승인 5초 지연과 2차 차단기', stage: 'v1', load: 'payment', minutes: 16, burden: '중간',
    fault: { kind: 'sim-delay', ns: V1, ms: 5_000, proof: 'histogram_quantile(0.5, sum by (le) (rate(payment_confirm_resolution_seconds_bucket[20s])))' },
    proofTimeoutSec: 60, holdSec: 120, watch: [...SPLIT, ...V1_STORES, w(V1, 'pg-simulator')], traffic: 'confirmRate',
    metrics: { ...INVARIANT_METRICS, confirmRate: 'sum(rate(payment_confirm_resolution_seconds_count[20s]))', breaker: 'max(circuit_breaker_state{service="purchase-svc"})', holdErrors: `${rate(`${HOLD},status_class="5xx"`)} or vector(0)` },
    alerts: ['slo_onsale_fast_burn:payment_confirm'], invariants: SEAT_INVARIANTS,
    checks: [happens('breaker', 'purchase-svc의 차단기가 열림'), staysAtMost('holdErrors', 0, '홀드는 영향 없음'), returns('confirmRate', '지연을 푼 뒤 결제 확정이 이어짐')],
  },
  {
    id: 'G-16', title: '게이트웨이 파드 절반 종료', stage: 'demo', minutes: 6, burden: '작음', oneShot: true,
    fault: { kind: 'pod-half-kill', ns: 'envoy-gateway-system', selector: 'gateway.envoyproxy.io/owning-gateway-name=gw-fan' },
    holdSec: 60, recoverySec: 60, watch: [w('purchase', 'bundle')],
    requires: [{ kind: 'pods', what: '준비된 gw-fan 프록시 파드', ns: 'envoy-gateway-system', selector: 'gateway.envoyproxy.io/owning-gateway-name=gw-fan', min: 2 }],
    alertGap: '정본이 가용 파드 급감의 기준값과 심각도를 정하지 않아 규칙이 없다',
    checks: [],
    notCovered: ['덜어 낸 503의 수와 Retry-After(게이트웨이로 가는 부하가 따로 있어야 한다)', '노드 확장(문서 인용)'],
  },
  {
    id: 'G-21', title: '제어 입력 끊김(purchase-svc 긁기 차단)', stage: 'v1', load: 'seat', minutes: 13, burden: '중간',
    fault: { kind: 'scrape-block', ns: V1, name: 'purchase-svc' },
    holdSec: 90, watch: SPLIT, traffic: 'holdRate',
    metrics: { ...HOLD_METRICS, admissionTarget: 'max(admission_target)', stale: 'max(admission_control_input_stale)', decreases: 'sum(admission_target_decrease_total) or vector(0)' },
    alertGap: "'자동 제어 입력 없음'은 관제 콘솔이 내는 경보라 이 무대(ops-svc 없음)에서 볼 수 없다",
    invariants: SEAT_INVARIANTS,
    checks: [
      {
        name: '30초 안에 입력 없음 판정',
        judge: ({ during, run }) => {
          if (!read.metric(during, 'stale').length) return unknown('판정 지표를 읽지 못했다');
          const first = during.find((s) => s.metrics?.stale === 1);
          const sec = first ? Math.round((first.atMs - run.injection.atMs) / 1000) : null;
          // 긁기 간격 5초를 더한다(지표가 다음 긁기에야 보인다)
          return sec !== null && sec <= 35 ? ok(`${sec}초`) : fail(sec === null ? '판정하지 않았다' : `${sec}초`);
        },
      },
      unchanged('admissionTarget', '목표 증감 0'), unchanged('decreases', '감축 0건'),
    ],
    notCovered: ['운영 명령 1·2의 ack', 'KEDA 복제 수 유지', '되돌아온 뒤 증액의 운영자 확인'],
  },
  {
    id: 'G-23-redis', title: '좌석 Redis 통째 정지', stage: 'v1', load: 'seat', minutes: 13, burden: '중간',
    fault: { kind: 'process-stop', ns: V1, selector: 'app.kubernetes.io/name=valkey-seat', container: 'valkey' },
    holdSec: 90, watch: [...SPLIT, ...V1_STORES], traffic: 'holdRate', metrics: HOLD_METRICS,
    alerts: ['slo_onsale_fast_burn:hold'], invariants: SEAT_INVARIANTS,
    checks: [podsSteady(['purchase-svc', 'payment-svc', 'bundle']), happens('holdDeferred', '홀드를 503으로 미룸'), returns('holdOk', '재연결만으로 회복')],
    notCovered: ['Redis 명령마다 100ms 안 실패(명령별 시간은 통합 시험 D-T19가 본다)'],
  },
  {
    id: 'G-23-db', title: 'purchase DB 연결 끊기', stage: 'v1', load: 'seat', minutes: 13, burden: '중간',
    fault: { kind: 'db-refuse', db: 'purchase' },
    holdSec: 90, watch: [...SPLIT, ...V1_STORES], traffic: 'holdRate',
    // 끊긴 동안에는 purchase DB를 읽을 수 없다. 오버셀은 되돌린 뒤 값으로 본다
    metrics: HOLD_METRICS, alerts: ['slo_onsale_fast_burn:hold', 'slo_onsale_fast_burn:payment_accept'], invariants: SEAT_INVARIANTS,
    checks: [podsSteady(['purchase-svc', 'payment-svc', 'bundle']), returns('holdOk', '재연결만으로 회복')],
    notCovered: ['연결이 말없이 끊긴 경우(Toxiproxy 대신 새 연결 거절과 있던 연결 끊기로 낸다)'],
  },
  {
    id: 'G-24-lock', title: '느린 쿼리의 표 잠금', stage: 'v1', load: 'payment', minutes: 14, burden: '중간',
    fault: { kind: 'db-lock', db: 'purchase', table: 'purchase_quota', seconds: 600 },
    holdSec: 90, watch: [...SPLIT, ...V1_STORES], traffic: 'orderRate',
    metrics: { ...INVARIANT_METRICS, orderRate: 'sum(rate(payment_confirm_resolution_seconds_count[20s]))', cancelled: 'sum(increase(db_statement_timeout_total[1m])) + sum(increase(db_pool_wait_timeout_total[1m]))' },
    alerts: ['slo_onsale_fast_burn:payment_accept'], invariants: SEAT_INVARIANTS,
    checks: [happens('cancelled', '문장·풀 대기 상한이 대기를 끊음'), returns('orderRate', '막은 세션을 끝내면 회복')],
    notCovered: ['힙 누수를 넣은 파드의 진단 증거(RB-31, 누수를 넣는 판이 없다)', '증거 읽기의 CloudTrail 기록'],
  },
  {
    id: 'G-25', title: '조용한 실패(결제사 SDK가 뜨지 않음)', stage: 'v1', load: 'sdkBlock', minutes: 16, burden: '중간',
    fault: { kind: 'sdk-block', selfStarting: true, holds: 'sum(rate(funnel_stage_total{stage="first_hold"}[20s]))', accepts: 'sum(rate(funnel_stage_total{stage="payment_accepted"}[20s]))' },
    // 부하 도구가 본구간 60초부터 막는다. 그때까지 기다린다
    proofTimeoutSec: 240, holdSec: 380, detectSec: 360, watch: [...SPLIT, ...V1_STORES], traffic: 'accepted',
    metrics: { ...INVARIANT_METRICS, accepted: 'sum(rate(funnel_stage_total{stage="payment_accepted"}[20s]))', errors: `sum(rate(http_server_request_duration_seconds_count{service="purchase-svc",status_class="5xx"}[20s])) or vector(0)` },
    alerts: ['throughput_drop_payment_accept'], quietAlerts: ['slo_onsale_fast_burn:hold', 'slo_onsale_fast_burn:payment_accept', 'slo_onsale_fast_burn:payment_confirm'],
    invariants: SEAT_INVARIANTS, checks: [staysAtMost('errors', 0, '서버 오류 0(오류 없는 장애)')],
    recoverySec: 120, notCovered: ['Sentry 새 오류 종류와 결제 화면 되돌리기(RB-33, 실제 브라우저가 있어야 한다)'],
  },
  {
    id: 'G-29-failover', title: '세션·캐시 Redis 장애 조치', stage: 'demo', minutes: 8, burden: '작음',
    fault: { kind: 'redis-failover', ns: 'purchase', name: 'demo-valkey' },
    holdSec: 60, watch: [w('purchase', 'bundle'), w('purchase', 'demo-valkey'), w('core', 'identity-svc'), w('core', 'core-svc'), w('core', 'ops-svc')],
    alertGap: '장애 조치 이벤트는 관리형 서비스의 것이라 로컬에 없다',
    checks: [podsSteady(['identity-svc', 'core-svc'])],
    notCovered: ['세션을 리프레시 토큰으로 다시 받는지(로그인한 화면이 있어야 한다)', '발송 작업 유실 0건(발송 부하가 있어야 한다)'],
  },
  {
    id: 'G-29-memory', title: '세션·캐시 Redis 메모리 90%', stage: 'demo', minutes: 6, burden: '작음',
    fault: { kind: 'redis-fill', ns: 'purchase', name: 'demo-valkey', maxMi: 128 },
    holdSec: 60, watch: [w('purchase', 'bundle'), w('purchase', 'demo-valkey'), w('core', 'identity-svc'), w('core', 'core-svc')],
    alertGap: 'Redis 메모리 경보의 원천(CloudWatch DatabaseMemoryUsagePercentage)을 가져오는 작업이 없어 규칙도 없다',
    checks: [podsSteady(['identity-svc', 'core-svc', 'bundle'])],
    notCovered: ['캐시 쓰기 오류가 원본 읽기로 넘어가는지(화면 부하가 있어야 한다)', '지운 키 수 0'],
  },
  {
    id: 'G-31', title: '거래·제어 Kafka 전체 정지 5분', stage: 'v1', load: 'payment', minutes: 20, burden: '중간',
    fault: { kind: 'process-stop', ns: 'kafka', kafka: 'peaket', selector: 'strimzi.io/cluster=peaket,strimzi.io/kind=Kafka,strimzi.io/broker-role=true', container: 'kafka' },
    holdSec: 300, recoverySec: 300, requires: [{ kind: 'livenessRoom', ns: 'kafka', selector: 'strimzi.io/cluster=peaket,strimzi.io/kind=Kafka,strimzi.io/broker-role=true', container: 'kafka', seconds: 310 }],
    watch: [...SPLIT, ...V1_STORES], traffic: 'confirmRate',
    metrics: { ...INVARIANT_METRICS, confirmRate: 'sum(rate(payment_confirm_resolution_seconds_count[20s]))', pulled: 'sum(increase(payment_result_pulled_total[1m]))', outboxLag: 'max(outbox_relay_lag_seconds)' },
    // 브로커 신호 대신 정본이 함께 바라는 Outbox 밀림·당기기 경보로 탐지한다
    alerts: ['outbox_relay_lag_high', 'payment_result_pull_used'], detectSec: 60, invariants: SEAT_INVARIANTS,
    checks: [happens('pulled', '결제 결과를 당기기로 반영'), { name: 'Outbox가 밀린 행을 따라잡음', judge: ({ during, after }) => { const d = read.metric(during, 'outboxLag'); const v = read.metric(after, 'outboxLag'); return !d.length || !v.length ? unknown('값을 읽지 못했다') : read.max(d) > 5 && v.at(-1) <= 5 ? ok(`최대 ${read.max(d).toFixed(0)}초 → ${v.at(-1).toFixed(1)}초`) : fail(`최대 ${read.max(d).toFixed(1)}초, 마지막 ${v.at(-1).toFixed(1)}초`); } }],
    notCovered: [BROKER_RULE, '정지 중 명령 6(결제사 전환)과 설정형 명령의 화면 표시'],
  },
];

export const DRILLS = Object.freeze(RAW.map((d) => Object.freeze({ ...d, loadCommand: d.load ? LOAD[d.load] : null })));
export const drillOf = (id) => DRILLS.find((d) => d.id === id) ?? null;
