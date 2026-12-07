# F-04-21-consume 계획 — trust-svc 후보 소비·queue-svc 대기 격리

- **무엇**: F-04-21(OPS-250)의 trust-reassess 생산자(PR #99) 뒤에 붙는 **소비 쪽**이다. trust-svc가 `telemetry.trust-candidates`를 읽어 재평가 모드(끔·그림자·적용, 기본 그림자)를 따르고, 그림자면 `TrustVerdict`(source `REASSESS`, action `NONE`, `shadow` true)만 내며, 적용이면 queue-svc `IsolateWaiting`을 부른다. queue-svc는 그 요청으로 대기 중인 사람을 `VERIFYING`으로 격리하고 10분 칸 상한을 지킨다(`docs/streaming.md` §5.5, `docs/features/bot-defense.md` §8(280~291행), `docs/api/proto/peaket/queue/v1/queue.proto` 13~55행).
- **등급·차례**: B등급이다. 시험을 구현 전에 쓰고, 기준 트리에서 새 동작의 시험이 단언으로 실패하는 것을 본 뒤 구현한다(ADR-0372). B등급은 구현 뒤 코드 리뷰를 하지 않고 시험 리뷰만 한 바퀴 한다(`docs/architecture.md` §8.6 3·5). 이 계획 커밋에는 `Batch-Grade`를 달지 않는다.
- **바탕**: `origin/develop` `34f83b34c`, 가지 `feature/lane1-F-04-21-consume`, 워크트리 `D:\ticketpass-opencode-F-04-21-consume`. 이 계획 커밋은 계획 파일과 정본 문서(§5)를 함께 바꾼다. 코드·시험·계약 생성물은 바꾸지 않는다.
- **의존**: 후보 계약(`docs/api/asyncapi.yaml` `TrustCandidate` 646~658행)과 Avro 생성물은 이미 `develop`에 있다. 생산자 코드 `services/trust-reassess`는 PR #99(`origin/feature/lane2-F-04-21-trust`)에 있고 이 가지에는 없다. 이 슬라이스는 그 코드를 고치지 않는다. 계약이 정본이고, 생산자가 합쳐지기 전에도 소비자 단위 시험은 합성 후보로 돌 수 있다.
- **참고 계획**: lane2 워크트리의 F-04-21 계획(이 가지에는 아직 없다) §1.3 4~6·§3·§5·§6을 이 슬라이스로 좁힌다. 그 문서와 이 문서가 다르면 정본이 이긴다.
- **정본**: `docs/streaming.md` §1(14행)·§2.3(55행)·§2.6(118~137행)·§5.5·§5.6·§5.8·§9·§10(ST-T5·ST-T6·ST-T13); `docs/features/bot-defense.md` §8(280~291행)·§13 B-T12(519행); `docs/features/queue-admission.md` §7(569~575행); `docs/api/asyncapi.yaml` `trust-verdicts`(134~139행)·`trust-candidates`(147~152행)·`TrustVerdict`(599~619행)·`TrustCandidate`(646~658행)·`consumeTrustCandidate`(243행); `docs/api/proto/peaket/queue/v1/queue.proto` 13~55행; `docs/data.md` `q:dup`(3409행)·`removed`(3413행)·`serving`(3422행)·`verify`(3441행); `docs/security/asvs/bot-defense.md` 2.4.1(38행)·16.3.3(80행)·16.3.4(81행). 값은 이 파일에 옮겨 적지 않고 위치만 가리킨다.
- **판정**: 이 행의 장부 범위는 `-`다(`node tools/ci/ledger.mjs --batch F-04-21`). 장부 `--require`로 닫는 기능이 아니고, 행의 완료 정의가 가리키는 정본과 `B-T12`·`ST-T5`·`ST-T6`·`ST-T13`을 시험 이름과 결과로 대조한다. 이 문서는 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.

## 0. 이번 슬라이스

### 0.1 하는 일

1. **trust-svc 후보 소비자**: `telemetry.trust-candidates`를 전용 그룹으로 읽고, `TrustCandidate` 계약을 검증한 뒤 모드별로 처리한다. 처리한 `eventKey`는 10분 기억해 같은 후보를 두 번 처리하지 않는다.
2. **모드**: `PLATFORM:BOT_LEVEL:` 설정의 `reassessMode`(OFF·SHADOW·ENFORCE)를 읽는다. 값이 없거나 틀리면 SHADOW다(`docs/streaming.md` 420행, `docs/api/asyncapi.yaml` 409행).
3. **그림자 판정**: SHADOW면 `TrustVerdict`(source `REASSESS`, category `CHALLENGED`, action `NONE`, `shadow` true, `pid` 포함)만 낸다.
4. **적용 격리**: ENFORCE면 queue-svc `IsolateWaiting`을 부른다. 격리되면 action `CHALLENGE`·`shadow` false, 그 밖의 결과(대기 중 아님·이미 격리됨·상한 도달)는 action `NONE`·`shadow` true로 남긴다.
5. **queue-svc 처리기**: `QueueService.IsolateWaiting`을 `start.ts`에 등록한다. `q:dup:{pid}:E`로 대기표(로비는 참가 토큰)를 찾고, 회차 슬롯 Lua 하나에서 10분 칸 격리 수·지금 대기 인원·상한을 보고 `removed` 비트와 `verify`를 쓴다.
6. **상한**: 10분 칸 격리 수가 `floor(지금 대기 인원 × 0.5%)`에 닿으면 격리하지 않고 `ISOLATE_RESULT_CAP_REACHED`로 답한다. 격리된 사람은 아직 추가 검증을 기다리는 대기 인원으로 센다(§2 #3).
7. **멱등**: 후보 `eventKey`와 `verify` 칸으로 두 번 격리하지 않는다. 같은 `eventKey`의 재전송은 `ISOLATE_RESULT_ALREADY_ISOLATED`다.
8. **계측·로그**: 소비자·격리 결과를 지표와 PII 없는 정규 로그로 남긴다. 새 경보 규칙은 만들지 않는다(§0.2·§5).

### 0.2 하지 않는 일(명시)

| 하지 않는 일 | 왜·어디로 |
| --- | --- |
| MSK IAM 토픽·그룹 권한, `deploy/data/peaket-data.yaml`, `deploy/data/generated/msk-iam.yaml`, Pod Identity, Argo CD | 배포 단계. trust-svc 역할에 `telemetry.trust-candidates` 읽기와 그룹 권한을 더하는 일은 이 슬라이스 뒤 배포 몫이다. 이 계획 커밋은 배포 데이터를 고치지 않는다. |
| 실제 Kafka 3.9.2·MSK에서 30k/s·100만 봇 측정, T4 | 측정 창. 이 슬라이스는 단위 시험과 (쓰기만 하는) Docker 통합 시험까지다. |
| `trust.behavior_raw`·ClickHouse 원시 표 읽기 | 소비자는 후보 토픽과 queue-svc gRPC만 쓴다. 원시 표는 생산자·분석 갈래 몫이다. |
| `services/trust-reassess` 생산자 변경 | PR #99의 몫. 소비자는 계약만 따른다. |
| `docs/api/openapi.yaml`·`docs/api/asyncapi.yaml`·`queue.proto`·`packages/contracts`·`packages/api-client` 생성물 변경 | 계약은 이미 있다. `IsolateWaiting`·`TrustCandidate`·`TrustVerdict`를 그대로 쓴다. `gen`을 돌리지 않는다. |
| trust-svc 배포 값·`deploy/workloads/trust-svc`·queue URL 주입 | 배포 단계. 코드는 환경 값 이름만 정한다(§2 #9). |
| 경보 규칙·대시보드·promtool | 새 규칙은 필요 없다. 상한 도달은 지표와 보안 로그로 드러내고, 규칙 연결은 운영 담당 몫이다. promtool도 이 슬라이스에서 돌리지 않는다. |
| 화면(SCR-067·SCR-009 등) | 화면은 별도 묶음이다. |

- **안전성**: 이 계획 커밋은 코드·시험·계약·배포 데이터를 바꾸지 않는다. 생산자 PR #99가 합쳐지기 전에도 소비자 단위 시험과 queue-svc 처리기 시험은 합성 입력으로 돌 수 있다. 다만 실제 격리 효력은 생산자 배포·MSK 권한·queue URL 주입 뒤에 생긴다. 그전에는 소비자가 후보를 받지 않거나(토픽 없음) 받아도 그림자 판정만 낸다.

## 1. 기준 트리 상태

| 영역 | 기준 트리 | 근거 |
| --- | --- | --- |
| 후보 계약 | `TrustCandidate`가 asyncapi·Zod·Avro에 있다. 키는 `pid`, 필수 칸은 `eventId`·`pid`·`pattern`·`evidenceCount`·`windowStart`·`detectedAt`·`eventKey`다 | `docs/api/asyncapi.yaml:646~658`, `packages/contracts/src/gen/asyncapi/model/trustCandidate.zod.ts`, `packages/contracts/src/gen/avro/peaket-telemetry-TrustCandidate.ts` |
| 판정 계약 | `TrustVerdict`의 source `REASSESS`·category `CHALLENGED`·action `NONE`·`shadow` true가 이미 허용된다. `pid`는 source `REASSESS`일 때 싣는다 | `docs/api/asyncapi.yaml:599~619`, `packages/contracts/src/gen/avro/peaket-telemetry-TrustVerdict.ts` |
| 생산자 | `services/trust-reassess`는 이 가지에 없다. PR #99 가지에 있다 | `git log origin/feature/lane2-F-04-21-trust` |
| trust-svc 소비자 | control.settings 방송형 소비만 있고 후보 토픽 소비자는 없다. 소비자 그룹 이름도 정본에 없다 | `services/trust-svc/src/main.ts:173~185`, `docs/api/asyncapi.yaml:243` |
| 큐 격리 RPC | `queue.proto`에 `QueueService.IsolateWaiting`이 있으나 queue-svc `start.ts`가 `QueueService`를 등록하지 않는다 | `docs/api/proto/peaket/queue/v1/queue.proto:13~55`, `services/queue-svc/src/start.ts:234~270` |
| 큐 격리 저장 | `q:{event:E}:verify`에 `VERIFYING`을 쓰는 `markVerifying` 내부 메서드만 있다. 재평가 상한 카운터·`eventKey` 표시 키는 없다 | `services/queue-svc/src/modules/entry/domain/ports.ts:354~355`, `services/queue-svc/src/modules/entry/adapters/entry-lua.ts:680~686`, `docs/data.md:3441` |
| 대기 인원 | `RedisQueueWaitingReader`가 `seq − serving − skipped`를 읽기만 한다. 상한 계산에 쓰는 Lua는 없다 | `services/queue-svc/src/modules/entry/adapters/redis-preview-waiting.ts:12~30` |
| 메시 허용 목록 | queue-svc `QueueService/*`의 부르는 쪽에 trust-svc가 이미 있다 | `deploy/platform/mesh/port-allow.yaml:259`, `deploy/platform/mesh/policies.yaml:1130~1137` |

## 2. 정본 빈칸과 이번 결정

| # | 정할 것 | 정본 근거 | 이번 계획 | 막는 것 |
| --- | --- | --- | --- | --- |
| 1 | 후보 소비자 그룹·시작 위치 | `docs/streaming.md` §2.6(118~137행)은 작업자 그룹만 정했다. 서비스 소비자는 `peaket.queue-svc.<환경>` 같은 이름을 쓴다 | 정본 §2.6에 trust-svc 행을 더했다: `peaket.trust-svc.reassess.<환경>`, 커밋이 없을 때 `LATEST`, 클라이언트 ID `trust-svc-reassess-<환경>-<파드>`. 후보는 10분 창이라 지난 7일을 다시 읽지 않는다 | 통합 시험·배포 권한 |
| 2 | 처리한 `eventKey` 기억 | `docs/streaming.md` 423행은 10분 기억을 정하고, `docs/data.md` §3에 키를 적었다 | 세션·캐시 Redis `tr:rc:{eventKey}`에 `SET … PX 600000`. 먼저 `has`로 보고, 효과를 낸 뒤 `mark`한다(§3.4). 클레임 선점은 쓰지 않는다 | ST-T5·ST-T13, 장애 재시도 |
| 3 | 상한의 분모와 격리 수 | `docs/features/bot-defense.md` 289행·B-T12(519행): 10분 칸, 지금 대기 인원(발급 − serving − 빠진 번호), 1만 명에 후보 80이면 50명까지 | 정본 §8·§13 B-T12에 적었다. `waiting = max(0, issued − serving − removedInRange + reassessVerifyingInRange)`. `reassessVerifyingInRange`는 이 기능이 격리해 아직 `VERIFYING`인 번호다. 격리된 사람도 추가 검증을 기다리는 대기 인원이므로 분모에서 빼지 않는다. `cap = floor(waiting × 5 / 1000)`, `count = 최근 10분 재평가 격리 수`, `count >= cap`이면 `CAP_REACHED` | B-T12 50명 경계 |
| 4 | 상한·멱등 키 | `docs/data.md` §3에 상한 카운터 키가 없었다. 계획 §3 #8이 구현 전에 정하라고 했다 | 정본 §3에 두 키를 더했다: `q:{event:E}:reassess`(ZSET, 멤버 `eventKey`, 점수 = Redis TIME ms)와 `q:{event:E}:reassess_meta`(Hash, 필드 `eventKey`, 값 `seq:fieldHash`). 둘 다 20분 수명. `removed` 비트는 기존 키를 쓴다 | B-T12, `ALREADY_ISOLATED` |
| 5 | 이미 격리된 경계 | `queue.proto` 45~47행은 "이미 격리됨"만 정한다 | 같은 `eventKey`가 표시에 있거나, 그 대기표의 `verify` 칸이 어떤 값이든 있으면 `ALREADY_ISOLATED`. `VERIFYING`·`PASSED`·`BLOCKED`·`ORPHAN`을 덮지 않고 상한 수도 올리지 않는다 | 경계 시험, 재격리 사고 |
| 6 | 대기 중 아님 | `queue.proto` 45행, `docs/features/bot-defense.md` 287행 | `q:adm`이 있거나, `q:dup`이 없거나 `PENDING`·`LEFT`·`LEAVING`이거나, 옛 번호 기록에 대기표 해시가 없으면 `NOT_WAITING`. 이미 입장했거나 대기가 끝난 사람이다 | ST-T6, 오탐 |
| 7 | 적용 모드의 판정 모양 | `docs/streaming.md` 421~422행은 그림자 모양만 말한다. `TrustVerdict` 계약은 action `CHALLENGE`를 허용한다 | 격리 성공은 category `CHALLENGED`, action `CHALLENGE`, `shadow` false. 대기 중 아님·이미 격리·상한 도달은 category `CHALLENGED`, action `NONE`, `shadow` true | 분석 적재, 시험 단언 |
| 8 | 소비자 지표 이름 | `docs/streaming.md` §9는 `trust_reassess_candidates_total{pattern}`·`trust_reassess_isolations_total{mode}`를 불렀다. 생산자 PR #99도 같은 `candidates_total`을 낸다 | 정본 §9·`docs/observability.md` §5/§8에 소비자 `trust_reassess_candidates_consumed_total{pattern, mode, result}`·`trust_reassess_isolations_total{mode, result}`와 queue `queue_reassess_isolations_total{result}`를 적었다. 생산자의 `candidates_total`과 이름이 겹치지 않는다 | 지표 이중 계산 |
| 9 | queue-svc 주소 | 새 환경 값이다. trust-svc는 queue-svc를 부른 적이 없다 | `PEAKET_QUEUE_GRPC_URL`(host:port). Kafka가 켜진 운영에서 없으면 시작 실패, local·ci·demo는 소비자를 끄고 경고한다. 호출 데드라인 1초 [가정] | 시작 조립, 통합 시험 |
| 10 | 로비·묶음 참가자의 상한 | `queue.proto` 16행은 로비 참가자는 참가 토큰으로 찾는다고만 정한다 | 번호가 아직 없으면 `seq=0`으로 `verify`만 쓴다. 번호 발급 전에는 `issued=0`이라 `cap=0`이므로 `CAP_REACHED`다. 번호가 발급된 뒤에는 발급 수에 들어가 상한 분모에 반영된다(격리로 빠진 번호는 `removed`에서 빠진다) | 로비 격리 경계 |

- 위 1~10은 시험을 막는 빈칸이다. 이 계획 커밋에서 `docs/data.md` §3(키 2개·`tr:rc:`), `docs/streaming.md` §2.6(그룹 행)·§5.5(소비자·`tr:rc:`)·§9(지표 이름), `docs/observability.md` §5·§8(지표·허용 라벨), `docs/features/bot-defense.md` §8·§13 B-T12(분모·상한)에 적었다. 구현은 정본 값을 따른다.

## 3. trust-svc 후보 소비자

### 3.1 모듈 경계

- 새 코드는 `services/trust-svc/src/modules/scoring/` 안에 둔다. 기존 `ApplyLabel`·`ScoreRisk`와 같은 bounded context이고, `main.ts`는 `./modules/scoring/index.js`로만 가져온다.
- 도메인은 후보 검증·모드·사유 매핑·중복 규칙만 두고, Redis·gRPC·Kafka·Avro는 어댑터가 맡는다.
- Kafka 소비 실행기는 `packages/platform`의 `runBatchWorker`를 쓴다(`packages/platform/src/stream-worker.ts:469~917`). 묶음 쓰기가 성공한 뒤에만 오프셋을 커밋하고, 실패하면 같은 묶음을 다시 쓴다. 후보 소비자는 서비스 소비자지만 "처리 성공 뒤 커밋" 규칙은 스트림 작업자와 같다.
- 후보 토픽은 키가 `pid`다. `runBatchWorker`는 파티션 단위로 묶음을 만들고, 한 묶음 안의 후보를 순서대로 처리한다. 같은 `eventKey`가 다시 오면 중복 표시가 막는다.

### 3.2 포트

```ts
// services/trust-svc/src/modules/scoring/domain/reassess-ports.ts
export const REASSESS_WINDOW_MS = 600_000;

export type ReassessPattern = 'DEVICE_SHARE' | 'BEHAVIOR_REPLAY';
export type ReassessMode = 'OFF' | 'SHADOW' | 'ENFORCE';

export interface TrustCandidate {
  readonly eventId: string;
  readonly pid: string;
  readonly pattern: ReassessPattern;
  readonly evidenceCount: number;
  readonly windowStartMs: number;
  readonly detectedAtMs: number;
  readonly eventKey: string;
}

export type IsolateResult = 'ISOLATED' | 'NOT_WAITING' | 'ALREADY_ISOLATED' | 'CAP_REACHED';

/** 재평가 모드의 원천. 값이 없거나 틀리면 SHADOW다 */
export interface ReassessModeSource {
  mode(): ReassessMode;
}

/** 처리한 후보 eventKey를 10분 기억한다. 효과를 낸 뒤에 mark한다 */
export interface CandidateDedupe {
  has(eventKey: string): Promise<boolean>;
  mark(eventKey: string): Promise<void>;
}

/** queue-svc IsolateWaiting. 실패는 던진다(묶음을 다시 쓴다) */
export interface WaitingIsolation {
  isolate(i: { eventId: string; pid: string; eventKey: string; pattern: ReassessPattern }): Promise<IsolateResult>;
}

export interface ReassessVerdict {
  readonly eventId: string;
  readonly pid: string;
  readonly category: 'CHALLENGED';
  readonly action: 'CHALLENGE' | 'NONE';
  readonly shadow: boolean;
  readonly occurredAtMs: number;
  /** 후보와 같은 값. 다시 처리해도 같은 판정 기록 키다 */
  readonly eventKey: string;
}

export interface ReassessVerdictSink {
  /** 텔레메트리 버퍼에 넣는다. 인코더 실패는 기존 규칙대로 버리고 센다 */
  record(v: ReassessVerdict): void;
}

export interface ReassessSignals {
  candidate(pattern: ReassessPattern, mode: ReassessMode, result: 'shadow' | 'duplicate' | 'off' | 'isolated' | 'not_waiting' | 'already_isolated' | 'cap_reached'): void;
  isolation(mode: ReassessMode, result: IsolateResult): void;
}
```

- 사유 범주는 trust-svc가 만들지 않는다. queue-svc가 `pattern`에서 정한다(§4.1). trust-svc는 `pattern`만 넘긴다.
- `TrustVerdict`의 `source`는 어댑터가 `REASSESS`로 고정하고, `refMissing`은 false, `journeyId`·`deviceRef`·`queueEntryId`는 싣지 않는다(`docs/features/bot-defense.md` 288행, `docs/api/asyncapi.yaml` 607~609행).

### 3.3 소비 실행기

```ts
// services/trust-svc/src/modules/scoring/consumer/reassess-consumer.ts
export const TRUST_CANDIDATES_TOPIC = 'telemetry.trust-candidates';
export const TRUST_CANDIDATE_RECORD = 'peaket.telemetry.TrustCandidate';
export const trustCandidateGroupId = (env: string): string => `peaket.trust-svc.reassess.${env}`;
export const TRUST_CANDIDATE_BATCH = { maxRecords: 1_000, maxWaitMs: 1_000 } as const;

export interface TrustCandidateConsumerOptions {
  env: string;
  pod: string;
  brokers: string[];
  auth?: KafkaAuth;
  schemas: SchemaSource;
  readerSchemas: readonly unknown[];
  handler: Pick<ConsumeTrustCandidate, 'run'>;
  registry: Registry;
  logger: { warn(o: object, msg?: string): void };
  maxRecords?: number;
  maxWaitMs?: number;
}
export function startTrustCandidateConsumer(o: TrustCandidateConsumerOptions): BatchWorkerRun;
```

- `worker` 라벨은 `trust-svc-reassess`, `client.id`는 `trust-svc-reassess-<환경>-<파드>`, 그룹은 `trustCandidateGroupId(환경)`이다.
- `topics: [TRUST_CANDIDATES_TOPIC]`, `startAt: 'latest'`, `maxRecords: 1_000`, `maxWaitMs: 1_000` [가정].
- `decode`는 공용 `createAvroReader`로 쓴 쪽 스키마 ID를 읽고, 레코드 이름이 `TrustCandidate`(짧은 이름) 또는 `peaket.telemetry.TrustCandidate`일 때만 받는다. 그 밖의 레코드·계약 위반은 `{kind:'rejected', reason:'DESERIALIZE'}`로 돌려 커밋한다(독 사건이 파티션을 영원히 막지 않게).
- `sink.table`은 `telemetry.trust-candidates`다. `write(batch)`는 `batch.records`를 순서대로 `ConsumeTrustCandidate.run`에 넘기고, 하나라도 던지면 묶음 전체를 다시 쓴다.
- 계약 검증은 `@peaket/contracts/asyncapi`의 `TrustCandidate` Zod 스키마로 한다. Avro `timestamp-millis`가 `Date`로 풀리므로 `windowStart`·`detectedAt`을 ISO 글로 바꾼 뒤 parse하고, 도메인에는 ms 수로 넣는다. `eventId`·`pid` 빈 값, `evidenceCount <= 0`, UUID가 아닌 `eventKey`는 거절이다.
- `PEAKET_SCHEMA_REGISTRY_URL`이 있으면 `schemaRegistrySource`, 없으면 `PEAKET_ENV`가 local·ci일 때만 `@peaket/contracts/avro`의 고정 스키마 ID 표로 읽는다(analytics-ingest와 같은 규칙, `docs/streaming.md` §2.6). 그 밖의 환경에서 주소가 없으면 시작에 실패한다(소비자를 켜지 못한다).

### 3.4 모드·중복·효과

`ConsumeTrustCandidate`는 후보 하나마다 아래 차례를 지킨다.

1. **모드 읽기**: `mode()`가 OFF면 지표(`candidate(pattern,'OFF','off')`)만 올리고 끝낸다. 중복 표시를 쓰지 않는다. OFF 동안 소비한 후보는 다시 오지 않는다(10분 창). 이 한계는 §7 열린 질문 3에 적는다.
2. **중복 확인**: `dedupe.has(eventKey)`가 참이면 `duplicate`만 올리고 끝낸다. 판정·RPC를 하지 않는다.
3. **SHADOW**: `verdicts.record({eventId, pid, category:'CHALLENGED', action:'NONE', shadow:true, occurredAtMs: clock.now(), eventKey})`. 그 뒤 `dedupe.mark(eventKey)`. 지표 `candidate(...,'shadow')`.
4. **ENFORCE**: `isolation.isolate({eventId, pid, eventKey, pattern})`.
   - `ISOLATED`: `verdicts.record({... action:'CHALLENGE', shadow:false ...})`.
   - `NOT_WAITING`·`ALREADY_ISOLATED`·`CAP_REACHED`: `verdicts.record({... action:'NONE', shadow:true ...})`.
   - 그 뒤 `dedupe.mark(eventKey)`. 지표 `isolation(mode, result)`와 `candidate(...,result)`.
5. **실패**: dedupe·RPC·판정 기록이 던지면 `run`도 던진다. `mark` 전이므로 묶음이 다시 오면 같은 후보를 다시 처리한다. queue-svc는 `eventKey`로 멱등이고, 판정 기록은 같은 `eventKey`라 분석 쪽에서도 중복을 지울 수 있다. `mark` 뒤에 실패하면 다음 묶음에서 `duplicate`로 끝난다.

- **왜 클레임 선점이 아니라 `has`→효과→`mark`인가**: 선점을 먼저 하면 효과 전에 죽었을 때 그 후보를 10분 동안 잃는다. 효과를 먼저 내면 재처리가 격리·판정을 한 번 더 시도하지만 둘 다 멱등이다. `docs/streaming.md` §5.8의 "같은 후보를 한 번만 처리"는 효과의 중복을 막는 뜻으로 읽고, at-least-once를 지킨다.
- **모드 변경**: 후보마다 `mode()`를 읽는다. 설정 판이 바뀌면 다음 후보부터 새 모드다. 요청 도중 바뀌는 것은 없다.

### 3.5 실패·재시도·오프셋

- **처리 실패**(Redis dedupe, queue gRPC, 판정 기록): `sink.write`가 던지고 `runBatchWorker`는 같은 묶음을 0.2초부터 30초까지 늘려 쉬며 다시 쓴다. 그동안 그 파티션을 멈추고 **오프셋을 커밋하지 않는다**. `stream_insert_retries_total{worker="trust-svc-reassess"}`·`stream_paused_partitions`·`stream_consumer_lag_records`로 보인다.
- **읽기 실패**(스키마 레지스트리 일시 장애): `SchemaUnavailableError`가 `decode`에서 나고 `runBatchWorker`가 같은 파티션을 멈춰 다시 읽는다. 커밋하지 않는다.
- **계약 위반**(깨진 Avro·모르는 스키마 ID·필수 칸 없음·Zod 실패): `stream_rejected_total{worker="trust-svc-reassess", topic, reason}`로 세고 그 레코드만 지나간다. 독 사건이 파티션을 영원히 막지 않게 하는 기존 스트림 작업자 규칙이다(`docs/streaming.md` §2.6).
- **알 수 없는 gRPC 결과**: `WaitingIsolation`이 던지고 묶음을 다시 쓴다. 모르는 열거 값을 조용히 `NOT_WAITING`으로 바꾸지 않는다. 영구 계약 불일치는 배포로 고친다(§7 열린 질문 8).
- **재조정**: `runBatchWorker`는 처리 중 묶음을 한도 안에서 마치고 커밋한다. 못 마치면 커밋하지 않고 새 주인이 다시 받는다. 중복은 dedupe·`eventKey`가 막는다.
- **시작·종료**: 소비자는 `service.listen()`과 업무 gRPC 포트를 연 뒤 시작한다. `started`가 거부하면 오류 한 줄을 남기고 서비스를 닫은 뒤 종료 코드 1로 나간다(쿠버네티스가 다시 띄운다). `SIGTERM`에서는 `consumer.stop()`을 먼저 불러 받기를 멈추고 처리 중 묶음을 마친 뒤 gRPC·서비스를 닫는다.

### 3.6 지표·로그·PII

- 소비자:
  - `trust_reassess_candidates_consumed_total{pattern, mode, result}` — result는 `shadow`·`duplicate`·`off`·`isolated`·`not_waiting`·`already_isolated`·`cap_reached`.
  - `trust_reassess_isolations_total{mode, result}` — ENFORCE에서 `IsolateWaiting`을 부른 결과. SHADOW에서는 0이다.
- queue-svc:
  - `queue_reassess_isolations_total{result}` — `isolated`·`already_isolated`·`not_waiting`·`cap_reached`.
- 공용 `runBatchWorker` 지표(소비 밀림·삽입·재시도·거절·멈춘 파티션)를 그대로 쓴다(`docs/streaming.md` §2.7).
- 지표 라벨 값은 소문자 snake_case(`shadow`·`isolated`·`not_waiting` 등)로 바꾸고, `pattern`은 계약 값(`DEVICE_SHARE`·`BEHAVIOR_REPLAY`), `mode`는 `OFF`·`SHADOW`·`ENFORCE`를 그대로 쓴다.
- **로그**: 정규 로그 줄 `trust_reassess_candidate`에 `kind:'security'`, `event:'trust_reassess_candidate'`, `eventId`, `pattern`, `mode`, `result`, `topic`, `partition`, `offset`를 싣는다. pid·`eventKey`·기기 가명·`features` 원문·대기표 해시는 싣지 않는다. 상한 도달은 `kind:'security'`, `event:'trust_reassess_cap_reached'`, `eventId`, `pattern`, `mode`, `waiting`, `isolations`, `cap`으로 남긴다. 실패 로그의 `err`은 `err.name`과 `err.code`(없으면 고정 `reason`)만 투영한다. `Error.message`와 `errorSummary`의 메시지 칸은 로그에 넣지 않는다. 원 오류는 재시도를 위해 그대로 다시 던지되, 로그에는 비밀 값이 들어갈 수 있는 `message`를 싣지 않는다.
- **PII**: 후보에는 pid만 있고 기기 가명·행동 요약은 없다. 판정 기록에는 pid가 들어가지만 로그에는 넣지 않는다. Redis dedupe 키에는 `eventKey`가 들어가지만 로그·지표 라벨에는 넣지 않는다(`docs/security/asvs/bot-defense.md` 16.3.3, `docs/observability.md` §7).

### 3.7 파일

| 파일 | 내용 |
| --- | --- |
| `services/trust-svc/src/modules/scoring/domain/reassess-ports.ts` | 위 포트·타입 |
| `services/trust-svc/src/modules/scoring/domain/reassess.ts` | 모드 parse, 후보 Zod 매핑, `isCandidateRecord` |
| `services/trust-svc/src/modules/scoring/application/consume-trust-candidate.ts` | `ConsumeTrustCandidate` 유스케이스 |
| `services/trust-svc/src/modules/scoring/adapters/reassess-mode-setting.ts` | `BotLevelReassessMode`(`PLATFORM:BOT_LEVEL:`의 `reassessMode`) |
| `services/trust-svc/src/modules/scoring/adapters/redis-candidate-dedupe.ts` | `RedisCandidateDedupe`(`tr:rc:{eventKey}`, PX 600000) |
| `services/trust-svc/src/modules/scoring/adapters/memory-candidate-dedupe.ts` | 시험용 메모리 표시(만료 포함) |
| `services/trust-svc/src/modules/scoring/adapters/grpc-waiting-isolation.ts` | queue-svc `IsolateWaiting` 클라이언트(1초 데드라인) |
| `services/trust-svc/src/modules/scoring/adapters/prom-reassess-signals.ts` | `PromReassessSignals` |
| `services/trust-svc/src/modules/scoring/adapters/avro-telemetry-recorder.ts` | `reassess(v)` 메서드 추가(source REASSESS, action/shadow, pid, eventKey) |
| `services/trust-svc/src/modules/scoring/consumer/reassess-consumer.ts` | `startTrustCandidateConsumer`, decode, sink, 그룹 ID, local schema source |
| `services/trust-svc/src/modules/scoring/index.ts` | 새 공개 심볼 export |
| `services/trust-svc/src/main.ts` | 모드·dedupe·queue 클라이언트·소비자 조립, SIGTERM |
| `services/trust-svc/vitest.config.mjs` | `@peaket/platform/stream-worker` 별칭 추가(단위 시험이 원본을 읽게) |

## 4. queue-svc `IsolateWaiting`

### 4.1 요청·응답 매핑

- 요청 `IsolateWaitingRequest`(queue.proto 34~40행):
  - `event_id`: 빈 값·64자 초과는 `INVALID_ARGUMENT`.
  - `pid`: 빈 값·200자 초과는 `INVALID_ARGUMENT`.
  - `event_key`: UUID 꼴이 아니면 `INVALID_ARGUMENT`. 큐는 불투명한 멱등 키로만 쓴다.
  - `pattern`: `REASSESS_PATTERN_DEVICE_SHARE` → `DEVICE_SHARE`, `REASSESS_PATTERN_BEHAVIOR_REPLAY` → `BEHAVIOR_REPLAY`. `UNSPECIFIED`·모르는 값은 `INVALID_ARGUMENT`.
- 응답 `IsolateWaitingResponse`(queue.proto 53~55행)는 `result` 하나다. `ISOLATED`·`NOT_WAITING`·`ALREADY_ISOLATED`·`CAP_REACHED`를 각각 `ISOLATE_RESULT_*`로 답한다.
- 사유 범주는 요청에 없다. queue-svc가 패턴에서 정해 `verify` 값에 쓴다. R1 `DEVICE_SHARE` → `RAPID_REQUESTS`, R2 `BEHAVIOR_REPLAY` → `SHARED_PATTERN`(queue.proto 20행, trust.proto 120~131행, `docs/features/bot-defense.md` 286행).
- 오류: 요청 모양 `INVALID_ARGUMENT`, 대기열 Redis 장애 `QueueStoreUnavailable` → `UNAVAILABLE`, 예상 밖 `INTERNAL`. 문구는 고정 글이고 받은 값을 싣지 않는다(`docs/api/proto/README.md` §2).

### 4.2 대기 기록 찾기

`q:dup:{pid}:E`와 `q:adm:{pid}:E`는 같은 사람 슬롯(해시 태그 `{pid}`)이다. 한 Lua로 둘을 읽는다.

| `q:dup` 값 | 뜻 | 결과 |
| --- | --- | --- |
| 없음, `PENDING:*`, `LEFT:*`, `LEAVING:*` | 대기 중이 아님(선점·취소 중·취소 끝) | `NOT_WAITING` |
| `{번호}:{세대}:{요청}:{jny}:{vr}:{대기표 해시}` | 번호 대기 | `NUMBER`, `seq`, `fieldHash` |
| `LOBBY:{참가 토큰 해시}:{요청}` | 로비 참가 | `LOBBY`, `seq=0`, `fieldHash` |
| `BATCH:1:{사전 검증 토큰 해시}:{요청}:{jny}:{vr}` | 묶음 참가 | `BATCH`, `seq=0`, `fieldHash` |
| 옛 번호 기록에 대기표 해시 없음 | `verify` 칸을 찾을 수 없음 | `NOT_WAITING` |

- `q:adm`이 비어 있지 않으면 이미 입장했거나 입장 처리 중이다. `NOT_WAITING`이다(`docs/features/bot-defense.md` 287행).
- `LEAVING`은 `parseHeld`가 원래 기록으로 읽지만, 취소가 진행 중이므로 `NOT_WAITING`으로 본다.
- `parseHeld`/`HeldRecord`를 `entry/index.ts`에서 공개해 재사용한다. 모양이 어긋나지 않는지는 기존 `verification.test.ts`의 `entryRefOf` 시험과 같은 방식으로 견준다.

### 4.3 격리 Lua

회차 슬롯 키만 쓴다. `q:dup`·`q:adm`은 사람 슬롯이라 이 Lua에 넣지 않는다(Redis Cluster 교차 슬롯 금지).

```text
// ISOLATE_WAITING_LUA
KEYS: 1 removed, 2 verify, 3 seq, 4 serving, 5 reassess(ZSET), 6 reassess_meta(Hash)
ARGV: 1 seq(번호 없으면 0), 2 fieldHash, 3 eventKey, 4 reason(RAPID_REQUESTS|SHARED_PATTERN),
      5 removedExpireAtMs, 6 verifyExpireAtMs, 7 windowMs(600000), 8 capNum(5), 9 capDen(1000)
returns: {result, waiting, isolations, cap, writtenVerify}
```

1. `TIME`으로 `now`를 읽는다. `ZREMRANGEBYSCORE reassess -inf now-600000`(최댓값 앞에 `(`를 붙이지 않아 경계 포함)으로 10분 칸을 지운다. 정확히 600,000ms 된 항목도 지워, `599,999ms`는 남고 `600,000ms`는 만료된다.
2. **멱등**: `ZSCORE reassess eventKey`가 있거나 `HEXISTS reassess_meta eventKey`면 `ALREADY_ISOLATED`. 아무것도 쓰지 않는다.
3. **이미 격리**: `HEXISTS verify fieldHash`면 `ALREADY_ISOLATED`. `VERIFYING`·`PASSED`·`BLOCKED`·`ORPHAN`을 덮지 않는다. 상한 수도 올리지 않는다.
4. **대기 인원**:
   - `issued = GET seq or 0`, `serving = GET serving or 0`.
   - `removedInRange = COUNT_REMOVED_BETWEEN(removed, serving + 1, issued)` — 비트맵의 바이트 경계를 마스킹하고 가운데는 `BITCOUNT`로 센다. 비트 n은 바이트 `n/8`의 높은 비트부터 `n%8`이다(`docs/data.md` 3413행).
   - `reassessVerifyingInRange = 0`. `ZRANGEBYSCORE reassess now-600000 +inf`(경계 포함, 위에서 지운 뒤라 남은 항목만)의 각 `eventKey`에 대해 `HGET reassess_meta eventKey` → `seq:fieldHash`를 읽고, `seq > serving`이고 `HGET verify fieldHash`가 `VERIFYING:`로 시작하면 1을 더한다.
   - `waiting = max(0, issued - serving - removedInRange + reassessVerifyingInRange)`.
5. **상한**: `cap = floor(waiting * capNum / capDen)`. `isolations = ZCARD reassess`. `isolations >= cap`이면 `CAP_REACHED`(아무것도 쓰지 않는다). `cap=0`도 상한 도달이다.
6. **쓰기**:
   - `seq > 0`이면 `SETBIT removed seq 1`, `removed` 수명을 `removedExpireAtMs`까지 늘린다.
   - `HSET verify fieldHash 'VERIFYING:' .. now .. ':' .. reason`, `verify` 수명을 `verifyExpireAtMs`까지 늘린다.
   - `ZADD reassess now eventKey`, `HSET reassess_meta eventKey (seq .. ':' .. fieldHash)`.
   - 두 키의 수명을 `max(now + 2 * 600000, 기존 수명)`으로 늘린다(20분 슬랙).
   - `ISOLATED`와 `waiting`, `isolations + 1`, `cap`, 쓴 `verify` 값을 돌려준다.
7. **TTL 원천**: Redis 어댑터가 `q:{event:E}:cfg`의 `startsAtMs`를 읽어 `removedExpireAtMs = startsAtMs - 24h + 1d`, `verifyExpireAtMs = startsAtMs - 24h`로 계산한다. cfg가 없으면 `now + 2d` [가정]를 쓴다(`saleEndOf`·`keepUntilOf`와 같은 값, `services/queue-svc/src/modules/entry/domain/queue.ts:39~41,223~229`).

- **`COUNT_REMOVED_BETWEEN`**: `lo > hi`면 0. 첫 바이트의 `lo` 미만 비트와 마지막 바이트의 `hi` 초과 비트를 마스킹하고, 가운데 바이트는 `BITCOUNT`로 센다. 비트맵이 짧으면 `GETRANGE`가 빈 문자열이라 0으로 센다. 이 함수는 `q:{event:E}:removed`만 읽는다.
- **보수적 한계**: `reassessVerifyingInRange`는 `reassess` ZSET·`reassess_meta`가 사는 20분 안의 격리만 센다. 20분을 넘겨 아직 `VERIFYING`인 사람, `PASSED`·`BLOCKED`로 바뀐 사람, 취소로 `verify`가 지워진 사람은 분모에서 빠져 상한이 작아진다(격리를 덜 하는 쪽). 사람을 한꺼번에 격리하지 않는 안전 방향이라 그대로 둔다. 더 정확히 세려면 `verify` 수명까지 표시를 늘리는 별도 설계가 필요하다.
- **로비·묶음**: `seq=0`이라 `SETBIT`을 하지 않는다. `verify`에 참가 토큰 해시를 `VERIFYING`으로 쓴다. 로비는 목록을 고정할 때 `VERIFYING`인 번호를 빠진 번호로 돌리고, 묶음은 게시가 같은 일을 한다(`docs/features/queue-admission.md` 573행). 번호 발급 전에는 `issued=0`이라 5번에서 `CAP_REACHED`다.

### 4.4 교차 슬롯 경합과 보정

- `q:dup`/`q:adm` 읽기(사람 슬롯)와 `removed`/`verify` 쓰기(회차 슬롯)는 한 Lua로 묶을 수 없다. 그 사이에 입장 확정이나 대기 취소가 끝날 수 있다.
- 그래서 `IsolateWaiting` 유스케이스는 `apply`가 `ISOLATED`를 돌려준 뒤 `lookup`을 한 번 더 한다. 같은 대기 기록(`kind`·`seq`·`fieldHash`)이 아니거나 `q:adm`이 생겼으면 `NOT_WAITING`으로 바꾸고 보정한다.
- 보정 Lua:
  ```text
  // COMPENSATE_ISOLATION_LUA
  KEYS: 1 verify, 2 reassess, 3 reassess_meta
  ARGV: 1 fieldHash, 2 eventKey, 3 writtenVerify
  if HGET verify fieldHash == writtenVerify then HDEL verify fieldHash end
  ZREM reassess eventKey
  HDEL reassess_meta eventKey
  ```
- `removed` 비트는 지우지 않는다. 그 사람이 대기 취소로 끝났다면 `leaveNumber`가 이미 켠 비트이고, 입장 확정으로 끝났다면 그 번호는 serving 이하라 대기 인원 계산에서 빠진다. 비트를 되돌리면 다른 경로의 취소·격리와 경합한다.
- 보정이 실패해도 `NOT_WAITING`으로 답하고 경고만 남긴다. 20분 뒤 표시가 만료되므로 재시도가 `ALREADY_ISOLATED`로 끝날 수 있는 정도의 잔재다.
- 이 경합은 시험에서 메모리 어댑터의 `afterLookup` 훅으로 만든다(§6.2).

### 4.5 결과 매트릭스

| 상황 | 결과 | 쓰기 |
| --- | --- | --- |
| `q:adm` 있음, `q:dup` 없음/`PENDING`/`LEFT`/`LEAVING`, 옛 번호 기록에 해시 없음 | `NOT_WAITING` | 없음 |
| 같은 `eventKey` 표시가 있음 | `ALREADY_ISOLATED` | 없음 |
| `verify` 칸이 이미 있음(어떤 상태든) | `ALREADY_ISOLATED` | 없음 |
| `count >= cap`(cap 0 포함) | `CAP_REACHED` | 없음 |
| 번호 대기, 상한 미만 | `ISOLATED` | `SETBIT removed`, `HSET verify`, `ZADD`·`HSET meta` |
| 로비·묶음 대기, 상한 미만 | `ISOLATED` | `HSET verify`, `ZADD`·`HSET meta`(비트 없음) |
| `apply` 뒤 다시 보니 대기 중 아님 | `NOT_WAITING` | `verify`·`meta` 보정, `removed` 유지 |

### 4.6 조립과 파일

```ts
// services/queue-svc/src/modules/reassess/reassess.module.ts
static register(
  o:
    | { storage: 'redis'; redis: HotRedis; clock?: Clock }
    | { storage: 'memory'; store?: WaitingIsolationStore; clock?: Clock },
): DynamicModule;
```

- `AppModule.register`는 `reassess?: { store?: WaitingIsolationStore; clock?: Clock }`를 받는다. `redis` 갈래는 `RedisWaitingIsolation`, `memory` 갈래는 `MemoryWaitingIsolation`을 만들고 `IsolateWaiting` 하나를 제공·export한다.
- `start.ts`는 `service.app.get(IsolateWaiting)`을 gRPC 처리기에 넘기고, `PromReassessSignals`를 `service.metrics.registry`에 등록한 뒤 결과·상한 도달을 로그로 남긴다.

| 파일 | 내용 |
| --- | --- |
| `services/queue-svc/src/modules/reassess/domain/reassess.ts` | 패턴·사유 매핑, `capOf`, `WaitingEntry`, 결과 타입 |
| `services/queue-svc/src/modules/reassess/domain/ports.ts` | `WaitingIsolationStore` |
| `services/queue-svc/src/modules/reassess/application/isolate-waiting.ts` | `IsolateWaiting` 유스케이스(조회·적용·재확인·보정) |
| `services/queue-svc/src/modules/reassess/adapters/reassess-lua.ts` | `ISOLATE_WAITING_LUA`, `LOOKUP_WAITING_LUA`, `COMPENSATE_ISOLATION_LUA`, `COUNT_REMOVED_BETWEEN` |
| `services/queue-svc/src/modules/reassess/adapters/redis-waiting-isolation.ts` | Redis 어댑터(`guard`, `keys`, TTL 계산) |
| `services/queue-svc/src/modules/reassess/adapters/memory-waiting-isolation.ts` | 시험용 메모리 어댑터(같은 규칙) |
| `services/queue-svc/src/modules/reassess/adapters/prom-reassess-signals.ts` | `queue_reassess_isolations_total{result}` |
| `services/queue-svc/src/modules/reassess/inbound/isolate-waiting.grpc.ts` | gRPC 처리기·enum 매핑·오류 |
| `services/queue-svc/src/modules/reassess/reassess.module.ts` | redis·memory 등록 |
| `services/queue-svc/src/modules/reassess/index.ts` | 공개 면 |
| `services/queue-svc/src/modules/entry/adapters/redis-entry-store.ts` | `keys.reassess`·`keys.reassessMeta` 추가 |
| `services/queue-svc/src/modules/entry/index.ts` | `parseHeld`·`HeldRecord` 공개 |
| `services/queue-svc/src/app.module.ts` | `ReassessModule` 등록(redis·memory 두 갈래) |
| `services/queue-svc/src/start.ts` | `QueueService.IsolateWaiting` 등록, 신호 등록, 로그 |
| `services/queue-svc/src/grpc-package.ts` | `QueuePackage`에 `QueueService` 추가 |

## 5. 계약·정본

- **계약 변경 없음**: `queue.proto` `IsolateWaiting`과 asyncapi `TrustCandidate`·`TrustVerdict`가 이미 있다. `packages/contracts`·`packages/api-client` 생성물을 만들지 않는다. `gen:check`는 이 슬라이스에서 계약을 안 바꿨으므로 그대로 통과해야 한다.
- **정본에 먼저 적었다**(이 계획 커밋):
  - `docs/data.md` §3에 `q:{event:E}:reassess`(ZSET, 멤버 `eventKey`, 점수 = Redis `TIME` ms, 10분 칸 경계 포함, 20분 수명)와 `q:{event:E}:reassess_meta`(Hash, 필드 `eventKey`, 값 `seq:fieldHash`, 20분 수명), `tr:rc:{eventKey}`(10분 기억, `has` → 효과 → `mark`)를 더했다.
  - `docs/streaming.md` §2.6 표에 trust-svc 행(`telemetry.trust-candidates`, `peaket.trust-svc.reassess.<환경>`, LATEST)을 더했고, §5.5에 전용 그룹·묶음 성공 뒤 커밋·`tr:rc:` 10분 기억을 적었다.
  - `docs/streaming.md` §9와 `docs/observability.md` §5·§8에 소비자 `trust_reassess_candidates_consumed_total{pattern,mode,result}`·`trust_reassess_isolations_total{mode,result}`와 queue `queue_reassess_isolations_total{result}`를 적고, `pattern`·`mode`·`result`를 고정 열거 허용 라벨로 두었다. `eventKey`·대기표 해시는 금지 라벨에 넣었다.
  - `docs/features/bot-defense.md` §8·§13 B-T12에 "격리된 사람도 추가 검증을 기다리는 대기 인원으로 센다"와 `floor(대기 인원 × 0.5%)` 상한, 10분 칸 경계 포함을 적었다.
  - 정본에 적은 이름·값이 이 계획의 사본과 다르면 정본이 이긴다. 구현·시험은 정본 값을 따른다.
- **배포 데이터·MSK IAM은 건드리지 않는다**. trust-svc 역할에 후보 토픽 읽기·그룹 권한을 더하는 일, `node tools/ci/data-platform.mjs write`, Pod Identity, Argo CD는 배포 단계다. 메시 허용 목록은 이미 trust-svc → `QueueService/*`가 열려 있어 이 슬라이스에서 고칠 필요가 없다(`deploy/platform/mesh/port-allow.yaml:259`).
- **ASVS·운영 확인**: 새 행은 필요 없다. `docs/security/asvs/bot-defense.md` 2.4.1·16.3.3·16.3.4가 재평가 격리 상한·패턴/모드/결과 감사 로그·호출 실패를 이미 덮는다. `docs/streaming.md` §9의 "재평가가 사람을 한꺼번에 격리하지 않음" 행이 지표를 이름으로 부른다. 시험 이름에 태그를 달고, `테스트 결과` 칸은 기록 단계에서 `tools/ci/asvs-report.mjs`로 대조한 뒤 바꾼다.

## 6. 시험 계획

시험 이름에 ID와 세부 번호를 단다. 새 파일은 없는 모듈을 동적 import로 받되, `expect(mod).not.toBeNull()` 같은 단언으로 파일 부재를 실패로 만든다(수집 실패를 "실패를 봤다"로 세지 않는다).

### 6.1 trust-svc 단위·정적

| 시험 이름 | 무엇을 보나 | 파일 |
| --- | --- | --- |
| `ST-T5 [ASVS v5.0.0-2.4.1] 그림자 모드는 후보 6건·TrustVerdict 6건·격리 0건이다` | SHADOW, 후보 6, verdict 6(source REASSESS/category CHALLENGED/action NONE/shadow true/pid), RPC 0, dedupe 6 | `test/reassess-candidate.test.ts` |
| `ST-T5 [ASVS v5.0.0-16.3.3] 같은 후보 eventKey를 두 번 받아도 한 번만 처리한다` | 두 번째는 duplicate, verdict·RPC 0, dedupe 표시 유지 | `test/reassess-candidate.test.ts` |
| `ST-T6 [ASVS v5.0.0-2.4.1] 적용 모드의 격리·상한 도달은 action과 shadow로 갈린다` | ISOLATED → CHALLENGE/false, NOT_WAITING·ALREADY_ISOLATED·CAP_REACHED → NONE/true | `test/reassess-candidate.test.ts` |
| `ST-T6 [ASVS v5.0.0-16.3.4] IsolateWaiting 실패는 후보를 버리지 않고 같은 묶음을 다시 쓴다` | RPC 1회 실패 → run 거부, dedupe 미기록, 재호출 성공 | `test/reassess-candidate.test.ts` |
| `F-04-21-consume OFF는 판정·격리를 내지 않고, 설정이 없거나 틀리면 SHADOW다` | OFF 0 verdict/RPC, dedupe 미기록, SHADOW 전환 뒤 같은 후보 처리 | `test/reassess-mode.test.ts` |
| `F-04-21-consume R1·R2 패턴을 그대로 격리 요청에 넘긴다` | `DEVICE_SHARE`·`BEHAVIOR_REPLAY`가 RPC 입력에 그대로 | `test/reassess-candidate.test.ts` |
| `F-04-21-consume 후보 중복 표시는 10분 뒤 사라진다` | 메모리 dedupe, 599,999ms·600,000ms 경계 | `test/reassess-candidate.test.ts` |
| `F-04-21-consume TrustVerdict는 source REASSESS·pid·eventKey만 싣고 journeyId·deviceRef를 싣지 않는다` | Avro encode/decode, 필수 칸, 금지 칸 | `test/reassess-verdict.test.ts` |
| `F-04-21-consume 로그에 pid·eventKey·기기 가명·features 원문·대기표 해시가 없다` | 로거 객체·메시지·`Error.message`·중첩 문자 스캔, 실패 로그는 `err.name`·`err.code`만, 원 오류는 다시 던짐 | `test/reassess-candidate.test.ts` |
| `F-04-21-consume 계약을 벗어난 후보는 거절로 세고 커밋한다` | 깨진 Avro·모르는 레코드·빈 pid·나쁜 eventKey → rejected, 처리 0 | `test/reassess-consumer.test.ts` |
| `F-04-21-consume 소비자는 LATEST·전용 그룹·묶음 성공 뒤 커밋으로 조립된다` | `startAt:'latest'`, 그룹 ID, `worker`, `maxRecords`, sink가 handler를 기다림 | `test/reassess-consumer.test.ts` |
| `F-04-21-consume local·ci는 레지스트리 없이 계약 판으로 읽고, 그 밖은 주소 없이 시작하지 않는다` | `PEAKET_ENV`별 schema source 선택 | `test/reassess-consumer.test.ts` |

- 경계 가짜는 `MemoryCandidateDedupe`·`WaitingIsolation` 대역·`ReassessVerdictSink` 기록기뿐이다. `ConsumeTrustCandidate`·Zod 계약 검사·모드 어댑터는 진짜를 쓴다. 고정 대기·내부 업무 로직 모킹·스냅샷만 보는 단언은 두지 않는다.
- 정적 검사: `services/trust-svc/src`가 `telemetry.trust-candidates` 밖의 Kafka 토픽을 새로 만들지 않는지, `tr:rc:` 밖의 Redis 키를 만들지 않는지, `journeyId`·`deviceRef`를 REASSESS 판정에 넣지 않는지.
- `services/trust-svc/vitest.config.mjs`에 `@peaket/platform/stream-worker` 별칭을 더해 시험이 `dist` 없이 원본을 읽게 한다(queue-svc 설정과 같은 꼴).

### 6.2 queue-svc 단위·Lua

| 시험 이름 | 무엇을 보나 | 파일 |
| --- | --- | --- |
| `B-T12 [ASVS v5.0.0-2.4.1] 재평가 격리 상한은 지금 대기 인원의 0.5%와 10분 칸으로 센다` | 10,000 대기·후보 80 → 50 ISOLATED·30 CAP_REACHED, 199/200/201·9,999/10,000/10,001 경계, 10분 만료 | `test/reassess-cap.test.ts` |
| `B-T12 후보 eventKey가 같으면 두 번 격리하지 않는다` | 첫 ISOLATED, 둘째 ALREADY_ISOLATED, removed·verify·zset 1 | `test/reassess-cap.test.ts` |
| `B-T12 이미 격리된 대기표는 ALREADY_ISOLATED이고 verify를 덮지 않는다` | VERIFYING·PASSED·BLOCKED·ORPHAN 각각, 값 유지, 상한 불변 | `test/reassess-cap.test.ts` |
| `B-T12 이미 입장했거나 대기가 끝난 사람은 NOT_WAITING이다` | q:adm, q:dup 없음, PENDING·LEFT·LEAVING, 옛 기록 해시 없음 | `test/reassess-cap.test.ts` |
| `B-T12 로비·묶음 참가자는 verify만 쓰고, 번호 발급 전에는 CAP_REACHED다` | LOBBY·BATCH, seq 0, removed 없음, issued 0 → CAP_REACHED | `test/reassess-cap.test.ts` |
| `B-T12 R1은 RAPID_REQUESTS, R2는 SHARED_PATTERN을 verify에 쓴다` | `verify` 값 `VERIFYING:{ms}:{reason}` | `test/reassess-cap.test.ts` |
| `B-T12 교차 슬롯 경합에서 대기가 끝나면 verify·eventKey 표시를 되돌리고 NOT_WAITING이다` | `afterLookup` 훅으로 q:dup/q:adm 변경, 보정 뒤 removed 유지 | `test/reassess-cap.test.ts` |
| `IsolateWaiting gRPC는 입력·결과·오류를 계약대로 답한다` | 실제 gRPC 서버·클라이언트, 네 결과 enum, INVALID_ARGUMENT·UNAVAILABLE·INTERNAL | `test/reassess-grpc.test.ts` |
| `queue_reassess_isolations_total{result}를 센다` | 네 결과, Registry scrape | `test/reassess-grpc.test.ts` |
| `Lua는 event 슬롯 키만 쓰고 q:dup·q:adm을 쓰지 않는다` | `reassess-lua.ts` 키 목록·`TIME`·`BITCOUNT`·`ZADD` 정적 검사 | `test/reassess-lua.test.ts` |

- 메모리 어댑터와 Redis 어댑터가 같은 사례를 돌도록 `test/reassess-cases.ts`에 공통 사례를 둔다. 단위는 메모리, Docker 통합은 실제 Valkey로 같은 사례를 돌린다. 메모리 어댑터는 `Clock`을 받아 10분 경계를 시험한다.
- gRPC 시험은 `startGrpcServer`에 `queuePackage().QueueService.service`와 `isolateWaitingHandlers`를 직접 붙인다(`priority-grant-grpc.test.ts`와 같은 꼴). Nest 조립을 보는 시험은 `AppModule.register({ memory: true, reassess: { store, clock } })`처럼 시계와 저장소를 바꿔 끼운다.

### 6.3 Docker 통합(작성만 하고 이 계획 커밋에서는 실행하지 않음)

| 시험 이름 | 무엇을 보나 | 파일·필요한 것 |
| --- | --- | --- |
| `B-T12 실제 Valkey에서 격리 상한·eventKey 멱등·TTL` | 10,000 대기·80 후보·50 격리, removed 비트·verify·zset/meta, 10분 경계, 보정, 로비/묶음 | `services/queue-svc/test-int/reassess-isolation.int.test.ts`, Valkey 8.1 |
| `ST-T5·ST-T6·ST-T13 실제 Kafka·Valkey·queue gRPC에서 후보 소비·격리·재읽기` | 후보 6건 SHADOW → verdict 6·RPC 0, ENFORCE → RPC·CAP_REACHED, 같은 후보 재전송 1회, 소비자 재시작 뒤 재읽기 | `services/trust-svc/test-int/reassess-candidate.int.test.ts`, Kafka 3.9.2·Valkey·가짜 queue gRPC |

- 이 계획 커밋에서는 Docker·kind·k6를 돌리지 않는다. 시험 단계에서 두 파일을 쓰고, 게이트에서 Docker 잠금을 잡아 그 서비스의 기존 통합 시험까지 전부 돌린다(`docs/architecture.md` §8.6 8).
- 통합 시험의 Kafka 소비자는 `localSchemaSource`(계약 고정 ID)를 쓰고, queue gRPC는 실제 `startGrpcServer` + 메모리/Redis store로 띄운다. 실제 queue-svc 프로세스를 띄우지 않아도 `IsolateWaiting` 계약은 지난다.

### 6.4 실패 확인(시험 단계에서 채운다)

- 기준 트리: `34f83b34c` + 이 계획 커밋 + 시험 커밋.
- 예정 명령:
  - `corepack pnpm --filter @peaket/trust-svc test test/reassess-candidate.test.ts test/reassess-mode.test.ts test/reassess-verdict.test.ts test/reassess-consumer.test.ts`
  - `corepack pnpm --filter @peaket/queue-svc test test/reassess-cap.test.ts test/reassess-grpc.test.ts test/reassess-lua.test.ts`
- 예상 실패: `reassess-ports`·`consume-trust-candidate`·`reassess` 모듈이 없어 동적 import가 `undefined`가 되고 `need` 단언이 실패한다. `queuePackage().QueueService`가 없어 gRPC 시험이 `undefined`에서 실패한다. 새 경로·핸들러가 없어 단언 실패다. 수집 실패(파일 없음)로 끝나지 않게 시험 파일이 모듈을 `null`로 받아 단언한다.
- 기존 회귀: trust-svc 전체 단위, queue-svc 전체 단위, `packages/platform` `batch-consumer.test.ts`·`keyed-consumer.test.ts`를 같은 턴에 돌려 새 시험 밖 실패가 0인지 본다.

## 실패 확인

- 기준 트리: `34f83b34c` + 계획 `59ad60880` + 시험 `b94669ebc` + 시험 리뷰 RV-01·04·08 정본·계획 반영 `6ceb71df3` + 이 커밋. Docker·kind·k6는 돌리지 않았다.
- trust-svc(단위): `corepack pnpm --filter @peaket/trust-svc test test/reassess-candidate.test.ts test/reassess-mode.test.ts test/reassess-verdict.test.ts test/reassess-consumer.test.ts` → **4파일 16시험 전부 실패**. 수집 실패는 없고 모두 단언 실패다. 까닭: `reassess-ports`·`consume-trust-candidate`·`memory-candidate-dedupe`·`reassess-mode-setting`·`reassess-consumer`·`prom-reassess-signals` 모듈이 없고, `AvroTelemetryRecorder.reassess`가 없다.
- queue-svc(단위·Lua): `corepack pnpm --filter @peaket/queue-svc test test/reassess-cap.test.ts test/reassess-grpc.test.ts test/reassess-lua.test.ts` → **3파일 17시험 전부 실패**. 까닭: `isolate-waiting`·`memory-waiting-isolation`·`reassess`(domain)·`reassess-lua`·`prom-reassess-signals`·`reassess.module` 모듈이 없고, `queuePackage().QueueService`와 `start.ts`의 `QueueService`·`isolateWaitingHandlers` 등록이 없다. 새로 넣은 `AppModule.register` 메모리 갈래 시험은 `reassess.module`이 없어 단언 실패다.
- 모듈 부재 단언: `need()`가 `expected null not to be null`로 실패했고, `AvroTelemetryRecorder.reassess`·`queuePackage().QueueService.service`는 공개 심볼 단언에서 실패했다. 파일을 못 찾아 시험 자체가 수집되지 않은 경우는 0이다.
- 기존 회귀: queue-svc 전체 단위 **747 통과·17 실패(모두 이 시험)**; packages/platform `batch-consumer.test.ts`·`keyed-consumer.test.ts` **37 통과**. trust-svc 전체 단위는 **234 통과·16 실패(모두 이 시험)**이고, `block-list-source.test.ts` B-T9①가 서비스 원본 트리 훑기를 5초 안에 못 끝내 간헐적으로 시간 초과한다(이 시험과 무관한 기존 실패, 재실행에서는 통과).
- Docker 통합 둘(`services/queue-svc/test-int/reassess-isolation.int.test.ts`, `services/trust-svc/test-int/reassess-candidate.int.test.ts`)은 작성만 했고 실행하지 않았다. 필요한 것: Valkey 8.1, Kafka 3.9.2, Docker 엔진.

## 리뷰

### 시험 리뷰

- **판정: RV-01~08·RV-09·IO-01~04 모두 닫혔고 시험과 구현을 동결한다(2026-12-06T06:47+09:00, `opencode-f0421-consume-review`).** 기준 트리 `34f83b34c` + 계획 `59ad60880` + 시험 `b94669ebc` + RV-01·04·08 정본·계획 `6ceb71df3` + RV-02·03·05·06·07 시험 `7791365ab` + IO-01 계약 `6c4f7b7b1` + IO-02·03 시험 `830ad566a`/메시지 고침 `e4d5db634`. B등급이라 구현 리뷰는 없고, 구현 담당은 이 시험을 고치지 못한다.
- **최종 재리뷰 실행**: trust-svc 4파일 **16/16 통과**, queue-svc 3파일 **17/17 통과**. `pnpm --filter @peaket/trust-svc typecheck`·`pnpm --filter @peaket/queue-svc typecheck`는 0, `python tools/doc-check/check_all.py`는 오류 0·기존 경고 13, `pnpm --filter @peaket/contracts gen:check`는 통과. `e4d5db634`는 `830ad566a`와 tree `e72d2a5600b4b320b347407b5a98a9d4098f9384`가 같고 꼬리말만 고쳤다. Docker·kind·k6는 돌리지 않았다.
- **RV 닫힘 근거**:
  - RV-01: `6ceb71df3`가 `docs/data.md` §3(`q:{event:E}:reassess`·`reassess_meta`·`tr:rc:{eventKey}`), `docs/streaming.md` §2.6(trust-svc 그룹 행)·§5.5(소비자·`tr:rc:`)·§9(생산자/소비자/queue 지표), `docs/observability.md` §5·§8(허용·금지 라벨), `docs/features/bot-defense.md` §8·§13 B-T12(상한 분모·경계 포함)를 먼저 적었다.
  - RV-02: `7791365ab`가 통합 시험의 `ENV='ci'`와 `GROUP=peaket.trust-svc.reassess.ci`를 소비자·수집기·`groupOffsets`에 함께 쓴다.
  - RV-03: `7791365ab`가 첫 소비자를 멈추고 같은 그룹의 새 소비자로 재시작하는 시험을 더했다. 새 후보 판정 1건, 이미 처리한 `eventKey` 판정·격리 0건, 커밋 10→12를 확인한다.
  - RV-04: `6ceb71df3`가 계획 §4.3의 10분 경계를 포함으로 고쳤고, `7791365ab`의 시험이 599,999ms는 옛 표시를 남겨 `CAP_REACHED`, 600,000ms는 옛 표시를 지우고 새 표시를 써 `ISOLATED`가 되는지, `visible`의 크기·키까지 확인한다.
  - RV-05: `7791365ab`가 `services/trust-svc/vitest.config.mjs`에 `@peaket/platform/stream-worker` 원본 별칭을 더했다.
  - RV-06: `7791365ab`가 `ReassessModule.register({ storage:'memory', store, clock })`의 `IsolateWaiting` 제공·export와 `AppModule.register`의 import를 확인하고, `start.ts`의 `QueueService`·`isolateWaitingHandlers`·`PromReassessSignals` 등록·`isolation(...)`·상한 로그를 소스 경계로 확인한다.
  - RV-07: `7791365ab`가 실제 `PromReassessSignals`를 `PlatformMetrics` 레지스트리에 붙여 `trust_reassess_candidates_consumed_total{pattern,mode,result}`·`trust_reassess_isolations_total{mode,result}`의 ENFORCE 네 결과를 스크레이프하고, ENFORCE 사례마다 `isolation:ENFORCE:<결과>`를 단언한다.
  - RV-08: `6ceb71df3`가 실패 로그의 `err.name`·`err.code` 투영과 원 오류 재던지기를 정했고, `7791365ab`의 PII 시험이 `QueueDownError`·`QUEUE_DOWN`은 남고 pid·eventKey·기기 가명·features 원문·대기표 해시는 없는지 확인한다.
  - RV-09: `830ad566a`의 꼬리말 문제를 `e4d5db634`가 메시지만 고쳐 닫았다. tree는 `e72d2a5600b4b320b347407b5a98a9d4098f9384`로 같고, Role·Agent-Session·Agent-Model·Batch가 한 꼬리말 덩이에 있다. `roles-check`에서 꼬리말 실패가 사라졌고, 남은 T3(시험 고정 뒤 review)는 이 리뷰 커밋이 채운다.
- **시험이 정한 인터페이스(받아들임)**: `trustCandidateSchemaSource(env, registryUrl?)`, `ConsumeTrustCandidate`의 선택 `logger`, `MemoryWaitingIsolation`의 `db`·`afterLookup`, `REASSESS_WINDOW_MS`·`capOf`·`reasonOfPattern`, `startTrustCandidateConsumer` options(`registry`·`auth` 선택, `logger` 선택), `IsolateWaiting(store, clock)`·`RedisWaitingIsolation(redis)`·`isolateWaitingHandlers(useCase, log)`를 시험 쪽 공개 면으로 받아들인다. `start.ts` 소스 검사가 요구하는 `reassessSignals` 식별자와 queue 상한 로그 event 이름 `queue_reassess_cap_reached`도 시험 쪽 경계 이름으로 받아들인다(계획 §4.6은 '결과·상한 도달을 로그로 남긴다'만 정하고 이름은 정하지 않았으므로 계획 수정은 하지 않는다). 구현이 다르게 하려면 '시험 이의'에 적는다.
- **시험·구현 동결**: 구현 담당은 이 시험을 고치지 않고 통과시킨다. 구현은 IO-01~04 반영 뒤 시험 16/16·17/17을 통과했으므로 함께 동결한다. 시험이 정본과 어긋나 보이면 `시험 이의`에 적고 멈춘다.

### 합치기 게이트 지적(2026-12-07, 감독)

감독이 이 가지를 최신 develop 위에 다시 쌓고 Docker 통합 시험을 처음 실제로 돌렸더니 두 파일이 실패했다(원래 가지도 같다). 시험 쪽 리뷰 반영 담당 `claude-mq-trust-test`가 실제 컨테이너로 돌려 가렸다.

| 번호 | 원인(시험/구현) | 처리 |
| --- | --- | --- |
| MQ-01 ① | 시험. Valkey 세계의 `reassess()`가 `ZRANGE … WITHSCORES` 응답을 평평한 배열로 읽었다. 플랫폼 클라이언트(RESP3)는 `[[멤버, 점수], …]` 짝 배열을 준다(실제 응답 `[["m",5]]` 확인). 그래서 50건이 25건, 1건이 0건으로 읽혀 상한·경계·eventKey·ALREADY_ISOLATED 사례가 구현이 맞아도 실패했다. | `zsetOf`가 짝 배열과 평평한 배열을 모두 읽는다. |
| MQ-01 ② | 시험. 10분 칸 사례가 옛 격리 표시의 점수를 호스트 `Date.now()`로 썼는데, Lua는 Redis `TIME`으로 센다(`docs/data.md` `q:{event:E}:reassess` '점수 = Redis TIME 밀리초'). 컨테이너 시계와 수백 ms 어긋나고, 시드부터 Lua까지도 시간이 흘러 599,999ms 사례가 칸 밖으로 밀렸다. | 시드 점수를 Valkey `TIME` 기준으로 쓴다. 세계에 `timeSlackMs`(없으면 1)를 두어 '칸 안' 나이를 `600,000 − timeSlackMs`로 둔다. 메모리 세계는 599,999·600,000ms 정확한 경계를 그대로 보고, Valkey는 595,000·600,000ms로 본다(Redis TIME은 멈출 수 없다). |
| MQ-01 ③ | **구현.** `services/queue-svc/src/modules/reassess/adapters/redis-waiting-isolation.ts`의 `expiresOf`가 `HMGET cfg startsAtMs` 응답(값 배열 `["…"]`, 필드 이름 없음)을 `HGETALL`처럼 필드·값 짝으로 읽어 `startsAtMs`를 끝내 찾지 못한다. 그래서 cfg가 있어도 늘 '없음' 기본값(지금 + 2일)으로 떨어져 `q:{event:E}:verify`가 판매 종료(공연 시작 − 24시간, `docs/data.md` `q:{event:E}:verify` '수명은 `q:dup`과 같다')가 아니라 지금 + 2일까지 산다. 계획 §4.3 7. | 시험은 그대로 두되, 공연 시작을 지금 + 5일로 옮겨 기본값(2일)과 verify(4일)·removed(5일) 수명이 모두 달라지게 했다(전에는 removed가 기본값과 우연히 같아 가려졌다). 단언에 정본 근거 문구를 달았다. **실패가 남는 것이 맞다.** 확인으로 `expiresOf`만 임시로 고쳐 돌리면 10/10이 통과했다(되돌림, 커밋 안 함). |
| MQ-02 | 시험. 후보 소비자는 정본대로 커밋이 없으면 LATEST에서 시작하는데(`docs/streaming.md` §2.6), `started`는 '연결하고 구독했다'까지라 시험이 곧바로 보낸 후보를 건너뛰었다. 판정을 30초 기다리다 시험 시간(30초)에 걸려 4개 모두 시간 초과였다. 부하 때문이 아니다(다시 돌려도 같다). | `beforeAll`의 `ready()`가 읽지 못하는 준비 레코드(Avro 머리 없음 → 위치만 남기고 커밋, 판정·격리 없음)를 1초마다 보내고, 커밋 위치가 토픽 끝과 같아질 때까지 본다. ST-T13의 커밋 위치 단언은 그 위치(`base`)에서 센다(`base + 10`·`base + 12`). 판정 수·격리 RPC 수 단언은 그대로다. |

- **실행**(`pnpm exec turbo run build --filter=@peaket/queue-svc^... --filter=@peaket/trust-svc^...` 뒤):
  - `pnpm --filter @peaket/queue-svc test:integration test-int/reassess-isolation.int.test.ts` → 고치기 전 **6 실패·4 통과**, 고친 뒤 **1 실패·9 통과**. 남은 1개는 MQ-01 ③ 구현 몫(`verify 수명 … expected 172800006 to be greater than 345595000`).
  - `pnpm --filter @peaket/trust-svc test:integration test-int/reassess-candidate.int.test.ts` → 고치기 전 **4 시간 초과**, 고친 뒤 **4/4 통과**.
  - 단위: `pnpm --filter @peaket/queue-svc test` **764/764**, `pnpm --filter @peaket/trust-svc test` **250/250**, `pnpm --filter @peaket/queue-svc typecheck` 0. 남은 컨테이너 0.
- **구현 담당 할 일(MQ-01 ③)**: `expiresOf`가 `HMGET` 응답의 첫 값을 `startsAtMs`로 읽게 고친다(값이 `null`이면 cfg 없음 기본값). 고친 뒤 위 통합 시험 10/10과 단위 시험을 다시 돈다. 시험은 고치지 않는다.
- **MQ-01 ③ 처리(2026-12-07, 구현 쪽 리뷰 반영 `claude-mq-consume-impl`)**: `services/queue-svc/src/modules/reassess/adapters/redis-waiting-isolation.ts`의 `expiresOf`가 `HMGET cfg startsAtMs` 응답 배열의 첫 값을 `startsAtMs`로 읽게 고쳤다. 첫 값이 `null`·빈 값·숫자 아님(1~16자리 수가 아님)이면 전처럼 cfg 없음 기본값(지금 + 2일)이다. 공연 시작이 있으면 verify는 `startsAtMs − 24시간`(판매 종료), removed는 `startsAtMs`(판매 종료 + 1일)로 계획 §4.3 7과 같다. 쓰지 않던 HGETALL 짝 읽기와 객체 읽기 갈래는 지웠다. 이 묶음에서 cfg를 읽는 곳은 이 한 곳뿐이다(격리·보정·조회 Lua는 cfg를 읽지 않는다). 시험은 고치지 않았다.
  - `pnpm exec turbo run build --filter=@peaket/queue-svc^...` 3/3 뒤 `pnpm --filter @peaket/queue-svc test:integration test-int/reassess-isolation.int.test.ts` → **10/10 통과**(7.3초). 띄운 컨테이너는 남지 않았다(실행 앞뒤 목록 같음).
  - `pnpm --filter @peaket/queue-svc test` **764/764**(58 파일), `pnpm exec turbo run typecheck --filter=@peaket/queue-svc` 7/7 성공, `pnpm lint` 0.

### 합치기 게이트 지적 시험 재리뷰(2026-12-07)

**판정: 시험 몫 MQ-01 ①·②와 MQ-02 닫힘, MQ-01 ③은 구현 몫으로 남음(시험은 맞음), 새 지적 0건 — 시험 다시 고정.** 리뷰 담당 `claude-mq-trust-test-review`가 시험 커밋 `6a93f83ca`(가지 `fix/mq-consume`)를 정본(`docs/data.md` `q:{event:E}:reassess`·`q:{event:E}:verify`, `docs/streaming.md` §2.6과 '읽지 못한 레코드는 위치만 남긴다' 규칙, `docs/features/bot-defense.md` B-T12·ST-T5·ST-T6·ST-T13)과 시험 지침(`peaket-test-antipatterns`)에 대조하고, Docker로 직접 돌렸다. 이 커밋은 계획과 시험 세 파일만 바꿨고 `src`는 그대로다.

| 번호 | 판정 | 근거 |
| --- | --- | --- |
| MQ-01 ① | 닫힘 | Valkey 세계의 `reassess()`는 시험이 저장소를 들여다보는 읽기 도우미다. 플랫폼 클라이언트(RESP3, 응답 모양을 정한 새 통신 규약)는 `ZRANGE … WITHSCORES`를 `[멤버, 점수]` 짝 배열로 주므로 평평하게 읽으면 수가 반이 된다. `zsetOf`는 두 모양을 다 읽고, 모르는 모양이면 빈 집합이 되어 개수 단언에서 실패하므로 조용히 통과하는 길이 없다. 업무 로직(격리 Lua)은 건드리지 않았다. |
| MQ-01 ② | 닫힘 | 정본 `docs/data.md` `q:{event:E}:reassess`는 '점수 = Redis `TIME` 밀리초'이고, Lua(`reassess-lua.ts`)도 `TIME`으로 `now`를 읽어 `now − window` 이하를 지운다. 그래서 시드 점수를 같은 서버 시계로 쓰는 것이 정본에 맞다. `timeSlackMs`(Valkey 5,000ms)가 경계를 넓힌 것은 정당하다고 본다. ⓐ 정확한 경계(599,999ms 남음·600,000ms 지움)는 메모리 세계(`test/reassess-cap.test.ts`, `timeSlackMs` 없음 → 1)가 그대로 보고, 이번 실행에서도 통과했다. ⓑ 실제 Valkey에서는 시드부터 Lua까지 왕복 몇 번 동안 `TIME`이 흐르는데 멈출 수 없어, 옛 599,999ms 사례도 실제로는 599,999 + 흐른 시간이었고 그래서 흔들렸다. 600,000ms 쪽 사례(지워져 `ISOLATED`)는 그대로다. ⓒ 칸 길이는 Lua가 `ARGV[7]`로 받는 `REASSESS_WINDOW_MS`이고 그 값 600,000은 `test/reassess-lua.test.ts`가 정본 값으로 단언한다. 5초 여유로 놓칠 수 있는 것은 Lua가 칸을 595,000~600,000ms 사이로 잘못 셀 때뿐이고, 상수를 받아 쓰는 구조라 현실적인 결함 모양이 아니다. |
| MQ-01 ③ | 남음(구현 몫) | 구현 `services/queue-svc/src/modules/reassess/adapters/redis-waiting-isolation.ts`의 `apply`는 `HMGET cfg startsAtMs`를 부르는데 `expiresOf`는 응답을 `[필드, 값, …]` 짝으로 읽는다(`for (i = 0; i + 1 < cfg.length; i += 2)`). 값 하나짜리 배열이라 반복이 한 번도 돌지 않아 늘 '지금 + 2일' 기본값으로 떨어진다. 정본 `docs/data.md` `q:{event:E}:verify` '수명은 `q:dup`과 같다'(판매 종료 = 공연 시작 − 24시간)에 따라 공연 시작 지금 + 5일이면 verify 수명은 4일이어야 한다. 이번 실행의 실패 값 `172799993`(약 2일)이 이 결함과 정확히 맞는다. 공연 시작을 + 5일로 옮긴 것은 기본값(2일)과 두 수명(4일·5일)이 모두 달라지게 해 결함을 드러내는 쪽이라 약화가 아니라 강화다. **이 실패는 남아야 맞고, 시험은 고치지 않는다.** |
| MQ-02 | 닫힘 | 정본 `docs/streaming.md` §2.6대로 후보 소비자는 커밋이 없으면 LATEST에서 시작하고 구현도 `startAt: 'latest'`라, '구독함'과 '끝 위치를 정함' 사이에 보낸 후보를 건너뛰는 것은 운영과 같은 동작이다. 준비 레코드(Avro 머리 없는 바이트)는 운영에 없는 길이 아니다. 정본 `docs/streaming.md` '읽지 못한 레코드(역직렬화 실패 …)는 원문을 복사하지 않고 위치만 남긴다'와 플랫폼 `runBatchWorker`의 거절 처리(거절 수·위치 로그 뒤 커밋)를 그대로 지난다. 판정·격리를 만들지 않아 ST-T5·ST-T6의 판정 수·격리 RPC 수(`queueCalls`) 단언에 섞이지 않고, 시험은 경고 목록·거절 수를 단언하지 않으므로 기대값이 바뀌지 않는다. 준비 완료는 '커밋 위치 ≥ 1이고 토픽 끝과 같음'으로 기다린다(조건 대기, 250ms 간격, 1초마다 재전송). ST-T13 커밋 위치 단언을 `base + 10`·`base + 12`로 바꾼 것은 준비 레코드 수만큼 기준을 옮긴 것으로, 두 레코드를 새 소비자가 읽어야 `+ 12`가 되는 단언의 뜻은 그대로다. |

- **실행**(작업 폴더 `D:/ticketpass-fix-trust`, `6a93f83ca`, `pnpm exec turbo run build --filter=@peaket/queue-svc^... --filter=@peaket/trust-svc^...` 3/3 뒤):
  - `pnpm --filter @peaket/queue-svc test:integration test-int/reassess-isolation.int.test.ts` → **9 통과·1 실패**. 실패는 `B-T12 Valkey에서 재평가 격리 표시의 수명은 10분 칸 20분이고 verify·removed는 판매 종료 기준이다`의 `verify 수명 … expected 172799993 to be greater than 345595000` 하나뿐이고, MQ-01 ③ 구현 결함이다.
  - `pnpm --filter @peaket/trust-svc test:integration test-int/reassess-candidate.int.test.ts` → **4/4 통과**(36.8초).
  - `pnpm --filter @peaket/queue-svc test test/reassess-cap.test.ts test/reassess-lua.test.ts` → **14/14 통과**(메모리 세계의 599,999·600,000ms 정확한 경계 포함).
  - 실행 뒤 이 시험들이 띄운 컨테이너는 남지 않았다(다른 세션의 `lane4-demo` 노드는 건드리지 않음).
- **안티패턴 점검**: 고정 대기 없음(조건 대기만), 업무 로직 가짜 없음(queue gRPC 가짜는 1차 리뷰 때부터 있던 서비스 경계 대역이고 이 커밋이 바꾸지 않았다), 삼킨 오류 없음, 0개 실행 없음. 타입 탈출은 Redis 응답을 읽는 `as unknown[]` 정도로 이 커밋 전과 같은 꼴이다.
- **시험 다시 고정**: 고정. 구현 담당은 MQ-01 ③을 구현에서 고쳐 위 통합 시험 10/10을 만든다. 시험은 고치지 못한다(`docs/architecture.md` §8.6 3).

## 시험 이의

- **IO-01 `TrustVerdict.pairedEventKey`와 REASSESS 그림자 판정 — 정본 수정 완료**: 정본 `docs/api/asyncapi.yaml` `TrustVerdict.pairedEventKey`의 `x-present-when`을 `[{ shadow: [true], source: [REALTIME, HONEYPOT, SAMPLE_REVIEW, POST_LABEL] }]`로 좁혀 source REASSESS를 뺐다(`docs/api/avro/peaket/telemetry/TrustVerdict.avsc`·README·생성물도 함께). 이제 REASSESS 그림자 판정은 `shadow: true`·`pairedEventKey` 없이 인코딩된다. 계획 §3.2·§3.4와 `test/reassess-verdict.test.ts`의 모양과 정본이 맞는다.
- **IO-02 `reassess-consumer.test.ts`의 TrustVerdict 합성 — 고침**: 다른 레코드(TrustVerdict)를 거절하는 목적에 맞게 `source: REASSESS`, `pid`를 실은 계약을 지키는 판정으로 바꿨다. `journeyId`가 필요한 REALTIME PASS 대신 REASSESS를 써서 `AvroEncodeError` 없이 디코더의 레코드 이름 거절(`DESERIALIZE`) 단언을 그대로 유지한다.
- **IO-03 `reassess-cases.ts` R1·R2 사유 시험의 상한 — 고침**: 사유 시험의 회차를 `seq=400`(cap `floor(400 × 0.5%) = 2`)으로 올려 R1·R2가 모두 `ISOLATED`이고 `RAPID_REQUESTS`·`SHARED_PATTERN`이 verify에 쓰이는지 본다. `seq=200`에서 두 번째가 `CAP_REACHED`인 경계는 기존 B-T12 상한 경계 시험이 그대로 덮는다.
- **IO-04 전체 실행 시간 초과(환경) — 고침(부분)**: 전체 병렬 실행에서 모듈 적재가 몰려 생기는 지연을 흡수하도록 `reassess-consumer.test.ts`의 `beforeAll`에 30초, `reassess-grpc.test.ts`의 조립 시험에 10초의 파일별 시간 한도를 두었다. 전역 `testTimeout`·`hookTimeout`은 올리지 않아 다른 시험이 느린 것을 덮지 않는다. 기존 `block-list-source.test.ts` B-T9①의 5초 시간 초과는 이 묶음 밖 기존 시험이라 그대로 두며, 전체 trust 실행에서 그 1건만 남을 수 있다(재실행에서는 통과).
- **구현이 정본과 어긋나지 않게 둔 것**: 격리 상한은 10분 칸 총 격리 수(패턴 합계)로 셌고, REASSESS 판정에는 `pairedEventKey`를 싣지 않았다. IO-01은 정본을 고쳐 닫았고, IO-02·IO-03·IO-04는 시험 쪽에서 고쳤다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-f0421-consume-plan | deepseek-v4.1-flash | 2026-12-06T09:00+09:00 | 2026-12-06T12:00+09:00 |
| test | opencode-f0421-consume-test | deepseek-v4.1-flash | 2026-12-06T04:42:31+09:00 | 2026-12-06T06:35:06+09:00 |
| review | opencode-f0421-consume-review | deepseek-v4.1-flash | 2026-12-06T06:40+09:00 | 2026-12-06T07:00+09:00 |
| impl | opencode-f0421-consume-impl | deepseek-v4.1-flash | 2026-12-07T06:00+09:00 | 2026-12-08T12:00+09:00 |
| test | claude-mq-trust-test | claude-opus-5-5 | 2026-12-07T09:48+09:00 | 2026-12-07T10:05+09:00 |
| review | claude-mq-trust-test-review | claude-opus-5-5 | 2026-12-07T10:06+09:00 | 2026-12-07T10:15+09:00 |
| impl | claude-mq-consume-impl | claude-opus-5-5 | 2026-12-07T10:11+09:00 | 2026-12-07T10:15+09:00 |

- B등급이라 구현 리뷰 줄은 없다. `review`는 시험 리뷰다. 구현 담당은 고정된 시험을 고치지 못하고, 시험이 정본과 어긋나 보이면 `시험 이의`로 멈춘다(`docs/architecture.md` §8.6 3).
- 시각은 계획 시점의 예정이고 실제 작업 시각과 다를 수 있다. 기록 담당이 실제 시각으로 고친다.

## 7. 열린 질문

1. **지표 이름 소유 — 닫음**: 정본 §9·`docs/observability.md` §5/§8에 생산자 `trust_reassess_candidates_total{pattern}`과 별개로 소비자 `trust_reassess_candidates_consumed_total{pattern,mode,result}`·`trust_reassess_isolations_total{mode,result}`, queue `queue_reassess_isolations_total{result}`를 적었다. 패널 이름 정리는 기록·운영 담당이 정본을 보고 한다.
2. **로비·묶음의 상한 분모**: 번호 발급 전에는 `issued=0`이라 `cap=0`이고 로비 격리가 모두 `CAP_REACHED`다. 로비 참가자를 상한 분모에 넣을지, 번호 발급 전에는 격리하지 않을지 B-T12에서 확정한다.
3. **OFF 동안 소비한 후보**: OFF는 효과를 내지 않고 커밋한다. 10분 창의 후보를 나중에 적용 모드로 바꿔도 다시 처리하지 않는다. OFF를 소비 중지로 볼지, 지금처럼 "효과만 끔"으로 볼지 정한다.
4. **PASSED 재격리**: `verify`가 `PASSED`인 사람에게 새 `eventKey` 후보가 오면 지금 계획은 `ALREADY_ISOLATED`로 끝낸다. 새 패턴이면 다시 격리할지 정본에 없다. 재격리를 허용하면 `PASSED`를 `VERIFYING`으로 덮게 되므로 신중히 정한다.
5. **queue URL 없는 운영**: Kafka는 켜졌는데 `PEAKET_QUEUE_GRPC_URL`이 없을 때 시작 실패가 맞는지, 그림자만으로 뜨게 할지 정한다. 이 계획은 운영 시작 실패, local·ci·demo 소비자 끔이다.
6. **정본 개정 위치 — 닫음**: 이 계획 커밋에서 `docs/data.md` §3, `docs/streaming.md` §2.6·§5.5·§9, `docs/observability.md` §5·§8, `docs/features/bot-defense.md` §8·§13 B-T12에 반영했다. 구현은 그 값을 따른다.
7. **queue-svc 지표 — 닫음**: `queue_reassess_isolations_total{result}`를 정본 §9·`docs/observability.md` §5/§8에 적었다. 새 경보 규칙은 없다.
8. **알 수 없는 gRPC 결과**: 영구 계약 불일치를 묶음 재시도로 붙들지(파티션 멈춤), 거절로 세고 커밋할지. 이 계획은 조용히 넘기지 않기 위해 재시도로 붙든다.
9. **Docker 통합 범위**: queue-svc Valkey 시험만 이 슬라이스에 쓰고, trust-svc Kafka 통합은 게이트/후속으로 미룰지. 이 계획은 둘 다 작성만 하고 실행은 게이트로 미룬다.
