# @peaket/platform

서비스(NestJS 12 + Fastify 5)가 함께 쓰는 서버 공용 패키지다. 모든 서비스가 같은 모양의 계측, 오류 응답, 남은 시간 전파, 로그, 추적 문맥을 갖게 한다(docs/architecture.md §10, NFR-011). 게시하지 않고 `workspace:`로만 잇는다(ADR-0165).

- 만든 곳: openspec 변경 `add-service-template`(2026-11-01, wbs 0.3.1 ①, BUILD_ORDER FND-050), `add-service-logging`(2026-11-01, wbs 0.3.1 ②, BUILD_ORDER FND-060), `add-service-structure-and-request-checks`(2026-11-01, wbs 0.3.2 ①, BUILD_ORDER FND-070). 설계와 이유는 그 변경의 design.md에 있다.
- 새 서비스는 서비스 뼈대 `template/`를 복사해 시작한다(아래 '서비스 뼈대').
- 서비스는 빌드한 `dist/`를 쓴다(`pnpm --filter @peaket/platform build`). Node의 형 지우기는 데코레이터를 바꾸지 않기 때문이다.

## 쓰는 법

```ts
// main.ts. 실행: node --import @peaket/platform/telemetry/register dist/main.js
import { createService } from '@peaket/platform';
import { shutdownTelemetry } from '@peaket/platform/telemetry';
import { AppModule } from './app.module.js';

const svc = await createService({ name: 'queue-svc', module: AppModule, adminAuthz }); // 관리 역할 처리기가 있으면 identity GetAdminAuthz 포트
await svc.listen();
// 끝낼 때: await svc.close(); await shutdownTelemetry();
```

처리기에서:

```ts
import { LogPolicy, PLATFORM_LOGGER, requestLog, type PlatformLogger } from '@peaket/platform';

@Post('entries')
@LogPolicy({ entry: true, sloLatencyMs: 50 }) // 진입 경로, 이 경로의 SLO 지연
async enter() {
  requestLog().set({ queuePhase: 'waiting' });
  requestLog().identify({ sessionId }); // 원문은 남지 않고 sidRef만 남는다
  requestLog().dependency('redis', ms);
}
```

요청 검사와 허용 역할(모든 처리기에 `@Roles`가 있어야 시작한다, AZ-T1):

```ts
import { AcceptTextPlain, ContractBody, ContractHeaders, ContractRouteSchema, CurrentPrincipal, Roles, type Principal } from '@peaket/platform';
import { CreateEventHoldBody, CreateEventHoldHeader } from '@peaket/contracts/openapi/seats';

@Post('holds')
@Roles(['fan'], { scopes: ['ticket:buy'] })
hold(@ContractHeaders(CreateEventHoldHeader) h: Headers, @ContractBody(CreateEventHoldBody) body: Body, @CurrentPrincipal() me: Principal) {}

// 핫패스: Zod 파이프 대신 Fastify 경로 스키마(같은 계약 Zod)
@Post('entries')
@Roles(['fan'], { scopes: ['ticket:buy'] })
@AcceptTextPlain()
@ContractRouteSchema({ body: CreateQueueEntryBody, responses: { 201: CreateQueueEntryResponse } })
enter() {}
```

한 번만 처리할 쓰기(멱등 키, docs/api/guidelines.md §4)와 같은 트랜잭션의 Outbox 사건:

```ts
import { IdempotencyRequest, IdempotencyStore, Idempotent, writeOutbox } from '@peaket/platform';

// 받는 층: 키가 없거나 틀리면 인증 가드 바로 뒤에 400 idempotency-key-invalid
@Post('orders')
@Roles(['fan'], { scopes: ['ticket:buy'] })
@Idempotent({ operation: 'CREATE_ORDER' })
create(@ContractBody(Body) body: Body, @IdempotencyRequest() once: IdempotencyRequest) {}

// 어댑터: 키 행(첫 쓰기) → 업무 → Outbox(마지막 문장)를 한 트랜잭션에
const store = new IdempotencyStore({ clock });
await database.transaction((tx) =>
  store.run(tx, once, {
    execute: async () => {
      /* 업무 쓰기 */
      await writeOutbox(tx, clock, [{ topic: 'trade.orders', key: eventId, payload }]);
      return { resultRef: orderId, value: order };
    },
    replay: async (orderId) => loadOrder(tx, orderId), // 같은 키·같은 지문: 처음 결과
  }),
);
```

Outbox 릴레이 Deployment(`<서비스>-outbox-relay`, 복제 2)는 서비스와 같은 이미지를 다른 시작 명령(`node --import @peaket/platform/telemetry/register template/dist/relay.js`)으로 띄운다. 전체 모양은 서비스 뼈대의 `template/src/relay.ts`이고, 배포는 공용 차트 `deploy/charts/peaket-service`의 `outboxRelay`다(BUILD_ORDER FND-110):

```ts
const config = loadOutboxRelayProcessConfig('purchase-svc', process.env); // PEAKET_POD·두 DB 주소·브로커가 없으면 던진다
const relay = await startOutboxRelayProcess({ service: 'purchase-svc', database, maintenanceDatabase, publisher, leaseApi: inClusterLeaseApi(config.leaseName) });
await relay.listen(); // 관리 포트 /metrics·/ready·/livez
process.once('SIGTERM', async () => { await relay.stop(); /* 그 뒤 생산자·DB를 닫는다 */ });
```

| 내보내는 것 | 하는 일 | 정본 |
| --- | --- | --- |
| `createService` | 시작 설정을 검사하고, 앱 포트(NestJS·Fastify)와 관리 포트(`/metrics`)를 만든다. 요청마다 네 신호를 재고 요청 맥락(trace-id, 남은 시간)을 열며, 요청이 끝나면 정규 로그 줄 하나를 쓴다. `logger`(서비스 로거)와 `logs.setSampleOneIn`(정상 줄 표본 비율)을 돌려준다 | docs/observability.md §3·§7 |
| `redisTenantRateLimiter`·`TenantRateLimitPort`·`tenantRateLimitKey` | 파트너 테넌트당 600회/분 공용 가드. 세션·캐시 Redis의 `rl:tenant:{tenantId}`를 Lua 한 번(`INCR`·첫 증가 `PEXPIRE` 60초·`PTTL`)으로 세고, 601번째부터 429 `about:blank`·`Retry-After`·`no-store`다. 판정이 20ms [가정] 안에 끝나지 않거나 Redis가 실패하면 세지 않고 통과한다(열림). `createService`의 `tenantRateLimit`으로 넘기고, local·ci 밖에서 파트너 역할 처리기에 이 값이 없으면 시작하지 않는다 | docs/api/guidelines.md §6, docs/data.md §3·§5 |
| `requestLog()`·`LogPolicy` | 정규 로그 줄에 회차·결제사·대기 단계·플래그·의존성 소요·가명을 더하고, 표본과 관계없이 남길 응답을 표시한다. `LogPolicy`는 경로의 진입 경로 표시와 SLO 지연 | docs/observability.md §6·§7, ADR-0069·0125 |
| `PLATFORM_LOGGER`·`createPlatformLogger` | 서비스 로거(Pino). 요청 안이면 `traceId`·`spanId`를 넣고, 연락처·인증 값·결제 값·원문 식별값 칸을 가린다 | docs/observability.md §7 |
| `ipPrefix`·`LogPseudonymizer` | IP 앞부분(IPv4 /24, IPv6 /48)과 로그 가명(HMAC-SHA256 앞 16바이트) | ADR-0053 결정 1 |
| `createExternalHttpClient` | 외부 제공자 호출. span은 경로 틀로 만들되 `traceparent`·`tracestate`·`baggage`를 싣지 않고, 리디렉트를 따르지 않으며, 시간 초과는 min(상한, 남은 시간)이다. `params`는 경로의 자리를 채우는 값이고 조회 조건은 `query`로 준다. 자리가 없는 `params`는 보내지 않고 던진다 | docs/observability.md §6, docs/api/guidelines.md §5, V-T31, ASVS 14.2.3·15.3.2 |
| `withoutTracePropagation` | 그 안의 요청에는 추적 문맥을 싣지 않는다(PEAKET 밖을 부르는 다른 클라이언트) | docs/observability.md §6 |
| `ProblemError` | 이름 붙은 오류. 계약의 오류 목록에 있는 이름만 받고 상태 코드와 제목은 목록에서 온다(ADR-0723). 전역 필터가 RFC 9457 Problem 본문(`application/problem+json`)으로 바꾼다. 도메인 층은 `@peaket/platform/named-problem`의 `NamedProblem`을 이어받아 던지고 받는 층이 `ProblemError.from`으로 바꾼다. 정상 분기(예: 좌석 경합 409)는 `normalBranch: true`로 표시한다 | docs/api/guidelines.md §2 |
| `RequestValidationError`·`parseRequestPart` | 요청 검사 실패(400 `validation-failed`). 틀린 칸을 `errors`에 싣는다 | ADR-0723 |
| `currentDeadline()` | 지금 요청의 남은 시간. `budgetFor(상한)`은 다음 호출에 줄 시간, `ensure(필요한 시간)`은 모자라면 504 `deadline-exceeded`를 던진다 | docs/api/guidelines.md §5 |
| `CLOCK`·`fakeClock` | 주입하는 시계(벽시계·단조 시계)와 시험용 시계 | 시간 의존 로직은 Clock 주입 |
| `emitOpenApi`·`contractSchema` | CI 안에서만 서비스 OpenAPI 문서를 파일로 뽑는다(미리 보기 모드라 제공자를 만들지 않는다). `contractSchema`는 계약 Zod를 swagger 데코레이터용 스키마로 바꾼다. 기본은 입력 기준이라 계약과 같은 모양이 된다(`{ io: 'output' }`은 기본값이 채워진 뒤의 모양). 실행 중인 서비스는 문서 경로를 내지 않는다 | D-T38, docs/devops.md §3.1 |
| `LATENCY_BUCKETS_SECONDS` | 지연 히스토그램 표준 칸 22개. 개별 서비스가 바꾸지 않는다 | docs/observability.md §8 |
| `validateMetricRegistry`·`isForbiddenMetricLabel`·`describeMetricViolations` | 지표 규칙 검사. 라벨 이름을 소문자로 바꾸고 `_`·`-`를 뺀 뒤 금지 이름(계정·세션·순번·좌석·IP·User-Agent·주문 번호 꼴, `token`·`ip`로 끝나는 이름)과 견주고, 지표·라벨 이름 규칙과 Counter의 `_total`을 본다. `listen`이 듣기 전에 서비스 레지스트리 전부를 보고, 어기면(등록 지표가 0개여도) 지표 이름과 라벨을 모두 든 `PlatformConfigError`로 시작하지 않는다(환경과 관계없이) | docs/observability.md §8, ADR-0334 결정 6, C-T76 |
| `@ContractBody`·`@ContractQuery`·`@ContractParams`·`@ContractHeaders` | 계약 생성 Zod로 요청을 검사하는 매개변수 장식자(Zod 파이프). 쿼리·경로·머리는 검사 전에 계약 형식대로 문자열을 바꾸고, 겹친 쿼리는 400이다. 실패는 `about:blank` 400 | docs/api/guidelines.md §1·§2, ASVS 15.3.7 |
| `@ContractRouteSchema`·`contractRouteSchema` | 핫패스의 Fastify 경로 스키마(`@RouteSchema()` 대신 처리기에 단다. 함수는 스키마만 만든다). 플랫폼 검사기는 형 바꾸기·정의 밖 칸 지우기를 하지 않아 Zod 파이프와 같게 거르고, 실패는 인증 가드가 신원을 판정한 뒤 400으로 낸다. 닫지 않은 객체의 정의 밖 칸은 처리기까지 오므로 쓸 칸을 골라 쓴다. 같은 처리기에 Zod 파이프를 함께 달지 않는다. NestJS의 `@RouteConfig()`도 함께 달지 않는다(경로 설정을 통째로 덮어 플랫폼 표시가 빠진다. 그래도 검사는 하고 익명 요청이 401 대신 400을 받는다, 마지막 확인 2026-11-01) | ADR-0023, V-T41 표본 묶음 |
| `@AcceptTextPlain()` | 그 경로만 `text/plain` 본문을 JSON으로 읽는다. 그 밖의 경로와 `application/json` 밖 형식은 415 | asvs/delivery.md 3.5.2, ADR-0065 |
| `@Roles`·`@CurrentPrincipal`·`currentPrincipal` | 처리기의 허용 역할(authz-matrix §5.5 값, `scopes`, 위험 작업 `fresh`)과 판정한 요청자. 신원은 게이트웨이 머리, 관리 역할·테넌트는 요청마다 `adminAuthz`(5초 캐시) | ADR-0172, authz-matrix §5.2 |
| `service.auth.terminateSession` | 세션 종료 사건을 받아 종료 세션 목록(종료 시각 + 15분)에 넣고 역할 캐시를 지운다 | identity §3, ASVS 7.4.1 |
| `createDatabase`·`databaseModule`·`DATABASE` | node-postgres 풀과 Drizzle. 풀 대기 한도(핫패스 100ms·일반 1초)를 넘으면 429 `server-busy`. `transaction(fn, { tenantId, statementTimeoutMs, isolationLevel })`은 첫 문장에서 `SET LOCAL`로 건다 | architecture §5, ADR-0037·0070·0083, authz-matrix §5.3 |
| `serverBusy` | 자기 과부하 거절 Problem(429, `Retry-After` 1초) | docs/api/guidelines.md §2 |
| `@Idempotent`·`@IdempotencyRequest` | 멱등 키(따옴표 없는 UUID v4)를 신원 판정 뒤·모양 검사 전에 보고(400 `idempotency-key-invalid`), 계정 × 작업 범위와 요청 지문(SHA-256(메서드 LF 경로와 쿼리 LF 본문 바이트))을 처리기에 준다. 두 검사 길의 Nest 장식자는 머리 스키마에서 이 머리를 뺀다. 계약이 키를 요구하는 처리기에 빠뜨리거나 공개 역할 처리기에 달면 시작 실패 | guidelines §4 |
| `IdempotencyStore`·`idempotencyRecordTable`·`deleteExpiredIdempotencyRecords` | 멱등 기록(`idempotency_record`)을 업무와 같은 트랜잭션에. 다른 지문 422 `idempotency-key-reused`, 처리 중 1초 [가정] 뒤 409 `idempotency-request-in-progress`, 24시간 [가정] 보관과 나눠 지우기 | ADR-0146 결정 1 |
| `rawBodyOf` | 플랫폼 본문 해석기가 남긴 해석 전 본문 바이트(지문·구매 세션 요청 서명) | guidelines §4 |
| `writeOutbox`·`CONTROL_TOPICS` | Outbox 행(UUIDv7 ID, 추적 머리)을 같은 트랜잭션의 마지막 문장으로 넣는다. 제어 사건도 같은 길이다 | ADR-0116 결정 3, ADR-0143 결정 3 |
| `OutboxRelay`·`OutboxRelayMetrics`·`OutboxPublisher` | 폴링 릴레이(리더만, `FOR UPDATE` `seq` 순서 500행, 보내기 10초 상한, 실패하면 0.1~5초 늘려 쉬기)와 지표 일곱. 보내기 포트의 Kafka 어댑터는 `@peaket/platform/stream-worker`의 `kafkaOutboxPublisher` | ADR-0116 결정 3·5 |
| `LeaseElector`·`kubernetesLeaseApi`·`inClusterLeaseApi` | 쿠버네티스 Lease로 리더 하나(12초·갱신 한도 8초·다시 시도 2초 [가정]) | ADR-0116 결정 2 |
| `startOutboxRelayProcess`·`loadOutboxRelayProcessConfig` | 서비스별 Outbox 릴레이 프로세스. Lease `<서비스>-outbox-relay`의 리더만 릴레이와 정비 반복을 돌고(리더가 되면 정비를 바로 깨운다), 관리 포트로 `/metrics`·`/ready`·`/livez`를 낸다. 끝낼 때 보내던 묶음을 마치고 정비를 멈춘 뒤(정비 일에 멈춤 신호, 10초 [가정] 한도 `RELAY_PROCESS_DEFAULTS.stopTimeoutMs`) Lease를 놓는다. 설정 넷(`PEAKET_POD`·`PEAKET_OUTBOX_DATABASE_URL`·`PEAKET_MAINTENANCE_DATABASE_URL`·`PEAKET_KAFKA_BROKERS`)이 없으면 이름을 모두 대며 시작하지 않는다 | ADR-0116 결정 1·2, V-T28 |
| `ensureOutboxPartitions`·`dropExpiredOutboxPartitions`·`outboxHealth` | Outbox 일 파티션(KST 하루 ID 범위) 7일 앞까지 만들기, 정비 시간에 3일 지난 것 지우기(보내지 않은 행이 있으면 남김), 지연·파티션 지표 값. 표 주인이 아닌 정비 연결은 DDL 대신 주인의 함수(`template/migrations/0004`)를 부른다 | docs/data.md §2·§4의 7번, ADR-0458 |
| `uuidv7`·`uuidLowerBound` | 주입한 시계의 UUIDv7과 ID 범위 경계 | docs/data.md §2 |
| `kafkaProducerConfig`·`kafkaConsumerConfig`·`KAFKA_REQUIRED` | Kafka 필수 설정(생산자 `acks=all`·멱등·동시 5·`murmur2_random`·전달 상한 Outbox 릴레이 10초·그 밖 5초, 소비자 자동 커밋 끔·`cooperative-sticky`·세션 45초·`classic`). 덧붙일 설정에 필수 이름이 있으면 예외. 정적 검사는 `tools/ci/check-kafka-settings.mjs`(D-T45) | ADR-0142 결정 3, docs/streaming.md §2.6 |
| `KeyedPartition`·`TransientError`·`isTransientError` | 파티션 하나의 키 단위 처리(같은 키 차례대로, 다른 키 32개 [가정]까지 동시에, 커밋 위치는 끝나지 않은 가장 작은 오프셋), 같은 결과일 실패 5회 [가정] 뒤 보류와 같은 키 뒤 사건 보류, 일시 실패는 파티션 멈춤 | ADR-0142 결정 1·2 |
| `heldEventTable`·`drizzleHeldEventStore`·`reprocessHeldEvents`·`heldEventCounts`·`deleteReprocessedHeldEvents` | 보류 표 `held_event`, 다시 처리(RB-11, 업무 키마다 들어온 순서), 보류 수, 다시 처리한 지 7일 [가정] 지난 행 지우기 | docs/data.md §4의 15번 |
| `startControlSync`·`SettingsStore`·`ControlState`·`Readiness`·`controlEventCodec` | 시작 작업 셋(제어 상태·설정 끝까지·종료 세션 15분 되감기)과 준비 표시(관리 포트 `/ready`), Kafka 없으면 30초 [가정] 뒤 준비와 `control_sync_lagging`, 2초 [가정] 다시 맞춤, 설정 판(occurredAt)·지우는 표시·만료, 이 서비스의 로그 수준 설정 적용, 정상 로그 줄 표본 설정(`PLATFORM:LOG_SAMPLING:*`·`:<서비스 이름>`, 서비스 이름 쪽이 먼저)을 `service.logs.setSampleOneIn`으로 바로 적용하고 만료되면 `PEAKET_LOG_SAMPLE_ONE_IN`으로 돌림(같은 `eventKey`는 한 번, 범위·갈래·`oneIn` 1~10,000·`expiresAt`이 틀리면 버리고 경고 줄 `LOG_SAMPLING 값 무시`, 값 해독은 `logSamplingValue`), 종료 세션 → `service.auth.terminateSession`(종료 시각을 읽지 못하거나 믿을 범위 밖이면 받은 때부터. 범위는 그 레코드의 Kafka 시각 기준). 읽지 못한 레코드는 건너뛰고, 건너뛴 레코드와 종료 시각을 받은 때로 바꾼 종료 사건을 `control_sync_skipped_total{service,topic,reason}`(`unreadable`·`time_replaced`)으로 센다. 운영 JSON 해독기 `controlEventCodec`은 종료 사건의 `sessionId`만 꼭 읽고(이유 값은 보지 않는다) 시각은 ISO 글·밀리초 수를 받는다. local·ci 밖에서 신원 역할(public 말고) 처리기가 있는데 아래 `startServiceControlSync`를 부르지 않으면 `listen`이 `PlatformConfigError`로 시작하지 않는다 | ADR-0103 결정 2·3·4, ADR-0333 결정 3·4, ADR-0334 결정 2, D-T29, I-T3, C-T75 |
| `ensureMonthlyPartitions`·`dropMonthlyPartitions`·`monthlyPartitionsAhead`·`analyzeTable` | 회차 ID(UUIDv7)·발송 시각 범위 월 파티션(KST 그달 1일, 3개월 [가정] 앞, 첫 파티션 포함), 조건부 지우기, 부모 표 ANALYZE. 표 주인이 아니면 위와 같은 함수 길이다. 지우지 못한 파티션은 `DropResult.errors`에 SQLSTATE를 남기고 `describeDropFailures`가 글로 적는다 | ADR-0086 결정 4, ADR-0458 |
| `takeStatSnapshot`·`statSnapshotTable` | 매일 `pg_stat_user_tables`·`pg_stat_user_indexes` 스냅샷(하루 한 벌, 90일 [가정]) | ADR-0086 결정 7 |
| `deleteExpiredRows`·`retentionOverdueSeconds`·`reindexBloatedIndexes` | 보존 기한 나눠 지우기(1만 건 [가정]씩 자식 먼저, 0.5초 쉬기, 지키는 선·정비 시간 끝), 기한 넘김 시간, 부푼 B-tree 인덱스 `REINDEX CONCURRENTLY`(`pgstattuple`) | ADR-0114 결정 3 |
| `ackAndTrimStream`·`expireStreamAfterSale` | Redis Stream 확인 뒤 `XTRIM MINID`(확인하지 않은 항목은 남김), 키 수명 판매 종료 + 1일 [가정]. 명령 보내기 포트(`sendCommand`)만 받는다 | ADR-0070, docs/data.md §3 |
| `MaintenanceRunner`·`platformMaintenanceTasks`·`monthlyPartitionTasks`·`retentionTask`·`reindexTask` | 정비 반복(릴레이 프로세스의 Lease 리더, 10분 [가정]마다, 매일 일과 정비 시간 일, 지표. 실패 수는 일마다 0에서 시작한다) | docs/data.md §2 |
| `createCircuitBreaker`·`isBreakerFailure`·`dependencyUnavailable` | 의존성마다 차단기(opossum 10은 상태만, 판정은 감싸개). 10초 창에 끝난 호출 20건 이상·실패 50% 이상이면 열림·5초 뒤 시험 호출 하나 [가정], 열리면 503 `dependency-unavailable`과 `Retry-After`. 시험 호출이 5초 [가정](`trialTimeoutMs`) 안에 끝나지 않으면 다시 열고, 열릴 때 진행 중이던 호출은 판정에 넣지 않는다. 동시 호출 상한(`maxConcurrent`)을 넘으면 429 `server-busy`, 남은 시간이 없으면 504. 업무 거절(4xx·gRPC 업무 코드)은 실패로 세지 않는다. 지표 `circuit_breaker_state`·`circuit_breaker_rejected_total` | ADR-0009 결정 2·5, guidelines §2 |
| `@PurchaseSigned`·`@CurrentPurchaseSession`·`PurchaseSessionPort`·`purchaseRequestKey`·`purchaseMac`·`purchaseMacInput` | 구매 세션 쓰기 요청의 `X-Purchase-Seq`·`X-Purchase-Mac` 확인(멱등 키 형식 뒤·모양 검사 전, 틀리면 401, 서명이 틀리면 일련번호를 올리지 않음). 두 검사 길의 Nest 장식자는 머리 스키마에서 두 머리를 빼고, 계약이 요구하는데 빠뜨리거나 공개 역할 처리기에 달거나 포트(`createService`의 `purchaseSessions`)가 없으면 시작 실패. 요청 인증 키는 HKDF-SHA256 32바이트. 시험 벡터 `docs/api/vectors/purchase-request-mac.v1.json`(화면과 같은 파일). 거절 지표 `purchase_request_rejections_total{reason}` | ADR-0050 결정 8, frontend §5.3 |
| `createGrpcClient`·`grpcChannelOptions`·`grpcServerOptions`·`grpcTarget`·`peaketGrpcInterceptor` | 서비스 사이 gRPC 클라이언트를 만드는 유일한 함수. 서비스 설정에 부하 분산 방식만(`service` pick_first·`headless-round-robin` round_robin), DNS 서비스 설정 끔, 의존성마다 따로 연결, `grpc.enable_retries` 없음(투명 재시도만), 잠긴 이름 덮어쓰기 예외. 가로채기가 데드라인(남은 시간·호출 상한)·호출 span·추적 머리·`dep` 소요를 맡는다. 자격 증명은 평문(파드 사이 mTLS는 메시) | ADR-0082 결정 4, guidelines §5 |
| `startGrpcServer`·`GRPC_SERVER_DEFAULTS` | 업무 gRPC 포트 시작과 우아한 종료. 서버 설정은 `grpcServerOptions(config.grpcLbProfile)`(`headless-round-robin`이면 연결 수명 30초 [가정]), 내부 토큰 검사(`internal`). `close()`는 새 호출을 받지 않고(`tryShutdown`) 처리 중인 호출을 `drainMs`(기본 10초 [가정]) 기다린 뒤에만 끊고(`forceShutdown`), 호출이 먼저 끝나면 바로 돌아온다. `metrics`를 주면 호출마다 `rpc_server_call_duration_seconds{service, method, code}`(등록 밖 메서드는 `method="unknown"`, 끊긴 호출은 `CANCELLED`). 서비스 여섯의 `src/grpc-server.ts`는 이것을 부르는 얇은 파일이다 | docs/devops.md §6.4 ②, D-T27, docs/observability.md §3 |
| `shutdownInOrder`·`onSigterm` | 종료 차례: 멈추기(gRPC 마감·돌던 일) → 받는 쪽 멈추기(drain) → 앱 닫기(`app.close()`가 모듈 종료 훅을 부른다) → 연결 닫기. 앞 단계가 실패해도 다음 단계를 하고 같은 steps로 두 번 불러도 한 번만 한다. `onSigterm`은 SIGTERM에 한 번만 부르는 감싸개다. NestJS `enableShutdownHooks()`는 켜지 않는다 | docs/devops.md §6.4 ③ |
| `startErrorReporting`·`flushErrorReporting`·`service.errorReporting` | 서버 오류 수집(Sentry 호환 받는 곳, `@sentry/core`만 싣는다. 자기 OpenTelemetry 설정·자동 계측이 없다). `createService`가 켜고(`PEAKET_SENTRY_DSN`이 비거나 꼴이 틀리면 끄고 시작 로그 `kind: error-reporting` 한 줄), 공용 예외 필터의 이름 없는 5xx, 처리되지 않은 예외·거절, 서비스 로거의 error·fatal 줄(같은 실패는 10분 [가정]에 한 번, ADR-0663)만 보낸다. 작업자처럼 `createService`를 쓰지 않는 프로세스는 `createReportingLogger`로 로거를 만든다(4xx·정상 분기 거절·이름 붙은 Problem은 보내지 않는다). 수집 설정 잠금(사용자 정보·쿠키·머리·본문·쿼리 모으지 않음, 사건 칸 거름 뒤 `redactDeep` 가림, 사용자는 `accountRef`만, 태그 `traceId`·`service`·`route`)은 바꾸지 못한다. 보내는 요청은 추적 문맥을 싣지 않고 span을 만들지 않으며, 받는 곳이 멈추면 버린다. 서비스 `close`와 `shutdownInOrder`가 남은 사건을 2초 [가정]까지 보낸다 | docs/observability.md §11, ADR-0356 결정 4, V-T39 ① |
| `maskPiiText`·`PII_TEXT_PATTERNS` | 글 속 개인정보 꼴(이메일·카드 번호·전화번호·예금주 조회 경로의 계좌번호)을 `[REDACTED]`로 바꾼다. 꼴의 원천은 `src/pii-patterns.json` 하나이고 게이트웨이 수집기의 2차 마스킹 문장도 이 파일에서 만든다(`node tools/ci/collector-config.mjs --write`, docs/observability.md §7 '2차 마스킹 정규식 원천'). 서버 span에는 SLO 지연을 넘은 요청에만 `peaket.slo.exceeded`를 단다(꼬리 표본 정책 ③, §1) | docs/observability.md §1·§7, F-01-3 |
| `maskLongPiiText`·`PII_TEXT_LIMIT` | 오류 사건의 글 가림. 4,096자로 먼저 자르고 `maskPiiText`를 건 뒤, 잘렸으면 끝 토막을 버린다. 누구나 보내는 긴 글에는 이것을 쓴다 | docs/observability.md §7 '오류 수집 가림 꼴' |
| `rebuildBrowserEvent`(하위 경로 `@peaket/platform/browser-event`) | 브라우저 오류 사건을 허용 칸만으로 새로 만든다(화면 주소 → 경로 틀). 브라우저와 `telemetry-ingest`가 함께 쓴다 | docs/observability.md §11 |
| `startDiagnose`·`DIAGNOSE_DEFAULTS`·`s3EvidenceStore` | 진단 수집(RB-31). 주석 `peaket.io/diagnose=<report|heap>@<UTC 시각>`을 Downward API 파일에서 5초 [가정]마다 읽어 준비 내림(`diagnosing`)·새 일 멈춤 → 40초 [가정] 기다림(준비 프로브 5초 × (6회 + 1) + 여유 5초) → 진행 중 일 10초 [가정] 마감 → `/diag/.diagnose-handled`에 `<값> started` → 보고서(환경 변수·네트워크 칸 없음) → `heap`이면 (메모리 한도 − RSS) > 2 × 쓰는 힙일 때만 힙 스냅샷(`*.partial`로 쓰고 끝나면 이름 바꿈) → 증거 버킷에 `<서비스>/<파드>/<요청 시각>/<파일>`로 올리기 → 올린 파일만 지우기 → 표시 파일에 처리한 값 → 끝내기. 시각은 분·초·밀리초 세 자리까지 적은 UTC다. 표시 값과 같으면 되풀이하지 않고, `started`로 남았으면 되풀이하지 않고 `interrupted`로 센다. 형식이 틀린 값은 값마다 경고와 `invalid_request` 한 번. 시작하자마자 `process.report`의 환경 변수·네트워크 빼기를 켜고, `/diag`에 남은 파일을 올리고 지운다(남은 `.json` 보고서는 씻은 뒤 올리고 읽지 못하면 올리지 않는다, 남은 `*.partial`은 지운다). S3는 표준 재시도 3번. 지표 `diagnose_collections_total{service, result}`. `createService`가 환경 값으로 켠다(아래 설정). 증거 저장소는 파일 올리기(`put`)와 바이트 올리기(`putBytes`, `EvidenceBytesStore`, 증거 수집기가 쓴다) 모두 보존 태그 `EVIDENCE_RETENTION_TAG`의 standard 값을 머리 `x-amz-tagging`에 싣는다(값과 보존 일수의 정본은 docs/observability.md §9 '진단 증거' 행, 기능 F-01-1) | ADR-0070 결정 1, D-T18 ①, D-T52 ②, ASVS v5.0.0-14.2.1·14.2.2·14.2.4 |
| `canonicalizeRunbook`·`parseRunbookControl`·`verifyRunbookControl`·`withRunbookControl`·`MemoryRunbookReplayGuard`·`runbookOperatorKeysFromEnv`·`runbookGateConfigFromProcess` | 비상 런북 제어 묶음(F-02-7): RFC 8785 정규화, 모양·요청 대조·ECDSA P-256 서명·역할(정지 commander 1명·재개 commander 2명·그 밖 운영자 2명)·5분 창, commandId 재생/충돌/동시 예약, 거부 보안 이벤트, `PEAKET_RUNBOOK_COMMANDER_KEYS` 공개키와 prod commander 2명 검사. 받는 쪽 네 서비스가 쓰고, CLI는 `packages/platform`의 같은 코드로 보내기 전에 다시 본다 | ADR-0053 결정 11, ADR-0095, C-T28, ASVS 4.1.5·16.3.3·16.5.2 |

하위 경로:

| 경로 | 하는 일 |
| --- | --- |
| `@peaket/platform/telemetry` | `startTelemetry`·`shutdownTelemetry`. OTel Node SDK를 시작하는 유일한 곳(docs/devops.md §4.4). NestJS를 읽지 않아 앱 서버도 쓸 수 있다. 같은 출처 앱 서버(web·partner의 `instrumentation.ts`)는 `@peaket/platform/telemetry/app-server`의 `startAppServerTelemetry`로 자동 계측 없이(Next.js가 요청 span을 만든다) 앱 서버 모드(`untrusted`)만 시작하고 `PEAKET_TRACE_INBOUND`가 다른 값이면 던진다. 앱 서버 모드는 게이트웨이가 옮긴 브라우저 값 `x-peaket-browser-traceparent`(`BROWSER_TRACEPARENT_HEADER`)를 먼저, 없으면 `traceparent`를 링크 후보로 읽는다(docs/observability.md §6, V-T31 ②, BUILD_ORDER HOT-400) |
| `@peaket/platform/telemetry/register` | `--import`로 읽는 등록 파일. 환경 변수로 `startTelemetry`를 부른다 |
| `@peaket/platform/stream-worker` | Kafka 클라이언트(`@confluentinc/kafka-javascript`)를 쓰는 유일한 곳: `createKafkaProducer`·`createKafkaConsumer`·`createKafkaAdmin`(필수 설정으로만), Outbox 보내기 어댑터 `kafkaOutboxPublisher`(생산 span이 쓴 요청에 링크), 키 단위 소비자 실행기 `runKeyedConsumer`(소비 span, 1초 커밋, 넘기기 전 마치기), 방송형 읽기 `kafkaBroadcastSource`, `withTraceHeaders`·`withConsumerSpan`, 서비스의 제어 토픽 소비 도우미 `startServiceControlSync`(시작 파일이 `createService` 뒤 `listen` 전에 부르고 서비스를 닫은 뒤 `close`, 설정은 `controlSyncConfigFromEnv`: 브로커가 없으면 local·ci만 경고 한 줄로 끄고 그 밖은 시작 실패, 파드 이름 `PEAKET_POD` → `HOSTNAME` → 호스트 이름 64자, ADR-0333 결정 2. 신원 처리기가 없는 서비스는 `{ sessions: false }`로 설정 토픽만 읽고 종료 세션 소비 표시를 세우지 않는다, ADR-0334 결정 2) |
| `@peaket/platform/avro` | 사건을 내는 서비스의 공용 Avro 인코더(ADR-0357): `createAvroEncoder`(asyncapi 모양 사건 → Confluent 형식 바이트, 주제 `<토픽>-<레코드 전체 이름>`의 ID는 설정에서, 날짜·시각 변환·필수·`x-present-when`·열거 검사, 실패는 값 없는 `AvroEncodeError`), 설정 읽기 `readSchemaIdsFile`(`PEAKET_SCHEMA_IDS_FILE`), 시작 확인 `checkProducerSchemas`(다름·404는 시작 실패, 닿지 못하면 경고와 게이지 `schema_startup_check_unavailable{subject}`, 준비 상태에 넣지 않음), 레지스트리 조회 `schemaRegistrySource`. Kafka 네이티브 모듈 없이 `avsc`만 싣는다 |
| `@peaket/platform/testing` | V-T31 ③ 탐침 `probeTraceHeaders`. 외부 어댑터의 시험이 모의 서버가 받은 헤더에 추적 헤더가 없는지 본다. 텔레메트리를 시작하지 않은 채 부르면 실패한다. 제어 사건 JSON 대역 `jsonControlCodec`(Avro 디코더는 BAS-030) |
| `@peaket/platform/migrations` | DB 마이그레이션 공용 실행기 `runMigrations`(docs/devops.md §7.2 '도구 판정과 실행기 계약'). 서비스 `scripts/migrate.mjs`가 DDL 역할 직접 주소로 부른다. 파일 순서·체크섬 기록 표·잠금·문장 시간 한도·드라이런을 지키고, 새로 적용한 파일이 있으면 `afterMigrate`(첫 파티션 만들기)를 같은 실행에서 부른다. `rolesFile`(서비스 `db/roles.sql`)을 주면 드라이런이 아닌 매 실행 끝에 한 트랜잭션으로 다시 적용한다(멱등이어야 한다). 앱만 되돌려 DB가 이미지보다 앞서 있으면 이미지의 파일이 모두 같은지만 확인하고 아무것도 바꾸지 않고 성공하며(`ahead`에 앞선 파일 이름), 되돌리기 하한(`-- peaket:rollback-floor`)보다 앞선 이미지는 `ROLLBACK_BLOCKED`로 막는다(ADR-0467). 연결이 필요 없는 `assertDirectDatabaseUrl`·`readMigrationFiles`·`planMigrations`도 낸다 |

## 설정(환경 변수)

| 이름 | 기본값 | 뜻 |
| --- | --- | --- |
| `PEAKET_ENV` | 없음(운영으로 본다) | `local`·`ci`·`demo`·`staging`·`prod` |
| `PEAKET_DEBUG_ERRORS` | `false` | `true`면 Problem에 `debug`(예외 이름·스택 요약)를 싣는다. `local`·`ci`가 아니면 시작하지 않는다 |
| `PORT` | 8080 | 앱 포트 |
| `PEAKET_MANAGEMENT_PORT` | 9464 | 관리 포트(`/metrics`·`/ready`·생존 프로브 `/livez`). 앱 포트와 달라야 한다 |
| `PEAKET_MAX_DEADLINE_MS` | 15000 | 받은 남은 시간(`x-peaket-deadline-ms`)의 상한 |
| `PEAKET_LOG_PSEUDONYM_KEY` | 없음 | 로그 가명 키(base64로 32바이트, External Secrets Operator가 넣는다). `demo`·`staging`·`prod`에서 없으면 시작하지 않는다 |
| `PEAKET_LOG_SAMPLE_ONE_IN` | 10 | 정상 줄 표본 'N건에 1건'(평시 10%) |
| `PEAKET_LOG_SLO_LATENCY_MS` | 500 | 경로에 SLO 지연을 적지 않았을 때 전수로 남기는 지연(NFR-011) |
| `PEAKET_LOG_LEVEL` | `info` | 서비스 로거 수준. 정규 로그 줄은 이 값과 관계없이 `info`부터 낸다 |
| `PEAKET_GRPC_LB_PROFILE` | `service` | 서비스 사이 gRPC 부하 분산 프로필. `headless-round-robin`은 메시 없는 로컬 측정 전용이라 `local`·`ci`가 아니면 시작하지 않는다 |
| `PEAKET_GRPC_PORT` | 50051 [가정] | 업무 gRPC 포트(`config.grpcPort`). 1~65535 정수이고 0(빈 포트)은 `local`·`ci`만 받는다. 틀리면 시작하지 않는다. ticket-svc·payment-svc는 자기 설정도 읽는다(ticket-svc 기본 50052) |
| `PEAKET_DIAG_ANNOTATIONS_FILE` | 없음 | 진단 주석을 담은 Downward API 파일(차트는 `/etc/podinfo/annotations`). 없으면 진단 수집을 켜지 않는다 |
| `PEAKET_DIAG_DIR` | `/diag` | 보고서·힙 스냅샷·처리 표시 폴더(차트의 emptyDir, 크기 한도는 메모리 한도의 두 배 [가정]) |
| `PEAKET_DIAG_BUCKET`·`PEAKET_DIAG_S3_ENDPOINT` | 없음 | 진단 증거 버킷과 흉내 서버 주소(local·ci의 moto S3). 주석 파일이 있는데 버킷이 없으면 `local`·`ci`는 경고 한 줄과 함께 수집을 끄고(둘은 moto 주소도 있어야 켠다), 그 밖의 환경(`demo` 포함)은 빠진 이름을 대며 시작하지 않는다. 흉내 서버 주소는 `local`·`ci`에서만 받는다(그 밖이면 시작하지 않는다) |
| `PEAKET_MEMORY_LIMIT_BYTES` | 없음 | 컨테이너 메모리 한도(차트가 `resourceFieldRef limits.memory`로 넣는다). 없으면 힙 스냅샷을 건너뛴다 |
| `PEAKET_SENTRY_DSN` | 없음(끔) | 오류 수집 받는 곳 주소(DSN). 비면 오류 수집을 끈다(네트워크 호출 없음). 조직이 없는 동안은 모든 환경에서 비워 둔다(ADR-0139 결정 3) |
| `PEAKET_VERSION`·`PEAKET_AZ`·`PEAKET_POD` | `unknown`·없음·호스트 이름 | 로그의 `version`·`az`·`pod`(배포 차트가 넣는다) |
| `OTEL_SERVICE_NAME` | 없음 | 등록 파일이 쓰는 서비스 이름(필수) |
| `PEAKET_TRACE_INBOUND` | `mesh` | 들어온 추적 문맥을 잇는가. 앱 서버는 `untrusted`(링크로만) |
| `OTEL_EXPORTER_OTLP_ENDPOINT`·`OTEL_TRACES_EXPORTER`·`OTEL_SDK_DISABLED` | OTel 기본값 | 추적 내보내기(OTLP HTTP/protobuf). `none`이면 보내지 않는다 |

## 토큰 확인(`@peaket/platform/token-verify`)

받는 쪽이 identity 토큰을 확인하는 공용 구현이다(docs/features/identity.md §3 '토큰 수명주기 구현' 발급자와 검증 규칙, BUILD_ORDER PRF-030). 키 셋(팬·관리·현장 스태프)마다 자기 공개키 묶음만 믿고, ES256·`typ`(액세스 at+jwt, 재인증 reauth+jwt)·`iss`·`aud`·`exp`를 함께 본다. 키 셋이 받는 대상은 팬 fan, 관리 partner·ops, 현장 스태프 scanner뿐이다. 공개키 묶음은 5분 [가정] 캐시하고 모르는 `kid`면 한 번 다시 읽는다. 재인증 토큰은 요청의 세션·작업 묶음(`act`)과 같아야 하고, 한 번 쓰기(`jti`)는 부르는 쪽이 본다. Nest에 기대지 않아 게이트웨이·앱 서버도 쓸 수 있다.

## 서비스 뼈대

`template/`는 서비스 하나의 최소 모양이다(docs/architecture.md §3.1). 새 서비스는 이 폴더를 `services/<이름>/`로 복사하고 예시 컨텍스트(`example`)를 바꾼다. 이미지는 `template/Dockerfile`(빌드 맥락은 저장소 뿌리, 실행 이미지에는 빌드 산출물·운영 의존성·마이그레이션만)로 만들고, 같은 이미지가 서비스(`dist/main.js`)와 Outbox 릴레이(`dist/relay.js`)를 띄운다. 로컬 kind 클러스터에서 띄워 보는 법은 tools/local/README.md다.

| 자리 | 층 | 가져올 수 있는 것 |
| --- | --- | --- |
| `src/main.ts`·`src/relay.ts`·`src/app.module.ts` | 시작(서비스·Outbox 릴레이)·뿌리 | 모두 |
| `src/modules/<컨텍스트>/<컨텍스트>.module.ts` | 조립(포트에 어댑터를 묶는다) | 모두 |
| `…/inbound/` | 받는 층(REST·gRPC 처리기, Kafka 소비자) | 유스케이스·도메인, 계약 생성물, 플랫폼 |
| `…/application/` | 유스케이스 | 도메인, `@nestjs/common`의 주입 장식자, 플랫폼의 Problem·요청 맥락 |
| `…/domain/` | 업무 규칙·상태와 포트 | 도메인 안의 파일만 |
| `…/adapters/` | 포트 구현(저장소·다른 서비스·외부 제공자) | 도메인, Drizzle·pg·플랫폼 |
| `…/adapters/db/schema.ts`·`migrations/`·`drizzle.config.ts` | Drizzle 표 정의와 마이그레이션 SQL(`drizzle-kit generate`). 멱등 기록 표(`0001`)와 Outbox 부모 표(`0002`, 손으로 쓴 SQL, 파티션은 `ensureOutboxPartitions`가 만든다), 정비 역할의 파티션 함수 둘(`0004`, 여섯 서비스의 파일과 몸이 같다)을 함께 둔다 | — |

다른 컨텍스트는 그 모듈의 공개 파일(`index.ts`)로만 가져온다. 규칙은 `@peaket/config/eslint/service-layers`이고 뿌리 `pnpm lint`가 `services/*`와 이 뼈대를 본다. 서비스의 의존성은 `@peaket/platform`·`@nestjs/common`·`drizzle-orm`·`zod`, 개발 의존성은 `drizzle-kit`이다.

## 서비스 OpenAPI 차이(D-T38)에 넣기

서비스 `package.json`에 두 가지를 둔다. `tools/ci/service-openapi.mjs`가 CI 계약 잡에서 견준다.

```json
{
  "scripts": { "openapi:emit": "node dist/openapi-emit.js" },
  "peaket": { "contractOperations": ["POST /v1/queues/{eventId}/entries"] }
}
```

`openapi-emit.js`는 `emitOpenApi({ module: AppModule, out: process.env.OPENAPI_OUT, title: 'queue-svc' })`를 부른다.

## 명령

| 명령 | 하는 일 |
| --- | --- |
| `pnpm --filter @peaket/platform test` | Vitest 시험(남은 시간, Problem, 지표, 문서 뽑기, 정규 로그 줄, 가명, SDK를 띄운 추적 문맥과 V-T31 ③, 요청 검사와 두 길의 표본 일치, 본문 형식, 인증 가드, 멱등 키·원시 본문, UUIDv7·파티션 경계, Lease, 릴레이 반복, Kafka 필수 설정, 키 단위 처리와 보류, 제어 동기화와 준비 표시, 정비 반복, 차단기, 구매 요청 서명과 시험 벡터, gRPC 채널(로컬 grpc-js 서버), 서비스 뼈대) |
| `pnpm --filter @peaket/platform test:integration` | 실제 PostgreSQL 18·Kafka 3.9.2·Valkey 8.1 컨테이너(`docker run`) 시험: Drizzle 설정, 풀 대기 429, 행 보안과 `SET LOCAL`, 멱등 기록(처리 중·다른 본문·보관), Outbox 쓰기·릴레이 순서·실패 뒤 다시·두 릴레이, 릴레이 프로세스 두 복제의 리더 넘기기, 일 파티션 만들기·지우기, Kafka로 보내기와 브로커 정지(V-T28 ②)·키 단위 소비·방송형 읽기, 보류 표, 월 파티션·통계 스냅샷·보존 지우기·인덱스 다시 만들기·정비 반복, Stream 정리, 뼈대의 Drizzle 어댑터. Docker 엔진이 있어야 한다 |
| `pnpm --filter @peaket/platform typecheck` | 타입 검사 |
| `pnpm --filter @peaket/platform build` | `dist/` 빌드 |

## 준비·종료·시간 초과

- 관리 포트 `/ready`는 준비 표시만 읽는다(공유 의존성을 부르지 않는다, D-T19 ①②). 시작 작업이 남으면 503과 `{ status: 'starting', pending }`, SIGTERM 뒤에는 `status: 'shutting-down'`, 진단 수집 중에는 `status: 'diagnosing'`이다. `/livez`는 끝날 때까지 200이다.
- `createService`는 SIGTERM을 받으면 서비스의 종료 처리기보다 먼저(맨 앞 처리기) 준비 상태를 내린다(`sigtermReadiness: false`로 끈다). 다른 SIGTERM 처리기가 없으면 그 뒤 기본 동작대로 바로 끝난다.
- 시간 초과 지표(경보가 아니라 원인 가르기, ADR-0070): 풀 대기 초과 429는 `db_pool_wait_timeout_total{service}`(라벨 기본 `applicationName`, `createDatabase`의 `service`로 바꾼다), 문장 시간 초과(SQLSTATE 57014)는 `db_statement_timeout_total{role}`(기본 접속 주소의 사용자 이름, `role`로 바꾼다), Redis 명령 시간 초과·호출 마감 초과는 `redis_command_timeout_total{cluster}`(기본 `default`, `createHotRedis`의 `cluster`로 바꾼다). 프로세스에 하나씩 두고 서비스 뼈대의 `/metrics`에 함께 싣는다.

## 아직 없는 것

MSK IAM 토큰 함수(FND-120), Avro 인코더·디코더(BAS-030), 마이그레이션 직후 파티션 만들기와 `pgstattuple`·정비 역할(BAS-060), 온세일 구간 로그 표본 비율 연결(미해결 OPEN[09]), 현장 스태프 역할 판정(GAT-170), Outbox 릴레이 프로세스의 진단 수집(차트는 실행 옵션·/diag를 넣지만 수집은 서비스 뼈대만 한다), 구매 세션 저장소 어댑터와 서버 ECDH 키(BOT-100), 엣지 게이트웨이의 추적 헤더 지우기와 앱 서버 연결(2.11.1), 동적 로그 수준 명령(관제 명령 8), exemplar·Pyroscope(4.1.1).
