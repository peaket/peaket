# F-04-21-decisions 계획 — 결정 기록 API

- **무엇**: F-04-21(관제 리포트·결정 기록, B, OPS-250) 가운데 **결정 기록 API**만 끝내는 슬라이스다. `GET/POST /v1/ops/decisions`, `GET/PATCH /v1/ops/decisions/{decisionId}`, ops-svc `decisions` 모듈, `decision_record` 표, 강한 `ETag`/`If-Match`를 다룬다. trust-reassess는 이 슬라이스에 넣지 않는다(별도 슬라이스).
- **등급·차례**: B등급이다. 시험을 구현 전에 쓰고, 기준 트리에서 새 동작의 시험이 실패하는 것을 본 뒤 구현한다(ADR-0372). B등급은 구현 뒤 코드 리뷰를 하지 않고, **시험 리뷰만** 한 바퀴 한다(`docs/architecture.md` §8.6 3·5).
- **바탕**: `origin/develop` `34f83b34c`, 가지 `feature/lane2-F-04-21-decisions`, 워크트리 `D:\ticketpass-opencode-F-04-21-decisions`. 이 계획 커밋은 계획 파일 하나만 바꾼다. 코드·시험·openapi·생성물·장부·BUILD_ORDER는 바꾸지 않는다.
- **정본**: `docs/api/openapi.yaml`의 결정 경로·`DecisionRecord`·`DecisionRecordInput`·`DecisionRecordPage`, `docs/api/guidelines.md` §4·§6·§12, `docs/features/analytics.md` §8.2·§10.3·§16, `docs/data.md` `decision_record`, `docs/security/asvs/analytics.md`, `docs/BUILD_ORDER.md` F-04-21 행·OPS-250 단계 줄. 값은 이 파일에 옮겨 적지 않고 위치만 가리킨다.
- **판정**: 이 행의 장부 범위는 `-`다(`docs/BUILD_ORDER.md:96`). 장부 `--require`로 닫는 기능이 아니므로, 행의 완료 정의와 정본을 시험 이름·결과로 대조한다. 이 문서는 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.

## 0. 이번 슬라이스

이 계획은 F-04-21의 **두 번째 슬라이스**다. 첫 슬라이스는 관제 리포트 API(`F-04-21-report`, PR #86, R-910)이고, 이 슬라이스는 그 뒤를 잇는 결정 기록 API다. trust-reassess와 리포트 생성 주기 작업은 넣지 않는다.

- **범위**: `decisions` 모듈(도메인·포트·메모리/Drizzle 어댑터·HTTP), `decision_record` 마이그레이션, 결정 단건 `GET`과 `ETag`, `If-Match` 기반 `PATCH`, `Idempotency-Key` 기반 `POST`, 목록 커서, 리포트가 쓸 순수 함수와 `awaitingForEvent`.
- **계약**: openapi에 **단건 `GET`을 더하고**, `DecisionRecord`에 `version`을 더하며, GET·PATCH 200과 POST 201에 강한 `ETag`를 싣는다. 이 계획 커밋에서는 openapi를 고치지 않는다. 시험 커밋 뒤 구현 커밋에서 계약·생성물·gateway를 한 묶음으로 만든다.
- **화면**: SCR-029 ④ 결정 기록 화면은 **비목표**다. 이 슬라이스는 서버 API와 계약까지다. 화면은 별도 화면 묶음으로 남긴다.
- **리포트 연동**: reports 모듈을 다시 만들지 않는다. 결정 기록 쪽이 리포트 생성 작업이 부를 순수 함수(`decisionChecksOf`·`withDecisionIds`)와 포트(`awaitingForEvent`·`decisionIdFor`)를 내놓고, 실제로 리포트 응답에 붙이는 일은 리포트 생성 작업(후속)이 한다. 이 슬라이스에서 reports 모듈 코드는 고치지 않는다.
- **완료 판정**: 로컬·CI에서 결정 목록·작성·단건·수정이 동작하고, PostgreSQL 마이그레이션·낙관적 잠금·멱등·커서 시험이 통과한다. 실제 리포트 스냅샷/ClickHouse 계기 원천과 화면은 후속이다. F-04-21은 계속 `일부 완료`다.

## 1. 기준 트리와 선행 조건

이 절은 “빈 칸이 어디인지”를 보이기 위한 실측이다. 이 계획 커밋은 코드를 바꾸지 않는다.

| 영역 | 기준 트리 상태 | 근거 |
| --- | --- | --- |
| 결정 경로 | `GET/POST /v1/ops/decisions`와 `PATCH /v1/ops/decisions/{decisionId}`만 있다. 단건 `GET`이 없고, PATCH 응답에 `ETag` 머리도 없다 | `docs/api/openapi.yaml:6921~6925` |
| 결정 스키마 | `DecisionRecord`에 `version`이 없고, `DecisionRecordInput`에 `required`가 없다. `expectedEffect`도 필수 칸이 아니다 | `docs/api/openapi.yaml:1003~1031` |
| 결정 모듈 | `services/ops-svc/src/modules`에 `decisions` 모듈이 없다 | `services/ops-svc/src/modules/` |
| 결정 저장 | `docs/data.md`에 `decision_record` 정의가 있으나 ops-svc 마이그레이션에 표가 없고 `version` 칸도 없다 | `docs/data.md:2840~2857`, `services/ops-svc/migrations/`(마지막 0060) |
| 계기 원천 | 리포트 생성 작업·실제 ClickHouse/S3 어댑터가 아직 없다. 첫 슬라이스는 메모리 `ReportSource`·`ReportStore`만 있다 | `origin/feature/lane2-F-04-21`의 `services/ops-svc/src/modules/reports/*` |
| 기준 가지와 리포트 API | 리포트 API(PR #86, R-910)는 `origin/feature/lane2-F-04-21`에 있고 `34f83b34c`에는 없다 | `git log --oneline origin/develop..origin/feature/lane2-F-04-21`(`582b87861`·`02b51cd5c`·`c42d23f6d`·`f29bb577d`) |
| gateway | gw-ops 생성물에 결정 목록 GET·POST와 단건 PATCH가 있고, 단건 GET은 없다. 원천 규칙은 `/v1/ops/decisions` PathPrefix 하나다 | `deploy/gateways/gw-ops.routes.yaml:1600~1617`, `deploy/gateways/routes/gw-ops.yaml:377~378` |
| 계약 생성물 | 결정 스키마·목록·작성·수정 Zod는 이미 생성돼 있고, 단건 GET 훅은 없다 | `packages/contracts/src/gen/openapi/model/decisionRecord*.zod.ts`, `packages/api-client/src/gen/model/listOpsDecisions*.ts` |

- **선행 조건 아님**: 이 슬라이스는 reports 모듈을 import하지 않는다. `34f83b34c`만으로 시험·구현할 수 있다. PR #86을 이 가지에 합치지 않아도 결정 API는 선다.
- **후속 조건**: 리포트의 `ruleChecks[].decisionId`와 `decisionChecks`를 실제 응답에 붙이는 일은 리포트 생성 작업이 생긴 뒤다. 그때 리포트 생성기가 이 슬라이스의 포트·순수 함수를 부른다(§4).

## 2. 계약 변경 (구현 커밋에서)

### 2.1 경로와 응답

| 메서드·경로 | 역할 | 요청 | 응답 | 실패 |
| --- | --- | --- | --- | --- |
| `GET /v1/ops/decisions` | viewer·operator·commander | 쿼리 `eventId`·`status`·`checkResult`·`cursor`·`limit` | 200 `DecisionRecordPage`, `Cache-Control: no-store` | 400(모양·UUID), 401·403 |
| `POST /v1/ops/decisions` | commander | `DecisionRecordInput`, `Idempotency-Key` | 201 `DecisionRecord` + `Location` + `ETag`, `Cache-Control: no-store` | 400, 403, 409 `trigger-deferred`/`idempotency-request-in-progress`, 422 `decision-rule-unknown`/`idempotency-key-reused`, 503 `dependency-unavailable` |
| `GET /v1/ops/decisions/{decisionId}` **(추가, `operationId: getOpsDecision`)** | viewer·operator·commander | 경로 `decisionId` | 200 `DecisionRecord` + `ETag`, `Cache-Control: no-store` | 401·403, 404 `not-found` |
| `PATCH /v1/ops/decisions/{decisionId}` | commander | `If-Match`, 본문 `checkResult`·`partnerResponse`·`status` | 200 `DecisionRecord` + `ETag`, `Cache-Control: no-store` | 400, 403, 404, 409 `decision-update-not-applicable`, 412 `precondition-failed`, 428 `precondition-required` |

- 모든 오류는 Problem이고, 관제 경로의 공통 오류·머리 규칙을 따른다(`docs/api/guidelines.md` §2·§12).
- 목록 정렬은 정본에 없으므로 `decided_at` 내림차순, 같은 시각이면 `id` 내림차순 keyset으로 둔다. `nextCursor`는 `decidedAtMs|decisionId`를 base64url로 감싼다. `limit` 기본값은 20, 최대 100이다. `decided_at`은 밀리초 시각으로 넣어 커서와 같은 정밀도를 쓴다.
- 목록의 `eventId` 필터는 UUID만 받는다. UUID가 아니면 400이다. `status`·`checkResult`는 계약 enum만 받는다.

### 2.2 `version`과 `ETag`

- `docs/api/guidelines.md` §12(293~297행)가 이미 정한 규칙을 그대로 쓴다. **소유자 결정이 필요한 새 형식은 없다.**
- `decision_record.version`은 1부터 시작하는 정수다. 행을 고칠 때마다 1씩 는다.
- 응답의 `version`은 `DecisionRecord`에 읽기 전용 정수로 싣는다.
- 강한 `ETag`는 `"<version>"`이다(예: `ETag: "7"`). 약한 태그(`W/"7"`)는 내지 않는다.
- `PATCH`는 `If-Match`를 필수로 받는다. 값이 없거나 `"<정수>"` 꼴이 아니면 428 `precondition-required`, 지금 판과 다르면 412 `precondition-failed`다.
- `GET` 200, `PATCH` 200, `POST` 201에 `ETag`를 싣는다. `POST`는 단건 GET이 생기므로 `Location: /v1/ops/decisions/{decisionId}`도 싣는다(`docs/api/guidelines.md` §12 성공 코드).
- **서버 처리기 주의**: openapi의 `IfMatch` 파라미터는 `required: true`지만, 처리기의 경로 스키마에 그 머리를 필수로 걸면 빠진 요청이 428이 아니라 400이 된다. `PATCH` 처리기는 기존 `approvals`·`investigations`처럼 `headers['if-match']`를 직접 읽고 428을 낸다. `POST`의 `Idempotency-Key`도 `@Idempotent`가 인증 뒤에 보고 400을 내므로, 경로 스키마의 필수 머리로 걸지 않는다.

### 2.3 스키마

`DecisionRecord`(응답, 열림)에 더한다.

- `version`: `integer`, `minimum: 1`, `readOnly: true`.
- `required`: `decisionId`, `eventId`, `triggerRule`, `triggerStage`, `kind`, `summary`, `decision`, `evidenceStrength`, `expectedEffect`, `revertCondition`, `partnerResponse`, `status`, `decidedBy`, `decidedAt`, `version`.
- `expectedEffect`는 `metric`·`target`·`checkAfterEvents`를 필수로 한다.
- `checkResult`와 `ref`는 선택이다.

`DecisionRecordInput`(요청, 닫힘)을 이렇게 좁힌다.

- `required`: `eventId`, `triggerRule`, `triggerStage`, `kind`, `summary`, `decision`, `evidenceStrength`, `expectedEffect`, `revertCondition`.
- `expectedEffect.required`: `metric`, `target`, `checkAfterEvents`. `checkAfterEvents`는 `integer`, `minimum: 1`.
- `summary`·`decision`·`revertCondition`·`triggerRule`·`expectedEffect.metric`·`expectedEffect.target`에 `minLength: 1`을 더한다.
- `additionalProperties: false`는 그대로다. 정의 밖 칸은 400이다.
- `ref`는 선택이다.
- **주의**: 선택 칸을 필수로 바꾸는 것은 계약 깨짐 검사(oasdiff)가 잡을 수 있다. 이 경로는 아직 어떤 화면도 쓰지 않는 새 경로이고, 값이 없으면 결정 기록의 뜻이 성립하지 않으므로 필수로 두는 것을 권한다. 도구가 깨짐으로 막으면 `docs/api/breaking/openapi-ignore.txt`에 이유와 소유자 승인을 적는지 소유자가 정한다(§8 열린 질문 2).

`PATCH` 본문은 지금처럼 `additionalProperties: false`에 `checkResult`·`partnerResponse`·`status(WITHDRAWN)`만 둔다. `minProperties: 1`을 더해 빈 본문을 계약에서도 막는다. 서버 도메인도 빈 본문을 400으로 거절한다.

### 2.4 오류 타입

| type | status | 언제 |
| --- | --- | --- |
| `trigger-deferred` | 409 | 계기 규칙의 판정이 `DEFERRED`(판정 보류)다. openapi 설명의 `TRIGGER_DEFERRED`를 kebab 이름으로 쓴다 |
| `decision-rule-unknown` **(추가)** | 422 | 계기 원천에 그 회차·단계·규칙이 없다 |
| `decision-update-not-applicable` **(추가)** | 409 | 이미 `CHECKED`·`WITHDRAWN`인 기록을 고치려 했다 |
| `precondition-required` / `precondition-failed` | 428 / 412 | `If-Match` 없음·모양 틀림 / 판 다름 |
| `not-found` | 404 | 없는 `decisionId` |
| `dependency-unavailable` | 503 | 계기 원천을 읽지 못했다. `Retry-After: 60` |
| `idempotency-key-invalid` / `idempotency-key-reused` / `idempotency-request-in-progress` | 400 / 422 / 409 | 공용 멱등 규칙(`docs/api/guidelines.md` §4) |
| `invalid-body` | 400 | 빈 PATCH, 철회와 확인 결과를 함께 보냄, UUID가 아닌 `eventId` |

- `docs/api/openapi.yaml`의 `x-peaket-problem-types`에 `decision-rule-unknown`(422)과 `decision-update-not-applicable`(409)을 더한다. `packages/platform/test/problem-types.test.ts`가 서비스 코드의 type 글자를 이 목록과 대조한다.
- `PATCH`의 기존 응답에 `400`·`404`·`409`를 더하고, `POST`에 `400`·`422`·`503`을 더한다. `GET` 목록에 `400`·`403`을, 단건 GET에 `403`·`404`를 더한다.

### 2.5 생성물·gateway

- `docs/api/openapi.yaml`을 고친 뒤 `pnpm --filter @peaket/contracts gen`과 `pnpm --filter @peaket/api-client gen`을 함께 돌린다. 생성 파일은 손으로 고치지 않는다.
- 단건 GET은 원천 `deploy/gateways/routes/gw-ops.yaml`의 `/v1/ops/decisions` PathPrefix 규칙이 이미 덮는다. 별도 원천 줄은 필요 없다. openapi에 GET을 더한 뒤 `node tools/ci/gateway-routes.mjs --write`로 `deploy/gateways/gw-ops.routes.yaml`을 다시 만든다.
- `gen:check`(계약·api-client 둘 다), `node tools/ci/gateway-routes.mjs --check`, `deploy/gateways/test/*.test.mjs`로 확인한다. api-client에는 `useGetOpsDecision` 훅이 생성된다.
- 응답 enum을 `x-extensible-enum`으로 바꾸는 일은 이 슬라이스에서 하지 않는다(기존 계약 정리와 함께 별도).

## 3. ops-svc `decisions` 모듈

### 3.1 파일

```
services/ops-svc/src/modules/decisions/
  decisions.module.ts
  index.ts
  domain/decision.ts
  domain/ports.ts
  application/create-decision.ts
  application/list-decisions.ts
  application/get-decision.ts
  application/update-decision.ts
  application/decision-report-view.ts
  adapters/memory-decision-store.ts
  adapters/memory-decision-trigger-source.ts
  adapters/unavailable-decision-trigger-source.ts
  adapters/db/schema.ts
  adapters/db/drizzle-decision-store.ts
  inbound/ops-decisions.controller.ts

services/ops-svc/migrations/0061_decision_record.sql
services/ops-svc/src/app.module.ts
docs/data.md                      # version 칸·색인 설명(구현 커밋)
```

- `domain/`은 계약 생성물을 import하지 않는다(린트 규칙). 응답 모양은 `domain/decision.ts`의 view 타입으로 두고, 컨트롤러가 계약 Zod로 검사한다.
- `index.ts`는 도메인·포트·메모리 어댑터·순수 함수만 공개한다. 다른 모듈은 이 파일로만 가져온다.

### 3.2 도메인

```ts
export const DECISION_STAGES = ['R0', 'R1', 'R2', 'R3'] as const;
export type DecisionStage = (typeof DECISION_STAGES)[number];
export type DecisionKind = 'OPERATING_DEFAULT' | 'PRODUCT' | 'SALES_POLICY' | 'BOT_POLICY' | 'PARTNER_RECOMMENDATION' | 'TARGET';
export type DecisionStatus = 'AWAITING_CHECK' | 'CHECKED' | 'WITHDRAWN';
export type EvidenceStrength = 'WEAK' | 'MEDIUM' | 'STRONG';
export type CheckResult = 'MET' | 'NOT_MET' | 'INCONCLUSIVE';
export type PartnerResponse = 'ACCEPTED' | 'DECLINED' | 'NONE';
export type TriggerVerdict = 'TRIGGERED' | 'NOT_TRIGGERED' | 'DEFERRED';

export interface DecisionRecord {
  readonly decisionId: string;
  readonly eventId: string;
  readonly triggerRule: string;
  readonly triggerStage: DecisionStage;
  readonly kind: DecisionKind;
  readonly summary: string;
  readonly decision: string;
  readonly evidenceStrength: EvidenceStrength;
  readonly expectedEffect: { readonly metric: string; readonly target: string; readonly checkAfterEvents: number };
  readonly revertCondition: string;
  readonly ref?: string;
  readonly partnerResponse: PartnerResponse;
  readonly status: DecisionStatus;
  readonly checkResult?: CheckResult;
  readonly decidedBy: string;
  readonly decidedAtMs: number;
  readonly version: number;
}

export type NewDecision = Pick<
  DecisionRecord,
  'eventId' | 'triggerRule' | 'triggerStage' | 'kind' | 'summary' | 'decision' | 'evidenceStrength' | 'expectedEffect' | 'revertCondition' | 'ref'
>;
```

- `createDecision(input, { id, actorId, nowMs })`는 `status: AWAITING_CHECK`, `partnerResponse: NONE`, `version: 1`로 만든다. 계기 원천 판정은 응용이 먼저 본다(§3.4).
- `triggerProblemOf(verdict)`는 판정→오류 순수 함수다. `DEFERRED`면 409 `trigger-deferred`, `undefined`면 422 `decision-rule-unknown`, `TRIGGERED`·`NOT_TRIGGERED`면 `null`이다. 원천이 던진 것은 응용이 503 `dependency-unavailable`(Retry-After 60)로 바꾼다.
- `patchedDecision(record, patch, nowMs)`는 순수 함수다.
  - `record.status !== 'AWAITING_CHECK'`면 `decision-update-not-applicable`(409).
  - 빈 패치면 `invalid-body`(400).
  - `status: 'WITHDRAWN'`과 `checkResult`를 함께 보내면 `invalid-body`(400).
  - `checkResult`가 있으면 `status: CHECKED`, `checkResult`를 넣는다.
  - `status: WITHDRAWN`이면 `status: WITHDRAWN`, `checkResult`는 비운다.
  - `partnerResponse`만 바꾸면 상태는 `AWAITING_CHECK` 그대로다.
  - 유효한 패치마다 `version`을 1 늘린다.
- `decisionChecksOf(decisions, report)`·`withDecisionIds(ruleChecks, idsByRule)`는 §4의 순수 함수다.

### 3.3 포트

```ts
// domain/ports.ts
export interface DecisionListFilter {
  readonly eventId?: string;
  readonly status?: DecisionStatus;
  readonly checkResult?: CheckResult;
  readonly cursor?: string;
  readonly limit: number;
}

export interface DecisionIdempotency {
  readonly accountRef: string;
  readonly operation: 'CREATE_OPS_DECISION';
  readonly key: string;
  readonly requestHash: Uint8Array;
}

export interface DecisionStore {
  list(i: DecisionListFilter): Promise<{ items: readonly DecisionRecord[]; nextCursor: string | null }>;
  get(decisionId: string): Promise<DecisionRecord | null>;
  /** 같은 키·지문의 처음 결과. 없으면 null, 다른 지문이면 422 */
  findIdempotent(idem: DecisionIdempotency): Promise<DecisionRecord | null>;
  create(input: NewDecision, idem: DecisionIdempotency): Promise<DecisionRecord>;
  /** 낙관적 잠금. 지금 판이 아니면 null */
  update(next: DecisionRecord, expectedVersion: number): Promise<DecisionRecord | null>;
  /** 리포트의 decisionChecks: 확인 대기 중인 결정만. decided_at 오름차순 */
  awaitingForEvent(eventId: string): Promise<readonly DecisionRecord[]>;
  /** 리포트 ruleChecks의 decisionId: 같은 회차·단계·규칙의 가장 최근 결정. 없으면 null */
  decisionIdFor(i: { eventId: string; triggerStage: DecisionStage; triggerRule: string }): Promise<string | null>;
}

export interface DecisionTriggerSource {
  /** 규칙 판정. 원천에 그 규칙이 없으면 undefined, 읽지 못하면 던진다 */
  verdictOf(i: { eventId: string; stage: DecisionStage; rule: string }): Promise<TriggerVerdict | undefined>;
}

export type DecisionProblemType =
  | 'trigger-deferred'
  | 'decision-rule-unknown'
  | 'decision-update-not-applicable'
  | 'precondition-required'
  | 'precondition-failed'
  | 'not-found'
  | 'invalid-body'
  | 'dependency-unavailable';

export class DecisionProblem extends Error {
  constructor(
    readonly type: DecisionProblemType,
    readonly status: 400 | 404 | 409 | 412 | 422 | 428 | 503,
    title: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(title);
    this.name = 'DecisionProblem';
  }
}
```

- `findIdempotent`를 따로 둔 까닭: 같은 키로 다시 보낸 요청은 계기 원천을 다시 읽지 않고 처음 결과를 돌려줘야 한다. 원천이 잠시 죽어도 이미 만든 결정의 재시도는 201이어야 한다.
- `create`는 같은 키·같은 지문이면 처음 기록을 돌려주고, 다른 지문이면 `idempotency-key-reused`(422)를 던진다. 첫 요청이 아직 처리 중이면 `idempotency-request-in-progress`(409)다.

### 3.4 유스케이스

**작성 `CreateDecision`**

1. 본문은 계약의 닫힌 스키마(`CreateOpsDecisionBody`)가 이미 검사한다. 정의 밖 칸·빠진 필수 칸은 400이다.
2. `eventId`가 UUID가 아니면 `invalid-body` 400, `expectedEffect.checkAfterEvents < 1`이면 400이다.
3. `store.findIdempotent(idem)`가 기록을 주면 그 기록을 201로 돌려준다(`Location`·`ETag` 포함). 다른 지문이면 422다.
4. `triggerSource.verdictOf({eventId, stage: triggerStage, rule: triggerRule})`를 부른다.
   - 던지면 `dependency-unavailable` 503, `Retry-After: 60`.
   - `undefined`면 `decision-rule-unknown` 422.
   - `DEFERRED`면 `trigger-deferred` 409.
   - `TRIGGERED`·`NOT_TRIGGERED`는 저장한다. “안 걸린 규칙”을 계기로 남기는 결정도 있을 수 있다(예: 규칙을 일부러 낮춘 결정). 정본은 판정 보류만 막는다(`docs/features/analytics.md` §10.3 542행).
5. `store.create(newDecision, idem)`로 201을 만든다. 동시에 같은 키가 들어오면 409/422/재생 중 하나다.
6. `POST`에는 `@Idempotent({ operation: 'CREATE_OPS_DECISION' })`와 `@IdempotencyRequest() idem`을 단다. 작업 이름은 마이그레이션의 `idempotency_record` CHECK에도 더한다.

**목록 `ListDecisions`**

- `eventId`가 있으면 UUID를 확인한다. `status`·`checkResult`는 계약 enum이다. `limit`은 1~100, 기본 20이다.
- 커서는 `decidedAtMs|decisionId` base64url이다. 깨진 커서는 400이다.
- `status`·`checkResult`·`eventId`를 함께 걸러도 된다. 0건이면 200과 빈 `items`다.

**단건 `GetDecision`**

- 없는 ID는 404다. 있으면 `version`을 포함한 기록과 `ETag`를 준다. `Cache-Control: no-store`.

**수정 `UpdateDecision`**

1. `store.get(decisionId)`가 null이면 404.
2. `If-Match`를 읽는다. 없거나 `"<정수>"` 꼴이 아니면 428.
3. 지금 `version`과 다르면 412.
4. `record.status`가 `AWAITING_CHECK`가 아니면 409 `decision-update-not-applicable`.
5. `patchedDecision`으로 다음 판을 만든다(빈 본문·철회와 확인 결과 동시는 400).
6. `store.update(next, expectedVersion)`가 null이면 412(그사이 다른 사람이 고침).
7. 200과 새 `ETag`를 준다.

### 3.5 어댑터·저장소

- **`MemoryDecisionStore`**: `new MemoryDecisionStore(clock?: Clock)`이고 `Map` 두 개(결정, 멱등 키). `findIdempotent`는 키·지문을 비교하고, 다르면 422, 첫 요청이 아직 커밋 전이면 409를 던진다. `create`는 같은 키가 동시에 들어오면 409를 던진다. `update`는 `version`이 같을 때만 바꾼다. 목록은 `decidedAtMs`·`decisionId` 내림차순 keyset이다. `awaitingForEvent`는 `AWAITING_CHECK`만 `decidedAtMs` 오름차순으로 준다.
- **`DrizzleDecisionStore`**: `Database`와 `Clock`을 받는다. `create`는 `db.transaction` 안에서 플랫폼 `IdempotencyStore.run`을 첫 쓰기로 부르고, `decision_record`를 넣은 뒤 `resultRef`에 `decisionId`를 적는다. 재생은 `findIdempotent`가 `idempotency_record`의 `(account_ref, operation, idempotency_key)`와 지문을 읽고 `result_ref`로 결정을 찾는다. 행은 있는데 `result_ref`가 null이면 아직 처리 중이므로 409다. `update`는 `where id = ? and version = ?`이고, 바꾼 행이 없으면 null이다. 목록은 `(decided_at, id)` keyset, `awaitingForEvent`는 `(event_id, status, decided_at)` 색인을 쓴다.
- **`MemoryDecisionTriggerSource`**: 시험·로컬이 넘기는 씨앗 맵. `new MemoryDecisionTriggerSource(seeds?: ReadonlyMap<string, TriggerVerdict>, o?: { fail?: boolean })`이고 키는 `${eventId}|${stage}|${rule}`이다. 씨앗이 없으면 `undefined`다. `fail: true`면 던져 503 시험을 돕는다.
- **`UnavailableDecisionTriggerSource`**: 항상 던진다. 실제 원천이 연결되기 전의 기본값이다. “규칙 없음(422)”으로 속이지 않고 “원천 없음(503)”으로 닫힌다.
- **실제 원천 어댑터**: 이 슬라이스에서 만들지 않는다. 소유자가 고른 뒤(§8 열린 질문 1) 리포트 스냅샷(`ReportStore`)이나 ClickHouse `mtr_rule_check`를 읽는 어댑터를 더한다.

### 3.6 조립

- `DecisionsModule.register({ store?, triggerSource?, database? })`는 `CLOCK`을 주입해 `now()`를 만든다.
- `AppModule`의 `CommonWiring`에 `decisions?: { store?: DecisionStore; triggerSource?: DecisionTriggerSource }`를 더한다.
- DB 갈래: `o.decisions?.store ?? new DrizzleDecisionStore(o.database, clock)`, `o.decisions?.triggerSource ?? new UnavailableDecisionTriggerSource()`.
- 메모리 갈래: `o.decisions?.store ?? new MemoryDecisionStore()`, `o.decisions?.triggerSource ?? new UnavailableDecisionTriggerSource()`.
- 두 갈래 모두 `DecisionsModule.register(...)` 줄을 같은 자리에 둔다. 시험은 `store`·`triggerSource`를 직접 넘긴다.
- `@Idempotent` 작업 이름 `CREATE_OPS_DECISION`을 `idempotency_record` CHECK에 더한다.

### 3.7 저장소·마이그레이션

`services/ops-svc/migrations/0061_decision_record.sql`:

- `decision_record` 표. 칸은 `docs/data.md:2840~2857`을 그대로 쓰고 `version integer not null default 1 check (version >= 1)`을 더한다.
- `id uuid primary key`, `event_id uuid not null`, `trigger_rule text not null`, `trigger_stage text not null check (...)`, `kind text not null check (...)`, `summary text not null check (char_length(summary) <= 4000)`, `decision text not null check (...)`, `evidence_strength text not null check (...)`, `expected_effect jsonb not null`(칸 이름 `metric`·`target`·`checkAfterEvents`), `revert_condition text not null`, `ref text`, `partner_response text not null default 'NONE' check (...)`, `status text not null default 'AWAITING_CHECK' check (...)`, `check_result text check (...)`, `decided_by uuid not null`, `decided_at timestamptz not null`.
- `check ( (status = 'AWAITING_CHECK' and check_result is null) or (status = 'CHECKED' and check_result is not null) or status = 'WITHDRAWN' )`.
- 색인: `(event_id, decided_at desc, id desc)`, `(event_id, status, decided_at)`, `(event_id, trigger_stage, trigger_rule, decided_at desc)`.
- 권한: `GRANT SELECT, INSERT, UPDATE ON decision_record TO ops_app;` `REVOKE DELETE ...`(0015의 기본 권한이 DELETE를 미리 준다).
- 멱등: `ALTER TABLE idempotency_record DROP CONSTRAINT IF EXISTS idempotency_record_operation_check;` 뒤 `CREATE_OPS_DECISION`을 더한 CHECK를 다시 만든다. 0048의 목록을 그대로 복사하고 하나만 더한다.
- `docs/data.md`의 `decision_record`에 `version`과 색인 설명을 먼저 적는다(구현 커밋).

## 4. 리포트가 쓸 흐름

이 슬라이스는 reports 모듈을 고치지 않는다. 결정 기록 모듈이 아래 두 순수 함수와 두 포트를 내놓고, **리포트 생성 작업(후속)** 이 그것을 부른다.

```ts
// application/decision-report-view.ts
export interface DecisionCheckView {
  decisionId: string;
  metric: string;
  target: string;
  observed: number;
}

/** 확인 대기 결정 가운데 triggerStage가 리포트 단계보다 앞선 것만. 리포트에 같은 지표 값이 없으면 뺀다 */
export function decisionChecksOf(
  decisions: readonly DecisionRecord[],
  report: { stage: DecisionStage; metrics: readonly { name: string; value?: number }[] },
): DecisionCheckView[];

/** ruleChecks의 decisionId가 비어 있으면 회차·단계·규칙으로 찾은 ID를 채운다. 이미 있으면 그대로 둔다 */
export function withDecisionIds(
  ruleChecks: readonly { rule: string; decisionId?: string }[],
  idsByRule: ReadonlyMap<string, string>,
): { rule: string; decisionId?: string }[];
```

- `decisionChecksOf`는 `AWAITING_CHECK`만, `DECISION_STAGES.indexOf(decision.triggerStage) < DECISION_STAGES.indexOf(report.stage)`만 고른다. `observed`는 같은 이름의 리포트 지표 `value`다. 없으면 그 결정을 뺀다(A-T15).
- `ruleChecks[].decisionId`는 `DecisionStore.decisionIdFor({eventId, triggerStage: report.stage, triggerRule: rule})`로 찾는다. 같은 (회차, 단계, 규칙)에 결정이 여럿이면 가장 최근 것을 쓴다. 이미 스냅샷에 `decisionId`가 있으면 덮지 않는다.
- 리포트 생성기는 스냅샷을 만들 때 `awaitingForEvent`·`decisionIdFor`를 부르고, 위 두 함수로 `decisionChecks`·`ruleChecks`를 채운다. GET은 스냅샷을 그대로 내려 다시 계산하지 않는다.
- 이 슬라이스의 시험은 순수 함수와 저장소 포트만 본다. 실제 리포트 응답에 붙는 시험은 리포트 생성 작업이 생긴 뒤 `event-report-decisions` 시험으로 더한다(§5.4).

## 5. 시험 계획

시험 이름에 ID와 세부 번호를 단다. 새 파일은 없는 모듈을 동적 import로 받아 파일 부재를 단언 실패로 만든다. HTTP 시험은 실제 `createService`와 계약 스키마를 지나고, 가짜는 저장소·계기 원천·시계뿐이다.

### 5.1 단위·정적

| 시험 이름 | 무엇을 보나 | 파일 |
| --- | --- | --- |
| `F-04-21 결정 기록은 계기 규칙이 판정 보류면 409 trigger-deferred다` | `DEFERRED`·`TRIGGERED`·`NOT_TRIGGERED`·`undefined`·원천 던짐 경계 | `services/ops-svc/test/decision-record-domain.test.ts` |
| `F-04-21 메모리 계기 원천은 씨앗 판정을 주고 없으면 undefined다` | 씨앗·없는 규칙·`fail` 경계 | 같은 파일 |
| `F-04-21 결정 상태는 AWAITING_CHECK에서만 CHECKED·WITHDRAWN으로 간다` | 확인 결과→CHECKED, 철회→WITHDRAWN, 이미 끝난 기록 409, 빈 본문 400, 철회+확인 결과 400 | 같은 파일 |
| `F-04-21 결정을 고치면 version이 1씩 는다` | version 1→2→3, 잘못된 판 NULL | 같은 파일 |
| `A-T15 확인 대기 결정의 기대 효과를 다음 단계 리포트에 붙인다` | 이전 단계만, 같은 단계 제외, 지표 없음 제외, `observed` 값 | 같은 파일 |
| `F-04-21 리포트 규칙 판정 줄은 결정 ID를 잇는다` | 기존 `decisionId` 보존, 규칙별 ID 채움, 없는 규칙 그대로 | 같은 파일 |
| `F-04-21 메모리 결정 저장소는 version 낙관적 잠금을 지킨다` | update 성공·실패, get, version | `services/ops-svc/test/decision-record-store.test.ts` |
| `F-04-21 메모리 결정 저장소는 같은 멱등키를 한 번만 만든다` | 같은 키·같은 지문 재생, 다른 지문 422, 처리 중 409 | 같은 파일 |
| `F-04-21 메모리 결정 저장소는 확인 대기 결정만 회차별로 준다` | 상태 필터, 정렬, 다른 회차 제외 | 같은 파일 |
| `F-04-21 결정 목록 커서는 decided_at·id 내림차순 keyset이다` | limit 경계, 같은 시각, 필터 조합, 깨진 커서 | 같은 파일 |
| `F-04-21 결정 기록 응답에는 계정·pid·기기 가명·행 단위 값이 없다` | 응답 키 스캔(단, `decidedBy`는 관리 계정 ID로 허용) | `decision-record-domain.test.ts` |

- 정적 검사: `decisions` 모듈이 `telemetry`·`trust`·`reports` 저장소를 import하지 않는지, `domain/`이 계약 생성물을 import하지 않는지, ASVS 태그가 붙었는지.
- `DecisionRecord` 응답에 `summary`·`decision` 원문이 로그로 새지 않는지(로그 시험은 기존 `support.ts`의 `quiet` 사용).

### 5.2 HTTP·계약

| 시험 이름 | 무엇을 보나 | 파일 |
| --- | --- | --- |
| `F-04-21 결정 목록·단건은 viewer 이상이 읽고 404·no-store를 지킨다` | viewer·operator·commander 200, `cs_agent` 403, 없는 ID 404, `Cache-Control: no-store`, `ETag` | `services/ops-svc/test/decision-record-http.test.ts` |
| `F-04-21 결정 작성은 commander만 하고 Idempotency-Key를 지킨다` | 201+`Location`+`ETag`, 키 없음 400, 키 형식 400, viewer/operator 403, 정의 밖 칸 400, 같은 키 재생, 다른 본문 422 | 같은 파일 |
| `F-04-21 판정 보류 규칙을 계기로 한 결정은 409 TRIGGER_DEFERRED다` | `trigger-deferred` 409, `decision-rule-unknown` 422, 원천 던짐 503+`Retry-After: 60` | 같은 파일 |
| `F-04-21 결정 단건·PATCH는 ETag·If-Match를 지킨다` | `ETag: "1"`, `If-Match` 없음 428, 틀림 412, 맞음 200 `ETag: "2"`, 끝난 기록 409, 철회, 404 | 같은 파일 |
| `F-04-21 결정 목록 필터·커서가 계약대로다` | `eventId`·`status`·`checkResult`, `limit=0`/`101` 400, UUID 아닌 `eventId` 400, `nextCursor` | 같은 파일 |
| `F-04-21 결정 계약은 단건 GET·강한 ETag·version을 가진다` | openapi YAML을 직접 읽어 GET 경로, GET/PATCH `ETag`, `IfMatch` required, `version`·required·`minProperties` 확인 | `packages/contracts/test/decision-record-contract.test.ts` |
| `F-04-21 결정 생성물이 계약과 같다` | `gen:check`(계약·api-client), 생성 Zod의 `version`·required parse | `packages/contracts/test/generated-up-to-date.test.ts`·`generated-schemas.test.ts`(기존) |
| `F-04-21 gw-ops 결정 단건 GET 라우트가 열린다` | 생성물에 `/v1/ops/decisions/[^/]+` GET이 있고 OPTIONS도 있다 | `deploy/gateways/test/route-contract.test.mjs`(기존 파일에 한 시험) |

- HTTP 시험은 `AppModule.register({ memory: true, decisions: { store, triggerSource } } as never)`로 실제 라우트를 띄운다. `decisions` 칸이 없으면 404가 되어 실패한다.
- 역할 시험은 `FakeIdentity.ops('viewer'|'operator'|'commander'|'cs_agent')`를 쓴다. `cs_agent`는 관제 결정 경로 역할이 아니므로 403이다.
- `POST` 시험의 키는 UUID v4를 쓴다. 같은 본문 문자열을 그대로 다시 보내 재생을 본다. 다른 본문은 같은 키로 422다.
- `PATCH` 시험은 `headers['if-match']`를 직접 읽는 경로를 지나므로, 빠진 머리가 428인지 400이 아닌지 확인한다.
- `Cache-Control: no-store`는 목록·단건·작성·수정 모두에서 본다.
- 계약 시험은 `docs/api/openapi.yaml`을 `yaml`로 읽는다. 생성물이 없어도 계약 자체가 틀리면 실패한다.

### 5.3 통합·Docker(게이트에서 실행, 이 계획 커밋에서는 실행하지 않음)

| 시험 이름 | 무엇을 보나 | 필요한 것 |
| --- | --- | --- |
| `F-04-21 실제 PostgreSQL에서 결정 기록·낙관적 잠금·커서` | 0061 적용, create/get/update, version 412, keyset, 필터 | PostgreSQL |
| `F-04-21 실제 PostgreSQL에서 같은 멱등키가 한 번만 만든다` | `idempotency_record`, 같은 키 재생, 다른 본문 422 | PostgreSQL |

- 통합 시험 파일은 `services/ops-svc/test-int/decision-record.int.test.ts`에 쓴다. Docker 엔진이 없으면 건너뛰지 않고 실패한다(저장소 규칙). 게이트에서 Docker 잠금을 잡고 ops-svc 기존 통합 시험도 함께 돌린다(`docs/architecture.md` §8.6 8).
- 이 계획 커밋에서는 Docker·kind·k6를 돌리지 않는다.

### 5.4 실패 확인 계획

- 기준 트리: `34f83b34c` + 이 계획 커밋 + 시험 커밋. 구현 커밋 전에 아래를 돌려 새 동작의 시험이 **단언으로** 실패하는 것을 본다. 모듈·파일이 없어 수집이 실패하는 것은 “실패를 봤다”로 세지 않는다.
- 예정 명령:
  - `corepack pnpm --filter @peaket/ops-svc test test/decision-record-domain.test.ts test/decision-record-store.test.ts test/decision-record-http.test.ts`
  - `corepack pnpm --filter @peaket/contracts test test/decision-record-contract.test.ts`
  - `node --test deploy/gateways/test/route-contract.test.mjs`
- 예상 실패:
  - 도메인·저장소: `decisions` 모듈이 없어 동적 import가 `undefined`가 되고 `decisions 모듈이 아직 없다` 단언에서 실패한다.
  - HTTP: 새 경로가 없어 200 기대가 404(`about:blank`)로 실패한다.
  - 계약: openapi에 단건 GET·`version`이 없어 경로·스키마 단언이 실패한다.
  - gateway: 생성물에 단건 GET이 없어 라우트 단언이 실패한다.
- 리포트 연동 시험(`event-report-decisions`)은 리포트 생성 작업이 생긴 뒤로 미룬다. 이 슬라이스에서는 순수 함수 시험이 그 자리를 대신한다.
- 기존 회귀: ops-svc 단위·`partner-reports`, 계약 생성물, api-client, gateway routes를 같은 턴에 돌려 새 시험 외 실패가 0인지 본다.
- 실제 수·까닭은 시험 단계에서 이 절(`## 실패 확인`)에 적는다.

## 6. ASVS·운영 확인

### 6.1 ASVS

- **새 ASVS 행은 필요 없다.** `docs/security/asvs/analytics.md`가 결정 기록의 입력 검증·한도·권한·no-store를 이미 덮는다.
- 이 기능의 시험은 그 행의 태그를 단다: `[ASVS v5.0.0-2.1.1]`(요청 스키마), `[ASVS v5.0.0-2.1.3]`(길이·범위), `[ASVS v5.0.0-8.2.1]`(commander), `[ASVS v5.0.0-14.3.2]`(no-store), `[ASVS v5.0.0-15.3.3]`·`[ASVS v5.0.0-15.3.6]`(정의 밖 칸·대량 할당).
- 개인정보: 결정 기록의 글은 평문이며 로그에 본문 원문을 싣지 않는다. 응답의 `decidedBy`는 관리 계정 ID이고, 계정·pid·기기 가명·행 단위 값은 넣지 않는다.
- `테스트 결과` 칸의 `미실행`을 바꾸는 일은 기록 단계에서 `tools/ci/asvs-report.mjs`로 대조한 뒤 한다.

### 6.2 운영 확인

- **새 운영 확인 행도 필요 없다.** 결정 기록 쓰기의 실패는 기존 Problem 응답·정규 로그로 드러나고, 리포트 표시는 `docs/features/analytics.md` §16(682행)이 이미 덮는다.
- 결정 쓰기 한도는 `docs/api/guidelines.md` §6(124행)의 계정당 10회/분 [가정]을 따른다. 이 슬라이스는 gw-ops 정책을 새로 만들지 않고 기존 경로 정책을 그대로 쓴다. 전용 한도 정책이 필요하면 배포 갈래에서 더한다.
- 구현 중 새 런타임 동작이 생기면 그때 정본 §16에 행을 더한다(계획 커밋에서는 다른 문서를 고치지 않는다).

## 7. 순서와 게이트

1. **정한다**: §8 열린 질문 1(계기 원천)·2(필수 칸 계약 깨짐)을 소유자가 정한다. 방향을 바꾸는 결정은 ADR로, 작은 값은 정본에 먼저 적는다(`docs/architecture.md` §8.6 2).
2. **시험**: §5의 도메인·저장소·HTTP·계약·gateway 시험을 먼저 쓰고 기준 트리 실패를 `## 실패 확인`에 적는다.
3. **시험 리뷰**: 새 세션이 시험·계획·정본만 보고 판정 기준과 단언을 대조한다. 지적은 시험 담당이 고치고 리뷰 담당이 확인한다. **B등급이라 구현 코드 리뷰는 없다.**
4. **계약**: openapi·생성물·gateway를 한 커밋으로 만든다. `gen:check`·api-client 시험·gateway `--check`를 통과시킨다.
5. **구현**: 고정된 시험을 통과시킨다. 시험 파일은 고치지 않는다. 구현 중 새 빈칸은 코드보다 정본에 먼저 적는다.
6. **게이트**: 새 시험·기존 회귀·typecheck·lint·문서 점검·`gen:check`·api-client 시험·gateway routes·Docker 통합을 돌린다. 명령·수·실패 까닭은 계획 파일 `시험 결과` 절과 커밋 본문에 적는다. 이 계획 커밋에서는 Docker·kind를 돌리지 않는다.
7. **기록**: B등급은 `Batch-Grade` 트레일러를 달지 않는다. 구현 리뷰 커밋도 만들지 않는다. 기록 담당이 `docs/BUILD_ORDER.md`·장부·기록 커밋을 감독과 함께 한다.

## 8. 열린 질문·소유자 결정

| # | 정할 것 | 이 계획의 추천 | 막는 것 |
| --- | --- | --- | --- |
| 1 | **계기 규칙 판정의 실제 원천** | 1순위는 리포트 스냅샷(`ReportStore`)을 읽는 어댑터다. 리포트 생성 작업이 아직 없으므로 그때까지 DB 갈래는 `UnavailableDecisionTriggerSource`로 503을 낸다(규칙 없음 422로 속이지 않는다). 2순위는 ClickHouse `mtr_rule_check` 어댑터인데, 이 슬라이스에는 넣지 않는다. 로컬·CI 시험은 `MemoryDecisionTriggerSource`를 주입한다 | DB 갈래의 실제 `POST /v1/ops/decisions` 동작. 시험은 막지 않는다 |
| 2 | **`DecisionRecordInput` 필수 칸과 계약 깨짐** | `eventId`·`triggerRule`·`triggerStage`·`kind`·`summary`·`decision`·`evidenceStrength`·`expectedEffect`·`revertCondition`을 필수로 한다. 새 경로라 쓰는 화면이 없지만, oasdiff가 깨짐으로 막으면 예외 목록·소유자 승인 여부를 정해야 한다 | 계약 커밋·`gen:check` |
| 3 | **리포트 연동 시점** | 이 슬라이스는 순수 함수·포트만 내놓고 reports 모듈을 고치지 않는다. 실제 `decisionChecks`·`ruleChecks.decisionId`를 응답에 붙이는 일은 리포트 생성 작업(후속)이다. PR #86을 이 가지에 합쳐 지금 붙이고 싶으면 별도 작은 후속으로 한다 | 없음(이 슬라이스는 독립) |
| 4 | **같은 회차·단계·규칙에 결정이 여럿일 때** | `decisionIdFor`는 `decided_at` 내림차순 첫 기록을 준다. 유일성을 DB 제약으로 강제하지 않는다(다른 종류의 결정이 같은 규칙을 계기로 할 수 있다) | 리포트 `ruleChecks` 연결 |

- **결정된 것(소유자 결정 불필요)**: ETag는 `"<version>"` 강한 태그, `version`은 1부터, `If-Match` 없음 428·다름 412, `Cache-Control: no-store`, 목록 정렬 `decided_at desc, id desc`, 화면(SCR-029 ④) 비목표. 모두 `docs/api/guidelines.md` §12와 기존 관제 자원 규칙을 따른다.

## 실패 확인

- **기준 트리**: `6dfdc5084`(시험 커밋) 위 RV-01~05 고침 커밋, 구현 커밋 전. 바탕 `origin/develop` `34f83b34c`.
- **실행 시각**: 2026-12-06T01:57+09:00
- **명령과 결과**
  - `corepack pnpm --filter @peaket/ops-svc test test/decision-record-domain.test.ts test/decision-record-store.test.ts test/decision-record-http.test.ts` → 3 files, **16 tests, 16 failed**.
    - 도메인 7·저장소 4: `../src/modules/decisions/index.js가 아직 없다(decisions 모듈이 아직 없다)` 단언에서 실패했다. 모듈·파일이 없어 동적 import가 `undefined`가 된 까닭이다. RV-01의 `HeldStore` 장벽·RV-03의 `triggerProblemOf`는 구현이 생기면 판정한다.
    - HTTP 5: `/v1/ops/decisions` POST가 `404 about:blank`(Not Found)를 내 `201`·`409` 기대가 실패했다. 결정 경로·모듈이 아직 없기 때문이다. RV-05 로그 캡처는 생성 201 뒤에 판정한다.
  - `corepack pnpm --filter @peaket/contracts test test/decision-record-contract.test.ts` → 1 file, **4 tests, 4 failed**.
    - `/v1/ops/decisions/{decisionId}` GET 없음, `DecisionRecord.version` 없음, PATCH 본문 `minProperties` 없음, POST 201 `ETag` 없음에서 각각 단언 실패했다.
  - `corepack pnpm --filter @peaket/contracts test test/generated-schemas.test.ts test/generated-up-to-date.test.ts` → **10 tests, 9 pass, 1 fail**. 새 `F-04-21 결정 생성 Zod는 version과 필수 칸을 계약대로 거른다`가 생성 `DecisionRecord`에 `version`이 없어 실패했다. `generated-up-to-date`는 통과했다.
  - `node --test deploy/gateways/test/route-contract.test.mjs` → **19 tests, 18 pass, 1 fail**. 새 시험 `F-04-21 gw-ops 결정 단건 GET 라우트가 열린다`가 `gw-ops-not-found: 명시적 GET 규칙이 아니다`로 실패했다. 생성물 `deploy/gateways/gw-ops.routes.yaml`의 단건 규칙은 PATCH·OPTIONS뿐이고 GET이 없다.
  - `services/ops-svc/test-int/decision-record.int.test.ts`는 썼지만 이 커밋에서 실행하지 않았다. Docker 엔진이 필요하고, 구현 전에는 `DrizzleDecisionStore`·`0061_decision_record.sql`이 없어 같은 모듈 단언에서 실패한다. 게이트에서 실행한다.
- **합계**: 새 시험 **22 failed**(ops 16·계약 5·gateway 1)이다. 모두 모듈·경로·계약 칸·생성 라우트가 없어서 난 실패다.
- **기존 회귀(같은 턴)**: `test/partner-reports.test.ts` 9 pass, api-client 119 pass. 계약 생성물은 9 pass·1 fail(새 F-04-21 시험)이다. 새 시험 밖 실패는 0이다.
- **정적 확인**: `corepack pnpm exec turbo run typecheck --filter=@peaket/ops-svc` 11 tasks 성공, `@peaket/contracts` typecheck 성공.

## 리뷰

- **B등급**: 구현 코드 리뷰는 하지 않는다. 시험 리뷰만 한 바퀴 한다(`docs/architecture.md` §8.6 3·5). 시험 리뷰 담당은 정본·계획·계약과 단언을 대조하고, 결과를 이 절에 적는다.

### 시험 리뷰

- **리뷰 담당**: `opencode-f0421-dec-review`(deepseek-v4.1-flash), 2026-12-06T01:45+09:00. 시험 커밋 `6dfdc5084`를 계획, `docs/api/guidelines.md` §4·§12, `docs/features/analytics.md` §10.3, `docs/data.md` `decision_record`와 대조했다.
- **명령 결과**: ops-svc 시험 3파일 **15/15 실패**, 계약 시험 **4/4 실패**, gateway **18/19 통과(1 실패)**, doc-check **오류 0·경고 13**, typecheck **11 tasks 성공**. 15·4·1 실패는 모두 모듈·경로·계약 칸이 없어서 난 것이고, 시험 자체의 잘못된 단언 때문에 난 실패는 아니다(다만 아래 RV-01·RV-02는 구현이 생기면 드러날 시험 결함이다).
- **판정**: **통과 — RV-01~05 닫힘, 구현 뒤 시험 보정 수용, 시험 다시 고정.** 1차 지적은 아래 표에 기록으로 남기고, 재리뷰에서 고침을 확인했다.

| 번호 | 정도 | 영역 | 위치 | 문제 | 근거 | 고칠 것 |
| --- | --- | --- | --- | --- | --- | --- |
| RV-01 | 높음 | 저장소 멱등 | `services/ops-svc/test/decision-record-store.test.ts:109-117` | 동시 요청 시험의 두 요청이 서로 다른 지문(`idemOf(racingKey, 3)`·`4`)인데 하나가 409 `idempotency-request-in-progress`이기를 기대한다. 정본은 같은 키·**같은 지문**이 처리 중일 때만 409이고, 지문이 다르면 422 `idempotency-key-reused`다. 올바른 구현은 첫 요청 201과 둘째 422를 내므로 이 시험은 틀린 까닭으로 실패한다. | `docs/api/guidelines.md` §4(82~83행), 계획 §3.3('다른 지문이면 422')·§3.5 | 같은 지문으로 첫 요청을 커밋 전에 붙잡는 장벽(또는 대기 훅)을 두고 409를 본다. 다른 지문은 422 시험으로 분리한다. `Promise.allSettled`만으로 '처리 중'을 만들지 않는다. |
| RV-02 | 보통 | 저장소 `decisionIdFor` | `services/ops-svc/test/decision-record-store.test.ts:122-124`·`:139-141` | `createdA` 세 건을 같은 `decidedAtMs`(고정 시계 `NOW`)로 만들고, `decisionIdFor`가 `byDesc`(같은 시각이면 `decisionId` 내림차순) 첫 건을 준다고 단언한다. 계획은 `decisionIdFor`에 `decided_at` 내림차순만 정하고 같은 시각의 id tie-break를 정하지 않았다(목록 §2.1에만 id 내림차순이 있다). 삽입 순서나 DB의 임의 순서를 쓰는 올바른 구현이 실패한다. | 계획 §3.3 `decisionIdFor` 설명, §8 열린 질문 4, §2.1(목록에만 id tie-break) | 시계를 1ms씩 앞으로 밀어 세 건의 `decidedAtMs`를 다르게 만들거나, 가장 최근 시각의 기록 가운데 하나임을 단언한다. id tie-break를 `decisionIdFor`에도 요구하려면 먼저 계획에 적는다. |
| RV-03 | 보통 | 도메인 계기 판정 | `services/ops-svc/test/decision-record-domain.test.ts:92-108` | 이름은 '계기 규칙이 판정 보류면 409 trigger-deferred'인데, 본문은 `DecisionProblem` 생성자 세 개의 type/status만 확인한다. `DEFERRED`·`TRIGGERED`·`NOT_TRIGGERED`·`undefined`·원천 던짐 경계를 실제로 지나지 않아, 판정→오류 매핑이 뒤바뀌어도 이 시험은 통과한다. HTTP 시험이 그 경계를 덮지만 계획 §5.1은 이 파일이 그 경계를 본다고 적었다. | 계획 §3.4(작성 4단계), §5.1 첫 행, `docs/features/analytics.md` §10.3(542행) | 판정→Problem을 만드는 순수 함수나 유스케이스를 바깥 경계에서 시험한다. 도메인 시험을 유지하려면 이름을 'DecisionProblem의 type/status'로 바꾸고 판정 경계는 HTTP 시험으로 옮겼다는 까닭을 계획에 적는다. |
| RV-04 | 보통 | HTTP 가짜 부품 | `services/ops-svc/test/decision-record-http.test.ts:28-41`·`:44-66`·`:82` | 손수 만든 `trigger`와 `FallbackStore`가 `DecisionTriggerSource`·`DecisionStore` 포트를 구현/묶지 않는다. 특히 `trigger.verdictOf`가 `this.calls`·`this.mode`에 기대므로, 올바른 구현이 메서드를 구조 분해해 부르면(`const { verdictOf } = triggerSource`) TypeError로 실패한다. 계획 §3.5는 시험·로컬용 짝 가짜로 `MemoryDecisionTriggerSource`·`MemoryDecisionStore`를 정했다. | 계획 §3.3·§3.5, `peaket-test-antipatterns` TA-C09·TA-C07 | 모듈의 메모리 어댑터를 쓰거나, 최소한 `satisfies DecisionTriggerSource`인 닫힌 상태(클로저) 가짜로 바꾼다. 메모리 계기 원천의 계약 시험을 함께 둔다. `FallbackStore`는 기준 트리 전용임을 주석으로 밝힌다. |
| RV-05 | 낮음 | 계획 시험 누락 | `packages/contracts/test/generated-schemas.test.ts`(바뀌지 않음), `services/ops-svc/test/decision-record-http.test.ts:80-87` | 계획 §5.2는 생성 Zod의 `version`·required parse 시험을, §5.1은 `summary`·`decision` 로그 누출 시험을 요구한다. 생성 스키마 parse 시험은 없고, HTTP 시험은 `quiet()`(버리는 스트림)만 넘겨 로그에 본문이 없는지 단언하지 못한다. `gen:check`는 생성물이 생성기와 같은지만 보고 스키마의 의미는 보지 않는다. | 계획 §5.1 마지막 줄, §5.2 생성물 행 | `generated-schemas.test.ts`에 `DecisionRecord`·`DecisionRecordInput` parse(정상+`version`/필수 칸 누락 실패)를 더하고, 로그는 캡처 스트림으로 `summary`·`decision` 원문이 없음을 단언한다. |

#### RV-01~05 고침

- 위 리뷰 판정은 `6dfdc5084` 시점 기록이다. 이 고침 커밋에서 아래처럼 반영했고, 최종 판정은 아래 재리뷰에서 **통과**로 확인했다.
- **RV-01**: `MemoryDecisionStore`를 상속한 시험 전용 `HeldStore`가 `super.create`를 먼저 부른 뒤 반환 약속을 게이트로 붙잡는다. 같은 키·같은 지문의 둘째 요청은 409 `idempotency-request-in-progress`, 다른 지문의 둘째 요청은 422 `idempotency-key-reused`로 분리했다. `Promise.allSettled` 하나로 '처리 중'을 만들지 않는다.
- **RV-02**: 저장소 시험의 시계를 1ms씩 앞으로 밀어 `createdA` 세 건의 `decidedAtMs`를 다르게 만들고, `decisionIdFor`가 가장 최근 시각의 기록을 주는지만 본다. `decisionIdFor`에 id tie-break를 요구하지 않는다.
- **RV-03**: `triggerProblemOf(verdict)` 순수 함수를 계획 §3.2에 더하고, 도메인 시험이 `DEFERRED`→409, `TRIGGERED`·`NOT_TRIGGERED`→`null`, `undefined`→422를 실제로 통과한다. 원천이 던진 503 경계는 HTTP 시험이 본다.
- **RV-04**: HTTP 시험의 손수 만든 `trigger`를 `this`를 쓰지 않는 클로저 fake로 바꾸고 지역 포트 타입에 고정했다. `FallbackStore`도 기준 트리 전용 클로저 fake로 바꿨다. 계획 §3.5에 `MemoryDecisionTriggerSource(seeds, { fail })` 생성자와 키 모양을 적고, 도메인 시험에 씨앗·없음·`fail` 계약 시험을 더했다.
- **RV-05**: `generated-schemas.test.ts`에 `DecisionRecord`·`DecisionRecordInput`의 `version`·필수 칸 parse 시험을 더했다. HTTP 시험은 `quiet()` 대신 캡처 스트림을 쓰고 `summary`·`decision` 원문이 로그에 없음을 단언한다.

#### 재리뷰(2026-12-06T02:01~02:06+09:00)

- **판정**: **통과 — RV-01~05 닫힘, 시험 고정.** 고침 커밋 `679796951`을 다시 읽고 같은 명령을 다시 돌렸다.
- **RV-01 닫힘**: `HeldStore`가 `super.create`를 먼저 부른 뒤 반환 약속을 붙잡아 in-flight를 만든다. 같은 키·같은 지문은 409 `idempotency-request-in-progress`, 같은 키·다른 지문은 422 `idempotency-key-reused`로 나뉜다. 계획 §3.5가 `create`의 in-flight 표시를 요구하므로 이 장벽은 구현 계약과 맞는다.
- **RV-02 닫힘**: 저장소 시계를 1ms씩 밀어 `createdA` 세 건의 `decidedAtMs`가 다르고, `decisionIdFor`는 가장 최근 시각의 기록만 단언한다. id tie-break 의존이 없다.
- **RV-03 닫힘**: `triggerProblemOf`가 `DEFERRED`→409 `trigger-deferred`, `TRIGGERED`·`NOT_TRIGGERED`→null, `undefined`→422 `decision-rule-unknown`을 실제로 통과한다. 원천 던짐 503은 HTTP 시험이 본다. 메모리 계기 원천의 씨앗·없는 규칙·`fail` 계약 시험도 더해졌다.
- **RV-04 닫힘**: HTTP 시험의 `triggerSource`·`fallbackStore`가 `this` 없는 클로저이고 지역 포트 타입에 묶인다. 메모리 계기 원천 생성자·씨앗 키·`fail`이 계획 §3.5에 적혔다.
- **RV-05 닫힘**: 생성 Zod의 `version`·필수 칸 parse 시험이 생겼고, HTTP 시험은 캡처 스트림으로 `summary`·`decision` 원문이 로그에 없음을 단언한다.
- **재실행 결과**: ops-svc 3파일 **16/16 실패**, 계약 시험 **5/5 실패**(계약 4·생성 Zod 1), `generated-up-to-date` 통과, gateway **18/19 통과(1 실패)**, doc-check **오류 0·경고 13**, typecheck **11 tasks 성공**. 합계 **22 failed**는 모두 `decisions` 모듈·경로·계약 칸·생성 라우트가 없어서 난 실패이고, 시험 결함으로 인한 실패는 0이다.
- **범위 확인**: `6dfdc5084..679796951`은 계획 파일과 시험 4개만 바꾼다. 제품 코드·openapi·생성물·gateway 생성물은 바뀌지 않았고, 고침 커밋에도 `Batch-Grade` 트레일러가 없다. 시험 이름·ID와 `Role: test` 트레일러도 확인했다.
- **Docker**: `decision-record.int.test.ts`는 이번에도 실행하지 않았다(Docker 없음). 구현 뒤 게이트에서 실행한다. 이번 재리뷰도 Docker·kind·k6를 돌리지 않았다.
- **고정**: 시험은 고정됐다. 구현 담당은 시험 파일을 고치지 못하고, 시험이 정본과 어긋나 보이면 `시험 이의`로 멈춘다.
- **구현 뒤 보정**: `untranslated-constraints` 목록에 PATCH `minProperties` 위치 1곳을 더했다. contracts **56/56** 통과. 아래 보정 재리뷰에서 수용했다.

#### 구현 뒤 시험 보정 재리뷰(2026-12-06T03:08~03:11+09:00)

- **판정**: **통과 — 시험 보정 수용, 시험 다시 고정.** 고침 커밋 `45f024877`을 다시 읽고 contracts를 돌렸다.
- **추가 위치 확인**: `untranslated-constraints.test.ts`의 못 옮기는 제약 목록에 `openapi:paths./v1/ops/decisions/{decisionId}.patch.requestBody.content.application/json.schema.minProperties` 한 줄만 더했다. `untranslatedKeywords`의 동등 비교 목록은 그대로이고, 새 위치가 정확히 이 PATCH 본문의 `minProperties`를 가리킨다. 생성기는 이 제약을 Zod로 옮기지 않으므로 목록에 두는 것이 맞고, PATCH 처리기는 `UpdateOpsDecisionBody.safeParse` 실패를 `invalid-body` 400으로 거른다(빈 본문 시험도 있다).
- **계획 일관성**: 계획의 `구현 뒤 보정` note와 `담당 표`의 `test` 줄(끝 2026-12-06T03:10+09:00)이 이 커밋의 contracts 56/56과 맞는다.
- **검증 결과**: `untranslated-constraints.test.ts` **5/5 통과**, contracts 전체 **56/56 통과**, doc-check **오류 0·경고 13 → 통과**.
- **범위 확인**: `45f024877`은 계획 파일과 `untranslated-constraints.test.ts`만 바꾼다. 제품 코드·openapi·생성물은 바뀌지 않았고, 커밋에 `Batch-Grade` 트레일러가 없다.
- **Docker**: 이번에도 Docker·kind·k6는 실행하지 않았다. `decision-record.int.test.ts`는 구현 뒤 게이트에서 실행한다.
- **고정**: 시험은 다시 고정됐다. 구현 담당은 시험 파일을 고치지 못한다.

#### 확인했으나 문제 없음

- 계약 시험은 openapi YAML을 직접 읽고, 단건 GET·강한 ETag·`version`·필수 칸·`minProperties`·409/422 이름을 단언한다. 기준 트리에서 단건 GET 없음, `version` 없음, `minProperties` 없음, POST 201 ETag 없음으로 각각 실패했다.
- 16개(도메인 7·저장소 4·HTTP 5)는 `decisions` 모듈/경로가 없어, 5개는 계약·생성 Zod 칸이 없어(계약 4·생성 Zod 1), 1개는 생성 gw-ops GET 규칙이 없어 실패했다. 시험 이름·ID(F-04-21, A-T15, OPS-250)와 `Batch-Grade` 트레일러 없음도 확인했다.
- 409 trigger-deferred·422 decision-rule-unknown·409 decision-update-not-applicable·412/428, `ETag`·`Location`·`no-store`, 멱등 재생/다른 본문, 닫힌 본문의 정의 밖 칸, 목록 필터/커서, `awaitingForEvent`, version 낙관적 잠금은 HTTP·저장소 시험에 있다.
- `services/ops-svc/test-int/decision-record.int.test.ts`는 썼지만 이 커밋에서 실행하지 않았다(Docker 없음). `beforeAll`이 모듈을 무조건 import하므로 구현 전 Docker에서 돌리면 명시 단언 전에 `ERR_MODULE_NOT_FOUND`로 실패한다. 게이트(구현 뒤)에서 실행하고, 그때 파일 머리 주석의 '동적 import 단언' 문구를 실제와 맞춘다. 이번 리뷰는 Docker·kind·k6를 실행하지 않았다.
- 리뷰 담당은 시험·제품 코드·계약·생성물을 고치지 않았다. 이 절만 고쳤고, 담당 표의 `review` 줄은 아래에 더했다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-f0421-dec-plan | deepseek-v4.1-flash | 2026-12-06T01:05+09:00 | 2026-12-06T01:45+09:00 |
| test | opencode-f0421-dec-test | deepseek-v4.1-flash | 2026-12-06T01:45+09:00 | 2026-12-06T03:10+09:00 |
| review | opencode-f0421-dec-review | deepseek-v4.1-flash | 2026-12-06T02:01+09:00 | 2026-12-06T02:06+09:00 |
| review | opencode-f0421-dec-review | deepseek-v4.1-flash | 2026-12-06T03:08+09:00 | 2026-12-06T03:11+09:00 |
| impl | opencode-f0421-dec-impl | deepseek-v4.1-flash | 2026-12-06T02:07+09:00 | 2026-12-06T03:00+09:00 |

- 시각은 계획 시점의 예정이고 실제 작업 시각과 분 단위에서 다를 수 있다. 기록 담당은 실제 시각으로 표를 고친다.
- B등급이라 `review` 줄은 시험 리뷰다. 구현 담당은 고정된 시험을 고치지 못하고, 시험이 정본과 어긋나 보이면 `시험 이의`로 멈춘다(`docs/architecture.md` §8.6 3).
