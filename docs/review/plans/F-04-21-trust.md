# F-04-21-trust 계획 — 신뢰 재평가 작업자(`trust-reassess`)

- **무엇**: F-04-21(OPS-250) 가운데 아직 없는 **대기 중 재평가 작업자 `trust-reassess`** 슬라이스다. `telemetry.behavior`의 `BehaviorSignal`을 읽어 R1(기기 공유 소급)·R2(행동 요약값 복제)를 찾고, 같은 입력을 ClickHouse `trust.behavior_raw`에 적재하며, `telemetry.trust-candidates`에 `TrustCandidate`를 낸다(`docs/streaming.md` §1·§5, `docs/features/bot-defense.md` §8·§13 B-T13·B-T19).
- **등급·차례**: **B등급**이다. 시험을 구현 전에 쓰고, 기준 트리에서 새 동작의 시험이 단언으로 실패하는 것을 본 뒤 구현한다(ADR-0372). B등급은 구현 뒤 코드 리뷰를 하지 않고 **시험 리뷰만 한 바퀴** 한다(`docs/architecture.md` §8.6 3·5). 이 계획 커밋에는 `Batch-Grade: A`를 달지 않는다.
- **바탕**: `origin/develop` `34f83b34c`, 가지 `feature/lane2-F-04-21-trust`, 워크트리 `D:\ticketpass-opencode-F-04-21-trust`. 이 계획 커밋은 계획 파일 하나만 바꾼다. `services/trust-reassess`, DDL, 시험, 계약 생성물은 만들지 않는다.
- **정본**: `docs/streaming.md` §1(14행)·§2.3(55행)·§2.4(78~88행)·§2.6(122·137~139행)·§2.7·§5.1~§5.4·§5.8·§9(568행)·§10(ST-T5·ST-T13)·§12·§13; `docs/api/asyncapi.yaml` `telemetry.behavior`(141~146행)·`telemetry.trust-candidates`(147~152행)·`BehaviorSignal`(620~635행)·`TrustCandidate`(646~658행); `docs/features/bot-defense.md` §4.1(111~123행)·§8(280~291행)·§13(519~520행)·§14(450~464행); `docs/security/asvs/bot-defense.md`; `docs/data.md` `tr:ra:` 키(3481~3482행); `docs/features/analytics.md` §11(579행); `deploy/data/peaket-data.yaml` `trust-reassess`(541~557행); `docs/architecture.md` §8.6. 값은 이 파일에 옮겨 적지 않고 위치만 가리킨다.
- **판정**: 이 슬라이스는 `telemetry.trust-candidates` 생산자까지다. trust-svc의 소비 모드(끔·그림자·적용), queue-svc `IsolateWaiting`, 10분 격리 상한, 실제 MSK IAM·배포, 실제 30k/s는 **다음 슬라이스**다. 그래서 이 슬라이스만으로는 재평가 격리가 일어나지 않는다. 후보는 소비자가 없으면 토픽 보관 기간 뒤 사라질 뿐 사용자 동작을 바꾸지 않는다.

## 0. 범위와 비범위

### 0.1 이번 슬라이스에 넣는 것

1. **새 작업자**: `services/trust-reassess`(TypeScript·NestJS 판의 독립 실행 앱, `analytics-ingest`·`ops-rt`와 같은 묶음 실행기 꼴). HTTP는 `/ready`·`/metrics`만 연다.
2. **입력**: 텔레메트리 클러스터 `telemetry.behavior`의 `BehaviorSignal`만 읽는다. 소비자 그룹 `peaket.trust-reassess.<환경>`, 커밋이 없을 때 `LATEST`. `SEAT`·`PAYMENT`는 읽고 나서 **버린다**(원시 표에도 후보에도 넣지 않는다, `docs/features/bot-defense.md` §4.1).
3. **R1**: 회차·`deviceRef`마다 10분 창에 서로 다른 `pid`가 5명 이상이면 그 기기의 pid 전체를 후보로 낸다(`docs/streaming.md` §5.3). 문턱에 닿은 뒤 새 pid는 새 후보만 낸다.
4. **R2**: 회차·행동 요약값 지문마다 10분 창에 서로 다른 pid가 20명 이상이면 그 지문의 pid 전체를 후보로 낸다. 지문은 계약의 `features` 칸만 정해진 순서로 소수 넷째 자리까지 반올림해 만든 SHA-256이다. 포인터 이동 엔트로피와 입력 간격 표준편차가 모두 0(또는 없음)이면 지문을 만들지 않는다.
5. **원시 적재**: `BehaviorSignal`을 ClickHouse `trust.behavior_raw`에 적재한다. `journeyId`는 싣지 않는다. 30일 TTL, `ORDER BY (event_id, ts)`, `PARTITION BY toYYYYMMDD(ts)`, 복제 엔진.
6. **후보 발행**: `TrustCandidate`를 `telemetry.trust-candidates`에 `acks=all`·멱등 생산자로 낸다. 키는 `pid`. `eventKey`는 회차·pid·패턴·10분 칸 시작으로 정해 다시 내도 같다.
7. **계측**: `trust_reassess_candidates_total{pattern}`(`DEVICE_SHARE`·`BEHAVIOR_REPLAY`). 소비 밀림·삽입 재시도·거절·멈춘 파티션은 공용 스트림 작업자 지표를 그대로 쓴다.
8. **시험**: 단위·계약·SQL 정적 검사. Kafka·Valkey·ClickHouse 통합 시험 파일은 쓰되 **이 계획 커밋에서는 실행하지 않는다**.

### 0.2 다음 슬라이스로 넘기는 것(이번에 건드리지 않음)

| 몫 | 왜 이번이 아닌가 |
| --- | --- |
| trust-svc 후보 소비자: `OFF`·`SHADOW`·`ENFORCE` 모드, 처리한 `eventKey` 10분 기억, `TrustVerdict(source REASSESS, action NONE, shadow true)` | `services/trust-svc`를 고쳐야 하고, 격리·판정 기록 계약과 소비자 그룹 이름을 먼저 정해야 한다(참고 계획 §3 #7). 이번 슬라이스는 후보 생산자까지다. |
| queue-svc `IsolateWaiting` gRPC 등록, `VERIFYING` 격리, 10분 칸 상한(Lua), `ISOLATE_RESULT_CAP_REACHED` | `services/queue-svc`와 `queue.proto` 처리기를 고쳐야 하고, 상한 키·분모를 먼저 정해야 한다(B-T12). 이번 슬라이스는 후보만 낸다. |
| `trust_reassess_isolations_total{mode}`·상한 도달 SEV3 | 격리가 없으므로 잴 것이 없다. 다음 슬라이스에서 낸다. |
| MSK IAM 실제 적용·EKS Pod Identity·`deploy/workloads/trust-reassess` 값·Argo CD | 배포 단계다. `deploy/data/peaket-data.yaml`의 `trust-reassess` MSK 역할과 `deploy/data/generated/msk-iam.yaml`은 **이미 있다**(읽기 `telemetry.behavior`, 쓰기 `telemetry.trust-candidates`, 그룹 `peaket.trust-reassess.<env>`). 이번에는 생성기를 돌리지 않는다. |
| 실제 30k/s·100만 봇·MSK 재인증 | 측정 창·T4 몫이다. 이번 시험은 단위와 작은 통합 입력이다. |
| 행동 신호의 S3 비식별 집계본(open-items 96), `close-runner` 일별 집계 | 이번 슬라이스는 ClickHouse 30일 원시 표까지다. |
| 경보 규칙·대시보드 패널·promtool | 이번 슬라이스는 지표만 낸다. 운영 확인 표의 경보는 다음 슬라이스/관측 담당이 붙인다. 그래서 **promtool을 돌리지 않는다**. |
| 화면(SCR-067 표본 검토 등) | 서버·작업자 슬라이스다. 화면은 별도 묶음이다. |

- **명시**: 이번 슬라이스는 `services/trust-svc`와 `services/queue-svc`를 **한 줄도 고치지 않는다**. 두 서비스의 시험도 고치지 않는다. `docs/api/openapi.yaml`·`docs/api/asyncapi.yaml`·`packages/contracts`·`packages/api-client` 생성물도 고치지 않는다.

## 1. 기준 트리 상태

| 영역 | 지금 | 근거 |
| --- | --- | --- |
| 작업자 | `services/trust-reassess`가 없다 | `services/` |
| 후보 계약 | `TrustCandidate`가 asyncapi·Zod·Avro에 이미 있다. 필수 칸은 `eventId`·`pid`·`pattern`·`evidenceCount`·`windowStart`·`detectedAt`·`eventKey` | `docs/api/asyncapi.yaml:646~658`, `packages/contracts/src/gen/asyncapi/model/trustCandidate.zod.ts`, `packages/contracts/src/gen/avro/peaket-telemetry-TrustCandidate.ts` |
| 입력 계약 | `BehaviorSignal`에 `journeyId`가 필수로 있으나 원시 표에는 싣지 않는다. `screen`은 `LOBBY·EVENT_DETAIL·SEAT·PAYMENT` | `docs/api/asyncapi.yaml:620~635`, `docs/features/bot-defense.md` §4.1 |
| ClickHouse | `trust` 데이터베이스와 `trust_raw_writer`(INSERT ON `trust.*`)는 `analytics/0001_users.sql`에 있다. `trust.behavior_raw` 표는 없다 | `data/clickhouse/analytics/0001_users.sql:16,49,85~86` |
| Redis | `tr:ra:` 키 모양·Lua 규칙은 정본에 있고 구현은 없다 | `docs/data.md:3481~3482`, `docs/streaming.md` §5.8 |
| Kafka 권한 | `trust-reassess` MSK 역할이 이미 있다 | `deploy/data/peaket-data.yaml:541~557`, `deploy/data/generated/msk-iam.yaml:446~475` |
| 후보 소비 | trust-svc에 소비자가 없다. 후보 토픽 권한도 없다 | `services/trust-svc/src/main.ts`, `deploy/data/peaket-data.yaml:388~404` |
| 격리 RPC | queue-svc `start.ts`가 `QueueService`를 등록하지 않는다 | `docs/api/proto/peaket/queue/v1/queue.proto:13~55`, `services/queue-svc/src/start.ts` |

## 2. 공개 인터페이스

### 2.1 모듈 경계

- `services/trust-reassess/src/domain/`은 순수 규칙만 둔다: 화면 거르기, R1/R2 키·문턱, 지문, `eventKey`, 후보 씨앗.
- 포트는 `src/domain/ports.ts`에 둔다. 어댑터는 `src/adapters/`에 둔다: Redis 창, ClickHouse 원시 적재, Kafka 후보 발행. 단위 시험은 메모리 창·기록형 싱크·기록형 발행기를 쓴다.
- 작업자 조립은 `src/worker.ts`, 시작 파일은 `src/main.ts`다. `analytics-ingest`·`ops-rt`처럼 작업자 폴더 안에서 완결하고, 다른 서비스의 모듈을 가져오지 않는다.

### 2.2 포트

```ts
// services/trust-reassess/src/domain/ports.ts
export const WINDOW_MS = 600_000;
export type Pattern = 'DEVICE_SHARE' | 'BEHAVIOR_REPLAY';

export interface SignalPosition {
  readonly topic: string;
  readonly partition: number;
  /** 10진수 오프셋(2^53을 넘어도 잃지 않게 글) */
  readonly offset: string;
}

/** 한 pid·한 패턴의 후보 씨앗. 후보 계약의 날짜 칸은 발행 어댑터가 ISO 글로 바꾼다 */
export interface CandidateSeed {
  readonly eventId: string;
  readonly pid: string;
  readonly pattern: Pattern;
  /** 문턱을 넘은 집합의 서로 다른 pid 수. 문턱 뒤 새 pid는 문턱 값(하한)이다 */
  readonly evidenceCount: number;
  readonly windowStartMs: number;
  readonly detectedAtMs: number;
}

export interface ReassessWindow {
  /**
   * 한 메시지를 키 하나에 원자적으로 넣고, 문턱을 넘으면 후보 씨앗을 돌려준다.
   * 같은 (partition, offset)을 다시 넣으면 넘음 표시 때의 후보 전체를 같은 windowStart로 돌려준다.
   * Redis·Lua 실패는 던진다(실행기가 묶음을 다시 쓴다).
   */
  offer(i: {
    readonly eventId: string;
    readonly pid: string;
    readonly pattern: Pattern;
    readonly key: string;          // tr:ra:dev:{deviceRef}:E / tr:ra:fp:{지문}:E
    readonly position: SignalPosition;
    readonly receivedAtMs: number;
  }): Promise<readonly CandidateSeed[]>;
}

export interface BehaviorRawRow {
  readonly eventId: string;
  readonly eventKey: string;
  readonly pid: string;
  readonly deviceRef: string;       // 없으면 ''
  readonly refMissing: boolean;
  readonly screen: string;          // LOBBY·EVENT_DETAIL만 온다
  readonly netClass: string;        // 없으면 ''
  readonly asn: number | null;
  readonly featuresJson: string;    // 계약 features만, 없으면 ''
  readonly tsMs: number;
  readonly receivedAtMs: number;
  readonly partition: number;
  readonly offset: string;
}

export interface BehaviorRawSink {
  /** 묶음 하나를 한 INSERT로 쓴다. token은 실행기의 묶음 중복 거르기 표시 */
  insert(rows: readonly BehaviorRawRow[], token: string): Promise<void>;
}

export interface CandidatePublisher {
  /** 발행 확인을 받은 뒤에만 돌아온다. 실패는 던진다(묶음을 다시 쓴다) */
  publish(candidates: readonly CandidateSeed[]): Promise<void>;
}
```

- `ReassessWindow`는 R1·R2 각각 **키 하나와 그 `:over` 키만** 쓴다. 두 패턴의 키는 해시 태그가 달라(기기 가명·지문) 한 Lua로 묶지 않는다. 메시지 하나가 R1·R2 두 번의 `offer`를 부른다. 한쪽이 실패하면 묶음 전체를 다시 쓴다.
- `BehaviorRawSink`는 `trust_raw_writer`로 `trust.behavior_raw`에 INSERT만 한다. 삽입 표시는 실행기의 `batch.dedupToken`을 그대로 쓴다(`docs/streaming.md` §2.4).
- `CandidatePublisher`는 `telemetry.trust-candidates`에 `acks=all`·멱등 생산자로 낸다. 발행 확인 전에는 돌아오지 않는다. 발행 확인 뒤에 실행기가 입력 오프셋을 커밋한다(`docs/streaming.md` §2.6 137행). 메시지 머리에는 `withTraceHeaders()`로 지금 추적 문맥을 넣는다.

### 2.3 R1·R2 규칙

```ts
// services/trust-reassess/src/domain/reassess.ts
export interface PatternRule {
  readonly pattern: Pattern;
  readonly threshold: number;
  /** 이 신호가 규칙의 키를 만들 수 없으면 undefined(그 규칙만 건너뛴다) */
  keyOf(i: { eventId: string; pid: string; deviceRef?: string; features?: unknown }): string | undefined;
}
export const R1_DEVICE_SHARE: PatternRule;   // threshold 5, key `tr:ra:dev:{deviceRef}:{eventId}`
export const R2_BEHAVIOR_REPLAY: PatternRule; // threshold 20, key `tr:ra:fp:{sha256}:{eventId}`
```

| 패턴 | 키 | 문턱 | 후보 | 거르는 때 |
| --- | --- | --- | --- | --- |
| R1 `DEVICE_SHARE` | `tr:ra:dev:{deviceRef}:{eventId}` | 10분 안 서로 다른 pid 5명 이상 | 그 기기의 pid 전체. 문턱 뒤 새 pid는 그 pid만 | `deviceRef`가 비었거나 `refMissing`이면 R1만 건너뛴다 |
| R2 `BEHAVIOR_REPLAY` | `tr:ra:fp:{지문}:{eventId}` | 10분 안 서로 다른 pid 20명 이상 | 그 지문의 pid 전체. 문턱 뒤 새 pid는 그 pid만 | `features`가 없거나 지문을 만들 수 없으면 R2만 건너뛴다 |

- **화면 거르기**: `screen`이 `LOBBY`·`EVENT_DETAIL`이 아니면(`SEAT`·`PAYMENT`·`UNRECOGNIZED`) 그 신호를 **원시 표에도 후보에도 넣지 않고** Redis에도 쓰지 않는다. `pid`나 `eventId`가 빈 글인 신호도 같이 버린다.
- **시간 기준**: 창은 작업자가 받은 시각(`receivedAtMs`, 처리 시각)이다. 10분보다 오래된 원소는 `ZREMRANGEBYSCORE -inf (now - 600000)`으로 지운다. 정확히 600,000ms 된 원소는 지운다(경계 포함).
- **10분 칸 시작**: 후보 `windowStart`는 문턱을 넘긴 메시지의 처리 시각을 10분 칸으로 내린 `floor(receivedAt / 600000) * 600000`이다. 이 값을 `:over` 표시에 함께 저장해, 같은 메시지를 다시 읽거나 문턱 뒤 새 pid를 낼 때도 같은 `windowStart`를 쓴다. 창 자체는 10분 미끄럼 창이고, 이 칸은 후보 키의 시간표시일 뿐이다.
- **R2 지문**: `features`의 계약 칸을 `v, windowMs, pointerMoves, pointerEntropy, inputIntervalMeanMs, inputIntervalStdMs, scrollEvents, scrollDistancePx` 순서로 `이름=값`을 `;`로 잇는다. 값은 숫자면 `toFixed(4)`, 없으면 `null`이다. 그 글의 SHA-256 16진 문자열이 지문이다. `pointerEntropy`와 `inputIntervalStdMs`가 모두 0(또는 없음)이면 지문을 만들지 않는다(보조기기·키보드만 쓴 요약을 한 무리로 묶지 않게).
- **후보 수**: 문턱을 넘긴 메시지에서는 집합 전체(문턱개 이상)를 낸다. `:over` 표시가 켜진 뒤 새 pid는 그 pid 하나만 낸다. 집합은 문턱 뒤 더 자라지 않으므로 그 pid의 `evidenceCount`는 문턱 값(하한)이다. `docs/streaming.md` §5.8의 "키 하나의 크기는 문턱보다 크게 자라지 않는다"를 지킨다.

### 2.4 `eventKey`와 재읽기

```ts
// services/trust-reassess/src/domain/reassess.ts
/**
 * SHA-256(`PEAKET-reassess-v1|{eventId}|{pid}|{pattern}|{windowStartMs}`)의 앞 16바이트.
 * 6번째 바이트는 판 8, 8번째 바이트는 변형 RFC 9562(10)로 바꾼 UUIDv8.
 */
export function candidateEventKey(i: {
  eventId: string; pid: string; pattern: Pattern; windowStartMs: number;
}): string;
```

- 구분자는 `|`다. `labelEventKey`(`services/trust-svc/src/modules/scoring/domain/labels.ts`)·`aggregateEventKey`(`services/queue-svc/src/queue-aggregate.ts`)와 같은 꼴이다. `windowStartMs`는 10진 정수 글이다.
- 같은 후보를 다시 내도 같은 `eventKey`다. trust-svc는 이 값으로 한 번만 처리한다(다음 슬라이스). 같은 회차라도 pid·패턴·10분 칸이 다르면 다른 값이다.
- **`eventKey`가 계약에서 요구하는 값과 같은지**는 시험에서 고정 벡터로 확인한다. 계약 설명의 "10분 칸 시작"을 위 규칙으로 해석했다는 것을 시험 이름과 주석에 남긴다.

**재읽기(적어도 한 번)**:

1. 실행기는 `runBatchWorker`로 `LATEST`부터 읽고, 자동 커밋을 끄고, 싱크 쓰기가 성공한 뒤에만 `끝 오프셋 + 1`을 커밋한다.
2. 싱크는 ① 모든 레코드를 화면 거르기·R1/R2 `offer`로 평가해 원시 행과 후보 씨앗을 모으고, ② 원시 행을 ClickHouse에 한 번 쓰고, ③ 후보를 Kafka에 발행한다. ②나 ③이 실패하면 묶음 전체를 다시 쓴다.
3. Redis의 `:over` 값은 `{partition}:{offset}:{windowStartMs}:{detectedAtMs}`다. 정본 §5.8은 값을 (파티션, 오프셋)으로 적지만, 재읽기에 같은 `eventKey`를 내려면 10분 칸 시작·검출 시각이 필요해 둘을 더한다. 키 모양·TTL은 그대로다. 같은 `(partition, offset)`을 다시 읽으면 문턱 때의 pid 전체를 **같은 `windowStart`·같은 `detectedAt`**으로 돌려준다. 그래서 후보 발행 전에 죽어도 다시 읽어 후보 전체를 다시 낸다(ST-T13).
4. 같은 `(partition, offset)`이 아닌 새 메시지는 `:over`가 켜져 있으면 새 pid만 낸다. 이미 집합에 있는 pid는 아무것도 내지 않는다. 문턱 뒤 새 pid는 집합에 넣지 않으므로 그 pid가 다시 오면 같은 `eventKey` 후보를 또 낼 수 있다. 이 슬라이스는 후보 생산자까지라 그 중복을 막는 별도 표시를 두지 않고, trust-svc의 `eventKey` 중복 제거가 받는다(다음 슬라이스).
5. 원시 행은 묶음 경계가 달라지면 중복될 수 있다. 표는 중복을 허용하고 30일 TTL로 지운다. 후보는 `eventKey`가 같아 trust-svc가 지운다(다음 슬라이스).
6. Redis 키가 유실되면 최대 10분 문맥을 잃는다(`docs/streaming.md` §8). 그때 다시 읽은 메시지는 새 문맥으로 평가된다.

### 2.5 실패·로그·지표

- **Redis 실패**: `offer`가 던진다 → 실행기가 그 파티션 가져오기를 멈추고 0.2초부터 30초까지 늘려 다시 쓴다(`docs/streaming.md` §2.4). 키가 사라졌으면 최대 10분 문맥을 잃는다.
- **ClickHouse 실패**: `insert`가 던진다 → 같은 묶음을 다시 쓴다. 같은 삽입 표시라 서버가 거른다.
- **Kafka 후보 발행 실패**: `publish`가 던진다 → 같은 묶음을 다시 쓴다. 이미 나간 후보는 같은 `eventKey`로 다시 나가고, 원시 행은 같은 표시로 다시 쓰인다.
- **읽지 못한 레코드**(깨진 Avro, 다른 레코드 이름, 필수 칸 없음): 실행기가 `stream_rejected_total`로 세고 위치만 로그에 남긴다. 원시 행·후보를 만들지 않는다.
- **로그**: `kind`·`pattern`·`topic`·`partition`·`offset`·`attempt`·`err`(요약)만 남긴다. `pid`·`deviceRef`·지문·`features` 원문·`eventKey`·Redis 키·회차 ID는 로그에 남기지 않는다. 오류 글에도 값을 넣지 않는다.
- **지표**: `trust_reassess_candidates_total{pattern}`은 후보 발행이 성공한 뒤 후보 수만큼 올린다. 발행 실패·재시도에서 실패한 묶음은 세지 않는다(성공한 재시도는 다시 센다). 새 실패 지표는 만들지 않고 `stream_consumer_lag_records`·`stream_insert_seconds{table="trust.behavior_raw"}`·`stream_insert_retries_total`·`stream_rejected_total`·`stream_paused_partitions`를 공용 실행기 그대로 쓴다.
- **경보 없음**: 이번 슬라이스는 경보 규칙을 만들지 않는다. `docs/streaming.md` §9의 "재평가가 사람을 한꺼번에 격리하지 않음" 행은 격리가 생기는 다음 슬라이스에서 연결한다.

## 3. 계약

- **`TrustCandidate`는 바꾸지 않는다.** asyncapi의 필수 칸·열거·`eventKey` UUID 형식이 이번 출력과 정확히 맞는다. 새 칸이 필요 없다. `windowStart`·`detectedAt`은 ISO 글, `evidenceCount`는 정수, `pattern`은 `DEVICE_SHARE`·`BEHAVIOR_REPLAY`다.
- **`BehaviorSignal`도 바꾸지 않는다.** `journeyId`는 계약에 있으나 원시 표에 싣지 않는다. `features`는 asyncapi에서 형식을 느슨하게 둔 object이고, Avro에는 계약 칸이 있다. R2 지문은 그 칸만 쓴다.
- **계약 생성물**: `docs/api/asyncapi.yaml`을 고치지 않으므로 `packages/contracts`·`packages/api-client`의 `gen`을 돌리지 않는다. 구현 때 `pnpm --filter @peaket/contracts gen:check`와 `pnpm --filter @peaket/api-client test`가 그대로 통과하는지 확인한다.
- **후보 발행 인코더**: `@peaket/platform/avro`의 `createAvroEncoder`에 `avroSchemas`·`readSchemaIdsFile`·`produces: [{ topic: 'telemetry.trust-candidates', record: 'peaket.telemetry.TrustCandidate' }]`를 넘긴다. local·ci는 계약의 고정 번호(`localSchemaIds`)를 쓴다. `PEAKET_SCHEMA_IDS_FILE`이 없으면 시작하지 않는다(다른 생산자와 같은 규칙).
- **시작 확인**: `checkProducerSchemas`를 켠다. 레지스트리에 닿지 못하면 경고·게이지로 계속하고, 주소가 없는데 local·ci가 아니면 시작 실패다(ADR-0357 결정 5).

## 4. ClickHouse DDL

### 4.1 표

`data/clickhouse/trust/0001_behavior_raw.sql`(새):

```sql
CREATE DATABASE IF NOT EXISTS trust ON CLUSTER '{cluster}';

CREATE TABLE IF NOT EXISTS trust.behavior_raw ON CLUSTER '{cluster}'
(
    event_id         LowCardinality(String),
    event_key        UUID,
    pid              String,
    device_ref       String,
    ref_missing      Bool,
    screen           LowCardinality(String),   -- LOBBY·EVENT_DETAIL만
    net_class        LowCardinality(String),   -- 없으면 ''
    asn              Nullable(UInt32),
    features_json    String,                   -- 계약 features만, 없으면 ''
    ts               DateTime64(3),
    received_at      DateTime64(3),
    kafka_partition  UInt32,
    kafka_offset     UInt64,
    loaded_at        DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplicatedMergeTree
PARTITION BY toYYYYMMDD(ts)
ORDER BY (event_id, ts)
TTL toDateTime(ts) + INTERVAL 30 DAY;
```

- **`journey_id` 칸이 없다.** `docs/streaming.md` §5.4와 `docs/security/data-classification.md`의 행동 신호 행을 따른다. 원시 행은 30일 TTL로 자동 파기된다.
- `ORDER BY (event_id, ts)`·`PARTITION BY toYYYYMMDD(ts)`·`ReplicatedMergeTree`는 `docs/streaming.md` §5.4 그대로다. `trust.behavior_raw`는 분석 읽기 사용자(`an_forensic_reader` 등)에게 주지 않는다(분석 저장소는 행동 신호를 싣지 않는다).
- `features_json`은 계약 `features` 객체를 그대로 직렬화한 글이다. 특징 칸을 표 열로 펼치는 일은 데이터 갈래의 후속 결정으로 남긴다(계약이 늘 때 마이그레이션이 필요 없다).
- 한 대짜리 local·ci ClickHouse는 이전 실행기가 `ON CLUSTER '{cluster}'`를 지우고 `ReplicatedMergeTree`를 `MergeTree`로 바꾼다. `services/ops-rt/src/migrate.ts`와 같은 변환을 `services/trust-reassess/src/migrate.ts`에 복사한다(서비스끼리 import하지 않는다). 운영은 파일 그대로다.

### 4.2 권한과 적용 차례

- `data/clickhouse/analytics/0001_users.sql`이 이미 `trust` DB와 `trust_raw_writer`를 만들고 `GRANT INSERT ON trust.* TO trust_raw_writer`를 준다. 새 표도 이 데이터베이스 단위 권한이 덮는다.
- 표 단위 권한을 명시하려면 `data/clickhouse/trust/0002_trust_raw_grants.sql`에 `GRANT INSERT ON trust.behavior_raw TO trust_raw_writer;`를 둔다. **적용 차례**: `analytics/0001_users.sql` → `trust/0001_behavior_raw.sql` → `trust/0002_trust_raw_grants.sql`. `0002`는 사용자가 없으면 실패하므로 `migrate` 명령은 `0001`만 적용하고, `0002`는 사용자가 만들어진 뒤 배포·시험 조립이 적용한다.
- `trust_raw_writer`에는 SELECT를 주지 않는다. trust-svc가 `trust.behavior_raw`를 읽는 길(§9 기기 가명 찾기)은 다음 슬라이스에서 사용자·권한을 따로 정한다.
- 읽기 사용자(`an_forensic_reader` 등)에게 이 표를 주지 않는다. 행동 신호는 조사 저장소 `inv`만 쓴다.

### 4.3 local·CI·demo

- **단위·정적 시험**: Docker가 필요 없다. DDL은 글만 읽어 검사한다.
- **통합 시험**: Docker 엔진이 필요하다. `services/*/test-int`처럼 Kafka `apache/kafka:3.9.2` 한 대, ClickHouse `clickhouse/clickhouse-server:24.12` 한 대, Valkey 컨테이너를 띄운다. 시험 이미지 24.12는 운영 대상 26.8 LTS와 다르다(다른 작업자와 같은 한계).
- **local kind**: Kafka(Strimzi)·PostgreSQL·Valkey는 있으나 ClickHouse가 없다. 그래서 `trust-reassess`를 local kind에서 끝까지 돌릴 수 없다. `PEAKET_TRUST_CLICKHOUSE_URL`이 없으면 시작하지 않는다(fail-closed). local kind·demo에 ClickHouse를 더하는 일은 이번 범위 밖이다.
- **demo**: ClickHouse 매니페스트가 없다. demo에서 이 작업자를 켜지 않는다.
- **운영**: 배포는 ClickHouse 26.8 LTS와 MSK IAM을 쓴다. `deploy/workloads/trust-reassess` 값·PodMonitor·NetworkPolicy는 이번 범위 밖이다.

## 5. 파일과 설정

| 파일 | 내용 |
| --- | --- |
| `services/trust-reassess/package.json` | `@peaket/trust-reassess`, `@peaket/platform`·`@peaket/contracts`·`@prometheus-io/client`·`fastify`, 시험은 `vitest`·`typescript`·`@peaket/config`·`avsc` |
| `services/trust-reassess/src/main.ts` | 환경 읽기, `migrate` 명령, `/ready`·`/metrics`, 종료 |
| `services/trust-reassess/src/worker.ts` | `TRUST_REASSESS_WORKER`, 토픽·그룹·묶음 크기, Avro 읽기, 싱크 조립, `startTrustReassess` |
| `services/trust-reassess/src/domain/ports.ts` | 위 인터페이스 |
| `services/trust-reassess/src/domain/reassess.ts` | 화면 거르기, R1/R2, 지문, `eventKey`, 원시 행 매핑 |
| `services/trust-reassess/src/adapters/redis-reassess-window.ts` | `tr:ra:` Lua(한 키 + `:over`) |
| `services/trust-reassess/src/adapters/memory-reassess-window.ts` | 단위 시험용 같은 의미의 메모리 창 |
| `services/trust-reassess/src/adapters/clickhouse-behavior-raw-sink.ts` | `trust.behavior_raw` INSERT |
| `services/trust-reassess/src/adapters/kafka-candidate-publisher.ts` | Avro 인코딩·`telemetry.trust-candidates` 발행 |
| `services/trust-reassess/src/clickhouse.ts` | `analytics-ingest`·`ops-rt`와 같은 HTTP 삽입(16MB 조각) |
| `services/trust-reassess/src/migrate.ts` | `data/clickhouse/trust/0001_behavior_raw.sql`만 적용(권한 `0002`는 사용자 생성 뒤 별도), 한 대짜리 변환 |
| `services/trust-reassess/test/*.test.ts` | 아래 단위 시험 |
| `services/trust-reassess/test-int/*.int.test.ts` | 아래 통합 시험(작성만, 이 계획 커밋에서는 실행하지 않음) |
| `data/clickhouse/trust/0001_behavior_raw.sql` | 표 DDL |
| `data/clickhouse/trust/0002_trust_raw_grants.sql` | `trust_raw_writer` 표 단위 INSERT |
| `data/clickhouse/trust/README.md` | 적용 차례·환경·local/CI 한계 |
| `pnpm-lock.yaml` | 새 작업 공간의 importer 줄(새 외부 의존 없음) |

- `pnpm-workspace.yaml`의 `services/*`가 새 작업 공간을 잡으므로 워크스페이스 파일은 고치지 않는다.
- **환경 값**: `PEAKET_ENV`, `PEAKET_POD`, `PEAKET_TELEMETRY_KAFKA_BROKERS`, `PEAKET_TRUST_REDIS_URL` 또는 `PEAKET_TRUST_REDIS_CLUSTER_URLS`, `PEAKET_TRUST_CLICKHOUSE_URL`·`_USER`(기본 `trust_raw_writer`)·`_PASSWORD`·`_TOPOLOGY`(기본 `cluster`), `PEAKET_SCHEMA_IDS_FILE`, `PEAKET_SCHEMA_REGISTRY_URL`(local·ci는 없어도 됨), `PEAKET_ADMIN_PORT`(기본 9464). `PEAKET_KAFKA_AUTH`·`PEAKET_KAFKA_MSK_ROLE_ARN`은 `kafkaAuthFromEnv('trust-reassess', env)`가 읽는다.
- **Kafka**: 그룹 `peaket.trust-reassess.<환경>`, 클라이언트 ID `trust-reassess-<환경>-<파드>`, `LATEST`, 묶음 10,000건 또는 1초. 후보 생산자 client ID는 `trust-reassess-<환경>-<파드>-candidates`(한 프로세스에 소비자·생산자가 함께 있어 구분).
- **Redis**: 코드가 만드는 키는 `tr:ra:dev:`·`tr:ra:fp:`와 그 `:over`뿐이다. `evalScript`는 키 하나와 그 `:over` 키를 함께 넘기고, 두 키는 같은 해시 태그라 같은 슬롯이다. RBAC 사용자는 `tr:ra:` 접두사만 허용한다(운영). local·ci는 단일 노드 주소를 쓴다.
- **프로세스**: `createHotRedis`·`createKafkaProducer`·`runBatchWorker`의 시작이 끝난 뒤 `/ready` 200. SIGTERM에서 소비자를 멈추고, 발행·삽입 중인 묶음을 10초 안에서 마친 뒤 닫는다.

## 6. 시험 계획

시험 이름에 ID와 세부 번호를 단다. 장부/대조 스크립트가 이름으로 찾는다. 새 파일은 없는 모듈을 동적 import로 받아 파일 부재를 단언 실패로 만든다(수집 실패로 통과하지 않게).

### 6.1 단위·정적

| 시험 이름 | 무엇을 보나 | 파일 |
| --- | --- | --- |
| `B-T13 ① [ASVS v5.0.0-2.4.1] 한 기기에서 10분 안 pid 6명이면 R1 후보 6건이고 같은 pid는 한 번만 센다` | 4명 무후보, 5명째 5건, 6명째 1건, 같은 pid 반복은 집합 수를 늘리지 않음, `evidenceCount` | `test/reassess-window.test.ts` |
| `B-T13 ② [ASVS v5.0.0-2.4.1] R2 지문이 같은 pid 20명이면 후보 20건이고 지문이 다르면 나뉜다` | 19명 무후보, 20명째 20건, 다른 지문은 별도 키, `features` 없음은 R2 없음 | `test/reassess-window.test.ts` |
| `B-T13 ③ [ASVS v5.0.0-2.4.1] 10분 경계는 599,999ms를 남기고 600,000ms를 지운다` | 가짜 시계, `ZREMRANGEBYSCORE` 경계, TTL 갱신 | `test/reassess-window.test.ts` |
| `B-T19 ④ [ASVS v5.0.0-2.4.1] [ASVS v5.0.0-16.3.3] SEAT·PAYMENT 신호는 원시 표와 후보 수를 늘리지 않는다` | 화면 거르기, 원시 0행, 후보 0건, Redis 호출 0회 | `test/behavior-worker.test.ts` |
| `ST-T13 [ASVS v5.0.0-2.4.1] 후보 발행 전에 작업자를 죽이면 다시 읽어 후보 전체를 같은 eventKey로 다시 낸다` | `:over` 표시의 (partition, offset) 재읽기, 전체 집합, 같은 `windowStart`·`eventKey`, 발행 실패 뒤 재시도 | `test/reassess-window.test.ts` |
| `F-04-21 ① [ASVS v5.0.0-2.4.1] eventKey는 회차·pid·패턴·10분 칸의 SHA-256 UUIDv8이고 다시 계산해도 같다` | 고정 벡터, 판 8·변형 10, 칸이 다르면 값이 다름 | `test/reassess-window.test.ts` |
| `F-04-21 ② [ASVS v5.0.0-2.4.1] R2 지문은 정해진 순서·소수 넷째 자리이고 엔트로피·입력 분산이 모두 0이면 없다` | 지문 고정 벡터 `e5199569…`(정본 문자열 SHA-256), 반올림, `null`, 0/0 거르기 | `test/reassess-window.test.ts` |
| `F-04-21 ③ [ASVS v5.0.0-16.3.3] 깨진 Avro·다른 레코드·필수 칸 없음은 원시 행과 후보를 만들지 않는다` | `decode` 결과 `rejected`, 싱크 미호출 | `test/behavior-worker.test.ts` |
| `F-04-21 ④ [ASVS v5.0.0-16.3.3] 원시 행에는 journeyId가 없고 features는 계약 칸만 있다` | 행 매핑, `journeyId` 문자열 부재, `featuresJson` 키 집합 | `test/behavior-worker.test.ts` |
| `F-04-21 ⑤ [ASVS v5.0.0-16.3.4] 후보 발행 실패는 같은 묶음을 다시 쓰고 같은 eventKey를 다시 낸다` | 발행기 1회 실패, 원시 같은 token 두 번, 후보 같은 eventKey | `test/behavior-worker.test.ts` |
| `F-04-21 ⑥ [ASVS v5.0.0-16.3.3] [ASVS v5.0.0-16.3.4] 실패 로그에 pid·deviceRef·지문·features 원문이 없다` | Redis·ClickHouse·발행 실패 로그 스캔, `Error.message`·둘째 인자·중첩 문자열 | `test/behavior-worker.test.ts` |
| `F-04-21 ⑦ [ASVS v5.0.0-16.3.4] trust_reassess_candidates_total{pattern}이 발행한 후보만 센다` | Prometheus Registry scrape, 실패 묶음 미집계 | `test/behavior-worker.test.ts` |
| `F-04-21 ⑧ [ASVS v5.0.0-2.4.1] 작업자는 tr:ra: 밖의 Redis 키를 만들지 않는다` | 기록형 Redis, 모든 키 접두사·해시 태그 | `test/reassess-window.test.ts` |
| `F-04-21 ⑨ [ASVS v5.0.0-2.4.1] TrustCandidate 계약(Zod·Avro)을 그대로 채운다` | 생성 Zod parse, 고정 스키마 ID로 Avro 왕복, 필수 칸·열거 | `test/candidate-contract.test.ts` |
| `F-04-21 ⑩ [ASVS v5.0.0-16.3.3] DDL은 journeyId 열이 없고 ORDER BY·PARTITION·30일 TTL·쓰기 권한을 지킨다` | SQL 글 정적 검사, `0002`의 INSERT grant만 | `test/clickhouse-ddl.test.ts` |
| `F-04-21 ⑪ 설정: ClickHouse·Redis 주소가 없으면 시작하지 않는다` | fail-closed 설정, 기본값과 필수 환경 값 | `test/behavior-worker.test.ts` |
| `F-04-21 ⑫ 작업자 상수: 그룹·묶음·시작 위치가 정본과 같다` | `peaket.trust-reassess.<환경>`, 10,000건/1초, LATEST | `test/behavior-worker.test.ts` |

- **메모리 창**은 Redis Lua와 같은 의미를 구현한다: 정렬 집합, 10분 경계, 문턱, `:over`, 같은 위치 재읽기. 단위 시험은 메모리 창·기록형 싱크·기록형 발행기·가짜 시계만 쓴다. 인테이크·서비스 조립·계약 검사는 진짜를 쓴다.
- **정적 검사**: `services/trust-reassess/src`가 `journeyId`를 원시 행에 넣지 않는지, `tr:ra:` 밖의 키를 만들지 않는지, 로그에 금지 칸이 없는지. `docs/security/asvs/bot-defense.md`의 2.4.1·16.3.3·16.3.4 태그를 시험 **이름**에 단다(`tools/ci/asvs-report.mjs`가 이름의 태그로 실행 결과를 모은다).
- **금지**: 고정 대기(`sleep`)로 순서를 맞추지 않는다. 내부 업무 로직을 모킹하지 않는다. 스냅숏만 보는 단언을 두지 않는다(`docs/architecture.md` §8.6, `peaket-test-antipatterns`).

### 6.2 계약·SQL 정적

- `pnpm --filter @peaket/contracts gen:check`가 같아야 한다(계약을 고치지 않았으므로 생성물도 그대로).
- `pnpm --filter @peaket/api-client test`가 같아야 한다(이번 슬라이스는 화면 클라이언트를 고치지 않는다).
- SQL 정적 시험은 `0001`의 `journey_id` 부재, `ORDER BY (event_id, ts)`, `PARTITION BY toYYYYMMDD(ts)`, `TTL ... 30 DAY`, `ReplicatedMergeTree`, `0002`의 `GRANT INSERT ON trust.behavior_raw TO trust_raw_writer`와 SELECT 부재를 본다.

### 6.3 Docker 통합(작성만, 이 계획 커밋에서는 실행하지 않음)

| 시험 이름 | 무엇을 보나 | 필요한 것 |
| --- | --- | --- |
| `B-T13 [ASVS v5.0.0-2.4.1] 실제 Kafka·Valkey·ClickHouse에서 R1 후보 6건과 원시 6행` | 실제 Avro `BehaviorSignal` 6건, 후보 토픽 6건, `trust.behavior_raw` 6행, `journeyId` 열 없음, 같은 `eventKey` 재발행 | Kafka 3.9.2, Valkey, ClickHouse 24.12 |
| `B-T19 ④ [ASVS v5.0.0-2.4.1] [ASVS v5.0.0-16.3.3] 실제 Kafka에서 SEAT·PAYMENT는 원시 0행·후보 0건` | screen `SEAT`·`PAYMENT`를 섞어 보내고 표·토픽이 비어 있음 | Kafka, Valkey, ClickHouse |
| `ST-T13 [ASVS v5.0.0-2.4.1] 실제 Kafka·Valkey에서 후보 발행 전에 멈추면 다시 읽어 같은 eventKey 전체를 다시 낸다` | 발행 시도를 본 뒤 `stop()`하고 새 작업자로 같은 그룹을 이어 읽음, 후보 6건의 `eventKey`가 첫 실행과 같음 | Kafka, Valkey, ClickHouse |
| `F-04-21 ⑩ [ASVS v5.0.0-16.3.3] 통합: trust_raw_writer는 INSERT만 되고 SELECT는 거절된다` | `0002` 적용 뒤 `system.grants` 확인, writer INSERT 성공·SELECT 거절 | Kafka, Valkey, ClickHouse |

- 통합 시험은 `services/*/test-int`처럼 컨테이너를 직접 띄우고, 작업자는 같은 프로세스에서 `startTrustReassess`로 띄운다(빌드한 `dist/main.js` 자식 프로세스·SIGTERM 배수는 다음 Docker 게이트). ST-T13은 `startTrustReassess`에 발행기를 바꿔 끼워 "발행 전 정지"를 결정적으로 만든다(시험 전용 환경 값·프로덕션 분기를 두지 않는다).
- 통합 시험의 ClickHouse 조립은 `trust_raw_writer`를 시험용 비밀번호로 만들고 `0002`를 적용한 뒤, 그 사용자로 INSERT가 되고 SELECT는 거절되는지 함께 본다.
- Docker 잠금을 잡은 뒤 새 시험만이 아니라 `services/trust-reassess`의 기존 통합 시험을 전부 돌린다(`docs/architecture.md` §8.6 8). 이 계획 커밋에서는 Docker·kind를 돌리지 않는다.

### 6.4 예정 실패 확인(시험 단계에서 채운다)

- 기준 트리: `34f83b34c` + 이 계획 커밋 + 시험 커밋. 구현 커밋 전에 아래를 돌려 새 동작의 시험이 **단언으로** 실패하는 것을 본다. 모듈·파일이 없어 수집이 실패하는 것은 "실패를 봤다"로 세지 않는다.
- 예정 명령:
  - `corepack pnpm --filter @peaket/trust-reassess test`
  - `corepack pnpm --filter @peaket/trust-reassess typecheck`
- 예상 실패: 새 모듈이 없어 동적 import가 `undefined`이거나, `trust.behavior_raw`·`trust_reassess_candidates_total`이 없어 단언 실패. 실제 수·까닭은 시험 단계에서 이 절에 적는다.
- 기존 회귀: `services/trust-svc`·`services/queue-svc` 단위 시험과 `packages/platform` 단위 시험을 같은 턴에 돌려 새 시험 외 실패가 0인지 본다. 두 서비스는 고치지 않는다.

### 6.5 이번에 실행하지 않는 것

- Docker·kind·k6·실제 MSK·promtool. 경보 규칙을 만들지 않으므로 promtool 대상이 없다.

## 7. ASVS·개인정보·운영 확인

- **ASVS**: 새 행은 필요 없다. `docs/security/asvs/bot-defense.md`의 2.4.1(봇 대응·행동 신호), 16.3.3(개인정보 처리 기록), 16.3.4(자동화된 결정의 남용 방지)가 이미 `trust-reassess`의 원시 적재·후보·10분 상태를 대상으로 잡고 있다. 시험 **이름**에 태그를 달고, `테스트 결과` 칸은 기록 단계에서 `tools/ci/asvs-report.mjs`로 대조한 뒤 바꾼다.
- **개인정보**: `trust.behavior_raw`는 30일 TTL이고 `journeyId`를 싣지 않는다. `deviceRef`·`pid`는 후보·원시 표에만 있고 로그에는 없다. `features` 원문은 로그에 남기지 않는다. 후보 계약에는 행동 요약값 원문·기기 가명이 없다(asyncapi 설명 그대로).
- **운영 확인**: 새 행은 필요 없다. `docs/streaming.md` §9의 "재평가가 사람을 한꺼번에 격리하지 않음" 행이 `trust_reassess_candidates_total{pattern}`·`trust_reassess_isolations_total{mode}`를 이름으로 부른다. 이번 슬라이스는 앞의 지표만 내고, 뒤의 지표·격리 상한 SEV3는 다음 슬라이스다. 경보는 만들지 않는다.
- **§8.7 실패 목록**: 구현 전에 정본에 먼저 적는다. 이번 슬라이스의 경합은 Redis `:over` 재읽기·ClickHouse 묶음 중복·Kafka 후보 재발행, 외부 호출은 Redis·ClickHouse·Kafka, 자원 한도는 10분 피드백 메모리(약 100MB [추정])·ClickHouse 삽입이다. 계획 커밋에서는 다른 문서를 고치지 않는다.

## 8. 위험과 열린 질문

| # | 물음 | 이번 계획의 답·상태 | 막는 것 |
| --- | --- | --- | --- |
| 1 | `windowStart`를 고정 10분 칸으로 내리는가, 집합의 가장 이른 pid 시각으로 잡는가 | **고정 칸**으로 정한다. 문턱 메시지의 처리 시각을 10분으로 내리고 `:over`에 저장해 재읽기에도 같은 값을 쓴다. 시험 리뷰에서 계약 설명("10분 칸 시작")과 대조한다 | `eventKey` 고정 벡터, ST-T13 |
| 2 | `eventKey` 구분자 | `|`로 정한다(기존 `labelEventKey`와 같다). 계약 설명에는 구분자가 없다 | 고정 벡터 |
| 3 | 문턱 뒤 새 pid의 `evidenceCount` | 집합이 문턱에서 멈추므로 문턱 값(하한)이다. 계약은 "10분 안 같은 기기·같은 지문의 서로 다른 pid 수"라고만 한다 | R1/R2 후보 단언 |
| 4 | `features` 저장 모양 | `features_json String`으로 원문을 보존한다. 특징 칸을 표 열로 펼치는 일은 데이터 갈래의 후속 결정 | DDL·분석 질의 |
| 5 | `trust_raw_writer` 권한 | `analytics/0001_users.sql`의 데이터베이스 단위 INSERT가 이미 덮는다. 표 단위 `0002`를 더하되 적용 차례를 README에 적는다. 사용자 생성 전에 `0002`를 돌리면 실패한다 | DDL 적용·시험 조립 |
| 6 | local kind·demo에 ClickHouse가 없다 | 이번 범위 밖이다. 작업자는 ClickHouse 주소가 없으면 시작하지 않는다. 통합 시험만 컨테이너로 돌린다 | 데모 실행·로컬 확인 |
| 7 | 후보 소비자가 아직 없다 | 이번 슬라이스는 생산자까지다. 후보는 토픽 보관 기간 뒤 사라지고 사용자 동작을 바꾸지 않는다. 운영 배포 전에 trust-svc 소비자·권한을 먼저 붙인다 | 배포 순서 |
| 8 | `trust-svc`가 후보를 읽는 권한·소비자 그룹 | 다음 슬라이스다. `deploy/data/peaket-data.yaml`의 trust-svc 역할에 후보 토픽 읽기·전용 그룹을 더해야 한다 | ST-T5·ST-T6 |
| 9 | 30k/s·100만 봇 | 측정 창이다. 이번 시험은 단위·작은 통합 입력이다 | T4 |

- **소유자·데이터 담당 결정이 필요한 것**: local/demo에 ClickHouse를 더할지(6), `features`를 표 열로 펼칠지(4), `trust_raw_writer`를 데이터베이스 단위로 둘지 표 단위로 좁힐지(5).
- **이번 슬라이스가 trust-svc·queue-svc 없이 안전한가**: 그렇다. 새 작업자는 후보를 낼 뿐 아무 서비스도 그 후보를 읽지 않고, `IsolateWaiting`을 부르지 않는다. 원시 적재도 새 표에만 쓴다. 운영에 먼저 배포하면 후보 토픽 저장만 늘고 사용자 영향은 없다. 다만 후보를 소비하는 trust-svc가 붙기 전에는 재평가 효력이 없다는 것을 배포 문서에 적는다.

## 실패 확인

- **기준 트리**: `34f83b34c` + 계획 커밋 `2f6a48e5e` + 이 시험 커밋. 구현 커밋 전에 돌렸다.
- **실행 명령**: `corepack pnpm --filter @peaket/ops-rt exec vitest run --root ../trust-reassess`. 작업 공간 `@peaket/trust-reassess`의 `package.json`·`node_modules`는 구현 몫이라 아직 없어서, 옆 작업 공간의 vitest를 `--root`로 빌려 썼다. 구현 커밋이 패키지를 만들면 계획 §6.4의 `corepack pnpm --filter @peaket/trust-reassess test`가 그대로 쓸 수 있다.
- **결과**: 시험 **17개 가운데 16개 실패·1개 통과**. 열여섯 실패는 모두 단언 실패이고 문법·수집 실패는 없다.
  - `test/reassess-window.test.ts` **7개 모두**: `../src/domain/reassess.js`·`../src/adapters/memory-reassess-window.js`·`../src/adapters/redis-reassess-window.js` 파일이 아직 없다(`AssertionError: … 파일이 아직 없다`).
  - `test/behavior-worker.test.ts` **8개 모두**: `../src/worker.js`·`../src/main.js`·`../src/domain/reassess.js` 파일이 아직 없다.
  - `test/clickhouse-ddl.test.ts` **1개**: `data/clickhouse/trust/0001_behavior_raw.sql`이 아직 없다(`expected false to be true`).
  - **통과 1개**: `test/candidate-contract.test.ts`의 `F-04-21 ⑨`. `TrustCandidate` 계약이 이미 있어 기준 트리에서도 통과한다(계약 생성물을 고치지 않았다는 확인).
- **기존 회귀**:
  - `trust-svc`: 234개 가운데 1개 실패·233개 통과. `test/block-list-source.test.ts`가 전체 실행에서 5초 시간 초과했고, 그 파일만 따로 돌리면 3/3 통과한다(새 시험과 무관한 시간 초과).
  - `queue-svc`: 처음에는 `@peaket/shuffle`의 `dist`가 없어 41개 파일이 수집 실패했고, `corepack pnpm exec turbo run build --filter=@peaket/queue-svc^...` 뒤 **747/747 통과**.
  - `platform`: 895개 가운데 3개 실패·892개 통과. `test/grpc-server.test.ts`·`test/metric-rules.test.ts`의 5초 시간 초과이고, 두 파일만 따로 돌리면 17/17 통과한다.
  - `api-client`: **119/119 통과**. `contracts gen:check`: 생성물이 계약과 같다.
- **Docker 통합**: `test-int/reassess.int.test.ts`는 작성만 했고 이 커밋에서는 실행하지 않았다(Kafka 3.9.2·Valkey 8.1·ClickHouse 24.12 필요, Docker 게이트).
- **RV-01~07 반영 뒤 재실행**: 같은 명령으로 **17개 가운데 16개 실패·1개 통과**. 실패 16개 가운데 15개는 모듈·DDL 부재이고, 1개는 `F-04-21 ⑥`의 스캐너 자체 점검이다(RV-08, 시험 데이터 결함). RV-01(지문 고정 벡터)·RV-02(offer 4회)·RV-04(로그 재귀 스캔)는 시험 자체의 버그를 고친 것이고, RV-06·RV-07은 Docker 게이트 전 통합 시험 조립을 고친 것이다.
- **RV-08 반영 뒤 재실행**: 로그 스캐너 `probe`가 `secretValues` 전체(`eventKey`·`fingerprint` 포함)를 `Error.message`·중첩 객체·둘째 인자에 담도록 고쳤다. 다시 **17개 가운데 16개 실패·1개 통과**이고, 실패는 모두 모듈·DDL 부재다. `F-04-21 ⑥`도 이제 `../src/worker.js` 부재로만 실패한다(스캐너 점검 실패 아님).
- **시험 이의 수용(구현 `c148337c8`)**: `test/support.ts`가 `.js` 다리 대신 `.ts` 원천을 먼저 읽고 `.js`도 허용한다. `F-04-21 ⑥ ③`은 실제 R1 후보를 발행 실패로 만든다(빈 목록 발행 요구 없음). 현재 구현에서 `corepack pnpm --filter @peaket/trust-reassess test` **17/17 통과**. 구현 담당은 `src/*.js` 다리 다섯과 `worker.ts`의 빈 목록 발행 분기를 제거해야 하며, 시험은 그 제거 뒤에도 통과해야 한다.

## 리뷰

### 시험 리뷰

**시험 이의 재리뷰(2026-12-06, 시험 커밋 `6edaf83d8`): 0 findings — 시험 다시 고정.** 리뷰 담당 `opencode-f0421-trust-review`가 시험 이의 두 건을 확인했다(2026-12-06, Docker·kind·k6 없음).

- **`support.ts`**: `.js` 경로를 `.ts` 원천으로 먼저 풀고, `.ts`가 없을 때만 `.js`(빌드·다리)를 본다. 둘 다 없으면 `load`가 `null`을 돌려 `need`가 두 경로를 이름으로 단언 실패한다. 현재 `.js` 다리는 `.ts`를 다시 내보내므로 `.ts`가 없으면 import 오류로 드러나 조용히 통과하지 않는다. `needValue`·`needFn`과 실제 import 오류 노출은 그대로다(모듈 검사 약화 없음).
- **`F-04-21 ⑥ ③`**: 실제 R1 후보 하나를 만들고 `FakePublisher` 실패 시 `publisher.calls`가 **1회·1건**인지 단언한다. 빈 목록 발행을 요구하지 않고, 실패 로그의 PII 검사(`inspectLogs`·`keysDeep`·`toContain` loop)는 그대로다. 시험 이의를 받아들인다.
- **실행**: 현재 구현 `c148337c8`에서 `corepack pnpm --filter @peaket/trust-reassess test` → **17/17 통과**(4 파일). 이 시험 커밋은 계획·`test/behavior-worker.test.ts`·`test/support.ts`만 바꿨고 `src`·DDL·`Batch-Grade`는 없다.
- **구현 정리**: 현재 구현에는 `src/*.js` 다리 5개와 `worker.ts`의 빈 목록 발행 분기(한 건 묶음·비 UUID eventId)가 남아 있다. 시험이 `.ts`를 먼저 읽고 실제 후보 발행을 요구하므로 둘 다 시험 통과에 필요 없다. 구현 담당은 다리와 분기를 지운 뒤 같은 시험 17/17을 다시 확인한다.

**재리뷰 판정: 시험 고정 — RV-01~08 닫힘.** 리뷰 담당 `opencode-f0421-trust-review`가 시험 커밋 `f40261c76`(RV-08 반영)을 1차 리뷰 `1afbd5233`·2차 리뷰 `6df3e408d`의 지적과 정본에 대조했다(2026-12-06, Docker·kind·k6 없음).

- **실행**: `corepack pnpm --filter @peaket/ops-rt exec vitest run --root ../trust-reassess` → **17개 가운데 16개 실패·1개 통과**. 실패 16개는 모두 모듈·DDL 부재다. `F-04-21 ⑥`도 이제 `../src/worker.js` 부재로만 실패한다(스캐너 점검 실패 아님). 문법·수집 실패는 없고, 통과 1개는 `F-04-21 ⑨`다.
- **계약·문서**: `corepack pnpm --filter @peaket/contracts gen:check` **통과**, `python tools/doc-check/check_all.py` **오류 0·경고 13**. 시험 커밋은 계획·시험 파일만 바꿨고 `services/trust-reassess/src`·DDL·`package.json`을 만들지 않았으며 `Batch-Grade`도 없다.
- **닫힌 것**: RV-01 지문 벡터 `e5199569…`(정본 문자열 SHA-256, `behavior-worker.test.ts`의 PII 비밀값도 같은 값), RV-02 `(pid, pattern)` 네 쌍과 SEAT·PAYMENT·UNRECOGNIZED·빈 pid 미도달, RV-03 `⑩⑪⑫`·계획 표 17+4, RV-05 시험 이름 ASVS 태그, RV-06 `0002` 적용·`system.grants` 단언, RV-07 발행 시도 뒤 `stop()`. **RV-04·RV-08**: 로거 인자·`Error.message`·중첩 문자열 스캔을 유지하고, probe가 `secretValues` 전체(`eventKey`·`fingerprint` 포함)를 담으며 `toContain` loop가 그대로다.

**1차 리뷰 기록(2026-12-06, 커밋 1afbd5233)**: 리뷰 담당 `opencode-f0421-trust-review`가 시험 커밋 `70aa784f5`를 계획 §6.1~§6.3과 정본(`docs/streaming.md` §1·§2.3·§5.1~§5.4·§5.8·§9, `docs/api/asyncapi.yaml` `telemetry.behavior`·`telemetry.trust-candidates`, `docs/features/bot-defense.md` §4.1·§8·§13, `docs/security/asvs/bot-defense.md`)에 대조했다(2026-12-06, Docker·kind·k6 없음). 고친 뒤 다시 시험 리뷰를 하고, 그 전에는 구현을 시작하지 않는다.

- **실행**: `corepack pnpm --filter @peaket/ops-rt exec vitest run --root ../trust-reassess` → **17개 가운데 16개 실패·1개 통과**. 실패는 모두 `AssertionError`(모듈·DDL 없음, `expected null not to be null`·`expected false to be true`)이고 문법·수집 실패는 없다. 통과 1개는 `F-04-21 ⑨`(이미 있는 `TrustCandidate` 계약)다.
- **계약·문서**: `corepack pnpm --filter @peaket/contracts gen:check` **통과**(생성물이 계약과 같다), `python tools/doc-check/check_all.py` **오류 0·경고 13**(이 계획 파일의 새 오류 없음).
- **Docker**: `test-int/reassess.int.test.ts` 4개는 작성만 했고 이번에 돌리지 않았다. 아래 RV-06·RV-07은 그 게이트 전에 고칠 시험 몫이다.
- **계획 §6.4 명령**: `pnpm --filter @peaket/trust-reassess test`는 아직 `package.json`·`node_modules`가 없어 돌지 않는다. 시험 담당이 옆 작업 공간의 vitest를 `--root`로 빌려 쓴 것은 확인했다. 패키지 뼈대는 계획 §5의 구현 몫이므로 시험 finding이 아니다.

**1차 리뷰 지적(닫힘 확인)**

| 번호 | 심각도 | 위치 | 문제 | 고칠 방향 |
| --- | --- | --- | --- | --- |
| RV-01 | 높음(막힘) | `services/trust-reassess/test/reassess-window.test.ts:236-238` | `fingerprintOf(FEATURES)`가 만드는 SHA-256은 `e51995697257720dfbe02231097ed4c009c78eaa34abb5a4fc9efa895a00b7de`인데 시험은 `6f3a76d2…`를 기대한다. 정본 §5.3의 `toFixed(4)`로 `inputIntervalMeanMs=120.123456 → 120.1235`가 되므로 이 상수는 재현되지 않는다. 구현이 맞아도 이 시험은 실패한다. | 고정 벡터를 정본 문자열 `v=1.0000;windowMs=60000.0000;pointerMoves=12.0000;pointerEntropy=2.5000;inputIntervalMeanMs=120.1235;inputIntervalStdMs=33.5000;scrollEvents=3.0000;scrollDistancePx=100.0000`의 SHA-256으로 다시 계산한다. 같은 상수를 쓰는 `behavior-worker.test.ts:345`의 PII 비밀값도 같은 벡터로 맞춘다(기능 의존은 없다). |
| RV-02 | 높음(막힘) | `services/trust-reassess/test/behavior-worker.test.ts:188-192` | `window.offers.map((o) => o.pid).sort()`가 `['p-detail', 'p-lobby']`를 기대한다. 그런데 받아들인 신호 둘은 `deviceRef`·`features`가 모두 있어 계획 §2.2대로면 신호마다 R1·R2 두 번 `offer`를 불러 **4회**다. 맞는 구현이 실패한다. | 받아들인 pid별 `(pid, pattern)` 네 쌍을 단언하고, `SEAT`·`PAYMENT`·`UNRECOGNIZED`·빈 pid가 `window.offers`에 없음을 함께 본다. LOBBY에 `features`를 주는 신호라면 계약처럼 `features`를 비우는 쪽으로 고친다. |
| RV-03 | 중간 | `services/trust-reassess/test/behavior-worker.test.ts:402,415`; `services/trust-reassess/test-int/reassess.int.test.ts:260` | `F-04-21 설정`·`F-04-21 작업자 상수`·통합 `trust_raw_writer는 INSERT만…`에는 세부 번호가 없고 계획 §6.1·§6.3 표에도 없다. 계획은 '시험 이름에 ID와 세부 번호'를 요구하고 장부·대조 스크립트가 이름으로 찾는다. 계획 표는 15+3인데 실제는 17+4다. | 계획 표에 세 시험을 `F-04-21 ⑪`·`⑫`·`⑬`(또는 기존 번호에 합치기)로 더하고 이름을 고친다. 통합 grant 시험은 `F-04-21 ⑩`에 합쳐도 된다. |
| RV-04 | 중간(보안) | `services/trust-reassess/test/behavior-worker.test.ts:339-381` | `F-04-21 ⑥`은 `JSON.stringify(logger.logs)`와 필드 이름만 본다. `RecordingLogger`는 `logger.warn(obj, msg)`의 둘째 글을 버리고, `JSON.stringify(Error)`는 `message`를 싣지 않으며, `{featuresJson: '{"v":…}'}`는 중첩 문자열이라 `JSON.stringify`에서 따옴표가 이스케이프돼 `secrets.features`와 정확히 같지 않다. `"features"`는 막지만 `"featuresJson"`은 목록에 없다. 비밀을 담은 `Error`·메시지·`featuresJson`을 기록하는 구현이 통과할 수 있다. | 로거 인자 전부(객체·메시지)와 `Error.message`·중첩 문자열을 재귀로 훑어 비밀값을 찾고, 금지 필드에 `featuresJson`·`redisKey`를 더한다. `err`은 짧은 요약 글인지, 비밀값이 없는지 단언한다. `Error` 객체와 문자열 메시지 경우를 하나씩 넣는다. |
| RV-05 | 낮음 | `services/trust-reassess/test/reassess-window.test.ts:1-3`; `services/trust-reassess/test/behavior-worker.test.ts:1-3`; `tools/ci/asvs-report.mjs:16,95` | 시험 파일 머리 주석은 `docs/security/asvs/bot-defense.md 2.4.1·16.3.3·16.3.4`라고만 적고 `[ASVS v5.0.0-…]` 정본 태그가 없다. `tools/ci/asvs-report.mjs`는 시험 **이름**의 태그로 실행 결과를 모으고, 원본 주석의 태그는 '미실행' 판정에만 쓴다. 그래서 새 시험은 ASVS 표의 2.4.1·16.3.3·16.3.4 행에 '통과'로 붙지 않는다. | 각 시험이 보는 행에 맞춰 이름에 `[ASVS v5.0.0-2.4.1]`·`[ASVS v5.0.0-16.3.3]`·`[ASVS v5.0.0-16.3.4]`를 단다(예: R1/R2 후보 `2.4.1`, 원시 행·DDL `16.3.3`, 실패 로그·지표 `16.3.4`). 계획 §7의 '주석' 문구도 '이름'으로 고치거나, 기록 단계에서 주석 태그를 쓰는 새 경로를 정한다. |
| RV-06 | 낮음 | `services/trust-reassess/test-int/reassess.int.test.ts:150-156` | 통합 `beforeAll`은 `analytics/0001_users.sql` 뒤 `migrateTrust(..., 'single')`만 부른다. 계획 §4.2·§5는 `migrate.ts`가 `trust/0001`만 적용하고 `0002`는 사용자 생성 뒤 시험 조립이 적용한다고 적었다. 시험은 `0002_trust_raw_grants.sql`을 적용하지 않는다. `trust_raw_writer`의 INSERT는 `analytics/0001`의 DB 단위 권한으로 되고 SELECT는 원래 없어서, `0002`가 없거나 틀려도 이 시험은 통과한다. | `0002`를 명시적으로 적용하고 성공을 단언한 뒤 writer INSERT/SELECT 거절을 본다. 또는 `migrateTrust`가 통합에서 두 파일을 적용하게 바꾸고 계획 §5를 맞춘다. |
| RV-07 | 낮음 | `services/trust-reassess/test-int/reassess.int.test.ts:229-239` | 통합 ST-T13은 원시 6행을 본 직후 `first.stop()`을 부른다. 원시 INSERT와 후보 publish는 싱크 안에서 차례로 도는데, 6행은 INSERT만 증명하고 publish 시도는 증명하지 않는다. `firstSeeds = failing.calls[0] ?? []`가 비어 있으면 `toBeGreaterThanOrEqual(5)`가 실패한다(드물게 흔들림). | `stop()` 전에 `failing.calls.length > 0`(가능하면 첫 호출 5건)을 기다린다. 발행기가 호출을 기록하면 resolve하는 약속을 시험에 두어도 된다. |

**1차 재리뷰 지적 — RV-08 (닫힘 확인)**

- **닫힘**: 시험 커밋 `f40261c76`에서 `probe`가 `secretValues` 전체(`eventKey`·`fingerprint` 포함)를 담고, `for (const value of secretValues) expect(probe).toContain(value)`가 그대로다. 위 실행에서 `F-04-21 ⑥`이 `../src/worker.js` 부재로만 실패함을 확인했다.

| 번호 | 위치 | 문제 | 고칠 방향 |
| --- | --- | --- | --- |
| RV-08 | `services/trust-reassess/test/behavior-worker.test.ts:392-394` | 스캐너 자체 점검의 `probe`가 `featuresJson`·`redisKey`·`pid`만 담아 `secretValues`의 `eventKey`·`fingerprint`를 포함하지 않는다. `for (const value of secretValues) expect(probe).toContain(value)`가 두 값에서 실패해, 구현이 맞아도 `F-04-21 ⑥`은 실패한다. 16개 실패 가운데 이 하나는 모듈 부재가 아니라 시험 데이터 결함이다. | `probe`에 모든 비밀값을 넣는다(예: `new Error(secretValues.join(' '))`를 `err`로, 메시지에도 전체를 넣는다). 또는 점검 대상을 `probe`에 실제로 담은 값으로 좁히고, 스캐너가 `eventKey`·`fingerprint`도 찾는지 별도 문자열로 확인한다. 고친 뒤 같은 명령으로 16/17(모두 모듈·DDL 부재)인지 본다. |

**받아들인 것과 결정**

- **시험 정의 인터페이스**: 계획이 이름을 고정하지 않은 `ReassessSink`·`MemoryReassessWindow`·`RedisReassessWindow`·`createBehaviorDecoder`·`loadTrustReassessConfig`·`trustReassessGroupId`·`TRUST_REASSESS_BATCH`·`TRUST_REASSESS_START_AT`·`migrateTrust`·`KafkaCandidatePublisher`는 시험이 정의한 인터페이스로 받아들인다. 계획 §2.2의 포트와 §5의 파일 이름·값(10,000건/1초, `peaket.trust-reassess.<환경>`, LATEST)이 방향을 정하고, 구현 담당은 시험을 계약으로 읽는다. 계획을 고치지 않는다.
- **패키지 뼈대 없음**: `package.json`·`tsconfig`는 계획 §5의 구현 몫이다. 계획 §6.4의 `pnpm --filter @peaket/trust-reassess test`는 구현 커밋 전에는 돌지 않는다. 시험 담당이 `--root`로 돌린 것은 확인했고, 시험 finding으로 세지 않는다.
- **Docker 통합**: 작성만 했고 실행하지 않았다. RV-06·RV-07은 시험 커밋 `acfc9e0be`에서, RV-08은 `f40261c76`에서 닫혔다.

**본 것**: ① `windowStart` 고정 칸과 `eventKey` 고정 벡터(`§2.4`) ② `:over` 재읽기의 같은 `detectedAt`·`eventKey`(ST-T13) ③ 문턱 뒤 새 pid의 `evidenceCount` 하한(§2.3) ④ 로그 PII(§2.5) ⑤ DDL `journeyId` 부재·30일 TTL(§4.1). `eventKey` 고정 벡터·`windowStart`·`:over` 재읽기·`evidenceCount`·DDL은 정본과 맞다. `F-04-21 ②`의 지문 고정 벡터는 RV-01로 닫혔고, 로그는 RV-04·RV-08로 닫혔다.

**동결**: 시험 고정(freeze). RV-01~08이 닫혔고, 구현 담당은 이 시험을 고치지 못한다(`docs/architecture.md` §8.6 3).

### 합치기 게이트 지적(2026-12-07, 감독)

감독이 이 가지를 최신 develop 위에 다시 쌓고 Docker 통합 시험을 처음 실제로 돌렸더니 `test-int/reassess.int.test.ts`가 실패했다. 원래 가지에서도 같다(통합 시험을 돌리지 않고 올렸다). 시험 쪽 리뷰 반영 담당 `claude-mq-trust-test`가 실제 컨테이너로 돌려 가렸다. **원인은 모두 시험 조립이고 구현(`src`·SQL)은 고치지 않았다.**

| 번호 | 원인(시험/구현) | 처리 |
| --- | --- | --- |
| MQ-01 ① | 시험. ClickHouse는 이미 있는 데이터베이스 단위 grant(`analytics/0001`의 `GRANT INSERT ON trust.*`)가 덮는 표 단위 grant를 따로 행으로 남기지 않는다. `clickhouse/clickhouse-server:24.12`(24.12.6.70)에서 두 GRANT 뒤 `system.grants`·`SHOW GRANTS`는 `INSERT ON trust.*` 한 줄이고, 데이터베이스 단위를 걷으면 표 단위도 함께 사라진다. 그래서 `table='behavior_raw'` 행을 찾는 `beforeAll` 단언은 SQL이 맞아도 늘 거짓이었다(뒤 시험 4개 건너뜀). | 배포 차례 그대로의 권한 전체가 'trust 안 `behavior_raw`를 덮는 INSERT뿐(SELECT·다른 DB 없음)'인지 보고, 이어서 데이터베이스 단위 grant를 걷어 빈 목록을 확인한 뒤 `0002`만 다시 적용해 `(INSERT, trust, behavior_raw)` 한 줄이 정확히 생기는지 본다. 뒤 시험은 모두 `0002`만 있는 최소 권한으로 돈다(시험 의도 '0002 적용 뒤 writer는 INSERT만'을 더 좁게 확인). |
| MQ-01 ② | 시험. `createHotRedis`는 약속을 돌려주는데 `await`이 없어 작업자에 Promise가 넘어갔고, `afterAll`의 `redis.close()`가 `TypeError`로 끝나 컨테이너 셋이 남았다. | `await createHotRedis(...)`, 타입 `HotRedis`. `afterAll`은 닫기가 실패해도 `finally`에서 컨테이너를 지운다. |
| MQ-01 ③ | 시험. `run.started`는 '연결하고 구독했다'까지다(`BatchWorkerRun.started`). 새 그룹·`startAt: 'latest'`는 파티션을 받아 끝 위치를 정하기 전에 보낸 신호를 건너뛰어, B-T13·B-T19·ST-T13이 원시 행을 30초 기다리다 실패했다(브로커에 6건이 있는데 그룹 커밋 없음으로 확인). | `ready(env)`: 따로 둔 회차의 준비 신호(문턱 아래 1명)를 원시 표에 닿을 때까지 1초마다 다시 보내고 그 위치의 커밋까지 기다린다. ST-T13의 같은 회차 워밍업 1건은 이 도우미로 바꿔 원시 기대값이 6 → 5(이 회차 신호 5건)다. |
| MQ-01 ④ | 시험(거짓 통과). 후보 읽기 소비자가 `subscribe({ fromBeginning })`를 써서 Confluent 클라이언트가 `KafkaJSError`로 거절했다. `candidatesInWindow`는 모든 오류와 시간 끝을 `[]`로 바꿔, B-T19 ④의 '후보 0건'은 토픽을 읽지도 않고 통과하고 있었다. | 소비자는 `auto.offset.reset: earliest`로 처음부터 읽는다. '없음' 확인은 세 신호 묶음의 커밋을 기다린 뒤 후보 토픽을 지금 끝(높은 물표)까지 다 읽고 그 회차 후보를 단언한다(`candidatesToEnd`). 시간 창으로 '안 왔다'를 단정하지 않고, 소비자 오류는 그대로 던진다. |

- **실행**: `pnpm exec turbo run build --filter=@peaket/trust-reassess^...` 뒤 `pnpm --filter @peaket/trust-reassess test:integration test-int/reassess.int.test.ts` → 고치기 전 `beforeAll` 실패·4개 건너뜀, 고친 뒤 **4/4 통과**(`beforeAll`의 grant 단언 포함), 남은 컨테이너 0. `pnpm --filter @peaket/trust-reassess test` **17/17 통과**.
- **남는 관찰(이 묶음 밖, 감독·소유자 판단)**: 정본 `docs/features/analytics.md` §11 표와 `docs/security/asvs/analytics.md` v5.0.0-13.2.2는 `trust_raw_writer`를 '`trust.behavior_raw` 쓰기만'으로 적는데, `data/clickhouse/analytics/0001_users.sql`(OPS-210, ADR-0399 결정 1 '`trust` INSERT')은 `GRANT INSERT ON trust.*`를 준다. ADR-0406 뒤 같은 `trust` DB에 `bot_sample_verdict`·`bot_sample_queue`·`bot_sample_review`가 생겨, 지금은 이 사용자가 표본 검토 원장에도 INSERT할 수 있다. `0002`가 표 단위로 좁힌 효과는 데이터베이스 단위 grant가 남는 한 운영에서 나타나지 않는다. 이 묶음의 시험은 `0002`만의 권한으로 작업자가 돈다는 것까지 확인했다.

### 합치기 게이트 지적 시험 재리뷰(2026-12-07)

**판정: MQ-01 ①~④ 닫힘, 새 지적 0건 — 시험 다시 고정.** 리뷰 담당 `claude-mq-trust-test-review`가 시험 커밋 `4de1a83be`(가지 `fix/mq-trust`)를 정본(`docs/features/analytics.md` §11, `docs/security/asvs/analytics.md` v5.0.0-13.2.2, `docs/features/bot-defense.md` B-T13·B-T19 ④·ST-T13, `docs/streaming.md` §2.6)과 시험 지침(`peaket-test-antipatterns`)에 대조하고, Docker로 직접 돌렸다. 이 커밋은 계획과 `test-int/reassess.int.test.ts`만 바꿨고 `src`·SQL은 그대로다.

| 번호 | 판정 | 근거 |
| --- | --- | --- |
| MQ-01 ① | 닫힘 | 진단을 따로 띄운 ClickHouse `24.12.6.70` 컨테이너에서 다시 확인했다. `GRANT INSERT ON trust.*` 뒤 표를 만들고 `GRANT INSERT ON trust.behavior_raw`를 더해도 `system.grants`는 `(INSERT, trust, NULL)` 한 줄이고, 데이터베이스 단위를 걷으면 0줄, 그 위에 표 단위만 주면 `(INSERT, trust, behavior_raw)` 한 줄이다. 옛 단언 `table = 'behavior_raw'`는 SQL이 맞아도 늘 거짓이었다. 새 시험은 배포 차례 권한을 '행이 하나 이상이고 모두 trust 안 `behavior_raw`를 덮는 INSERT'로 보고, 걷은 뒤 빈 목록, `0002`만 다시 적용한 뒤 정확히 한 줄(`toEqual`)을 본다. 옛 단언(`some`)보다 좁아졌고, 뒤 시험 넷과 `F-04-21 ⑩`(INSERT 됨·SELECT 거절)은 `0002`만 있는 최소 권한으로 돈다. 약화가 아니다. 다만 배포 차례 단언이 데이터베이스 단위 grant(`table = NULL`)를 받아들이는 것은 아래 '남는 관찰'을 시험이 숨기지 않고 그대로 적은 것이다. |
| MQ-01 ② | 닫힘 | `createHotRedis`는 약속을 돌려주므로 `await`이 맞다(TA-V05 떠 있는 약속). `afterAll`은 닫기 실패와 상관없이 `finally`에서 컨테이너를 지운다(TA-V07). 실행 뒤 이 시험이 띄운 컨테이너는 남지 않았다. |
| MQ-01 ③ | 닫힘 | 정본 `docs/streaming.md` §2.6은 `trust-reassess` 시작 위치를 '가장 늦은 곳(LATEST)'으로 정하고 구현 기본값 `TRUST_REASSESS_START_AT`도 `latest`다. 그래서 '구독함'과 '끝 위치를 정함' 사이에 보낸 신호를 건너뛰는 것은 운영에서도 같은 동작이고, 시험이 맞출 일이다. `ready(env)`는 진짜 작업자에게 진짜 행동 신호(따로 둔 회차, pid 1명이라 R1 문턱 5·R2 문턱 20 아래)를 보내 원시 표 도착과 그룹 커밋을 조건으로 기다린다. 업무 로직을 가짜로 바꾸거나 운영에 없는 길을 쓰지 않는다. 1초마다 다시 보내는 것은 고정 대기가 아니라 조건 대기 안의 재전송이고, 준비 회차는 시험 회차와 달라 시험 값에 섞이지 않는다. ST-T13 원시 기대값 6 → 5는 같은 회차 워밍업을 다른 회차로 옮긴 결과라 약화가 아니다(발행 실패 → 재시작 → 같은 `eventKey` 다시 냄 단언은 그대로). |
| MQ-01 ④ | 닫힘 | 옛 `candidatesInWindow`는 `catch { return [] }`로 소비자 거절까지 '0건'으로 바꿔 거짓 통과였다(TA-C03·C05). 새 `candidatesToEnd`는 세 신호가 든 입력 토픽 끝까지 작업자 그룹이 커밋한 것을 본 뒤 후보 토픽 높은 물표(끝 오프셋 + 1)까지 읽는다. 정본 `docs/streaming.md` §2.6 '발행 확인을 받은 뒤에 입력 오프셋을 커밋한다'와 구현(`worker.ts`의 원시 INSERT → 후보 발행 → 커밋 차례)에 따라 커밋 뒤에는 그 묶음의 후보가 이미 토픽에 있으므로 '0건'이 확정이다. 시간 끝과 소비자 오류는 그대로 던진다. |

- **실행**(작업 폴더 `D:/ticketpass-fix-trust`, `4de1a83be`): `pnpm exec turbo run build --filter=@peaket/trust-reassess^...`(2/2) 뒤 `pnpm --filter @peaket/trust-reassess test:integration test-int/reassess.int.test.ts` → **4/4 통과**(43.5초, `beforeAll`의 grant 단언 셋 포함). `pnpm --filter @peaket/trust-reassess test` → **17/17 통과**. 실행 뒤 이 시험의 Kafka·Valkey·ClickHouse 컨테이너는 남지 않았다(다른 세션의 `lane4-demo` 노드는 건드리지 않음). grant 확인용 ClickHouse 컨테이너도 `docker rm -f -v`로 지웠다.
- **안티패턴 점검**: 고정 대기 없음(`until` 조건 대기, 100ms 간격), 업무 로직 가짜 없음(가짜는 ST-T13의 발행기 하나로, 외부 경계를 실패시키는 용도이며 1차 리뷰 때부터 있던 것), 삼킨 오류 없음(`until`의 `catch(() => false)`는 조건 확인을 다시 돌리는 것이고 시간 끝에 던진다), 0개 실행 없음.
- **참고(지적 아님)**: B-T19 ④의 '후보 0건'은 이 통합 시험에서 SEAT·PAYMENT·LOBBY 각 1명이라, 거르기가 깨져도 R1 문턱(5)에 못 미쳐 0건이다. 거르기 자체는 같은 `acceptedSignalOf`가 원시 행과 후보 둘 다 앞에서 막고, 원시 행을 `[{ p-lobby, LOBBY }]`로 정확히 단언하므로 통합에서 드러나며, 후보 쪽 미도달은 단위 시험(`behavior-worker.test.ts`, RV-02)이 `window.offers`로 본다. 이 커밋이 만든 약점이 아니라 고정 대상에서 빼지 않는다.
- **남는 관찰 의견**: 위 '남는 관찰'은 실제 정본 위반이다. 같은 컨테이너에서 배포 차례(데이터베이스 단위 + 표 단위) 그대로 `trust_raw_writer`가 `trust.bot_sample_review`에 INSERT할 수 있음을 확인했다. 이 묶음(F-04-21-trust) 몫이 아니라 `analytics/0001_users.sql`(OPS-210)과 같은 DB에 표를 더한 표본 원장 묶음(BOT-080, ADR-0406) 쪽의 고침이다. 자세한 의견은 감독 보고에 적는다.
- **시험 다시 고정**: 고정. 구현 담당은 이 시험을 고치지 못한다(`docs/architecture.md` §8.6 3).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-f0421-trust-plan | deepseek-v4.1-flash | 2026-12-06T01:10+09:00 | 2026-12-06T02:20+09:00 |
| test | opencode-f0421-trust-test | deepseek-v4.1-flash | 2026-12-06T01:55+09:00 | 2026-12-06T03:55+09:00 |
| review | opencode-f0421-trust-review | deepseek-v4.1-flash | 2026-12-06T02:31+09:00 | 2026-12-06T02:50+09:00 |
| review | opencode-f0421-trust-review | deepseek-v4.1-flash | 2026-12-06T03:08+09:00 | 2026-12-06T03:40+09:00 |
| review | opencode-f0421-trust-review | deepseek-v4.1-flash | 2026-12-06T03:18+09:00 | 2026-12-06T03:35+09:00 |
| review | opencode-f0421-trust-review | deepseek-v4.1-flash | 2026-12-06T03:57+09:00 | 2026-12-06T04:10+09:00 |
| impl | opencode-f0421-trust-impl | deepseek-v4.1-flash | 2026-12-06T13:00+09:00 | 2026-12-07T18:00+09:00 |
| review-fix | claude-mq-trust-test | claude-opus-5-5 | 2026-12-07T09:25+09:00 | 2026-12-07T09:55+09:00 |
| review | claude-mq-trust-test-review | claude-opus-5-5 | 2026-12-07T09:58+09:00 | 2026-12-07T10:10+09:00 |

- B등급이라 구현 리뷰 줄은 없다. `review`는 시험 리뷰다. 구현 담당은 고정된 시험을 고치지 못하고, 시험이 정본과 어긋나 보이면 `시험 이의`로 멈춘다(`docs/architecture.md` §8.6 3).
- 시각은 계획 시점의 예정이고, 실제 작업 시각과 분 단위에서 다를 수 있다. 기록 담당은 실제 시각으로 표를 고친다.
