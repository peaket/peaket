# F-04-21-close 계획 — 리포트 실제 원천·저장소와 주기 생성, 결정 기록 CRUD, 재평가 끝에서 끝까지 Docker 통합

- **무엇**: 기능 F-04-21(분석·포렌식, B, OPS-250, `docs/BUILD_ORDER.md:96`, 단계 줄 `docs/BUILD_ORDER.md:697`)의 **남은 몫 전부**를 한 묶음으로 닫는다. ① 관제 공연 리포트의 실제 원천(분석 ClickHouse dbt gold)과 저장소(리포트 버킷 S3, 로컬·CI는 흉내 S3 moto), ② 리포트 주기 생성 작업, ③ 결정 기록 목록·작성·단건 조회·고치기(ETag·If-Match), ④ 재평가 상한 도달 SEV3 경보, ⑤ trust-reassess → trust-svc → queue-svc 끝에서 끝까지 Docker 통합(Kafka·Valkey·ClickHouse)과 세 서비스 기존 통합 시험 재확인.
- **왜**: 앞 조각 셋(report·trust·consume)이 API 모양, 작업자, 후보 소비·격리를 끝냈지만, 리포트는 메모리 원천·저장소라 프로세스가 다시 뜨면 판이 사라지고 아무도 판을 만들지 않는다. 결정 기록은 경로만 계약에 있고 구현이 없다(`services/ops-svc/src/modules`에 `decisions`가 없다). B-T12의 '상한 도달 SEV3'는 경보 규칙이 없다(`deploy/platform/observability/alerts/`에 재평가 규칙 없음). 이 행을 목표 등급에서 '완료'로 닫으려면 이 몫이 모두 필요하다.
- **바탕**: 작업 폴더 `D:/ticketpass-laneobs-plan`, 가지 `claude/lane-obs-plan`, develop `c0e2baea9`. 이 계획 커밋은 이 파일과 정본 다섯 곳(아래 '정본 위치'의 ★)만 바꾼다.
- **등급과 차례**: B. 계획 → 시험 → 시험 리뷰(→ 지적 있으면 시험 담당 고침 → 리뷰 확인) → 구현(ADR-0372, `docs/architecture.md` §8.6). B등급이라 구현 리뷰·`Batch-Grade`는 없다.
- **목표 등급**: `docs/planning/05-portfolio-scope.md` §7 표에 F-04-21 줄이 없어 §1 기본 배정(`docs/planning/05-portfolio-scope.md:21`, 제품 기능 T1+T2)을 따른다. 이 행은 화면·측정 약속이 없는 서버 몫이라 T2 몫이 없고 T1 통합 시험으로 끝난다(같은 문서 §7 머리 '완료로 바꾸는 법'). 단계 줄도 'T1'이라 적는다(`docs/BUILD_ORDER.md:697`, ADR-0418). MSK IAM·배포 값 주입·실제 S3는 T4라 넣지 않는다.
- **완료 판정**: 장부 범위가 `-`라(`node tools/ci/ledger.mjs --batch F-04-21`) 장부 항목이 없다. 행의 완료 정의(리포트 API·결정 기록이 openapi대로, `trust-reassess`가 돈다, 판정 `docs/features/analytics.md`·`docs/features/bot-defense.md`·B-T12)를 아래 시험 이름과 '시험 결과'로 대조한다.

## 0. 정본 위치(문서:줄)

| 주제 | 자리 |
| --- | --- |
| 리포트 구성·생성 | `docs/features/analytics.md:438~442`(§8.2, ★ 이 커밋이 생성 작업 [가정] 글을 더함), §8.3, A-T20 `:636`, R0 운영 확인 `:683` |
| 결정 기록 | `docs/features/analytics.md` §10.3(`:539~547`, ★ API 세부·확인 줄 규칙 [가정]을 더함), A-T15 `:631`, `docs/data.md:2871~2889` `decision_record`(★ `version` 칸을 더함), 보존 `docs/data.md:3927` |
| 계약 | `docs/api/openapi.yaml:1003`(`EventReport`), `:1004`(`DecisionRecord`), `:1005~1032`(`DecisionRecordInput`), `:3262`(`DecisionRecordPage`), `:6927~6931`(경로), 오류 이름 `:35~`(`trigger-deferred` `:500`, `precondition-failed`·`precondition-required` `:361~362`), `IfMatch` `:631`, `Cursor`·`Limit` `:633·635`, `ETag` 머리 `:5103` |
| API 규칙 | `docs/api/guidelines.md` §2(`:38~66`), §3(`:67~72`), §4(`:74~98`), §12(`:287~297`) |
| 분석 저장소 권한 | `docs/features/analytics.md:585`(§11 `an_ops_reader`), `data/clickhouse/analytics/0001_users.sql:43,54,76`, 리포트 원천 `data/models/metrics/mtr_event_report.sql`, 실행 기록 표 `services/close-runner/src/runner.ts:97` |
| 리포트 버킷 | `docs/data.md:28`, `docs/features/analytics.md:440~442`, ASVS 5.3.2 `docs/security/asvs/analytics.md:129` |
| 재평가 | `docs/streaming.md:122~123`(§2.6 그룹), `:425`(§5.5 소비자), `:570`(§9 운영 확인), `:591`(ST-T13); `docs/features/bot-defense.md:289`(상한 분모), `:486`, `:519`(B-T12), `:549`; `docs/observability.md:496`(★ 상한 도달 경보를 이름으로 적음) |
| 실패 목록(§8.7) | `docs/architecture.md:1212`; ★ `docs/data.md` §5 두 줄·§5.1 한 줄, ★ `docs/api/guidelines.md` §8.1 두 줄, ★ `docs/verification.md` §4.1 한 줄 |
| 흉내 S3 | `deploy/local/aws.yaml`(moto 5.2.5), `services/ops-svc/test-int/access-log-retention.int.test.ts:23` |
| CI 통합 잡 | `.github/workflows/ci-node.yml:116~125`(queue·trust), `:217~219`(trust-reassess) |

## 1. 남은 몫 표

| # | 몫(행 비고) | 앞 조각에서 | 이번 | 근거 |
| --- | --- | --- | --- | --- |
| 1 | 리포트 API 모양·권한·404/503·Markdown | report(R-910) 끝 | 그대로 쓴다 | `docs/review/plans/F-04-21.md` '시험 결과' |
| 2 | 실제 ClickHouse dbt gold 원천 | 메모리 원천뿐 | **넣는다**(`ClickHouseReportSource`) | 같은 계획 §0·§4.3 |
| 3 | 리포트 버킷 저장소 | 메모리뿐 | **넣는다**(S3 어댑터, 로컬·CI는 moto) | 같은 계획 §4.3 |
| 4 | 리포트 주기 생성 | 없음 | **넣는다**(1분 작업) | analytics §8.2 |
| 5 | 결정 기록 목록·작성·단건·고치기, ETag·If-Match | 없음(계약에 단건 GET 없음) | **넣는다**(계약 더하기 포함) | analytics §10.3, guidelines §12 |
| 6 | 확인 줄(`decisionChecks`, A-T15)·규칙 판정 줄의 결정 ID | 빈칸 | **넣는다** | analytics §8.2 11번, §10.3 |
| 7 | trust-reassess 작업자 | trust(R-923) 끝, 2026-12-07 합치기 게이트에서 Docker 4/4 | 재확인만 | `docs/review/plans/F-04-21-trust.md` '합치기 게이트 지적' |
| 8 | trust-svc 후보 소비·queue `IsolateWaiting` | consume(R-924) 끝, 게이트에서 trust 4/4·queue 10/10 | 재확인만 | `docs/review/plans/F-04-21-consume.md` 같은 절 |
| 9 | 세 서비스를 잇는 끝에서 끝까지 | 없음(trust-svc 통합은 가짜 queue gRPC) | **넣는다**(`OPS-250-C ⑨`) | 행 비고 'Docker 통합' |
| 10 | 상한 도달 SEV3 | 없음(`docs/observability.md:496`이 '위 SEV3'를 가리키나 규칙 없음) | **넣는다**(경보 규칙·합성 시계열 시험) | bot-defense B-T12·§8 |
| 11 | MSK IAM·배포 값 주입·실제 S3·trust-svc 후보 토픽 권한 | - | 넣지 않음(T4·배포) | 지시 |

- 기존 통합 시험 셋(trust-reassess·trust-svc·queue-svc)은 CI(`ci-node.yml`)가 이미 돈다. 이 묶음은 게이트에서 세 서비스의 통합 시험 전체를 다시 돌려 결과를 적는다.

## 2. 이번 범위

**넣는다**

1. **계약(구현 1단계)**: `docs/api/openapi.yaml`에 결정 단건 GET, 응답 머리·오류, 확인 줄 제안 칸을 더하고 `packages/contracts`·`packages/api-client`를 `gen`, gw-ops 라우트를 생성기로 다시 만든다(§3.1). 단건 GET은 guidelines §12('단건 GET·PATCH 200에 ETag')와 지시가 요구하므로 필요하다.
2. **결정 기록 모듈** `services/ops-svc/src/modules/decisions`: 도메인(상태 전이·입력 규칙), 포트, Drizzle·메모리 저장소, 컨트롤러 넷, 감사 체인 덧붙임, 멱등 작업 `CREATE_OPS_DECISION`.
3. **마이그레이션**: `decision_record`(+`version`, 색인 둘, 상태·종류 CHECK, `ops_app` 권한), 멱등 작업 CHECK 넓히기, 감사 기록 종류 목록이 CHECK로 묶여 있으면 그것도 넓힌다. 번호는 커밋 직전 HEAD의 다음 번호(지금은 `0062`).
4. **리포트 어댑터**: `ClickHouseReportSource`(고정 SQL, `an_ops_reader`), `S3ReportStore`(`reports/{eventId}/{stage}.md` 뒤 `.json`), `Unavailable*` 두 개, 환경 조립 `reportsFromEnv`.
5. **생성 작업**: 응용 `GenerateEventReports.runOnce()`와 `src/jobs/event-report-generate.ts`(1분, `#running`, `unref`), `main.ts` 조립. 판에 `decisionChecks`·규칙 판정 줄 `decisionId`를 붙인다.
6. **경보**: `deploy/platform/observability/alerts/reassess.yaml`의 `reassess_isolation_cap_reached`(정본 `docs/observability.md:496`).
7. **끝에서 끝까지 통합 시험** 하나(trust-svc `test-int`)와 세 서비스 기존 통합 시험 재실행.

**넣지 않는다**

- MSK IAM·`deploy/data/peaket-data.yaml`·`deploy/workloads/*` 값(리포트 버킷 이름 주입 포함)·Pod Identity·실제 S3·KMS(T4·배포).
- 파트너가 보는 '파트너 권고' 결정 조회: openapi에 경로가 없다(§7 열린 질문 5).
- `decision_record` 5년 파기 정비 일(첫 파기가 5년 뒤, §8 소유자에게 3).
- analytics §8.2 4~9절 서사 Markdown(계약에 원천 없음, report 계획 §1.4 그대로).
- 대시보드 '재평가' 패널, 로컬 Prometheus 경보 사본, local kind·demo에 ClickHouse 더하기.
- `trust_raw_writer`의 데이터베이스 단위 INSERT 문제(BOT-080·OPS-210 몫, §8 소유자에게 1).
- `docs/BUILD_ORDER.md`·`docs/PROGRESS.md`·장부 기록(감독 몫).

## 3. 공개 인터페이스

### 3.1 계약 더하기(구현 1단계, 생성물과 한 커밋)

| 자리 | 더할 것 |
| --- | --- |
| `/v1/ops/decisions/{decisionId}` `get` | `operationId: getOpsDecision`, `x-peaket-roles: [viewer, operator, commander]`, 200 `DecisionRecord` + `headers.ETag`(`#/components/headers/ETag`), 404 Problem |
| 같은 경로 `patch` | 200에 `ETag` 머리, 400·404·409(`decision-state-conflict`)·422(`decision-input-invalid`)·503 |
| `/v1/ops/decisions` `post` | 201에 `Location`·`ETag` 머리, 400·422(`decision-input-invalid`, `idempotency-key-reused`)·503 |
| `x-peaket-problem-types` | `decision-state-conflict: { status: 409, title: "이미 확인했거나 철회한 결정입니다" }`, `decision-input-invalid: { status: 422, title: "결정 기록 입력이 업무 규칙에 맞지 않습니다" }` |
| `EventReport.decisionChecks.items` | `suggestedResult: { type: string, enum: [MET, NOT_MET, INCONCLUSIVE] }`(응답은 열린 스키마라 더하기는 깨짐이 아니다) |

- 뒤따름: `pnpm --filter @peaket/contracts gen`, `pnpm --filter @peaket/api-client gen`, `node tools/ci/gateway-routes.mjs --write`(gw-ops에 `/v1/ops/decisions/[^/]+` GET이 생긴다. 지금은 PATCH·OPTIONS뿐 `deploy/gateways/gw-ops.routes.yaml:1610~1617`).
- 요청 스키마 `DecisionRecordInput`은 바꾸지 않는다. 필수 칸은 계약이 정하지 않았으므로 서버가 `eventId`(UUID)·`triggerRule`·`triggerStage`·`kind`·`summary`·`decision`·`evidenceStrength`·`expectedEffect.metric`·`expectedEffect.target`을 요구하고 빠지면 400 `about:blank`다 [가정](§7 열린 질문 2).

### 3.2 HTTP 동작

| 메서드·경로 | 역할 | 성공 | 실패 |
| --- | --- | --- | --- |
| `GET /v1/ops/decisions` | viewer·operator·commander | 200 `DecisionRecordPage`, 정렬 `decidedAt` 내림차순·같으면 `decisionId` 내림차순, `limit` 없으면 20 | 400(`limit` 0·101, 깨진 커서, 열거 밖 값), 401·403 |
| `POST /v1/ops/decisions` | commander | 201, `Location: /v1/ops/decisions/{id}`, `ETag: "1"`, `status` AWAITING_CHECK, `decidedBy` 부른 사람 | 400(모양·키), 403, 409 `trigger-deferred`, 422 `decision-input-invalid`·`idempotency-key-reused`, 503 |
| `GET /v1/ops/decisions/{decisionId}` | viewer·operator·commander | 200 + `ETag: "<version>"` | 404(없음·UUID 아님), 401·403 |
| `PATCH /v1/ops/decisions/{decisionId}` | commander | 200 + 새 `ETag` | 428(If-Match 없음), 412(판 다름·약한 ETag `W/"n"`), 409(끝난 기록), 422(빈 본문, `checkResult`와 철회를 함께), 404, 403 |

- 계기 확인(작성): `ReportStore.get(eventId, triggerStage)`의 `report.ruleChecks`에서 `rule === triggerRule`을 찾는다. `DEFERRED` → 409, `TRIGGERED` → 저장, `NOT_TRIGGERED`·규칙 없음·판 없음 → 422, 저장소 오류 → 503(정본 `docs/features/analytics.md` §10.3 ★).
- 상태 전이: `checkResult` → CHECKED(+`checkResult`), `status: WITHDRAWN` → WITHDRAWN, `partnerResponse`만 → AWAITING_CHECK 그대로, 셋 모두 `version + 1`.
- 감사: 작성·고치기마다 감사 체인에 한 줄(`appendAuditIn(tx, …)`, 기록 종류 이름은 구현이 기존 목록 꼴로 정한다, 예 `DECISION_RECORD_CREATED`·`DECISION_RECORD_UPDATED` [가정]). 요약·결정 글 원문은 감사 payload·로그에 싣지 않고 바뀐 칸 이름과 판만 싣는다.
- 레이트 리밋·관제 공통 머리는 기존 관제 경로 규칙 그대로다(gw-ops 원천 라우트는 `PathPrefix /v1/ops/decisions`로 이미 열려 있다, `deploy/gateways/routes/gw-ops.yaml:379`).

### 3.3 포트·어댑터

```ts
// services/ops-svc/src/modules/decisions/domain/ports.ts
export interface DecisionStore {
  list(q: { eventId?: string; status?: DecisionStatus; checkResult?: CheckResult; after?: { decidedAtMs: number; id: string }; limit: number }): Promise<DecisionRecord[]>; // limit + 1까지 읽어 다음 커서를 만든다
  get(id: string): Promise<DecisionRecord | null>;
  create(r: DecisionRecord, audit: DecisionAudit): Promise<DecisionRecord>;
  /** version이 다르거나 끝난 기록이면 null(부르는 쪽이 다시 읽어 404·412·409로 가른다) */
  update(id: string, expectedVersion: number, patch: DecisionPatch, audit: DecisionAudit): Promise<DecisionRecord | null>;
  awaitingBefore(beforeMs: number, excludeEventId: string, limit: number): Promise<DecisionRecord[]>;
  latestForRule(eventId: string, rule: string, stage: ReportStage): Promise<DecisionRecord | null>;
}
export interface DecisionTriggerSource {
  /** 저장된 판의 규칙 판정. 판·규칙이 없으면 undefined, 읽지 못하면 던진다 */
  verdictOf(i: { eventId: string; stage: ReportStage; rule: string }): Promise<'TRIGGERED' | 'NOT_TRIGGERED' | 'DEFERRED' | undefined>;
}

// services/ops-svc/src/modules/reports/domain/ports.ts (더하기)
export interface ReportSource {
  stageRuns(eventId: string): Promise<readonly StageRun[]>;          // 있음
  current(eventId: string): Promise<ReportPayload | null>;           // 있음
  /** 최근 sinceMs 뒤 끝난 STAGE 실행의 (회차, 단계)별 가장 최근 한 줄 */
  recentStageRuns(sinceMs: number): Promise<readonly (StageRun & { eventId: string })[]>;
}
export interface DecisionLookup {   // decisions index.ts가 주는 어댑터로 잇는다(컨텍스트 경계)
  awaitingBefore(beforeMs: number, excludeEventId: string, limit: number): Promise<readonly DecisionCheckSeed[]>;
  latestForRule(eventId: string, rule: string, stage: ReportStage): Promise<string | undefined>;
}
```

- `ClickHouseReportSource`: `clickhouse-partner-gold.ts`와 같은 꼴(고정 SQL, 회차는 `{event_id:String}` 매개변수만, `max_execution_time=10`, HTTP 상한 11초, 64비트 글자 → 수). 읽는 곳은 `gold.close_run_log`(`kind = 'STAGE'`)와 `gold.mtr_event_report`뿐이다. 실패는 던지고 응용이 503으로 바꾼다.
- `S3ReportStore`: `@aws-sdk/client-s3`, 엔드포인트가 있으면 경로 꼴(`forcePathStyle`). 키는 `reports/{eventId}/{stage}.md`·`.json`이고 `eventId`는 UUID, `stage`는 R0~R3만 받는다(서버가 만든 값, ASVS 5.3.2). `put`은 Markdown 뒤 JSON, `get`은 JSON이 없으면 `null`, JSON만 있고 Markdown이 없어도 `null`.
- `reportsFromEnv(env)`: `PEAKET_ENV`가 local·ci면 주소가 없을 때 메모리 원천·저장소(지금과 같음), 그 밖(demo·staging·prod·없음)은 `Unavailable*`(503)과 생성 작업 끔, 경고 한 줄. 둘 다 있으면 ClickHouse·S3. 환경 값: `PEAKET_ANALYTICS_CLICKHOUSE_URL`·`_USER`·`_PASSWORD`(이미 있음), `PEAKET_ANALYTICS_REPORT_BUCKET`, `PEAKET_ANALYTICS_REPORT_S3_ENDPOINT`(local·ci만).

### 3.4 생성 작업

- `GenerateEventReports.runOnce(nowMs)`: `recentStageRuns(nowMs − 7일)` → (회차, 단계)마다 결과 DONE이고 `store.get`이 `null`이면 `source.current(eventId)`를 읽어 `payload.stage === 단계`일 때만 `storedReportOf(payload)`에 `decisionChecks`·규칙 판정 `decisionId`를 붙여 `put`. 한 회차의 실패는 로그(회차 ID·단계·오류 종류만) 뒤 다음 회차로 간다.
- 확인 줄: `awaitingBefore(payload.generatedAtMs, eventId, 20)` → `{decisionId, metric, target, observed?, suggestedResult}`. 제안은 analytics §10.3 ★ 규칙(목표 `>=x`·`<=x`, 확정 값만 견줌).
- 작업: `EventReportGenerateJob`(1분, 겹침 막기 `#running`, `stop()`), `main.ts`가 `reportsFromEnv`가 켜라고 할 때만 `start()`.

### 3.5 마이그레이션(구현)

```sql
CREATE TABLE decision_record (
  id uuid PRIMARY KEY, event_id uuid NOT NULL, trigger_rule text NOT NULL,
  trigger_stage text NOT NULL CHECK (trigger_stage IN ('R0','R1','R2','R3')),
  kind text NOT NULL CHECK (kind IN ('OPERATING_DEFAULT','PRODUCT','SALES_POLICY','BOT_POLICY','PARTNER_RECOMMENDATION','TARGET')),
  summary text NOT NULL CHECK (char_length(summary) <= 4000), decision text NOT NULL CHECK (char_length(decision) <= 4000),
  evidence_strength text NOT NULL CHECK (evidence_strength IN ('WEAK','MEDIUM','STRONG')),
  expected_effect jsonb NOT NULL, revert_condition text CHECK (char_length(revert_condition) <= 4000), ref text,
  partner_response text CHECK (partner_response IN ('ACCEPTED','DECLINED','NONE')),
  status text NOT NULL DEFAULT 'AWAITING_CHECK' CHECK (status IN ('AWAITING_CHECK','CHECKED','WITHDRAWN')),
  check_result text CHECK (check_result IN ('MET','NOT_MET','INCONCLUSIVE')),
  decided_by uuid NOT NULL, decided_at timestamptz NOT NULL, version integer NOT NULL DEFAULT 1
);
CREATE INDEX decision_record_event_idx ON decision_record (event_id, decided_at DESC, id DESC);
CREATE INDEX decision_record_decided_idx ON decision_record (decided_at DESC, id DESC);
GRANT SELECT, INSERT, UPDATE ON decision_record TO ops_app;  -- DELETE 없음
-- idempotency_record_operation_check에 'CREATE_OPS_DECISION'을 더한다(0048의 목록 + 1)
```

## 4. 시험 계획

- 단언 값은 정본에서 가져온다(코드 상수 import 금지). 시간·한도 값은 경계 양쪽을 둔다(7일 lookback: 7일 − 1ms 포함·7일 + 1ms 제외, 확인 줄 상한: 20건·21건, `limit` 1·100 통과·0·101 거절, 길이 4000·4001). 시험 값이 코드 상수와 같아 숨는 결함이 없게, 상한 자체를 보는 시험 말고는 상한과 다른 수를 쓴다(예 `limit` 3으로 세 쪽).
- `peaket-test-antipatterns` 지침을 따른다. 경계 가짜는 `ReportSource`·`ReportStore`·`DecisionLookup`·시계·fetch·S3 클라이언트뿐이고, 도메인·응용·컨트롤러·계약 검사는 진짜를 쓴다.
- 새 모듈이 아직 없으므로 동적 import로 받아 `need()` 단언이 실패하게 한다(수집 실패로 끝나지 않게).

### 4.1 단위·HTTP(ops-svc, Docker 없음)

| 시험 이름 | 보는 것 | 파일 |
| --- | --- | --- |
| `A-T20 ③ 판정 보류 규칙을 계기로 한 결정 기록은 409 trigger-deferred로 저장하지 않는다` | 판 R1의 규칙 DEFERRED → 409·목록 0건, TRIGGERED → 201, NOT_TRIGGERED·규칙 없음·판 없음 → 422 `decision-input-invalid`, 저장소 던짐 → 503(`Retry-After`) | `test/decision-record-http.test.ts` |
| `OPS-250-C ① 결정 작성은 commander만 하고 Idempotency-Key·입력 규칙을 지킨다` | 201·`Location`·`ETag: "1"`·`status` AWAITING_CHECK·`decidedBy`; viewer·operator 403; 같은 키·같은 본문 → 같은 201·1건; 같은 키·다른 본문 → 422 `idempotency-key-reused`; 키 없음 → 400; 서버 채움 칸(`status`·`decisionId`) → 400; `summary` 4000자 201·4001자 400; `triggerStage` FROZEN → 400; 필수 칸 빠짐 → 400 | 같은 파일 |
| `OPS-250-C ② 결정 단건은 view 이상이 읽고 ETag는 판이다` | 세 역할 200·`ETag: "1"`, 고친 뒤 `"2"`, 모르는 UUID·UUID 아님 404, 응답이 계약 스키마로 parse | 같은 파일 |
| `OPS-250-C ③ 결정 고치기는 If-Match를 지키고 확인 대기에서만 간다` | If-Match 없음 428 `precondition-required`; 옛 판·`W/"1"` 412 `precondition-failed`; `checkResult: MET` → CHECKED·`"2"`; WITHDRAWN; `partnerResponse`만 → AWAITING_CHECK·`"2"`; CHECKED·WITHDRAWN 기록 고치기 → 409 `decision-state-conflict`; 빈 본문·`checkResult`+철회 → 422; operator 403; 412·409 뒤 저장값이 그대로 | 같은 파일 |
| `OPS-250-C ④ 결정 목록은 필터·정렬·커서가 계약대로다` | `eventId`·`status`·`checkResult` 각각·조합, 같은 `decidedAt` 두 줄의 ID 내림차순, `limit` 3으로 7건을 세 쪽(마지막 `nextCursor` null), `limit` 생략 20·21건째 다음 쪽, `limit` 1·100 통과·0·101 400, 깨진 커서 400, 열거 밖 `status` 400 | 같은 파일 |
| `OPS-250-C ⑤ 결정 도메인은 상태 전이와 판을 정본대로 바꾼다` | 전이 표 전체(세 칸 × 세 상태), `version` 증가, 끝난 상태에서 null, 감사 payload에 글 원문 없음 | `test/decision-record-domain.test.ts` |
| `A-T15 ① 확인 대기 결정의 기대 효과와 다음 회차 값이 다음 리포트 확인 줄로 붙는다` | 회차 A의 결정(목표 `>=0.93`)·회차 B 판(R1, 지표 0.95) → MET; 0.92 → NOT_MET; 0.93 → MET(경계); `<=0.05`와 0.05·0.06; R0(잠정) → INCONCLUSIVE; 지표 없음 → INCONCLUSIVE·`observed` 없음; 목표 글 `93%` → INCONCLUSIVE; 같은 회차 결정·판 뒤에 만든 결정·CHECKED·WITHDRAWN은 붙지 않음; 21건 → 결정 시각 늦은 20건 | `test/event-report-generate.test.ts` |
| `A-T15 ② 판의 규칙 판정 줄에 같은 회차·규칙·단계의 결정 ID가 붙는다` | 같은 규칙 결정 둘 중 늦은 것, WITHDRAWN 제외, 다른 단계 제외 | 같은 파일 |
| `OPS-250-C ⑥ 생성 작업은 마감이 끝난 단계의 판을 한 번만 만든다` | DONE·판 없음·지금 판 같은 단계 → Markdown 뒤 JSON `put` 1회; 가장 최근 줄이 FAILED·TIMEOUT → 없음; 지금 판이 다음 단계 → 없음(목록 DELAYED); 이미 있음 → `put` 0회; 7일 − 1ms 포함·7일 + 1ms 제외(가짜 시계); 원천 던짐 → `put` 0·다음 바퀴 재시도; 한 회차 실패가 다음 회차를 막지 않음; 두 `runOnce` 동시 → 판 하나·같은 본문; 겹친 틱은 건너뜀; 로그에 pid·글 원문 없음 | 같은 파일 |
| `OPS-250-C ⑦ 리포트 원천·저장소 조립은 환경마다 닫히거나 열린다` | `reportsFromEnv`: local·ci 주소 없음 → 메모리·작업 켬; demo·staging·prod·`PEAKET_ENV` 없음 + 버킷 없음 → 503·작업 끔·경고; ClickHouse만 없음도 같음; 둘 다 있음 → ClickHouse·S3; `main.ts`가 `reportsFromEnv`와 작업 `start()`를 조립한다(원본 읽기 검사) | `test/reports-wiring.test.ts` |
| `OPS-250-C ⑫ ClickHouse 원천은 고정 SQL과 회차 매개변수만 쓴다` | 가짜 fetch로 `param_event_id`·`max_execution_time=10`·사용자 `an_ops_reader`, 64비트 글자 → 수, 튜플 매핑, 500·시간 초과 → 던짐 → API 503 | `test/report-adapters.test.ts` |
| `OPS-250-C ⑬ 리포트 버킷 키는 서버 값만 쓴다` | 키 `reports/{uuid}/{R1}.md`·`.json`, UUID 아닌 회차·FROZEN 거절, JSON 없음·Markdown 없음 → `null` | 같은 파일 |

### 4.2 경보(합성 시계열, Docker의 promtool 이미지)

| 시험 이름 | 보는 것 | 파일 |
| --- | --- | --- |
| `OPS-250-C ⑧ 재평가 격리 상한 도달은 SEV3 control 경보를 낸다(B-T12)` | ENFORCE `cap_reached` 한 번 증가 → 경보(`severity: sev3`, `kind: control`), 10분 지난 뒤 꺼짐, SHADOW의 `cap_reached`·ENFORCE `isolated`만으로는 안 울림, 라벨 허용 목록, 규칙이 읽는 지표 이름이 trust-svc 원본 글자와 같음 | `deploy/platform/observability/test/reassess.test.yaml`·`reassess.test.mjs` |

### 4.3 Docker 통합

| 시험 이름 | 보는 것 | 파일·필요한 것 |
| --- | --- | --- |
| `OPS-250-C ⑩ 실제 ClickHouse·흉내 S3에서 마감 단계 판을 만들고 리포트 API가 그 판을 준다` | `gold.close_run_log`(close-runner DDL)·`gold.mtr_event_report`와 같은 칸의 표, 읽기 사용자 `an_ops_reader`(`SELECT ON gold.*`, 읽기 전용 프로필); R0·R1 DONE → 생성 한 바퀴 뒤 목록 R0·R1 DONE·R2 PENDING, R1 JSON이 원천 값과 같고 Markdown 첨부; 두 번째 바퀴는 객체 `ETag`를 바꾸지 않음; JSON 지우면 목록 DELAYED·한 판 404; ClickHouse 멈춤 → 503 | `services/ops-svc/test-int/event-report-store.int.test.ts`, ClickHouse 24.12, moto 5.2.5 |
| `OPS-250-C ⑪ 실제 PostgreSQL에서 결정 기록 마이그레이션·판·커서·감사` | 마이그레이션 적용, 멱등 CHECK에 `CREATE_OPS_DECISION`; 같은 판 PATCH 둘 동시 → 200 하나·412 하나; 세 쪽 커서; 작성·고치기마다 감사 한 줄; `ops_app` DELETE 거절 | `services/ops-svc/test-int/decision-record.int.test.ts`, PostgreSQL |
| `OPS-250-C ⑨ 실제 Kafka·Valkey·ClickHouse에서 trust-reassess 후보가 trust-svc를 거쳐 queue-svc 격리까지 간다(B-T12·ST-T5·ST-T6)` | 한 기기에서 pid 6명의 `BehaviorSignal` → 작업자 후보 6 → trust-svc 소비 → 실제 queue gRPC(`isolateWaitingHandlers` + `RedisWaitingIsolation`). SHADOW: 판정 6·`verify` 0; ENFORCE(발급 400·상한 `floor(400 × 0.5%) = 2`): ISOLATED 2·CAP_REACHED 4, `verify` 키 2개, `trust_reassess_isolations_total{mode="ENFORCE",result="cap_reached"}` 4 | `services/trust-svc/test-int/reassess-chain.int.test.ts`, Kafka 3.9.2·Valkey 8.1·ClickHouse 24.12. trust-reassess·queue-svc 원본을 상대 경로로 가져오므로 시험 담당이 `CLAUDE.md` '의존 선언 밖 상대 경로 가져오기' 줄에 더한다 |

- 게이트(구현 담당)에서 Docker 잠금을 잡고 새 통합 시험과 함께 `@peaket/ops-svc`·`@peaket/trust-svc`·`@peaket/queue-svc`·`@peaket/trust-reassess`의 `test:integration` 전체를 돌린다(`docs/architecture.md` §8.6 8). ops-svc 통합 전체는 길어 백그라운드로 돌린다.

### 4.4 기존 회귀·검사

- `pnpm --filter @peaket/ops-svc test`(기존 `event-report-*` 13개 포함), trust-svc·queue-svc·trust-reassess 단위, `pnpm exec turbo run typecheck --filter=@peaket/ops-svc --filter=@peaket/trust-svc`, `pnpm lint`, `pnpm --filter @peaket/contracts gen:check`, `pnpm --filter @peaket/api-client test`, `node --test tools/ci/gateway-routes.test.mjs tools/ci/alert-rules.test.mjs tools/ci/alert-check.test.mjs`, `python -X utf8 tools/doc-check/check_all.py`, `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`.

## 5. 손댈 파일(역할별)

| 역할 | 파일 |
| --- | --- |
| plan(이 커밋) | `docs/review/plans/F-04-21-close.md`, `docs/features/analytics.md`(§8.2·§10.3 [가정]), `docs/data.md`(`decision_record.version`, §5 두 줄, §5.1 한 줄), `docs/api/guidelines.md`(§8.1 두 줄), `docs/verification.md`(§4.1 한 줄), `docs/observability.md`(:496 경보 이름) |
| test | `services/ops-svc/test/decision-record-http.test.ts`·`decision-record-domain.test.ts`·`event-report-generate.test.ts`·`reports-wiring.test.ts`·`report-adapters.test.ts`, `services/ops-svc/test-int/event-report-store.int.test.ts`·`decision-record.int.test.ts`, `services/trust-svc/test-int/reassess-chain.int.test.ts`, `deploy/platform/observability/test/reassess.test.yaml`·`reassess.test.mjs`, `CLAUDE.md`(상대 경로 가져오기 줄), 이 계획 '실패 확인' |
| review | 이 계획 '리뷰' |
| impl | `docs/api/openapi.yaml`, `packages/contracts/src/gen/**`, `packages/api-client/src/gen/**`, `deploy/gateways/gw-ops.routes.yaml`(생성기), `services/ops-svc/migrations/00NN_decision_record.sql`(+Drizzle 기록이 있으면 그것), `services/ops-svc/src/modules/decisions/**`, `services/ops-svc/src/modules/reports/{adapters/clickhouse-report-source.ts,adapters/s3-report-store.ts,adapters/unavailable-report.ts,application/generate-event-reports.ts,domain/ports.ts,domain/report.ts,wiring.ts,index.ts}`, `services/ops-svc/src/jobs/event-report-generate.ts`, `services/ops-svc/src/app.module.ts`, `services/ops-svc/src/main.ts`, 감사 기록 종류 목록(있으면), `deploy/platform/observability/alerts/reassess.yaml`, 이 계획 '시험 결과' |

## 6. 차례(구현 담당)

1. 계약: openapi §3.1 → contracts·api-client `gen` → gateway routes `--write` → `gen:check`·api-client 시험.
2. 마이그레이션·결정 도메인·저장소(메모리·Drizzle)·컨트롤러·감사·멱등 → `OPS-250-C ①~⑤`, `A-T20 ③`.
3. 리포트 어댑터·`reportsFromEnv` → `OPS-250-C ⑦`·`⑫`·`⑬`.
4. 생성 응용·작업·`main.ts` 조립·`DecisionLookup` 연결 → `OPS-250-C ⑥`, `A-T15 ①②`.
5. 경보 규칙 → `OPS-250-C ⑧`.
6. 게이트: Docker 잠금 뒤 `OPS-250-C ⑨⑩⑪`과 네 서비스 통합 전체, §4.4 검사. 결과를 '시험 결과'에 적는다.

- 예상 품: 1~2단계 1일, 3~4단계 0.75일, 5~6단계 0.5일, 합 약 2.25일. 2일을 크게 넘으면 6단계의 `OPS-250-C ⑨`(세 서비스 끝에서 끝까지)만 `F-04-21-close2`로 넘기고 나머지로 이 묶음을 닫는다(그때는 행을 '완료'로 바꾸지 않는다).
- 시험이 정본과 어긋나 보이면 시험을 고치지 말고 이 파일에 '시험 이의' 절을 만들어 멈춘다.

## 7. 열린 질문(추천안으로 정하고 진행)

| # | 물음 | 추천(이 계획의 답) |
| --- | --- | --- |
| 1 | 지금 판이 이미 다음 단계로 넘어가 놓친 단계 판 | 만들지 않고 DELAYED로 둔다. 과거 판을 다시 만들려면 `mtr_event_report`에 판(run) 선택 뷰가 필요해 데이터 갈래 몫이다 |
| 2 | `DecisionRecordInput`의 필수 칸 | §3.1 목록을 서버가 요구한다(계약에 `required`를 더하지 않음. 더하면 요청 스키마가 좁아져 화면 생성물도 바뀐다). 리뷰가 계약에 넣자고 하면 1단계에서 함께 넣는다 |
| 3 | 확인 줄의 범위 | 다른 회차 전체에서 확인 대기 20건. 같은 공연으로 좁히려면 회차 → 공연 조회(core-svc)가 필요하다 |
| 4 | 목표 글 형식 | `>=x`·`<=x`만 읽고 나머지는 판단 불가. 화면이 이 형식으로 받게 하는 일은 화면 묶음 몫 |
| 5 | 파트너의 '파트너 권고' 조회 | 계약에 경로가 없어 이번에 넣지 않는다(analytics §10.3 첫 줄). 필요하면 파트너 계약 묶음에서 경로부터 더한다 |
| 6 | 버킷이 없는 staging·prod·demo | 시작 실패 대신 503·작업 끔. 배포 값 주입이 T4라 시작 실패면 데모·로컬 데모 오버레이가 뜨지 않는다 |
| 7 | 경보 지표를 trust-svc 것으로 할지 queue-svc 것으로 할지 | trust-svc `trust_reassess_isolations_total`(bot-defense §8 'trust-svc가 SEV3를 낸다'). queue 지표는 패널용으로 남긴다 |
| 8 | 결정 ID 형식 | UUID v7(`uuidv7()`, 서버). 경로의 UUID 아닌 값은 404 |

## 8. 소유자에게

1. **`trust_raw_writer` 권한이 정본보다 넓다**: `data/clickhouse/analytics/0001_users.sql`의 `GRANT INSERT ON trust.*`가 같은 DB의 표본 검토 원장 셋에도 쓰기를 준다(`docs/review/plans/F-04-21-trust.md` '남는 관찰'). OPS-210·BOT-080 쪽 고침이라 이 묶음에서 빼고, 그 묶음에서 데이터베이스 단위 grant를 걷을지 정해 주기 바란다.
2. **local kind·demo에 분석 ClickHouse가 없다**: 그래서 데모에서는 리포트 경로가 503이고 trust-reassess도 뜨지 않는다. 데모에서 보여 주려면 데모 오버레이에 ClickHouse를 더하는 별도 결정이 필요하다(비용 0, 메모리 부담).
3. **결정 기록 5년 파기**: 첫 파기가 5년 뒤라 이 묶음은 표와 보존 기한(`docs/data.md:3927`)만 둔다. 파기 정비 일은 정비 묶음에 맡기는 것을 추천한다.
4. **행 닫기**: 이 묶음이 끝나면 F-04-21 행을 '완료'로, 단계 줄 OPS-250을 체크하고 목표 밖 몫(MSK IAM·배포 값·실제 S3·trust-svc 후보 토픽 권한)을 비고 꼬리에 '목표 밖(T4)'으로 남기는 것을 추천한다(기록은 감독 몫).

## 실패 확인

- **기준 트리**: `e473cd0f7`(이 계획 커밋) + 이 시험 커밋. 구현 전에 돌렸다.
- **단위·HTTP**: `corepack pnpm --filter @peaket/ops-svc test test/decision-record-http.test.ts test/event-report-generate.test.ts test/report-adapters.test.ts test/reports-wiring.test.ts` → **4파일 24시험 모두 실패**, 수집 실패 0. 까닭: 결정 기록 8개(`A-T20 ③`, `OPS-250-C ①~⑤`)는 `/v1/ops/decisions` 경로가 없어 201·409 기대가 404(`about:blank`)로 실패. 생성 6개(`A-T15 ①②`, `⑥`)는 `reports/index.ts`에 `GenerateEventReports` 공개 심볼이 없어 `member()` 단언 실패. 어댑터 4개(`⑫⑬`)·조립 4개(`⑦`)는 `clickhouse-report-source`·`s3-report-store` 모듈이 없어 `need()` 단언 실패.
- **경보**: `node --test deploy/platform/observability/test/reassess.test.mjs` → **4개 중 3 실패·1 통과**. 실패 셋은 `alerts/reassess.yaml`이 없어서다. 통과 하나(`⑧ 규칙이 읽는 지표 이름·라벨 값이 trust-svc 원본 글자와 같다`)는 trust-svc가 이미 내는 지표 이름을 확인하는 시험이라 기준 트리에서 통과가 맞다(규칙이나 원본이 이름을 바꾸면 실패한다).
- **타입 검사**: `services/ops-svc`·`services/trust-svc`의 `tsc --noEmit -p tsconfig.json` 새 파일 오류 0(새 모듈은 동적 import·구조 타입으로 받는다).
- **흉내 S3 전송 자체 점검**: `⑬`의 메모리 S3 전송(`requestHandler`)을 진짜 `S3Client`로 PUT·GET·NoSuchKey·HEAD 404·500을 한 번 돌려 확인했다(일회용 시험 파일, 남기지 않음).
- **경보 시험 자체 점검(Docker 잠금 안, promtool)**: 일회용 임시 저장소에 정본 식대로 쓴 후보 규칙을 두고 `node tools/ci/prom-rules.mjs test --root <임시>` → 묶음 2개 통과. 틀린 규칙 둘(모드 조건 뺌 → `⑧ ②` 실패, 창 5분 → `⑧ ①` 실패)을 잡는 것도 봤다. 후보 규칙은 커밋하지 않았다(구현 몫).
- **Docker 통합**(잠금 `lane-obs-F-04-21-close` 14:33~14:38, 첫 자리 `docker`, 흔들림 없음): `pnpm --filter @peaket/ops-svc test:integration test-int/event-report-store.int.test.ts test-int/decision-record.int.test.ts` → **2파일, 3 실패·2 건너뜀(모두 이 묶음 시험)**. `⑩`은 준비 단계(실제 ClickHouse·moto를 띄운 뒤)에서 `reportsFromEnv` 공개 심볼이 없어 단언 실패라 두 시험이 돌지 못했다. `⑪` 셋은 `decision_record` 표가 없고(`id` 칸 없음) 결정 경로가 404라 실패. `pnpm --filter @peaket/trust-svc test:integration test-int/reassess-chain.int.test.ts` → **1/1 통과**: `⑨`는 이미 있는 세 부품(trust-reassess·trust-svc 소비·queue 격리)을 잇는 시험이라 기준 트리에서 통과가 맞다. 대신 시험이 결함을 잡는지 일회용으로 발급 수를 600(상한 3)으로 바꿔 돌려 '격리 2건' 단언이 3건으로 실패함을 봤고 되돌렸다.

- **시험 리뷰 FR-1~FR-6 반영 뒤 재실행**(기준 트리 + 시험 리뷰 `ca20b85f8` + 이 커밋): 단위 4파일 다시 **24시험 모두 실패**, 까닭이 위와 같다(FR-6의 없는 결정 PATCH 404는 ③ 안에서 앞선 201 단언에, FR-4·FR-5는 ⑥ 안에서 `GenerateEventReports` 부재에 먼저 막힌다). Docker(잠금 14:52~14:53, 첫 자리, 흔들림 없음): `⑩`은 dim 줄(FR-1)·DONE 뒤 FAILED 회차(FR-2)를 더한 뒤에도 준비 단계에서 `reportsFromEnv` 부재로 2개 건너뜀. `⑨`는 trust-svc 쪽을 실제 `GrpcWaitingIsolation`으로 바꾼 뒤(FR-3) **1/1 통과**: 이미 있는 부품을 잇는 시험이라 지금 트리에서 통과가 맞다(앞의 결함 주입 확인은 유효).

### 계획과 다르게 한 것·시험이 정한 모양

1. `OPS-250-C ⑤`(상태 전이 표·판·감사 원문 없음)는 계획 §5의 `decision-record-domain.test.ts` 대신 `decision-record-http.test.ts`에 두고 바깥 경계(HTTP + 진짜 `MemoryAuditChain`)에서 본다. 계획이 도메인 함수 이름을 정하지 않아, 이름을 지어내 구현을 묶지 않으려 했다. 감사 줄은 `recordId = decisionId`로 찾고 작성·고치기의 기록 종류가 둘이라고 본다.
2. `⑫`의 튜플·64비트 글자 → 수 매핑은 칸 별칭을 시험이 정하지 않도록 실제 ClickHouse의 `⑩`에서 본다. `⑫`는 요청 모양(경로 `/`, `max_execution_time=10`, `param_event_id`, 사용자 `an_ops_reader`, SQL에 회차 ID 없음, 읽는 표 둘)과 실패(500·시간 초과 → 던짐 → API 503)만 본다.
3. 시험이 정한 모양(구현이 따른다): `reportsFromEnv(env) → { source, store, generate: boolean, warnings: string[] }`(경고에 빠진 환경 값 이름), `ClickHouseReportSource({ baseUrl, user?, password?, fetch? })`, `S3ReportStore({ bucket, client: S3Client })`(키 검사는 요청 전에 던짐, 버킷 장애는 null이 아니라 던짐), `GenerateEventReports`는 `reports/index.ts` 공개·AppModule DI 제공자이고 `runOnce(nowMs)`, `EventReportGenerateJob(생성기, PlatformLogger, { intervalMs?, now? })`는 `src/jobs/event-report-generate.ts`, 결정 기록 `decidedAt`은 플랫폼 시계(`CLOCK`), 생성 실패 로그는 플랫폼 로거에 회차 ID·단계를 싣는다. `main.ts`는 `reportsFromEnv(process.env)`를 부르고 `.generate`일 때만 작업을 `start()`한다(원본 글 검사).
4. `⑧`에 규칙 모양 정적 시험 둘(식·라벨 `{severity: sev3, kind: control}`·지속 0분·평가 30초·주석, 지표 이름이 trust-svc 원본과 같음)을 더했다.
5. `⑨`는 queue-svc 원본이 `@peaket/shuffle`을 가져오므로 로컬에서는 `turbo run build --filter=@peaket/trust-svc^... --filter=@peaket/queue-svc^...`가 먼저 필요하다(CI ci-node는 같은 잡에서 queue-svc^...를 먼저 빌드한다). 시험 설정(`vitest.integration.config.mjs`)은 시험 파일 경로가 아니라 바꾸지 않았다. `CLAUDE.md` '의존 선언 밖 상대 경로 가져오기' 줄에 trust-svc → trust-reassess·queue-svc를 더했다.
6. 관찰: `A-T15 ②`(판의 규칙 판정 줄 결정 ID)는 결정을 만들려면 그 판이 먼저 저장돼 있어야 하고 생성 작업은 있는 판을 다시 쓰지 않으므로, 정상 흐름에서는 판을 잃고 다시 만들 때만 붙는다. 시험은 버킷에서 판을 잃은 경우로 만든다. 다음 단계 판에 이전 단계 결정 ID를 붙이는 규칙이 필요하면 정본(analytics §10.3) 결정이 먼저다.

## 리뷰

### 시험 리뷰

- **본 것**: 시험 커밋 `fc73072c4`의 시험 12파일 전부를 §3·§4, 정본(analytics §8.2·§10.3·A-T15·A-T20, data.md `decision_record`, guidelines §12 동시 수정, openapi 결정 경로·`EventReport`·문제 이름, bot-defense §8·B-T12, observability §5 재평가 신호, `data/models/metrics/mtr_event_report.sql`)과 `peaket-test-antipatterns`로 대조했다. Docker 시험은 다시 돌리지 않았다.
- **실패 다시 보기**: `corepack pnpm --filter @peaket/ops-svc test test/decision-record-http.test.ts test/event-report-generate.test.ts test/report-adapters.test.ts test/reports-wiring.test.ts` → 4파일 24시험 모두 실패, 까닭이 기록과 같다(결정 경로 404, `GenerateEventReports`·두 어댑터 모듈 없음). `node --test deploy/platform/observability/test/reassess.test.mjs` → 1 통과·3 실패(규칙 파일 없음), 기록과 같다.
- **계획 §4 대조**: `A-T20 ③`, `A-T15 ①②`, `OPS-250-C ①~⑬`이 모두 있고 이름에 ID·세부 번호가 있다. 기대 값은 정본·계획 값(20·100·4000자·7일·1분·`"n"` ETag·문제 이름·`floor(400 × 0.5%) = 2`)이고 코드 상수를 가져오지 않는다. 가짜는 리포트 원천·저장소(포트를 `implements`), 시계, fetch, S3 전송뿐이고 결정 도메인·응용·컨트롤러·감사 체인은 진짜다.
- **'계획과 다르게 한 것' 판단**: 1(⑤를 HTTP 경계에서)·2(튜플 매핑을 ⑩에서)·4(⑧ 정적 시험)·5(빌드 차례)는 받아들인다. 다만 2로 ⑩이 실제 원천과 가짜 원천의 유일한 짝 확인이 되므로 FR-1·FR-2로 ⑩을 보강한다. 3의 모양은 계획 §3.3·§3.4와 어긋나지 않는다. 타이머 하나만 계획보다 좁게 묶었다(FR-5). 6은 O-1에 적는다.

| 번호 | 무엇 | 왜 | 어떻게 |
| --- | --- | --- | --- |
| FR-1 | ⑩에 차원(dim)이 있는 지표 줄이 없다 | 정본 §10.3은 '`observed`는 차원이 빈 같은 이름 지표의 값'이라 정했고, 앞 조각 계획(`docs/review/plans/F-04-21.md:97,122`)도 `EventReport.metrics`는 dim이 빈 줄만 쓴다고 정했다. 실제 뷰는 `(지표, 차원, …)` 튜플을 준다(`mtr_event_report.sql:4`). 이번에 새로 쓰는 `ClickHouseReportSource`가 dim 줄을 거르지 않아도 지금 시험은 모두 통과한다(가짜 원천에는 dim 칸이 없고, ⑩의 지표는 모두 dim `''`) | `setCurrent`의 `metrics`에 `('first_hold_success_rate', 'grade=VIP', 0.5, 50, 100, 100, NULL, NULL, NULL, final)`처럼 이름이 같고 값이 다른 dim 줄을 더한다. 지금 `toEqual(body)`가 그대로 dim 빈 두 줄만 기대하므로 단언은 바꾸지 않아도 된다. 같은 묶음에서 R0 판의 `r0.metrics.every(...)`는 빈 배열이어도 통과하므로 `toHaveLength(2)`를 앞에 둔다 |
| FR-2 | 실제 원천의 `recentStageRuns`가 '(회차, 단계)별 가장 최근 한 줄'을 지키는지 보는 시험이 없다 | 가장 최근 줄이 FAILED·TIMEOUT이면 만들지 않는다는 규칙(§8.2 '그 줄이 DONE이며')을 가짜 원천(`FakeReportSource.recentStageRuns`)만 지킨다. 진짜 어댑터가 DONE 줄만 고르거나 모든 줄을 주면, 생성기는 앞선 DONE을 보고 판을 만드는데 이 결함을 잡는 시험이 없다(짝 가짜의 행동 짝, 지침 원칙 3의 2) | ⑩에 다른 회차를 하나 더해 같은 단계에 `DONE`(이른 시각)과 `FAILED`(늦은 시각) 두 줄을 넣고 지금 판도 그 단계로 둔 뒤, `runOnce` 뒤 그 회차 키가 버킷에 없음을 단언한다 |
| FR-3 | ⑨가 trust-svc의 실제 queue gRPC 어댑터 대신 시험 안의 복사본을 쓴다 | 머리 주석은 '가짜는 없다'인데 trust-svc → queue-svc 한 구간은 시험이 손으로 만든 `isolation` 객체(결과 표·`REASSESS_PATTERN_` 이름 붙이기)다. 실제 운영 경로는 `GrpcWaitingIsolation`(`services/trust-svc/src/modules/scoring/adapters/grpc-waiting-isolation.ts`, `main.ts:208`)이고, 이 어댑터를 진짜 queue gRPC 서버에 붙여 보는 시험은 저장소 어디에도 없다. 어댑터의 결과·패턴 매핑이나 데드라인이 틀려도 끝에서 끝까지 시험이 통과한다 | `isolation`을 `new GrpcWaitingIsolation(\`127.0.0.1:${queueServer.port}\`)`로 바꾸고 `afterAll`에서 `close()`한다. 이미 있는 부품이라 기준 트리에서 통과가 맞고, 기록의 결함 주입(발급 600) 확인은 그대로 유효하다 |
| FR-4 | ⑥ '원천이 죽으면…' 시험의 '로그에 결정 글 원문이 없다' 단언이 아무것도 검증하지 않는다 | 그 시험은 결정을 하나도 만들지 않아 `SECRET_*` 글이 프로세스 어디에도 없다. 그래서 생성기가 실패 로그에 결정 내용을 실어도 통과한다(TA-C01). 계획 §4.1 ⑥ '로그에 pid·글 원문 없음'이 겨눈 결함을 잡지 못한다 | 바퀴를 돌리기 전에 다른 회차를 계기로 확인 대기 결정 하나(기본 `decisionInput`, 원문 글 셋 포함)를 만들고, 결정 조회가 끝난 뒤에 실패하는 경우를 하나 더한다(예: `SwitchableReportStore`에 회차별 `put` 실패를 더해 확인 줄을 만든 뒤 저장에서 던지게 한다). 그 실패 로그에 회차 ID·단계가 있고 원문 글은 없음을 단언한다 |
| FR-5 | ⑥ '1분마다' 시험이 `setInterval`로만 짠 구현을 요구한다 | `vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })`라서 `setTimeout`을 이어 거는 구현(겹침을 막는 흔한 꼴)은 1분 주기가 맞아도 실패한다. 계획 §3.4·'계획과 다르게 한 것' 3은 주기와 겹침 막기만 정했고 타이머 종류는 정하지 않았다(구현을 과도하게 고정하는 단언) | `toFake`에 `'setTimeout'`, `'clearTimeout'`을 더한다. 59,999ms·60,000ms·`stop()` 뒤 단언은 그대로 둔다 |
| FR-6 | ③에 없는 결정 PATCH의 404가 없다 | 계획 §3.2 표는 PATCH 실패에 404를 두었고, 포트 주석(§3.3 `update`)은 'null이면 다시 읽어 404·412·409로 가른다'고 해서 다시 읽기를 빼먹으면 없는 ID에 412가 나가는 결함이 생기기 쉽다. 지금 시험은 그 갈래를 보지 않는다 | ③ 끝에 모르는 UUID(`If-Match: "1"`)와 UUID 아닌 값에 PATCH → 404 `not-found`를 더한다 |

- **고치게 하지 않을 관찰**
  - O-1(계획과 다르게 한 것 6): 시험은 정본 §10.3 문장('판의 규칙 판정 줄 `decisionId`는 같은 회차·규칙·계기 단계의 철회되지 않은 가장 늦은 결정')을 그대로 보며 정본 뜻을 덮지 않는다. 다만 정본끼리 맞물려(결정은 저장된 계기 판이 있어야 만들고, §8.2는 '한 번 만든 판은 다시 쓰지 않는다') 정상 흐름에서는 이 칸이 영영 비고, 판정 표·Markdown의 '결정' 칸은 판을 잃었다 다시 만들 때만 찬다. 시험이 고칠 일이 아니라 정본 결정이 필요하다. 읽을 때 붙이기(리포트 API가 `latestForRule`로 덧씌움)나 다음 단계 판에 붙이기 가운데 하나를 감독·소유자가 정해 analytics §10.3에 적는 것을 권한다. 정하기 전에는 이 묶음을 닫아도 A-T15 ②의 뜻(판에서 결정으로 가는 연결)은 반쯤만 이루어진다. 행 비고에 남기기를 권한다.
  - O-2: 네 파일을 함께 돌린 첫 실행에서 `decision-record-http`의 첫 시험이 `beforeEach` 10초 시간 한도로 실패했다(Windows 동시 첫 변환). 그 파일만 다시 돌리면 1초 안에 404 단언으로 실패한다. 시험 결함은 아니고 같은 꼴의 기존 시험과 같다. 게이트에서 다시 나면 원인을 보고, 설정의 시간 한도는 올리지 않는다.
  - O-3: ⑤ 감사 시험은 기록 종류가 정확히 둘(작성·고치기)이라고 본다. 계획 §3.2의 예(`DECISION_RECORD_CREATED`·`_UPDATED`)와 맞아 받아들인다. 구현이 고치기 종류를 나누려면 시험 이의로 올린다.
  - O-4: ⑦의 `main.ts` 확인은 원본 글 검사다. 이 서비스의 기존 조립 시험(`approval-assembly-review-fix.test.ts`)과 같은 꼴이고, `main.ts`는 DB·외부 의존이 있어 단위에서 띄우기 어렵다.
  - O-5: ⑫는 HTTP 상한 11초(계획 §3.3)를 보지 않는다. `clickhouse-partner-gold.ts`와 같은 꼴을 따르면 함께 들어오는 값이라 지적하지 않는다.

### FR-1~FR-6 반영 확인

- **본 것**: 시험 담당 고침 커밋 `685bc7577`의 diff. 표본으로 `corepack pnpm --filter @peaket/ops-svc test test/event-report-generate.test.ts test/decision-record-http.test.ts`를 돌렸다 → 2파일 16시험 모두 실패, 수집 실패 0, 까닭은 결정 경로 404와 `GenerateEventReports` 없음으로 기록과 같다. `services/trust-svc`·`services/ops-svc`의 `tsc --noEmit`에서 바뀐 시험 파일 오류 0.

| 번호 | 판정 | 근거 |
| --- | --- | --- |
| FR-1 | 맞음 | ⑩ `setCurrent`에 이름이 같고 값이 다른 `grade=VIP` 줄을 더했다. R1 본문 `toEqual`은 dim이 빈 두 줄만 기대하므로 차원 줄을 옮기는 원천은 실패한다. R0에 `toHaveLength(2)`가 앞서 빈 배열 통과도 막혔다 |
| FR-2 | 맞음 | 새 회차 `FLIP`에 같은 단계 DONE(이른)·FAILED(늦은)를 넣고, 지금 판도 R1이라 '가장 최근 줄이 FAILED'만이 만들지 않을 까닭이다. 버킷에 그 회차 키가 없음을 단언하고, 뒤의 전체 키 `toEqual`도 그대로다 |
| FR-3 | 맞음 | trust-svc → queue-svc 구간이 운영 조립과 같은 `GrpcWaitingIsolation`이 되었고 손으로 만든 복사본과 `type-escape` 두 줄이 사라졌다. `afterAll`에서 닫는다. 기준 트리에서 통과가 맞다(이미 있는 부품) |
| FR-4 | 맞음 | 원문 글이 든 확인 대기 결정을 먼저 만들고, 회차 D는 확인 줄을 만든 뒤 저장에서 실패한다. 거절된 판의 `decisionChecks`가 그 결정 ID인지 단언해 '결정을 읽은 뒤 실패'를 증명하고, 그 실패 로그에 회차 ID·단계가 있고 원문(글 셋·표식 셋)은 없음을 본다. 이제 원문 단언이 실제 결함(실패 로그에 결정 내용 싣기)을 잡는다. 짝 가짜 `SwitchableReportStore`에 더한 `failingPut`은 경계 장애 흉내라 허용 목록 안이다 |
| FR-5 | 맞음 | `toFake`에 `setTimeout`·`clearTimeout`을 더해 타이머 종류를 묶지 않는다. 59,999ms·60,000ms·`stop()` 뒤 단언은 그대로라 주기 결함은 여전히 잡는다 |
| FR-6 | 맞음 | ③ 끝에서 모르는 UUID·UUID 아닌 값에 `If-Match: "1"` PATCH → 404 `not-found`를 본다. 다시 읽기를 빼고 412를 내는 구현은 실패한다 |

- 새 안티패턴 없음(고정 대기·타입 탈출·공허한 단언·업무 로직 가짜 없음). 앞 리뷰의 관찰 O-1~O-5는 그대로 둔다(O-1은 감독·소유자 결정 거리).
- **시험 고정**: `fc73072c4` + `685bc7577`의 시험을 고정한다. 구현 담당은 시험 파일을 바꾸지 못하고, 시험이 정본과 어긋나 보이면 '시험 이의' 절에 적고 멈춘다.

### 시험 이의 TO-1 반영 확인

- `d82915a4a`(`payout-approval-migration.int.test.ts`의 `partialDir()`이 0061 이상 번호의 `.sql`을 모두 빼고, 0061이 남으면 던짐)를 확인했다. 각 시험은 0061만 다시 넣고 `applied`가 정확히 `[0061]`인지, M12의 실패 파일이 0061인지 그대로 본다. 따라서 뜻(0060까지 적용 → 옛 행 → 0061 확인)과 단언 세기가 같다. 단언 줄은 바뀌지 않았고 `tsc --noEmit` 오류 0, 시험 담당 보고 Docker 3/3 통과. **시험을 다시 고정한다.**

## 시험 이의

- **TO-1(이 묶음 밖 고정 시험, 감독 결정 필요)**: `services/ops-svc/test-int/payout-approval-migration.int.test.ts`(F-06-3-s2b, `S2B-M10`~`M12`)는 마이그레이션 폴더 사본에서 `0061_payout_approval_shared.sql`만 빼고 '0060까지' 올린다고 본다. 이 묶음이 계획 §3.5대로 `0062_decision_record.sql`을 더하자 사본에 0062가 남아 0060 뒤 0062가 먼저 적용되고, 0061을 올릴 때 공용 실행기가 `MigrationError: 적용 순서가 파일 순서와 다르다: 0062_decision_record.sql`로 멈춘다(M10·M11 실패, M12는 `OUT_OF_ORDER` ≠ `STATEMENT_FAILED`). 단독 실행에서 3/3 실패로 다시 났고, develop(0062 없음)에서는 통과한다. 시험이 '0061이 가장 마지막 파일'이라는 지금 트리 사실에 묶인 것이라 구현으로 고칠 수 없다(0061을 고치면 적용된 파일 체크섬이 깨지고, decision_record는 새 파일이어야 한다). 고침 제안(시험 담당 몫): `partialDir()`이 0061만이 아니라 0061 **이후 번호의 파일도 모두** 빼게 한다. 이 시험만 남기고 나머지를 끝냈다. 합치기 전에 고쳐야 CI(ci-node 통합)가 초록이다.
  - **처리·확인(리뷰, 2026-12-08)**: 시험 담당 `d82915a4a`가 `partialDir()`이 파일 이름 앞 네 자리 번호로 0061 이상 `.sql`을 모두 빼게 하고, 사본에 0061이 남으면 던지게 했다. 각 시험은 그 뒤 0061만 다시 넣어 올리고 `applied`가 정확히 `[0061]`인지, 사전 점검 실패 파일이 0061인지 그대로 보므로 뜻(0060까지 적용 → 옛 행 → 0061 확인)과 단언 세기가 같다. 바뀐 것은 이 파일 하나이고 단언은 손대지 않았으며 `tsc --noEmit` 오류 0. 시험 담당 보고 Docker 3/3 통과(리뷰는 다시 돌리지 않음). 시험을 다시 고정한다.

## 시험 결과

- **기준**: 구현 커밋(이 계획 파일 함께), 시험 고정 `fc73072c4` + `685bc7577`. 시험 파일은 바꾸지 않았다.
- **새 단위·HTTP**: `pnpm --filter @peaket/ops-svc test test/decision-record-http.test.ts test/event-report-generate.test.ts test/report-adapters.test.ts test/reports-wiring.test.ts` → **4파일 24/24 통과**.
- **경보(Docker promtool)**: `node --test deploy/platform/observability/test/reassess.test.mjs` → **4/4 통과**. `node tools/ci/alert-check.mjs` → 규칙 파일 19개·경보 128개 통과.
- **새 Docker 통합**(잠금 `lane-obs-F-04-21-close` 15:15~16:06, 두 자리 모드라 다른 갈래와 함께 돎): `OPS-250-C ⑩⑪` 2파일 **5/5 통과**, `OPS-250-C ⑨`(trust-svc 통합 전체 안) 통과.
- **서비스 통합 전체**: trust-svc 19파일 **117/117**, trust-reassess **4/4**, queue-svc 25파일 386/387(`Q-T66` 하나가 Redis 마감 100ms 초과 — 단독 다시 돌림 4/4 통과, 부하 흔들림). ops-svc 기본 병렬은 다른 갈래와 겹쳐 훅 120초 시간 초과가 57파일에서 나서 `--maxWorkers=2`로 다시 돌림 → 79파일 중 77 통과, 407 중 403 통과. 실패 넷: `payout-approval-migration` 3(**시험 이의 TO-1**, 0062가 생겨 깨짐), `ops-live` `FE-T28 ⑥` 1(가짜 시계 대기, 단독 13/13 통과).
- **기존 회귀**: ops-svc 단위 전체 249파일 2,020건 → 첫 실행에서 14파일이 훅 10초 시간 초과(통합 시험과 겹친 부하), 그 14파일만 다시 돌려 모두 통과(`event-report-domain`은 단독으로 7/7). `pnpm exec turbo run typecheck --filter=@peaket/ops-svc --filter=@peaket/contracts --filter=@peaket/api-client` 12/12, `contracts gen:check` 같음·`contracts test` 62/62, `api-client test` 123/123, `gateway-routes --check` 같음, `migration-check check`·`n1`(0062) 통과(Squawk는 이 PC에 없어 CI 몫, 0062 예외를 `tools/ci/squawk-exceptions.json`에 사유와 함께 더함), `python -X utf8 tools/doc-check/check_all.py` 오류 0(경고 13은 기존), `pnpm lint` 통과.
- **계획과 다르게 한 것(구현)**: ① `ReportSource`에 `recentStageRuns`를 넣으면 이전 묶음의 고정 시험(`event-report-http.test.ts`의 대역)이 타입 검사에서 깨져, 마감 실행 목록을 `StageRunFeed`로 나누고 생성 작업은 `ReportSource & StageRunFeed`를 받는다(목록이 없는 대역은 묻는 순간 던져 조용히 '판 없음'이 되지 않게). ② `DecisionLookup.latestForRule`(규칙마다 한 번 읽기)을 `latestPerRule(eventId, stage)` 한 번 읽기로 바꿨다(판 하나에 규칙 수만큼 쿼리하지 않게). ③ 0062의 멱등 검사 제약은 `NOT VALID` 뒤 `VALIDATE`(N-1 검사 `ADD CONSTRAINT는 NOT VALID`). ④ 감사 기록 종류는 `DECISION_RECORD_CREATED`·`DECISION_RECORD_UPDATED`이고 payload는 회차·규칙·단계·종류·상태·판·바뀐 칸 이름·행위자만 싣는다.
- **§7 열린 질문을 정한 대로**: 1 놓친 단계 판은 만들지 않고 DELAYED(생성기가 `payload.stage !== 단계`면 건너뜀). 2 필수 칸은 계약에 넣지 않고 서버가 요구(400 `invalid-body`), 계약 400 설명에 칸 목록을 적었다. 3 확인 줄은 다른 회차 전체에서 확인 대기 20건. 4 목표 글은 `>=x`·`<=x`만 읽고 나머지 INCONCLUSIVE. 5 파트너 '파트너 권고' 조회는 넣지 않음. 6 버킷·ClickHouse가 없는 staging·prod·demo는 시작 실패 대신 503·작업 끔·경고(`reportsFromEnv`). 7 경보 지표는 trust-svc `trust_reassess_isolations_total`. 8 결정 ID는 `uuidv7`(플랫폼 시계), UUID 아닌 경로 값은 404.
- **남김**: TO-1(위 '시험 이의', 시험 담당 고침 필요), Squawk·서비스 OpenAPI 차이·계약 깨짐 검사(Docker 고정 이미지)는 CI 몫, 리뷰 O-1(판의 규칙 판정 줄 결정 ID가 정상 흐름에서 비는 문제)은 정본 결정 대기 그대로.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-obs-f0421close-plan | claude-opus-5-5 | 2026-12-08T09:05+09:00 | 2026-12-08T09:34+09:00 |
| test | claude-obs-f0421close-test | claude-opus-5-5 | 2026-12-08T13:55+09:00 | 2026-12-08T14:40+09:00 |
| review | claude-obs-f0421close-review | claude-opus-5-5 | 2026-12-08T14:42+09:00 | 2026-12-08T14:49+09:00 |
| test | claude-obs-f0421close-test | claude-opus-5-5 | 2026-12-08T14:45+09:00 | 2026-12-08T14:56+09:00 |
| review | claude-obs-f0421close-review | claude-opus-5-5 | 2026-12-08T14:54+09:00 | 2026-12-08T14:55+09:00 |
| impl | claude-obs-f0421close-impl | claude-opus-5-5 | 2026-12-08T14:56+09:00 | 2026-12-08T16:20+09:00 |
| review | claude-obs-f0421close-review | claude-opus-5-5 | 2026-12-08T16:18+09:00 | 2026-12-08T16:19+09:00 |
