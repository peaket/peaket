# F-06-3-ir02-impl 계획 — 15시 만료의 응답을 잃어도 지연 알림·경보가 빠지지 않게 한다

- **무엇**: 지급 묶음이 기한까지 승인되지 않으면 ops-svc가 payment-svc에 만료를 요청한다. payment가 만료를 저장한 뒤 응답이 사라지면 다음 바퀴가 그 묶음을 다시 보지 않아, 판매자 알림과 운영 경보가 영영 나가지 않는다(IR-02). [ADR-0452](../../adr/0452-payout-expiry-unknown-response.md)의 설계를 실제 코드와 맞춰 고친 뒤(같은 ADR '고침') 구현할 수 있게 정한다. 이 문서는 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **등급·차례**: A등급(`Batch-Grade: A`, 돈). 계획 → 시험 → 시험 리뷰(새 세션) → 시험 고정 → 구현 → 게이트 → 구현 리뷰(새 세션, `Review-Of: impl`) → 지적 반영 → 기록. 역할마다 다른 에이전트가 맡는다(`docs/architecture.md` §8.6, ADR-0372·0381).
- **작업 자리**: 가지 `feature/F-06-3-ir02-impl-r3`(시험 커밋 `f4184fc8d`에서 이어 계획을 고친 것), 기준 `origin/develop` `f30ca04da` 위에 설계 커밋 넷을 다시 쌓은 것.
- **계획 고침(2026-12-14, 시험 담당이 찾은 빈틈 네 가지)**: 목록 필터가 실리지 않는 어댑터 둘과 payment의 묶음 풀기 잠금을 이 묶음에 넣고, 열린 시도를 읽지 못한 바퀴의 규칙과 원장의 공개 이름을 정했다(§1.3).
- **정본(값은 옮기지 않고 자리만)**: `docs/features/settlement.md` §5.1 '15시 만료의 구현'·'만료 응답 유실', §11 경보 표, §13 J-T44, §15. `docs/data.md` `payout_expiry_attempt`·'지급 만료 시도 원장'·§5·§5.1. `docs/api/guidelines.md` §8.1 'payment-svc 지급 묶음 만료'. `docs/security/asvs/settlement.md` v5.0.0-2.3.3·2.3.4·16.5.3. `docs/devops.md` §7.
- **말 풀이**: **바퀴(tick)**는 만료 작업이 정해진 간격으로 한 번 도는 일이다. **원장**은 묶음마다 만료 시도와 결과를 한 행으로 남기는 새 표다. **갈래 P**는 승인 갈래가 맡지 않는 묶음(payment의 `PREPARED`·`PENDING_APPROVAL` 목록에서 찾아 §2.9로 가름), **갈래 A**는 승인 행이 `PENDING_APPROVAL`인 묶음이다. **CAS**는 '아직 이 상태일 때만 바꾼다'는 조건부 갱신이다.
- **하지 않을 것**: payment-svc의 표·마이그레이션과 만료 계약 변경(제품 코드는 묶음 풀기(§2.8)와 포트원 실행 기록(§2.10)만 고친다), 실제 알림·경보 발송기 연결, 승인 표 합치기 2단계(S2b-2), 은행 공휴일 달력, 화면·공개 API 모양 변경(오류 설명 한 줄만 고친다, §2.10), 배포 전에 이미 빠진 알림의 자동 복구.

## 1. 설계를 코드와 맞춰 본 결과

### 1.1 설계에서 바꾼 것

자세한 까닭은 ADR-0452 '고침'에 있다.

| 번호 | 처음 설계 | 코드에서 본 것 | 정한 것 |
| --- | --- | --- | --- |
| D-01 | payment에 `attemptId`와 새 표 `payout_expiry_result` | `Settlements.expireBatch`는 이미 `EXPIRED`인 묶음에 저장된 날짜·판매자 목록을 그대로 준다. 달라지는 것은 `firstExpiry`뿐이다 | 만료 쪽 코드와 계약·표는 바꾸지 않는다. '답을 모르는 시도가 앞에 있었다'는 원장의 기억으로 알림 책임을 가린다 |
| D-02 | 조회 경로 `GET …/expiry` | 다시 부르기가 이미 읽기와 같고 같은 DB에 기댄다 | 두지 않는다 |
| D-03 | 원장 칸에 결제사·지급일이 없음 | 목록에서 사라진 묶음은 경보에 넣을 `pg`·`payoutDate`와 기한 계산의 원천이 없다 | 칸을 더한다 |
| D-04 | 갈래 A는 문제없음 | 승인 저장 뒤 알림 전에 죽거나 발송이 던지면 알림이 사라진다(`catch`가 삼킨다) | 두 갈래가 같은 원장과 같은 보내기를 쓴다 |
| D-05 | `notified_at` CAS로 정확히 한 번 | 먼저 적으면 빠지고 나중에 적으면 겹친다 | 적어도 한 번 + 중복 열쇠. 보낸 뒤 적는다 |
| D-06 | 409·PENDING 등은 `FAILED` | 어댑터는 4xx를 모두 `ProblemError`로, 5xx·연결 실패도 던짐으로 준다 | 409 `payout-batch-not-expellable`과 반려된 묶음의 404만 `REFUSED`, 나머지는 모름 |
| D-07 | (없음) | 반려는 payment가 묶음 행을 지운 뒤 승인을 `REJECTED`로 저장한다(`releasePayoutBatch`). 답을 모르는 동안 반려하면 그 뒤 404가 끝없이 이어진다 | 404면 그 묶음의 승인이 `REJECTED`인지 보고, 맞으면 `REFUSED`로 닫는다 |
| D-08 | 목록은 상태로 걸러 온다고 봄 | ops `HttpPayoutPaymentClient.listBatches`·`listStatements`가 필터를 `query`가 아니라 `params`(경로의 빈자리 채움)로 넘겨 요청에 실리지 않는다. payment는 모든 상태의 최근 100건을 준다 | 둘 다 `query`로 싣는다(§2.1) |
| D-09 | 반려로 지운 묶음은 만료된 적이 없다고 봄(D-07) | payment `releasePayoutBatch`는 상태를 잠그지 않고 읽은 뒤 ID만으로 지운다. 만료와 겹치면 `EXPIRED` 묶음이, 지급 건 넣기와 겹치면 지급 건까지(`ON DELETE CASCADE`) 지워진다 | 묶음 행을 먼저 잠그고 상태를 다시 본다(§2.8). 그래야 D-07의 증거가 맞다 |
| D-10 | 승인 행이 없는 묶음은 `PREPARED`뿐이라고 봄 | payment가 묶음을 `PENDING_APPROVAL`로 바꾼 뒤 ops가 승인 행을 쓰지 못하거나, 승인이 `FAILED`로 끝나거나, `EXECUTING`에서 ops가 죽으면 payment 묶음만 승인 대기로 남는다 | 목록을 넓히고 승인 상태로 가른다(§2.9) |

### 1.2 같이 드러난 사실

- `main.ts`가 꽂는 알림·경보 포트는 로그 줄만 남긴다. 이 묶음이 끝나도 판매자에게 메일·문자가 가지는 않는다. '보냄'은 포트가 던지지 않고 끝났다는 뜻이다.
- 정본 §11의 `settlement_batch_unapproved{pg}` 지표와 경보 규칙은 코드와 `deploy/`에 없다(로그 줄만 있다). 이 묶음에서 만들지 않고 '남는 위험'에 적는다.
- 작업 전체를 감싸는 `withTickLease`는 트랜잭션 하나에 묶인 advisory 잠금이다. 바퀴가 길어 그 연결이 끊기면 다른 파드가 함께 돌 수 있다. 그래서 원장과 보내기는 잠금 없이도 맞아야 한다.
- 공용 HTTP 클라이언트(`packages/platform/src/http-client.ts`)는 저절로 다시 보내지 않는다. 다시 부르는 것은 다음 바퀴뿐이다.
- 기한이 지난 승인은 `approve`가 409로 막고, 이미 만료된 묶음의 `reject`는 payment가 409로 막는다. payment에서 아직 만료되지 않은 묶음만 반려할 수 있고, 그때는 D-07이 닫는다.
- 목록 필터가 빠진 탓에 지금 코드는 승인 행이 없는 `PENDING_APPROVAL` 묶음(예: payment가 묶음을 만든 뒤 ops가 승인 행을 쓰지 못함)과 승인이 `FAILED`인 묶음도 우연히 만료시킨다. 필터만 고치면 이런 묶음의 정산서가 묶인 채 남는다. 그래서 목록을 넓히고 승인 상태로 가르는 규칙을 이 묶음에 넣는다(D-10, §2.9, 감독 결정 2026-12-14).
- 같은 잘못(목록 조건을 `params`로 넘김)이 ops-svc의 다른 HTTP 어댑터에 하나 더 있다. 이 묶음에서는 고치지 않고 후속 목록(§7.1)에 둔다: `services/ops-svc/src/modules/notification-deliveries/adapters/http-core-notification-deliveries.ts` 131줄 `list`(`status`·`limit`·`cursor`). core-svc는 쿼리만 읽으므로 상태 거르기와 다음 쪽 읽기가 듣지 않는다. `test/http-core-notification-deliveries.test.ts` 82줄이 `params`를 그대로 단언해 잘못을 굳혔다. 나머지 어댑터의 `params`는 모두 경로 틀에 같은 이름의 자리가 있다(`ExternalHttpClient`를 쓰는 파일 전부를 훑음).

### 1.3 시험 뒤에 정한 것(2026-12-14 계획 고침)

| 빈틈 | 정한 것 | 까닭 |
| --- | --- | --- |
| 목록 필터 | `listBatches`·`listStatements` 둘 다 이 묶음에서 고친다 | 고치지 않으면 지난 묶음이 바퀴마다 다시 만료 요청을 받는다. 그 응답을 한 번만 잃어도 이미 알린 옛 묶음이 다시 알림 대상이 된다 |
| 반려와 만료의 겹침 | payment `releasePayoutBatch`에 행 잠금을 넣는다 | D-09 |
| 반려된 묶음의 포트원 실행 기록(시험 리뷰 DS-01) | 조건부 갱신으로 바꾸고, 거절하면 CS 처리함 건과 SEV2를 남긴다(§2.10) | 이미 나간 지급의 정산서가 다음 묶음에 다시 들어가 두 번 지급될 수 있다(감독 결정) |
| 만료가 이긴 뒤 승인이 `FAILED`·`EXECUTING`인 묶음(DS-02) | 확정된 시도는 승인 상태와 상관없이 이어 보낸다(§2.4) | 승인이 `EXPIRED`가 될 길이 없어, 기다리면 알림이 영영 빠진다 |
| 원장에 행이 없는 실패의 드러냄(DS-03) | 새 지표·경보를 만들지 않고 한계로 적는다(§2.6·§7) | 지금 있는 지표·경보에 실을 자리가 없다 |
| 열린 시도를 읽지 못한 바퀴 | 단계 3까지 계속한다. 읽기 실패는 `failed`에 1을 더한다 | 앞선 시도가 있었는지는 목록이 아니라 묶음마다 `open`이 돌려주는 행이 알려 준다. 그래서 단계 3은 모르는 채 나아가지 않는다(§2.4). 멈추면 처음 만료할 묶음까지 까닭 없이 5분 늦는다 |
| 필터를 고치면 사라지는 만료 | 목록은 `PREPARED`와 `PENDING_APPROVAL`을 함께 묻고, 승인 대기 묶음은 ops 승인 상태로 가른다(§2.9) | 승인 행이 없거나 `FAILED`인 묶음이 묶인 채 남는 회귀를 막는다(감독 결정) |
| 시험이 먼저 정한 이름 | 그대로 공개 인터페이스로 받는다(§2.3) | 없는 값은 `null`, 시각은 밀리초 숫자라 메모리·DB 원장이 같은 모양을 준다. 지표 클래스는 이미 있는 `PromDataRequestSignals`와 같은 모양이다 |

## 2. 구현 명세

### 2.1 손댈 파일

| 파일 | 바꿀 것 |
| --- | --- |
| `services/ops-svc/migrations/0065_payout_expiry_attempt.sql`(새) | §2.2. 번호 0065는 모든 로컬·원격 가지에서 비어 있다(2026-12-14 확인). 합치기 직전에 다시 본다 |
| `services/ops-svc/src/modules/payouts/domain/payout-expiry.ts`(새) | 순수 함수: 답 판정(`expiryAnswerOf`), 던짐 판정(`expiryFailureOf`), 알림 책임(`ownsNotice`), 승인 대기 묶음의 갈래(`pendingBatchLane`, §2.9) |
| `services/ops-svc/src/modules/payouts/domain/ports.ts` | `PayoutExpiryAttempt`·`PayoutExpiryLedger`를 더하고 `PayoutApprovalStore`에 `readonly expiry: PayoutExpiryLedger`와 `wasReleased(batchId): Promise<boolean>`(그 묶음의 `REJECTED` 승인이 있는가), `listByBatch(batchId): Promise<PayoutApprovalRecord[]>`(그 묶음의 모든 승인). `expireBatch` 서명은 그대로 |
| `services/ops-svc/src/modules/payouts/application/payout-expiry.ts`(새) | 만료 한 바퀴(§2.4). `PayoutApprovals.expireDue`는 여기에 넘기기만 하고 서명·반환 모양은 그대로 |
| `services/ops-svc/src/modules/payouts/application/payout-approvals.ts` | `expireDue` 본문과 `#notifyPayoutPostponed`를 위 파일로 옮긴다 |
| `services/ops-svc/src/modules/payouts/adapters/db/schema.ts`·`adapters/db/drizzle-expiry-ledger.ts`(새)·`adapters/db/drizzle-store.ts` | 표 선언, 원장 구현, `expiry` 칸 |
| `services/ops-svc/src/modules/payouts/adapters/memory-expiry-ledger.ts`(새)·`adapters/memory-store.ts` | 메모리 원장(같은 계약), `expiry` 칸 |
| `services/ops-svc/src/modules/payouts/adapters/prom-payout-expiry-signals.ts`(새)·`index.ts`·`services/ops-svc/src/main.ts` | 지표 둘과 등록. 본보기는 `modules/compliance/adapters/prom-data-request-signals.ts` |
| `services/ops-svc/src/modules/payouts/adapters/payment-http.ts` | `listBatches`·`listStatements`의 `params`를 `query`로 바꾼다. 경로·머리글·시간 한도·칸 이름·상태를 쉼표로 잇는 법은 그대로이고, 값이 없는 칸은 싣지 않는다 |
| `services/payment-svc/src/modules/settlement/adapters/db/drizzle-settlement-store.ts` | `releasePayoutBatch`(§2.8)와 `recordPortoneExecution`(§2.10). `savePayoutBatch`는 지운다 |
| `services/payment-svc/src/modules/settlement/domain/ports.ts`·`adapters/memory-settlement-store.ts` | 포트에 `recordPortoneExecution`을 더하고 `savePayoutBatch`를 뺀다. 메모리 저장소는 같은 뜻으로 구현하고, 이미 있는 시험이 상태를 되돌릴 때 쓰는 `savePayoutBatch`는 시험 도움 메서드로만 남긴다 |
| `services/payment-svc/src/modules/settlement/application/settlements.ts` | `recordPortoneExecution`·`#submitManual`·`#submitPortonePlatform`의 묶음 쓰기(§2.10) |
| `docs/api/openapi.yaml`과 생성물(`packages/contracts`·`packages/api-client`의 `gen`) | `createOpsPayoutBatchPortoneExecution` 409 설명을 §2.10의 글로 바꾼다. 응답 모양·오류 종류 목록은 그대로 |
| `deploy/platform/observability/alerts/payout-expiry.yaml`(새) | §2.6 |
| `docs/runbooks/RB-19.md` | §2.6. 새 번호를 만들지 않는다(런북 수를 세는 시험이 있다) |

원장을 저장소의 칸으로 두는 까닭: 조립이 원장을 빠뜨릴 수 없고, 이미 있는 시험의 생성자 호출이 그대로 통과한다.

필터가 실리면 관제 화면의 두 목록(`GET /v1/ops/payout-batches`·`/v1/ops/settlements`)도 계약에 적힌 대로 걸러진다. `limit`도 실리므로 값을 주지 않은 호출은 지금의 100건 대신 ops 기본값 50건을 받는다(콘솔은 두 목록 모두 100을 준다). 만료 작업은 payment의 상한과 같은 `limit: 100`을 준다(§2.9 '목록 상한').

### 2.2 표(ops 0065)

```sql
CREATE TABLE IF NOT EXISTS payout_expiry_attempt (
  batch_id uuid PRIMARY KEY,
  approval_id uuid,
  pg text NOT NULL,
  payout_date date NOT NULL,
  status text NOT NULL,
  attempts integer NOT NULL,
  requested_at timestamptz NOT NULL,
  last_attempt_at timestamptz NOT NULL,
  last_error text,
  confirmed_at timestamptz,
  postponed_payout_date date,
  promoter_ids jsonb,
  notify_required boolean NOT NULL DEFAULT false,
  notify_claimed_until timestamptz,
  delivered_promoter_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  alerted_at timestamptz,
  notified_at timestamptz,
  CONSTRAINT payout_expiry_attempt_pg_check CHECK (pg IN ('TOSS', 'PORTONE')),
  CONSTRAINT payout_expiry_attempt_status_check CHECK (status IN ('REQUESTED', 'CONFIRMED', 'REFUSED')),
  CONSTRAINT payout_expiry_attempt_attempts_check CHECK (attempts >= 1),
  CONSTRAINT payout_expiry_attempt_last_error_check CHECK (last_error IS NULL OR last_error IN
    ('NO_RESPONSE', 'UNAVAILABLE', 'REJECTED', 'BAD_REPLY', 'NOTIFY_FAILED', 'ALERT_FAILED')),
  CONSTRAINT payout_expiry_attempt_confirmed_check CHECK (status <> 'CONFIRMED' OR
    (confirmed_at IS NOT NULL AND postponed_payout_date IS NOT NULL AND promoter_ids IS NOT NULL)),
  CONSTRAINT payout_expiry_attempt_lists_check CHECK (jsonb_typeof(delivered_promoter_ids) = 'array'
    AND (promoter_ids IS NULL OR jsonb_typeof(promoter_ids) = 'array')),
  CONSTRAINT payout_expiry_attempt_notified_check CHECK (notified_at IS NULL OR
    (status = 'CONFIRMED' AND notify_required AND alerted_at IS NOT NULL))
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON payout_expiry_attempt TO ops_app;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON payout_expiry_attempt FROM ops_app;
--> statement-breakpoint
REVOKE ALL ON payout_expiry_attempt FROM ops_partner;
```

새 빈 표 하나뿐이라 인덱스·백필·트리거가 없고 보통 트랜잭션 파일이다. 이미 있는 표는 건드리지 않는다.

### 2.3 원장 포트

**공개 이름(시험 `services/ops-svc/test/payout-expiry-unknown-support.ts`의 `PlannedAttempt`·`PlannedBacklog`·`PlannedLedger`를 그대로 받는다)**: `domain/ports.ts`가 같은 모양의 `PayoutExpiryAttempt`·`PayoutExpiryBacklog`·`PayoutExpiryLedger`를 내보낸다.

- 행: §2.2의 칸을 낙타 표기로 쓴다. 시각 칸은 `…AtMs`와 `notifyClaimedUntilMs`(밀리초 숫자)다. 값이 없으면 `undefined`가 아니라 `null`이다. `deliveredPromoterIds`는 빈 배열로 시작한다.
- 밀림: `backlog()`는 `{ unconfirmed, undelivered }`이고 각각 `{ count, oldestAtMs }`다. 없으면 `0`과 `null`이다.
- 지표: `payouts/index.ts`가 `PromPayoutExpirySignals`를 내보낸다. `new PromPayoutExpirySignals({ backlog }, { now, onError }).register(registry)`.
- 저장소: `store.expiry`(원장)와 `store.wasReleased(batchId)`·`store.listByBatch(batchId)`. `listByBatch`는 지급 승인만 보고, 없으면 빈 배열이다.
- 고칠 점은 없다. 시험 쪽 `Planned…` 타입은 구현 뒤에도 남겨, 구현의 모양이 바뀌면 타입 검사가 잡게 한다.

시각은 부르는 쪽이 앱 시계 값으로 준다. 메서드마다 짧은 문장 하나(트랜잭션 하나)이고, payment 호출이나 발송 동안 트랜잭션을 열어 두지 않는다.

| 메서드 | 하는 일(SQL 조건) | 돌려주는 값 |
| --- | --- | --- |
| `open({ batchId, approvalId, pg, payoutDate }, nowMs)` | 없으면 `REQUESTED`·`attempts` 1로 넣는다. `REQUESTED`면 `attempts`만 1 올린다(`requested_at` 그대로). `REFUSED`면 `REQUESTED`·`attempts` 1·`requested_at`을 지금으로 다시 연다. `CONFIRMED`면 상태를 바꾸지 않는다. `approvalId`는 새 값이 있을 때만 바꾼다 | 바뀐 뒤의 행 |
| `unknown(batchId, 실패 이름, nowMs)` | `status = 'REQUESTED'`일 때만 `last_error`를 적는다 | 없음 |
| `refuse(batchId, nowMs)` | `status = 'REQUESTED'`일 때만 `REFUSED` | 없음 |
| `confirm(batchId, { postponedPayoutDate, promoterIds, notifyRequired }, nowMs)` | `CONFIRMED`로 바꾸고 `last_error`를 비운다. 날짜·목록·`confirmed_at`은 비어 있을 때만 채우고 `notify_required`는 참으로만 커진다(`기존 OR 새 값`) | 없음 |
| `listOpen(limit)` | `REQUESTED`이거나, `CONFIRMED`이면서 알림을 맡았고 `notified_at`이 빈 행. `requested_at`, `batch_id` 차례 | 행 목록 |
| `claimDelivery(batchId, nowMs)` | 위 두 번째 조건이면서 `notify_claimed_until`이 비었거나 `<= now`일 때만 `now + 잡은 시간`으로 바꾼다(CAS) | 잡은 행, 못 잡으면 `undefined` |
| `recordDelivered(batchId, promoterId)`·`recordAlerted(batchId, nowMs)` | 판매자 ID를 집합으로 더한다. 경보 시각은 비어 있을 때만 채운다 | 없음 |
| `recordDeliveryFailure(batchId, 'NOTIFY_FAILED' 또는 'ALERT_FAILED')` | `last_error`만 적는다. 잡은 시간은 그대로 둔다 | 없음 |
| `finishDelivery(batchId, nowMs)` | `alerted_at`이 있고 `promoter_ids`가 모두 `delivered_promoter_ids`에 들 때만(SQL이 다시 센다) `notified_at`을 채운다 | 끝났는가 |
| `backlog()` | 답 모름과 덜 보냄 각각의 수와 가장 이른 시각(`requested_at`·`confirmed_at`) | 지표 원천 |

잡은 시간은 만료 작업 간격보다 짧다(docs/data.md §5). 보내기에 실패해도 먼저 놓지 않으므로 같은 바퀴 안의 다른 파드가 곧바로 다시 보내지 않는다.

### 2.4 한 바퀴의 차례

```text
0  expireBatch 포트가 없으면: 기한이 지난 묶음마다 failed += 1. 원장에 쓰지 않는다(지금과 같다).
1  갈래 A: PENDING_APPROVAL 승인 가운데 기한이 지난 것마다 (handled에 넣는다)
     부르기(approvalId) → 확인이 아니면 failed += 1, 다음
     승인을 EXPIRED로 저장(version CAS + 감사, 지금과 같은 트랜잭션) → 지면 failed += 1, 보내지 않고 다음
     expired += 1 → 보내기
2  남은 시도: listOpen(1000)을 읽지 못하면 failed += 1 하고 단계 3으로 간다. 읽었으면 그 가운데 handled에 없는 것마다 (handled에 넣는다)
     REQUESTED이고 기한이 지났으면: 부르기(행의 approvalId) → 확인이면 expired += 1, 보내기 / 아니면 failed += 1
     CONFIRMED면: payment를 부르지 않고 보내기만
3  갈래 P: listBatches({ status: [PREPARED, PENDING_APPROVAL], limit: 100 })
     100건이 꽉 찼으면 failed += 1(뒤가 잘렸을 수 있다). 받은 것은 처리한다
     handled에 없고 기한이 지난 것마다
       status가 PREPARED면 만료 대상, PENDING_APPROVAL이면 §2.9 표로 가름, 그 밖이면 건너뜀
       만료 대상: 부르기 → 확인이면 expired += 1, 보내기 / 아니면 failed += 1

부르기(묶음):
  a  row = open(...)                          실패하면 payment를 부르지 않고 '모름'
  b  payments.expireBatch(...)                approvalId는 있으면 그 값, 없으면 지금처럼 system:{batchId}
  c  던짐: 409 payout-batch-not-expellable → refuse
           404이고 store.wasReleased(묶음) → refuse (wasReleased가 던지면 모름)
           그 밖 → unknown(이름)
     모양 틀림: unknown(BAD_REPLY)
  d  확인: confirm(..., notifyRequired = 갈래 A이거나 firstExpiry !== false이거나 row가 REQUESTED이고 attempts > 1)
     confirm이 실패하면 '모름'으로 센다(행은 REQUESTED라 다음 바퀴가 다시 묻는다)

보내기(묶음):
  row = claimDelivery(...)                    못 잡으면 끝
  아직 보내지 않은 판매자마다(정렬된 차례): send → recordDelivered / 던지면 recordDeliveryFailure, 다음 판매자
  alerted_at이 비었으면: open → recordAlerted / 던지면 recordDeliveryFailure
  finishDelivery
```

- 단계 2가 목록 읽기보다 앞이므로 `listBatches`가 실패해도 다시 묻는다. 묶음 하나의 실패(원장 쓰기 포함)는 다음 묶음을 막지 않는다.
- **열린 시도를 읽지 못한 바퀴(단계 2의 `listOpen`이 던짐)도 단계 3을 한다.** 알림을 잃거나 겹치지 않는 까닭:
  - 답을 모르는 묶음이 payment에서 이미 `EXPIRED`면 `PREPARED` 목록에 없어 이 바퀴가 건드리지 않는다. 행은 `REQUESTED`로 남아 다음 바퀴가 이어 묻는다.
  - 답을 모르는 묶음이 아직 `PREPARED`면 단계 3이 부르기 전에 `open`이 그 행을 올려 `attempts > 1`을 돌려준다. 늦게 커밋된 첫 요청 때문에 `firstExpiry: false`가 와도 알림 책임을 안다.
  - `open`도 실패하면(DB 전체 장애) 그 묶음의 payment를 부르지 않는다.
  - 보내기는 목록이 아니라 `claimDelivery`와 보낸 기록이 막는다.
  - `failed`에 1을 더해 `approval-tick-failed` 로그에 남긴다. 조용히 빈 목록으로 보지 않는다. `listBatches` 실패를 세지 않는 지금 동작은 그대로 둔다(U-03).
- **단계 2의 `CONFIRMED`는 승인 상태와 상관없이 이어 보낸다.** payment가 만료를 확정했으면 지급은 미뤄진 것이 맞고, 원장의 `notify_required`가 알림 책임을 이미 정했다. 승인이 `EXPIRED`가 되기를 기다리는 것은 단계 1에서 대기 승인을 처리하는 그 바퀴뿐이다. 만료가 이긴 뒤 늦은 승인이 409로 져서 `FAILED`가 됐거나, `FAILED`·멈춘 `EXECUTING`인 채로 만료한 묶음(§2.9)은 승인이 `EXPIRED`로 바뀌지 않는다. 그래도 덜 보낸 알림과 경보를 끝까지 보내고, 승인 행은 바꾸지 않는다.
- 모양이 맞는 답: `status`가 `EXPIRED`, `postponedPayoutDate`가 날짜 꼴, `promoterIds`가 없거나 글자 배열. `promoterIds`가 없으면 빈 목록이다(S1c IR-01의 지금 동작). `firstExpiry`가 없으면 처음으로 본다.
- 알림·경보의 모양(받는 사람, 날짜, `dedupeKey`, 승인 행이 없을 때 알림의 `approvalId`는 묶음 ID이고 경보는 비움)은 지금과 같다. 날짜와 목록은 원장에 적힌 처음 답을 쓴다.
- 알림 포트나 경보 포트가 꽂히지 않았으면 보낸 것으로 적지 않는다.
- 발송 실패는 `failed`로 세지 않는다(지금과 같다). 지표와 경보가 드러낸다.
- 실패 이름: `ProblemError`의 상태 5xx는 `UNAVAILABLE`, 4xx는 `REJECTED`, 그 밖의 던짐(시간 초과, 연결 끊김, 본문 해석 실패)은 `NO_RESPONSE`. 오류 원문은 DB와 로그에 넣지 않는다.

### 2.5 내부 계약과 네 조합

payment `POST /internal/v1/settlements/payout-batches/{batchId}/expiry`의 요청(`approvalId`·`postponedPayoutDate`)과 응답 다섯 칸은 바뀌지 않는다.

| payment | ops | 응답을 잃었을 때 | 만료와 반려가 겹칠 때 |
| --- | --- | --- | --- |
| 옛 것 | 옛 것 | 지금의 빈 곳 그대로 | 만료된 묶음이 지워질 수 있다(지금의 빈 곳) |
| 옛 것 | 새 것 | 닫힌다 | 지워진 묶음의 404와 `REJECTED`를 보고 거절로 잘못 닫을 수 있다 |
| 새 것 | 옛 것 | 지금의 빈 곳 그대로 | 닫힌다. 늦은 반려는 409이고 승인은 대기로 남아, 옛 ops의 다음 바퀴도 승인을 `EXPIRED`로 바꾸며 알린다 |
| 새 것 | 새 것 | 닫힌다 | 닫힌다 |

만료·반려·목록의 계약은 같고, 포트원 실행 기록만 없는 묶음의 404가 409로 바뀐다(ops는 4xx를 그대로 전하므로 옛 ops도 맞다). 그래서 네 조합 모두 서로 부를 수 있다. payment를 먼저 올리면 둘째 줄(옛 payment·새 ops)을 거치지 않는다(§6). payment 안에서 옛 파드와 새 파드가 섞인 동안에는 반려가 옛 파드에 닿으면 지금의 빈 곳이 남는다.

옛 ops 파드와 새 ops 파드가 섞인 동안: 옛 파드가 만료하고 알린 묶음을 새 파드가 처음 부르면 `firstExpiry: false`라 알리지 않는다. 새 파드의 요청이 payment에 닿지 못한 뒤 옛 파드가 만료했다면 새 파드가 같은 중복 열쇠로 한 번 더 알린다.

### 2.6 지표·경보·런북

- 지표: settlement §11의 게이지 둘. 이름표는 `state`(`unconfirmed`·`undelivered`)뿐이고 묶음·판매자 ID는 싣지 않는다. 열린 행이 없으면 둘 다 0이다. 긁을 때 DB를 한 번 읽고, 읽지 못하면 직전 값을 둔 채 경고 로그를 남긴다.
- 경보 `payout_expiry_attempt_stuck`: `max by (state) (ops_payout_expiry_open_oldest_seconds)`가 §11의 기준을 넘으면 `for: 1m`, `severity: sev3`, `kind: cause`, 런북 RB-19, 대시보드 `/d/peaket-svc-ops-svc`, 평가 간격 30초.
- 런북 RB-19에 '지급 연기 확인·알림 밀림' 단계를 더한다: ① 경보의 `state`를 본다 ② 열린 행을 읽는 SQL(묶음·상태·시도 수·실패 이름·시각) ③ `unconfirmed`면 payment-svc 상태와 묶음 상세의 `status`를 본다(404가 이어지면 배포·주소·토큰을 먼저 의심한다. 반려로 풀린 묶음은 저절로 닫힌다. 묶음은 없는데 승인이 대기로 남아 있으면 반려가 중간에 멈춘 것이므로 인시던트로 넘긴다, F15) ④ `undelivered`면 로그에서 `dedupeKey`로 이미 나간 판매자를 확인한다 ⑤ 행을 손으로 고쳐 닫지 않는다. 고칠 일이 생기면 두 사람이 확인하고 인시던트 기록에 남긴다.
- **원장에 행이 없는 실패는 로그뿐이다**: 있을 수 없는 짝(§2.9), 승인 읽기 실패, 열린 시도 읽기 실패, 꽉 찬 목록은 `failed`로 세어 `approval-tick-failed` 로그에 남는다. 위 게이지와 경보는 원장의 열린 행만 세므로 이것들로는 울리지 않는다. 원장에 시도로 적으면 단계 2가 승인 상태를 보지 않고 만료를 부르게 되어 싣지 않는다. 이 로그를 읽는 경보 규칙도 없다. 새 경보는 만들지 않고 한계로 둔다(§7).
- 런북 RB-19의 '포트원 실행 기록이 거절됐을 때'는 이 계획 고침에서 이미 적었다(§2.10). 구현 담당은 위 단계만 더하고 이 절은 그대로 둔다.
- 대시보드: 새 패널을 만들지 않는다(서비스 대시보드는 생성기가 모두 같은 모양으로 만든다).
- 감사: ops 감사 체인에 새 기록 종류를 더하지 않는다. 만료 자체의 감사는 payment `payout_batch_audit`(모든 묶음)과 ops `PAYOUT_APPROVAL_EXPIRED`(승인 행이 있는 묶음)가 지금처럼 남긴다. 감사 체크포인트는 원장을 읽지 않는다.

### 2.7 잠금 차례

ops: 바퀴 전체의 advisory 잠금 → 문장마다 원장 한 행. 갈래 A의 승인 저장 트랜잭션은 원장 행을 만지지 않으므로 서로 기다리는 고리가 없다. payment: 만료의 차례는 그대로다(묶음 → 지급 건 확인 → 정산서 → 감사 → Outbox). 묶음 풀기를 같은 차례로 맞춘다(§2.8). 두 서비스의 DB 잠금은 이어지지 않는다.

### 2.8 payment: 묶음을 풀 때 행을 먼저 잠근다

`DrizzleSettlementStore.releasePayoutBatch`의 트랜잭션 하나 안에서(격리 수준은 지금처럼 READ COMMITTED):

```text
1  payout_batch 행을 ID로 SELECT status … FOR UPDATE. 없으면 false
2  status가 PENDING_APPROVAL·APPROVED가 아니면 false
3  그 묶음의 지급 건이 한 행이라도 있으면 false     잠근 뒤의 새 문장이라 커밋된 것을 모두 본다
4  그 묶음에 붙은 정산서의 payout_batch_id를 비운다
5  payout_batch 행을 지운다 → true
```

잠금은 `FOR UPDATE`여야 한다. 지급 건을 넣을 때 PostgreSQL이 외래 키 때문에 묶음 행에 거는 `FOR KEY SHARE`는 `FOR UPDATE`와만 서로 막고, `FOR NO KEY UPDATE`로는 막지 못한다.

**겹칠 때(실제 코드로 확인)**

| 겹치는 쓰기 | 그 코드의 잠금 차례 | 먼저 잡은 쪽이 저쪽이면 | 먼저 잡은 쪽이 반려면 |
| --- | --- | --- | --- |
| 만료 `expirePayoutBatchAtomically` | 묶음(조건부 UPDATE) → 지급 건 읽기 → 정산서 → 감사 → Outbox | 반려는 기다린 뒤 `EXPIRED`를 보고 false(409). 묶음·감사가 남는다 | 만료의 UPDATE는 기다린 뒤 0행, 다시 읽어도 묶음이 없어 409 `payout-batch-not-expellable`. 만료된 적이 없다 |
| 승인 `approvePayoutBatchAtomically` | 묶음(조건부 UPDATE) → 감사 | 반려는 기다린 뒤 `APPROVED`를 보고, 지급 건이 없으면 푼다(지금 규칙 그대로) | 승인은 0행이라 false(409 `payout-approval-conflict`). 지금은 승인이 성공한 뒤 묶음이 지워질 수 있다 |
| 지급 건 넣기 `insertPayouts`·`writePayoutChanges` | 묶음 `FOR KEY SHARE`(외래 키) → 정산서 → 묶음 | 반려는 기다린 뒤 지급 건을 보고 false(409) | 넣기는 기다린 뒤 외래 키 오류(23503)로 실패한다. 토스와 포트원 콘솔 실행은 지급 건을 넣은 뒤에 어댑터를 부르므로 결제사에 닿지 않는다. 포트원 플랫폼 갈래(`#submitPortonePlatform`)는 수기 정산건을 먼저 만들어 그 건이 결제사에 남는데, 지금도 같다(§7) |
| 포트원 실행 기록 `recordPortoneExecution`(§2.10) | 묶음(조건부 UPDATE) 한 문장 | 반려는 기다린 뒤 `SUBMITTED`를 보고 false(409) | 기록은 기다린 뒤 0행이라 409이고 건과 경보를 남긴다 |
| 다른 반려 | 위 1~5 | 기다린 뒤 행이 없어 false(409) | 왼쪽과 같다 |
| 09시 묶음을 승인 대기로 `createPayoutBatchAtomically` | 묶음(조건부 UPDATE) → 묶이지 않은 정산서 → 미수금 | 기다린 뒤 `PENDING_APPROVAL`이면 푼다 | `PREPARED`는 풀지 않으므로 곧 놓는다 |
| 지급 결과 반영 `applyPayoutFact`·미루기 `#postpone` | 지급 건 → 정산서 → 묶음 | 지급 건이 있는 묶음이라 반려는 3에서 멈추고 정산서를 잠그지 않는다 | 왼쪽과 같다 |

만료·승인·지급 건 넣기와는 반려가 묶음을 먼저 잡고 그 뒤에만 정산서를 잡으므로 서로 기다리는 고리가 없다. 지금 코드의 반려는 정산서를 먼저, 묶음을 나중에 잡아 만료와 교착할 수 있었는데 이 변경이 없앤다.

**남는 고리 하나**: 회차 취소의 '묶음에서 빼기'(`#transitionIn`의 `unbatch`, ADR-0380 결정 4)는 정산서 → 묶음 차례라 같은 묶음의 반려와 교착할 수 있다. 만료와는 지금도 그렇다. PostgreSQL이 한쪽을 통째로 되돌리므로(40P01) 돈이나 기록이 반만 남지 않는다. 만료가 지면 원장이 다음 바퀴에 다시 묻고, 회차 취소는 `PENDING` 요청이 30분 [가정]마다 다시 돌며, 반려가 지면 승인이 대기로 남아 운영자가 다시 누른다. 그 쪽의 차례를 바꾸면 지급 결과 반영의 차례와도 맞춰야 해서 이 묶음에서 건드리지 않고 후속으로 남긴다.

**부르는 쪽의 뜻은 그대로다**

- 메모리 저장소의 `releasePayoutBatch`는 확인과 지우기 사이에 `await`가 없고, 없는 묶음·다른 상태·지급 건 있음에 모두 false를 준다. 이미 새 규칙과 같아 고치지 않는다.
- `Settlements.releasePayoutBatch`는 false를 409 `payout-batch-not-releasable`로 바꾼다. 먼저 읽은 상태가 안 맞을 때와 같은 종류·상태다. 겹친 반려 둘의 늦은 쪽만 지금의 200에서 409로 바뀐다(메모리 저장소와 같아진다).
- ops `reject`는 payment 4xx를 던지고 승인을 저장하지 않는다. 그래서 만료에 진 반려는 승인을 `PENDING_APPROVAL`로 두고, 다음 바퀴의 갈래 A가 처음 답으로 승인을 닫고 알린다(U-25). 겹친 반려의 늦은 쪽은 지금도 승인 저장에서 409로 진다.
- 묶음 행을 지우는 코드는 이 함수뿐이다. 그래서 고친 뒤에는 사라진 묶음이 만료된 적이 있을 수 없다.

### 2.9 승인 대기 묶음을 승인 상태로 가른다

payment 목록의 `PENDING_APPROVAL` 묶음마다 `listByBatch`로 ops 승인을 읽는다. 목록을 먼저 읽고 승인을 나중에 읽는다. 기한(지급일 전 영업일 15:00)이 지난 묶음만 본다.

지급 승인의 상태와 전이를 코드로 확인한 것(`payout-approvals.ts`, `payout_approval_status_check`): 상태는 일곱이다. 철회(`WITHDRAWN`)와 상위 알림(`ESCALATED`)은 지급 승인에 없다(수명주기 작업은 `LIFECYCLE_KINDS` 네 종류만 다룬다). `APPROVED`는 타입과 제약에는 있지만 쓰는 코드가 없다. 묶음 하나에 승인은 보통 하나다(다시 요청하면 payment가 409이거나 새 묶음 ID를 준다).

| ops 승인 상태 | 어떻게 되나(전이) | payment가 아직 `PENDING_APPROVAL`이면 | 하는 일 |
| --- | --- | --- | --- |
| 행 없음 | ops `request`가 payment 응답을 잃었거나 저장에 실패함 | 승인할 길이 없고 다시 요청해도 409다 | **만료**. `approvalId`는 승인 행이 없는 묶음과 같다 |
| `PENDING_APPROVAL` | 요청 직후. 승인·반려·만료로 나감 | 정상 | **건너뜀**. 갈래 A만 처리한다. A가 목록을 읽은 뒤 생겼으면 다음 바퀴가 본다 |
| `EXECUTING`, 바뀐 지 15분 [가정] 안 | 승인 저장 뒤 payment 승인·실행을 부르는 중(호출마다 10초 한도) | 승인이 가는 중일 수 있다 | **건너뜀** |
| `EXECUTING`, 15분 이상 | ops가 죽었거나 결과 저장에 실패함. 코드에는 여기서 나가는 길이 없다(`approve`·`reject`가 모두 409) | 승인이 payment에 닿지 않았다 | **만료**. 승인 행은 바꾸지 않는다 |
| `FAILED` | payment 승인이나 실행이 실패함. 기한 전에만 다시 승인할 수 있다(docs/planning/03 §2.10 T16) | 승인이 payment에 반영되지 않았고 기한이 지나 다시 승인할 수 없다 | **만료**. 승인은 `FAILED`로 둔다(T16 뒤의 끝. `FAILED`에서 `EXPIRED`로 가는 전이는 정본에 없다) |
| `APPROVED`·`DONE` | `DONE`은 payment 승인·실행이 모두 성공한 뒤에만 저장된다 | 있을 수 없는 짝 | **만료하지 않음**, `failed` + 1 |
| `REJECTED`·`EXPIRED` | payment가 묶음을 지웠거나 만료한 뒤에만 저장된다 | 목록이 묵었거나 있을 수 없는 짝 | **만료하지 않음**, `failed` + 1 |
| 읽기 실패 | | 모름 | 원장에 쓰지도 부르지도 않음, `failed` + 1 |

**승인이 여럿일 때**: 하나라도 만료하지 않는 쪽이면 갈래 P는 그 묶음을 만료하지 않는다(`PENDING_APPROVAL` → 15분 안의 `EXECUTING` → 있을 수 없는 짝 → 만료 대상 차례로 본다). 대기 승인이 있으면 갈래 A가 그 대기 승인의 ID로 처리한다.

**모두 만료 대상이면 가장 최근에 만든 승인 하나를 고른다.** `createdAt`이 가장 늦은 것이고, 같으면 승인 ID를 글자 차례로 견줘 큰 쪽이다. 그 ID로 payment를 한 번만 부르고 한 번만 알린다. 나머지 승인 행도 바꾸지 않는다. 저장소가 주는 차례에 기대지 않고 `pendingBatchLane`이 고른다.

- **실제로 생기는가**: 지금 코드로는 생기지 않는다. 승인 행은 `request`만 넣고, payment는 한 묶음 ID를 승인 대기로 한 번만 바꾸며(`PREPARED`일 때만 바꾸는 조건부 갱신이거나 새 ID), 승인 대기에서 `PREPARED`로 돌아가는 길이 없다. 다만 DB에 묶음마다 하나라는 제약이 없어(`payout_approval_batch_idx`는 유일 인덱스가 아니고, 0061의 사전 점검은 활성 승인의 겹침만 막는다) 손으로 넣은 행이나 옛 자료에는 있을 수 있다. 그래서 만료를 멈추지 않고 하나를 정해 둔다.
- **원장·승인 갈래와 맞는가**: 원장의 `approval_id`는 묶음마다 한 칸이다. 고른 ID가 그 칸에 들어가고, 다시 묻는 바퀴(단계 2)는 그 칸의 ID를 쓰므로 응답을 잃어도 같은 ID로 이어진다. 나중에 대기 승인이 생기면 지금 규칙대로 갈래 A가 그 ID로 바꾼다. 알림의 중복 열쇠는 묶음과 판매자로만 만들어 ID가 달라도 겹쳐 보내지 않는다. `wasReleased`는 `REJECTED`가 하나라도 있는지 보는 것이라 달라지지 않는다.

**감독 원칙에서 바꾼 것 하나**: `EXECUTING`을 늘 빼면 ops가 죽어 멈춘 승인의 정산서가 묶인 채 남는다. 지금 코드는 필터가 빠진 덕에 이것도 우연히 만료시키므로 같은 회귀가 된다. 15분이 지난 것만 만료해도 돈에는 안전하다. payment가 승인을 이미 받았으면 만료가 409로 지고, 만료가 이기면 늦은 승인이 409로 지기 때문이다(아래). 가장 나쁜 결과는 지급이 하루 늦는 것이다. 시간은 승인의 `updated_at`과 앱 시계로 잰다.

**확인한 겹침**

- **묶음을 만든 직후, 승인 행을 쓰기 전**: 기한 전에는 보지 않으므로 15시 뒤에만 생긴다. 그때 '행 없음'으로 만료해도 결과는 같다. 15시부터는 `approve`가 409 `approval-expired`라 그 승인은 어차피 만료될 것이었다. 뒤늦게 생긴 대기 승인은 다음 바퀴의 갈래 A가 처음 답으로 `EXPIRED`로 닫고, 원장이 이미 끝난 행이라 다시 알리지 않는다(U-35). 그래서 기다리는 시간을 따로 두지 않는다. `expired`는 두 바퀴에 한 번씩 세어진다.
- **승인 상태를 읽은 뒤 실행이 시작됨**: payment가 막는다. 만료는 `status IN (PENDING_APPROVAL, PREPARED) AND approval_id IS NULL`, 승인은 `status = PENDING_APPROVAL AND approval_id IS NULL`일 때만 바꾸는 조건부 갱신이라 한 행에서 하나만 이긴다. 실행은 `APPROVED`만 받으므로 만료가 이긴 묶음은 지급 건을 만들지 못한다. 승인이 이기면 만료는 409 `payout-batch-not-expellable`이고 원장은 거절로 닫힌다. L-08·L-09가 두 차례를 굳힌다.
- **목록 상한**: payment는 지급일이 늦은 것부터 100건을 준다(`Math.min(limit, 100)`, `ORDER BY payout_date DESC, created_at DESC`). 잘리면 가장 오래된 묶음이 빠진다. 끝나지 않은 묶음은 결제사·상점·지급일마다 하나라(`payout_batch_key`) 지급일 하나에 많아야 넷이고, 100건이 되려면 지급일 25개가 밀려야 한다. 아직 기한 전인 지급일은 정산서가 확정된 며칠치뿐이라 앞자리를 채우지 못한다. 지급일 필터는 하루만 고를 수 있어 쓰지 않는다. 그래도 100건이 오면 `failed`에 1을 더해 드러낸다. 만료된 묶음은 목록에서 빠지므로 다음 바퀴에 뒤가 올라온다.

**알림 책임과 발송**: 여기서 만료한 묶음은 갈래 A가 아니다. 첫 만료라는 응답이거나 앞에 모르는 시도가 있을 때만 알린다. 저장할 승인 전이가 없으므로 확인되면 바로 보낸다. 요청·알림·경보의 `approvalId`는 승인 행이 있으면 그 ID다.

### 2.10 payment: 포트원 실행 기록을 조건부로 쓰고, 거절하면 흔적을 남긴다

포트원은 사람이 콘솔에서 지급한 뒤 일괄 지급 ID를 적는다(settlement §5.3). 그래서 이 요청은 '돈이 이미 나갔다'는 말이다. 지금 코드는 묶음을 읽고 검사한 뒤 `savePayoutBatch`로 ID만 맞춰 저장하고 바뀐 행 수를 보지 않는다. 반려가 먼저 묶음을 지웠으면 200 `SUBMITTED`를 주고, 풀린 정산서는 다음 묶음에 다시 들어갈 수 있다.

**저장**: 포트에 `recordPortoneExecution(batchId, bulkPayoutId, at): Promise<boolean>`을 둔다. 한 문장이다.

```text
UPDATE payout_batch SET portone_bulk_payout_id = $ID, status = 'SUBMITTED', updated_at = $at
 WHERE id = $묶음 AND pg = 'PORTONE' AND status IN ('APPROVED', 'SUBMITTED') AND portone_bulk_payout_id IS NULL
```

**`Settlements.recordPortoneExecution`의 차례**

1. ID의 앞뒤 빈칸을 떼고, 비었거나 100자 [가정]를 넘으면 422 `invalid-query`. ops는 사건 키를 200자까지만 받고(`EVENT_KEY_MAX`) 넘으면 건을 영영 열지 않는다. 100자면 아래 사건 키가 163자다. 저장소에 포트원이 주는 실제 길이의 근거는 없다. 흉내 서버가 답 모양에서 200자까지 받는 것은 다른 ID 칸에도 똑같이 준 넉넉한 상한이지 포트원 명세 값이 아니다. 계약 때 원문으로 확인해 100자를 넘으면 키에 해시를 쓰는 방식으로 바꾼다.
2. 묶음이 있고 포트원이 아니면 409 `payout-batch-not-portone`(지금과 같다).
3. 저장된 ID가 같으면 상태와 상관없이 지금 묶음을 그대로 200으로 준다(되풀이는 멱등).
4. 위 문장이 한 행을 바꾸면 200.
5. 0행이면 다시 읽어 3을 한 번 더 본다(같은 ID의 겹친 요청). 아니면 거절한다.

**거절(5)과 먼저 읽을 때 없던 묶음은 같은 길이다.** 묶음이 사라진 때가 요청 직전이든 겹친 순간이든 운영자의 처지가 같다. 그래서 지금 404인 '없는 묶음'도 409로 바꾼다.

거절의 종류는 위에서부터 처음 맞는 줄로 정한다. 다른 ID가 적혀 있으면 묶음이 `COMPLETED`·`PARTIAL_FAILED`여도 첫 줄이다. 이미 다른 번호로 지급됐다는 사실이 운영자에게 더 중요하다(감독 결정 2026-12-14). 남기는 건과 경보는 어느 줄이든 같다.

| 차례 | 까닭 | 답 |
| --- | --- | --- |
| 1 | 묶음이 있고 다른 일괄 지급 ID가 이미 적혀 있음(상태와 상관없이) | 409 `settlement-state-conflict` |
| 2 | 묶음이 없음, 또는 적힌 ID가 없고 상태가 `APPROVED`·`SUBMITTED`가 아님 | 409 `payout-batch-not-approved` |

- **안내 글(오류 제목)**: '실행을 기록하지 못했습니다. 콘솔에서 이미 지급했다면 다시 지급하지 말고 CS 처리함의 포트원 원장 불일치 건을 확인해 주세요'. ops는 payment 4xx의 글을 그대로 전한다.
- **남기는 것**: `settlement_case_request` `PORTONE_LEDGER_MISMATCH`와 `settlement_alert_request` SEV2 `settlement_portone_withdrawal_unmatched`를, 대상을 둘 다 `{묶음 ID}:{일괄 지급 ID}`로 해 한 트랜잭션에 넣는다(`writePayoutChanges`의 `caseRequests`·`alertRequests`). 사건 키는 둘 다 `portone-execution-refused:{묶음 ID}:{일괄 지급 ID}`라 되풀이해도 하나다. 쓰지 못하면 409가 아니라 5xx로 답해 다시 부르게 한다. 종류가 모두 지금 있는 것이라 마이그레이션과 ops 변경이 없고, 정산 일꾼이 30분마다 ops로 보낸다.
- **대상이 묶음 ID가 아닌 까닭(시험 리뷰 RV-07, 감독 결정)**: ops는 같은 종류·같은 대상의 열린 건이 있으면 새 건을 열지 않고 본문 글을 버린다. 묶음을 만들 때의 잔액 차이 건(`portone-balance:{묶음 ID}`)이 이미 같은 종류·묶음 ID로 열려 있을 수 있다. 두 ID를 이으면 그때도 새 건이 열리고, 다른 일괄 지급 ID마다 건이 따로 열린다. 같은 ID의 되풀이는 사건 키가 막아 하나다(해결한 뒤에도 다시 열리지 않는다).
- **대상 값을 풀어 쓰는 자리는 없다**: 이 종류의 대상은 지금도 이체·파트너·정산서·묶음 ID가 섞여 있다. ops는 열린 건을 찾을 때 글자 그대로 견주고, CS 처리함 화면은 목록·상세에 글로만 보인다(링크 없음). 정산 화면이 묶음 ID로 찾는 것은 승인 업무의 대상이지 이 건이 아니다. 팬 조회는 문의와 추가 검증 이의 건만 읽어 이 종류를 가져오지 않고, 칸에 길이·형식 제약도 없다. 그래서 함께 고칠 코드가 없다. data.md가 정한 `cs_case.target_ref` 고아 행 대조는 아직 코드에 없고, 만들 때 이 꼴을 ID 하나로 읽지 않아야 한다.
- **경보에도 두 ID가 간다**: payment는 경보의 대상을 ops 경보의 `source` 칸으로 보낸다. 대상에 두 ID가 있으므로 경보만 봐도 어느 묶음의 어느 실행인지 안다. 까닭 칸은 지금처럼 종류 이름이고, 할 일은 싣지 못한다. 할 일의 정본은 CS 건의 본문이며 런북 RB-19에 그렇게 적었다. 두 ID는 내부 묶음 번호와 포트원 콘솔의 실행 번호라 비밀·개인정보가 아니다(이미 ops 실행 감사에 남기는 값이다).
- **건 본문 글**: '실행 기록 거절: 묶음 {ID}, 일괄 지급 ID {ID}, 까닭 {묶음 없음 / 상태 이름 / 이미 적힌 ID}. 콘솔 출금을 확인할 때까지 다음 포트원 묶음을 승인하지 않는다'.
- **왜 저절로 막지 않나**: 반려가 묶음을 지우면 어느 정산서였는지 payment에 남지 않는다. 확인되지 않은 ID 하나로 포트원 지급 전체를 멈추는 것도 지나치다. 사람이 두 명 승인하는 다음 묶음 앞에서 알리는 것으로 한다(§7, 후속 §7.1).
- **왜 다른 ID로 덮지 않나**: 정본은 묶음마다 ID 하나를 적는다고 하고, 이 API를 부르는 화면은 아직 없다. 두 ID가 '잘못 적음'인지 '두 번 실행'인지 시스템이 가릴 수 없다. 덮으면 첫 실행의 결과 동기화가 끊기고 두 번 지급한 흔적이 사라진다. 거절하면 묶음이 `SUBMITTED`로 남아 정산서가 다시 지급될 수 없다.
- **ops**: 코드를 바꾸지 않는다. payment가 4xx면 던지므로 실행 감사를 남기지 않는다. 거절된 시도의 행위자는 ops 접속 기록에서 본다.
- **openapi 409 설명**: '승인 전이거나 반려·만료로 사라진 묶음, 포트원 묶음이 아님, 다른 일괄 지급 ID가 이미 적힘. 기록하지 못하면 CS 처리함에 포트원 원장 불일치 건이 생긴다'.

**`savePayoutBatch`의 다른 자리**: 제품 코드에 셋뿐이고 모두 돈에 닿아 함께 고친다. 나머지 둘은 실행의 끝(`#submitPortonePlatform`·`#submitManual`)이다. 이미 지급 건을 넣은 뒤라 묶음이 지워질 수는 없다. 그러나 실행을 시작할 때 읽은 행을 통째로 저장하므로, 그 사이에 적힌 일괄 지급 ID를 빈 값으로 되돌린다. 그러면 15시 경보가 '실행하지 않음'으로 울려 operator가 콘솔에서 한 번 더 지급할 수 있다. 둘 다 상태와 시각만 바꾸는 `writePayoutChanges({ batch: { batchId, expectStatus: ['APPROVED', 'SUBMITTED', 'PARTIAL_FAILED'], set: { status, updatedAt } } })`로 바꾸고, 답은 다시 읽은 묶음으로 준다. 0행이면 다시 읽어 `COMPLETED`면 그대로 주고, 아니면 409 `settlement-state-conflict`다. 그 밖의 묶음 쓰기는 바꿀 칸만 쓰고 0행이면 되돌리는 `writePayoutChanges`라 이 위험이 없다. 쓰는 곳이 없어진 `savePayoutBatch`는 포트와 Drizzle 저장소에서 지운다.

## 3. 실패 목록과 멈춘 자리

| 번호 | 멈추거나 실패한 자리 | 남는 것 | 다음 바퀴 | 시험 |
| --- | --- | --- | --- | --- |
| F1 | `open` 전 | 아무것도 없음, 묶음은 그대로 | 목록에서 다시 찾는다 | ⑤ |
| F2 | `open` 뒤, 요청이 닿기 전 | `REQUESTED` | 다시 불러 실제로 만료한다(`firstExpiry: true`) | ① |
| F3 | payment 커밋 뒤 응답 유실 | `REQUESTED`, payment는 `EXPIRED` | 다시 불러 `firstExpiry: false`를 받지만 앞에 모르는 시도가 있어 알린다 | ①⑥ |
| F4 | 첫 요청이 아직 처리 중인데 다시 부름 | payment 묶음 행 CAS가 한 번만 이긴다 | 어느 쪽이 이겨도 원장 한 행이 확인된다 | ⑥ |
| F5 | 확인 응답을 받고 `confirm` 전 | `REQUESTED` | F3과 같다 | ① |
| F6 | 갈래 A에서 `confirm` 뒤, 승인 저장 전 또는 저장 실패 | `CONFIRMED`·덜 보냄, 승인은 대기 | 갈래 A가 다시 저장하고 나서 보낸다 | ④ |
| F7 | 승인 저장 뒤, 보내기 전 | `CONFIRMED`·덜 보냄, 승인은 `EXPIRED` | 단계 2가 보내기만 한다 | ④ |
| F8 | 한 명에게 보낸 뒤 기록 전 | 그 판매자가 안 보낸 것으로 남음 | 같은 열쇠로 한 번 더 간다(받아들인 한계) | ③ |
| F9 | 일부 판매자나 경보가 던짐 | 실패한 것만 남음 | 실패한 것만 다시 보낸다 | ③ |
| F10 | 다 보낸 뒤 `finishDelivery` 전 | 보냄 기록은 있고 `notified_at`만 빔 | 보낼 것 없이 닫는다 | ③ |
| F11 | 답을 모르는 동안 운영자가 반려함 | `REQUESTED`, payment 묶음은 없음 | 404를 받고 승인이 `REJECTED`라 닫는다 | ② |
| F12 | 두 파드가 함께 돎 | 같은 행 | 잡은 쪽만 보낸다 | ③ |
| F13 | 단계 2의 열린 시도 읽기 실패 | 행은 그대로 | 이 바퀴는 단계 1·3만 하고, 남은 시도는 다음 바퀴가 묻는다 | ① |
| F14 | payment에서 만료와 반려가 겹침 | 먼저 묶음을 잡은 쪽의 결과만 | 만료가 이겼으면 다시 물어 알리고, 반려가 이겼으면 거절로 닫는다 | ⑧ |
| F15 | 반려로 묶음은 지웠는데 ops가 승인을 저장하지 못함 | 승인은 대기, 묶음은 없음 | 404이고 승인이 `REJECTED`가 아니라 모름으로 남아 경보가 드러낸다(§7) | ② |
| F16 | payment가 묶음을 승인 대기로 바꿨는데 ops가 승인 행을 쓰지 못함(응답 유실 포함) | payment 묶음만 `PENDING_APPROVAL` | 기한이 지나면 '행 없음'으로 만료하고 알린다 | ⑨ |
| F17 | 승인을 `EXECUTING`으로 저장한 뒤 ops가 죽음 | 승인은 `EXECUTING`, payment 묶음은 승인 대기 | 15분이 지났고 기한도 지났으면 만료하고 알린다 | ⑨ |
| F18 | 승인 행을 쓰기 직전에 만료가 끼어듦 | payment `EXPIRED`, 뒤늦게 생긴 대기 승인 | 갈래 A가 처음 답으로 승인을 닫고 다시 알리지 않는다 | ⑨ |
| F19 | 콘솔에서 지급한 뒤 실행 기록을 적으려는데 묶음이 반려로 사라졌거나 승인된 상태가 아님 | 기록은 거절, CS 처리함 건과 SEV2 | 사람이 콘솔 출금을 확인한다. 저절로 막지는 못한다(§7) | ⑩ |

## 4. 시험

새 시험 이름은 모두 `F-06-3 IR-02 J-T44 <동그라미 번호> …`로 시작한다. 이미 있는 시험 파일은 §4.6의 예외 하나 말고 고치지 않는다. 지금 있는 만료 시험이 고치지 않고도 모두 통과하는 것이 조건이다(§4.6).

### 4.1 단위 `services/ops-svc/test/payout-expiry-unknown.test.ts`

무대: 실제 `PayoutApprovals`와 `MemoryPayoutApprovalStore`, 움직이는 시계. payment 가짜는 자기 상태(`PREPARED`·`EXPIRED`, 처음 날짜·목록)를 갖고 실제 payment처럼 두 번째 호출에 `firstExpiry: false`를 주며, 커밋 전과 커밋 뒤의 던짐을 따로 고를 수 있어야 한다.

| 번호 | 시험 | 단언 |
| --- | --- | --- |
| U-01 | ① 커밋 뒤 응답을 잃은 PREPARED 묶음은 다음 바퀴가 처음 날짜로 한 번 알린다 | 첫 바퀴 `{0,1}`·알림 0·경보 0. 둘째 바퀴 `{1,0}`, 판매자마다 알림 1(날짜·`dedupeKey` 전체 비교), 경보 1(`pg`·`payoutDate`). 셋째 바퀴 `{0,0}`·추가 호출 0 |
| U-02 | ① 요청이 닿지 않은 묶음은 다음 바퀴가 실제로 만료한다 | 커밋 전 던짐. 둘째 바퀴 뒤 payment 상태 `EXPIRED`, 알림·경보 한 번 |
| U-03 | ① PREPARED 목록을 읽지 못해도 남은 시도를 다시 묻는다 | 둘째 바퀴에 `listBatches`가 던져도 알림·경보 한 번 |
| U-04 | ① 기한 전 시계에서는 남은 시도도 부르지 않는다 | 원장에 열린 행이 있고 시각이 기한 1ms 전이면 호출 0, 정각이면 1 |
| U-05 | ② 거절과 모름을 가른다(표 시험) | 409 `payout-batch-not-expellable`은 `REFUSED`이고 목록에 없으면 다시 부르지 않는다. 다른 이름의 409·404·403·422·503·시간 초과는 `REQUESTED`로 남아 다시 부른다. 모두 `{0,1}`·알림 0 |
| U-05b | ② 답을 모르는 동안 반려한 묶음은 404를 받으면 닫힌다 | 승인 `REJECTED` + 404 → `REFUSED`, 다음 바퀴 호출 0, 열린 행 0. 승인 ID가 원장에 없던 묶음도 같다. 승인이 없거나 다른 상태면 404는 모름이다 |
| U-06 | ② 모양이 틀린 200은 만료로 세지 않는다(표 시험) | `status` 다름, 날짜 없음, 날짜 꼴 아님, 목록이 배열 아님, 목록에 글자 아닌 값 |
| U-07 | ② 거절된 묶음이 다시 PREPARED로 보이면 새 시도로 연다 | `attempts` 1, 그때 `firstExpiry: false`를 받으면 알리지 않는다 |
| U-08 | ③ 한 판매자가 실패하면 다음 바퀴는 그 판매자에게만 보낸다 | 둘째 바퀴 알림 목록이 실패한 한 명, 경보 추가 0, payment 호출 추가 0 |
| U-09 | ③ 경보가 실패하면 다음 바퀴는 경보만 다시 연다 | 알림 추가 0, 경보 1 |
| U-10 | ③ 두 파드가 원장을 함께 쓰면 한 번만 보낸다 | 같은 저장소를 쓰는 `PayoutApprovals` 둘을 장벽으로 겹쳐 돌린다. 알림·경보 각 1 |
| U-11 | ③ 잡은 시간이 지나기 전에는 다른 파드가 보내지 않고 지나면 이어 보낸다 | 경계 1ms 전 0, 정각 1 |
| U-12 | ④ 승인이 EXPIRED로 저장되기 전에는 알리지 않고 저장된 바퀴에 한 번 알린다 | `save`가 한 번 `false`. 첫 바퀴 알림 0 |
| U-13 | ④ 승인 저장 뒤 보내지 못하고 멈춘 묶음을 다음 바퀴가 알린다 | `claimDelivery`가 한 번 던짐. 둘째 바퀴에 payment 호출 추가 0, 감사 `PAYOUT_APPROVAL_EXPIRED` 한 줄 그대로 |
| U-14 | ④ 답을 모르는 동안 승인 행이 생긴 묶음도 그 승인 ID로 한 번만 알린다 | 갈래 P의 커밋 전 던짐 → 승인 행 삽입 → 다음 바퀴 |
| U-15 | ④ 다른 ops가 먼저 만료한 묶음은 알리지 않고, 모르는 시도 뒤라면 알린다 | 빈 원장 + `firstExpiry: false`는 0. 모름 뒤 `firstExpiry: false`는 1 |
| U-16 | ⑤ 시도를 적지 못하면 payment를 부르지 않는다 | `open`이 던짐 → 호출 0, `{0,1}`, 같은 바퀴의 다른 묶음은 처리된다 |
| U-17 | ③ 알림·경보 포트가 없으면 보낸 것으로 적지 않는다 | 포트 없이 한 바퀴 → 포트를 주면 한 번 나간다 |
| U-23 | ① 열린 시도를 읽지 못한 바퀴도 PREPARED 묶음은 만료하고 남은 시도는 다음 바퀴가 한 번 알린다 | 첫 바퀴에 X는 커밋 뒤 던짐, Y는 커밋 전 던짐. 둘째 바퀴에 새 묶음 Z를 더하고 `listOpen`이 한 번 던진다. Y는 그 호출 안에서 늦은 첫 요청이 먼저 커밋돼 `firstExpiry: false`를 받는다(`onExpire` 갈고리). 둘째 바퀴: `{ expired: 2, failed: 1 }`, X 호출 추가 0·알림 0·행은 `REQUESTED`·`attempts` 1, Y·Z는 판매자마다 알림 1·경보 1. 셋째 바퀴: `{ expired: 1, failed: 0 }`, X만 처음 날짜로 한 번 알리고 Y·Z 추가 0. 넷째 바퀴: `{0,0}`·추가 호출 0 |
| U-24 | ⑤ 원장을 통째로 읽고 쓰지 못하면 payment를 한 번도 부르지 않는다 | `listOpen`과 `open`이 모두 던지고 `PREPARED` 묶음 둘 → 만료 호출 0, `{ expired: 0, failed: 3 }`(읽기 1 + 묶음 2), 알림·경보 0, 두 묶음 모두 `PREPARED`. 원장이 살아나면 다음 바퀴가 한 번씩 알린다 |
| U-25 | ④ 만료에 진 반려는 승인을 대기로 두고 다음 바퀴가 그 승인 ID로 한 번 알린다 | 갈래 A에서 커밋 뒤 던짐 → `reject`가 409 `payout-batch-not-releasable`로 거절되고 승인은 `PENDING_APPROVAL`. 다음 바퀴에 알림·경보 한 번, 감사 `PAYOUT_APPROVAL_EXPIRED` 1·`PAYOUT_APPROVAL_REJECTED` 0. 부르는 쪽의 뜻을 굳히는 시험이라 기준 트리에서 통과해도 된다 |
| U-26 | ② 반려 여부를 읽지 못하면 404는 모름으로 남는다 | 승인은 `REJECTED`인데 `wasReleased`가 한 번 던짐 → 행은 `REQUESTED`, `{0,1}`. 다음 바퀴에 읽히면 `REFUSED` |
| U-29 | ⑨ 승인 행이 없는 승인 대기 묶음은 15시에 한 번 만료하고 알린다 | 기한 1ms 전 호출 0. 정각에 `{1,0}`, 요청의 `approvalId`는 `system:{묶음}`, 알림의 `approvalId`는 묶음 ID, 경보에는 없음, ops 감사 0. 다음 바퀴 `{0,0}`·추가 호출 0 |
| U-30 | ⑨ 승인이 FAILED인 승인 대기 묶음은 만료하고 승인은 FAILED로 둔다 | `{1,0}`, 요청·알림·경보의 `approvalId`가 그 승인 ID. 승인의 상태·판·실패 사유 그대로, 감사 `PAYOUT_APPROVAL_EXPIRED` 0. 커밋 뒤 응답을 잃은 경우도 다음 바퀴에 한 번만 알린다 |
| U-31 | ⑨ 살아 있는 대기 승인은 승인 갈래만 한 번 처리한다 | ⓐ 커밋 전 던짐: 그 바퀴의 호출이 정확히 1, `{0,1}`(갈래 P가 다시 부르지 않음) ⓑ 갈래 A가 승인 목록을 읽은 뒤에 대기 승인이 생김: 그 바퀴 호출 0·`{0,0}`, 다음 바퀴에 승인 ID로 한 번 |
| U-32 | ⑨ EXECUTING은 15분에서 1ms 모자라면 만료하지 않고 정각이면 만료한다 | 승인 `updatedAt` 기준. 모자라면 호출 0·`{0,0}`·payment 그대로. 정각이면 `{1,0}`·알림 한 번, 승인은 `EXECUTING` 그대로. 15분이 지났어도 지급 기한 전이면 호출 0 |
| U-33 | ⑨ 맞지 않는 짝은 만료하지 않고 실패로 드러낸다(표 시험) | payment는 `PENDING_APPROVAL`인데 승인이 `APPROVED`·`DONE`·`REJECTED`·`EXPIRED`: 호출 0, `{0,1}`, payment 상태·승인 그대로. `FAILED` 승인과 `EXECUTING`(1분 전) 승인이 함께 있으면 호출 0. 목록에 `SUBMITTED`·`EXPIRED` 행이 섞여 오면 호출 0·`{0,0}` |
| U-34 | ⑨ 승인 상태를 읽지 못하면 그 묶음의 payment를 부르지 않는다 | `listByBatch`가 한 묶음에만 던짐 → 그 묶음 호출 0·원장 행 없음, `{1,1}`, 다른 묶음은 알린다. 다음 바퀴에 읽히면 한 번 만료한다 |
| U-35 | ⑨ 승인 행을 쓰기 전에 만료된 묶음도 알림은 한 번이다 | 행 없이 정각에 만료·알림 → 그 뒤 `PENDING_APPROVAL` 승인 삽입 → 다음 바퀴 `{1,0}`, 승인 `EXPIRED`·감사 1, 알림·경보 추가 0 → 그다음 `{0,0}` |
| U-37 | ⑨ 만료 대상 승인이 여럿이면 가장 최근에 만든 승인 하나로 한 번만 부르고 알린다(표 시험) | ⓐ `FAILED` 둘: 먼저 만든 쪽의 `updatedAt`을 더 늦게 둔다. 넣는 차례를 바꿔 두 번 본다 ⓑ 만든 시각이 같은 `FAILED` 둘: ID가 큰 쪽, 넣는 차례를 바꿔 두 번 ⓒ 먼저 만든 `FAILED`와 나중에 만든 15분 멈춘 `EXECUTING`: `EXECUTING` 쪽. 모두 `{1,0}`, payment 호출 1, 요청·판매자 알림·경보의 `approvalId`가 고른 ID, 판매자마다 알림 1·경보 1, 두 승인 행 그대로, 감사 0. 다음 바퀴 `{0,0}`·추가 호출 0 |
| U-38 | ⑨ 여럿인 묶음의 응답을 잃어도 같은 승인 ID로 이어 한 번 알린다 | U-37 ⓐ에서 커밋 뒤 던짐: 첫 바퀴 `{0,1}`·알림 0·원장 행의 `approvalId`가 고른 ID. 다음 바퀴 `{1,0}`, 두 호출의 `approvalId`가 같고 알림·경보 한 번 |
| U-39 | ⑨ `FAILED`와 기한 지난 대기 승인이 함께 있으면 승인 갈래가 대기 승인의 ID로 한 번만 처리한다 | `FAILED`를 더 늦게 만들어 둔다. `{1,0}`, 호출 1, 요청·알림·경보의 `approvalId`가 대기 승인 ID. 대기 승인만 `EXPIRED`·감사 1, `FAILED` 행은 그대로 |
| U-36 | ⑨ 목록이 100건으로 꽉 차면 실패 1로 드러내고 받은 것은 처리한다 | 기한 전 99건과 지난 1건 → `{1,1}`. 기한 전 98건과 지난 1건 → `{1,0}` |

### 4.2 단위(그 밖)

| 번호 | 파일 | 볼 것 |
| --- | --- | --- |
| U-18 | `services/ops-svc/test/payout-expiry-lost-http.test.ts` | ② 실제 `HttpPayoutPaymentClient`와 로컬 HTTP 서버. 서버가 상태를 바꾼 뒤 ⓐ 소켓을 끊는다 ⓑ 본문을 반만 보낸다. 다음 바퀴가 U-01처럼 닫는다. 요청 본문의 칸이 지금과 같은 둘뿐인지도 본다 |
| U-27·U-28 | `services/ops-svc/test/payout-payment-list-query.test.ts`(새) | ① 실제 `HttpPayoutPaymentClient`와 로컬 HTTP 서버. U-27 `listBatches`: 경로는 `/internal/v1/settlements/payout-batches` 그대로이고 쿼리가 정확히 `payoutDate`·`pg`·`pgStore`·`status=PREPARED,PENDING_APPROVAL`·`limit`이다. U-28 `listStatements`: 경로 `/internal/v1/settlements/statements`, 쿼리가 정확히 `kind`·`status`·`pg`·`pgStore`·`payoutDate`·`limit`이다. 둘 다 값을 주지 않은 칸은 쿼리에 없고(`undefined` 글자도 없음) `limit`만 남으며, 토큰 머리글이 있다. 서버가 받은 URL로 단언하고 `request`에 넘긴 `params`·`query` 객체는 보지 않는다(객체를 보면 같은 잘못을 굳힌다) |
| U-19 | `services/ops-svc/test/payout-expiry-ledger-contract.ts`(공용 사례)와 `payout-expiry-ledger.test.ts` | §2.3 메서드마다 조건이 맞을 때와 어긋날 때. 메모리 원장과 I-02의 실제 원장이 같은 사례를 돈다 |
| U-20 | `services/ops-svc/test/payout-expiry-signals.test.ts` | ⑦ 이름표 값 둘, 열린 행 없음 0, 나이 계산, 읽기 실패 때 직전 값 유지와 `onError`, `main.ts`가 등록하는지(`cs-calendar-main-wiring.test.ts` 방식) |
| U-21 | `services/ops-svc/test/migration-0065.test.ts` | 칸·CHECK·권한, 이미 있는 표를 바꾸는 문장이 없음(`migration-0064.test.ts` 방식) |
| U-22 | `deploy/platform/observability/test/payout-expiry.test.yaml`·`payout-expiry.test.mjs` | ⑦ 기준 값 정각은 울리지 않고 넘으면 `for` 뒤 SEV3, `state`마다 따로, 닫히면 풀림. 정적 단언(이름표·런북·대시보드) |

### 4.3 통합 `services/ops-svc/test-int/payout-expiry-unknown.int.test.ts`(실제 PostgreSQL)

| 번호 | 볼 것 |
| --- | --- |
| I-01 | ① U-01을 실제 원장으로 돌린다. 첫 바퀴 뒤 행이 `REQUESTED`이고 새 `PayoutApprovals`(프로세스를 다시 띄운 것과 같음)가 이어 닫는다 |
| I-02 | U-19 공용 사례를 Drizzle 원장으로 돌린다. `wasReleased`도 실제 승인 표로 본다 |
| I-03 | ③ 연결 풀이 다른 두 파드가 같은 `CONFIRMED` 행을 함께 잡으면 하나만 잡고, 두 파드가 함께 `open`해도 행이 하나다 |
| I-04 | ④ 갈래 A에서 승인 저장은 됐고 보내기 전에 멈춘 행을 단계 2가 닫는다. 공용 승인 표·옛 표·감사는 한 번만 바뀐다 |
| I-05 | `ops_app` 역할로 넣기·고치기는 되고 `DELETE`는 거절된다. CHECK 위반 다섯(모르는 상태·실패 이름, 확인인데 날짜 없음, 알림을 맡지 않았는데 끝남, 배열 아닌 목록)이 거절된다 |
| I-06 | `AppModule` 조립의 내부 tick(`/internal/v1/approval-requests/tick`)도 같은 원장을 쓴다 |
| I-07 | ⑨ 실제 승인 표에서 `listByBatch`가 행 없음에 빈 배열을, `FAILED`·`EXECUTING`에 그 상태와 `updatedAt`을 준다. 같은 `target_ref`의 다른 승인 종류는 섞이지 않는다. U-30을 실제 표로 돌리면 `payout_approval`·`approval_request`의 상태와 판이 그대로다 |

### 4.4 두 서비스를 함께 `services/ops-svc/test-int/payout-expiry-lost-response.int.test.ts`

가짜 payment는 우리가 믿는 모양일 뿐이다. 실제 payment 정산 모듈(`payment-svc/src`와 실제 PostgreSQL)을 HTTP로 띄우고, 그 앞에 응답만 끊는 작은 대리 서버를 둔다.

| 번호 | 볼 것 |
| --- | --- |
| E-01 | ⑥ 대리 서버가 payment의 200을 받은 뒤 소켓을 끊는다. 첫 바퀴 알림 0, payment 묶음은 `EXPIRED`. 둘째 바퀴 판매자마다 알림 1·경보 1. 정산서 지급일은 한 번 미뤄지고 `payout_batch_audit` `EXPIRED` 1행, `PAYOUT_HELD`는 정산서 수만큼 |
| E-02 | ⑥ 첫 요청을 payment 커밋 앞에서 붙잡아 둔 채 ops가 시간 초과로 포기하고, 둘째 바퀴가 다시 부른 뒤 첫 요청을 풀어 준다. 만료·감사는 한 번, 알림도 한 번 |
| E-03 | ① 실제 payment가 ops의 목록 필터로 거른다. 상태·지급일·상점이 다른 묶음 넷과 종류·상태·지급일이 다른 정산서 넷을 넣고, `listBatches({ status: ['PREPARED', 'PENDING_APPROVAL'], payoutDate, pg, pgStore, limit })`와 `listStatements({ kind, status, payoutDate, pg, pgStore, limit })`가 맞는 ID만 준다. 필터를 하나씩 빼면 그 조건으로 걸리던 ID가 늘어난다 |
| E-04 | ⑨ 정산서 둘이 묶인 실제 `PENDING_APPROVAL` 묶음 둘(하나는 ops 승인 행 없음, 하나는 승인 `FAILED`)이 한 바퀴에 `EXPIRED`가 된다. 정산서 넷의 묶음이 비고 지급일이 미뤄지며 `payout_batch_audit` `EXPIRED`는 묶음마다 1, 알림은 판매자마다 1. 다음 바퀴는 만료 호출 0 |

이 파일 때문에 ops-svc 통합 시험이 payment-svc 원본을 하나 더 읽는다. CLAUDE.md는 이미 그 관계를 적고 있어 고치지 않는다.

### 4.4b payment의 묶음 풀기 `services/payment-svc/test-int/settlement-release-race.int.test.ts`(새, 실제 PostgreSQL)

이름은 `F-06-3 IR-02 J-T44 ⑧ L-01 …` 꼴이다. 무대는 판매자 둘의 정산서 둘이 묶인 묶음 하나와 실제 `Settlements`·`DrizzleSettlementStore`다.

**두 트랜잭션의 순서를 만드는 법**: 별도 연결(문지기)이 묶인 정산서 한 행을 `SELECT … FOR NO KEY UPDATE`로 잡는다. 먼저 시작한 쪽은 묶음을 잡은 채 정산서에서 멈춘다. `FOR UPDATE`로 잡으면 지급 건의 외래 키 확인까지 막혀 순서가 달라진다. 둘째를 시작하고, `pg_stat_activity`에서 잠금을 기다리는 연결이 둘이 되거나 둘째가 끝날 때까지 물어본 뒤(고정 대기 없음) 문지기를 푼다. 둘째가 막히지 않고 끝나는 것이 옛 코드의 모습이므로 '끝남'도 함께 기다려야 시험이 멈추지 않는다. 두 약속의 결과를 모두 받고 40P01(교착)이 없음을 함께 단언한다.

| 번호 | 차례 | 단언 | 지금 코드 |
| --- | --- | --- | --- |
| L-01 | 만료가 묶음을 잡은 뒤 반려 | 만료는 `firstExpiry: true`, 반려는 409 `payout-batch-not-releasable`. 묶음은 `EXPIRED`이고 처음 날짜·판매자 목록이 있음, 감사 `EXPIRED` 1, 정산서 둘은 묶음 없음·미룬 지급일, `PAYOUT_HELD` 2. 다시 만료하면 처음 답과 `firstExpiry: false` | 만료된 묶음과 감사가 지워진다 |
| L-02 | 반려가 묶음을 잡은 뒤 만료 | 반려는 `{ released: true }`, 만료는 409 `payout-batch-not-expellable`. 묶음 0행, 정산서 둘은 `CONFIRMED`·묶음 없음·처음 지급일 그대로, 감사 0, `PAYOUT_HELD` 0 | 교착(40P01)으로 한쪽이 실패한다 |
| L-03 | 지급 건을 넣고 커밋하지 않은 트랜잭션이 있는 동안 반려(묶음은 `APPROVED`) | 반려가 기다리는 것을 본 뒤 커밋. 반려는 409 `payout-batch-not-releasable`, 묶음 `APPROVED`·지급 건 1행·정산서 결속 그대로 | 묶음과 지급 건이 함께 지워진다 |
| L-04 | 반려가 묶음을 잡은 뒤 실행 `executeBatch`(포트원 수기 어댑터를 감싸 호출을 센다) | 반려는 `{ released: true }`, 실행은 실패, 결제사 어댑터 호출 0, 지급 건 0행, 정산서는 `CONFIRMED`·묶음 없음 | 어댑터가 불린 뒤 지급 건이 지워진다 |
| L-05 | 반려가 묶음을 잡은 뒤 승인 `approvePayoutBatchAtomically` | 반려는 true, 승인은 false, 묶음 0행, 승인 감사 0 | 승인이 true를 준 뒤 묶음이 지워진다 |
| L-06 | 반려 둘이 겹침 | 하나만 `{ released: true }`, 하나는 409 `payout-batch-not-releasable`. 정산서는 한 번만 풀림 | 둘 다 200 |
| L-08 | 승인(묶음을 `APPROVED`로 바꾼 커밋 전 트랜잭션)이 먼저, 만료가 뒤 | 만료가 기다리는 것을 본 뒤 커밋. 만료는 409 `payout-batch-not-expellable`, 묶음 `APPROVED`·승인 ID 그대로, 정산서 결속·지급일 그대로, 감사 `EXPIRED` 0, `PAYOUT_HELD` 0 | 통과(조건부 갱신을 굳힘) |
| L-09 | 만료가 묶음을 잡은 뒤 승인 `approvePayoutBatchAtomically`, 이어서 실행 `executeBatch` | 만료는 `firstExpiry: true`, 승인은 false, 실행은 409 `payout-batch-not-approved`, 지급 건 0행, 결제사 어댑터 호출 0, 승인 감사 0 | 통과(조건부 갱신을 굳힘) |

L-05의 반대 차례(승인이 먼저)는 `APPROVED`도 풀 수 있다는 지금 규칙 그대로라 새 시험을 두지 않는다.

**공용 사례 L-07**: `services/payment-svc/test/settlement-release-contract.ts`(사례)를 `services/payment-svc/test/settlement-release.test.ts`(메모리)와 위 통합 시험(Drizzle)이 함께 돈다. `PENDING_APPROVAL`·`APPROVED`는 true이고 묶음이 사라지며 정산서 결속만 풀린다. `PREPARED`·`SUBMITTED`·`COMPLETED`·`PARTIAL_FAILED`·`EXPIRED`, 지급 건이 있는 `APPROVED`, 없는 ID는 false이고 묶음·정산서·지급 건이 그대로다. 두 저장소의 뜻이 같은지 굳히는 시험이라 기준 트리에서 통과한다.

### 4.4c 포트원 실행 기록(§2.10)

이름은 `F-06-3 IR-02 J-T44 ⑩ …` 꼴이다. U-40~U-44와 U-46·U-48은 `services/payment-svc/test/settlement-portone-record.test.ts`(새, 실제 `Settlements`와 메모리 저장소), U-45는 `services/ops-svc/test/payout-portone-record-refused.test.ts`(새, 실제 `HttpPayoutPaymentClient`와 로컬 HTTP 서버), L-10~L-12는 `settlement-release-race.int.test.ts`에 더한다.

| 번호 | 시험 | 단언 |
| --- | --- | --- |
| U-40 | 기록할 수 없는 묶음은 409이고 건과 경보를 하나씩 남긴다(표 시험) | 묶음 없음, `PREPARED`, `PENDING_APPROVAL`, `EXPIRED`, `COMPLETED`, `PARTIAL_FAILED`: 409 `payout-batch-not-approved`, 안내 글에 'CS 처리함'과 '다시 지급하지'가 있음, 묶음 그대로. CS 건 1(`PORTONE_LEDGER_MISMATCH`, 대상 = `{묶음 ID}:{일괄 지급 ID}`, 사건 키, 본문 글에 묶음 ID·일괄 지급 ID·까닭), 경보 1(SEV2, 같은 대상·같은 사건 키). 같은 요청을 되풀이해도 409이고 각각 1, 다른 일괄 지급 ID면 각각 2 |
| U-41 | 같은 일괄 지급 ID를 되풀이하면 처음 답을 준다 | `SUBMITTED`·`COMPLETED`·`PARTIAL_FAILED` 모두 200, 묶음이 한 칸도 바뀌지 않음(`updatedAt`·상태 포함), 건·경보 0. 앞뒤 빈칸만 다른 ID도 같다 |
| U-42 | 다른 일괄 지급 ID로 덮지 않는다 | 409 `settlement-state-conflict`, 저장된 ID 그대로, 건 1·경보 1이고 본문 글에 두 ID가 있음 |
| U-46 | 다른 일괄 지급 ID가 적힌 채 끝난 묶음도 다른 ID로 답한다(표 시험) | `COMPLETED`·`PARTIAL_FAILED`에 `bulk-first`가 적혀 있을 때 `bulk-second`를 적으면 409 `settlement-state-conflict`(`payout-batch-not-approved`가 아님). 묶음 그대로(상태·ID·`updatedAt`), 건 1·경보 1이고 본문 글에 두 ID가 있음. 되풀이해도 각각 1 |
| U-43 | 실행하는 도중에 적힌 일괄 지급 ID가 지워지지 않는다(표 시험) | ⓐ 포트원 수기 어댑터의 `submit` 안에서 ⓑ 플랫폼 전송의 `createManualTransfer` 안에서 `recordPortoneExecution`을 부른다. `executeBatch`가 끝난 뒤 묶음은 `SUBMITTED`이고 ID가 남으며 답에도 그 ID가 있다 ⓒ `submit` 안에서 묶음이 `COMPLETED`가 되면 `COMPLETED` 그대로 |
| U-44 | 입력 오류와 포트원이 아닌 묶음은 건을 남기지 않는다 | 빈칸과 101자는 422 `invalid-query`, 100자는 받음(앞뒤 빈칸을 뗀 길이). 토스 묶음은 409 `payout-batch-not-portone`. 모두 건·경보 0 |
| U-45 | payment가 거절하면 ops는 실행 감사를 남기지 않고 안내 글을 그대로 전한다 | 409의 종류와 글이 그대로, 감사 `PAYOUT_PORTONE_EXECUTION` 0. 기준 트리에서 통과해도 된다 |
| U-47 | 거절 건은 잔액 차이 건이 열려 있어도 본문 글이 있는 새 건으로 열린다(ops, `services/ops-svc/test/cs-case-portone-refused.test.ts` 새) | 실제 `ReceiveCaseRequested`와 메모리 저장소. 잔액 차이 건(`portone-balance:{묶음}`, 대상 = 묶음 ID)을 연 뒤 거절 요청 ⓐ(대상 = `{묶음}:{bulk-1}`)를 넣으면 `opened`이고 본문 글이 그대로 있음. 다른 ID의 거절 ⓑ도 `opened`, ⓐ의 되풀이는 `duplicate`이고 ⓐ를 해결한 뒤에도 `duplicate`. 건은 모두 셋이고 잔액 차이 건은 바뀌지 않음. 대조 한 줄: 대상을 묶음 ID로 보내면 `existing`이고 본문 글이 어디에도 없다(이 규칙이 까닭임을 굳힘). 기준 트리에서 통과해도 된다 |
| U-48 | 가장 긴 일괄 지급 ID로 거절해도 ops가 받는 길이다 | 100자 ID로 거절: 사건 키 200자 이하(163자), 건 1·경보 1, 건의 사건 키와 대상·본문 글이 100자 ID를 자르지 않고 담음, 본문 글 2,000자 이하 |
| L-10 | 반려가 묶음을 잡은 뒤 실행 기록 | 반려는 `{ released: true }`, 기록은 409 `payout-batch-not-approved`, 묶음 0행, 정산서는 묶음 없음, `settlement_case_request` 1행·`settlement_alert_request` 1행(둘 다 대상 = `{묶음 ID}:{일괄 지급 ID}`). 지금 코드는 200 `SUBMITTED`를 준다 |
| L-11 | 실행 기록의 커밋 전 트랜잭션(묶음을 `SUBMITTED`와 일괄 지급 ID로 바꿈)이 먼저, 반려가 뒤 | 반려가 기다리는 것을 본 뒤 커밋. 반려는 409 `payout-batch-not-releasable`, 묶음 `SUBMITTED`·ID 그대로, 정산서 결속 그대로. 지금 코드는 묶음을 지운다 |
| L-12 | 서로 다른 일괄 지급 ID의 기록 둘이 겹침(문지기가 묶음 행을 잡아 둘 다 기다리게 함) | 하나는 200, 하나는 409 `settlement-state-conflict`. 저장된 ID는 200을 받은 쪽, 건 1·경보 1. 지금 코드는 둘 다 200이고 나중 것이 덮는다 |

### 4.5 틀린 구현이 잡히는 자리

시험 리뷰와 구현 리뷰는 아래 틀린 구현을 넣었을 때 적힌 시험이 빨강이 되는지 본다(넣어 본 뒤 되돌린다).

| 틀린 구현 | 잡는 시험 |
| --- | --- |
| 부른 뒤에 시도를 적는다 | U-01, U-16, I-01 |
| 재시도에서도 `firstExpiry: false`면 알리지 않는다 | U-01, U-15, E-01 |
| `firstExpiry: false`를 늘 무시하고 알린다 | U-07, U-15, 지금 있는 S1c IR-01 시험 |
| 던지면 만료로 센다, 4xx를 모두 거절로 본다 | U-05 |
| 404를 늘 모름으로만 둔다, 또는 늘 거절로 본다 | U-05b |
| 보내기 전에 '보냄'을 적는다 | U-08, U-09, U-13 |
| 실패 뒤 모두에게 다시 보낸다 | U-08 |
| 잡기를 조건 없는 갱신으로 한다 | U-10, U-11, I-03 |
| 승인 저장이 실패해도 알린다 | U-12 |
| 남은 시도를 PREPARED 목록 뒤(같은 `try` 안)에 본다 | U-03 |
| 답의 날짜 대신 다시 계산한 날짜를 쓴다 | U-01(첫 답 날짜를 계산값과 다르게 둔다), E-01 |
| 다시 부를 때마다 `requested_at`을 새로 쓴다 | U-19, U-20 |
| 원장을 메모리로 조립한다 | I-01, I-06 |
| 열린 시도를 읽지 못하면 바퀴를 멈춘다, 또는 실패로 세지 않고 빈 목록으로 본다 | U-23 |
| 알림 책임을 `open`이 준 행이 아니라 `listOpen` 목록으로 가린다 | U-23 |
| 목록 필터를 `params`로 넘긴다(지금 코드), 한쪽만 고친다 | U-18, U-27, U-28, E-03 |
| 반려 여부를 읽지 못했을 때 반려된 것으로 본다 | U-26 |
| 목록에서 `PENDING_APPROVAL`을 뺀다, 또는 행 없음을 건너뛴다 | U-29, E-04 |
| 승인 상태를 보지 않고 승인 대기 묶음을 모두 만료한다 | U-31 ⓑ, U-32, U-33 |
| 승인 갈래가 맡은 묶음을 갈래 P가 다시 부른다 | U-31 ⓐ |
| `FAILED`를 만료 대상에서 뺀다, 또는 승인을 `EXPIRED`로 바꾼다 | U-30, I-07 |
| `EXECUTING`을 늘 만료한다 / 늘 건너뛴다 / `createdAt`으로 잰다 | U-32 |
| 여러 승인 가운데 `FAILED` 하나만 보고 만료한다 | U-33 |
| 만료 대상 승인마다 부르거나 알린다 | U-37 |
| 저장소가 준 첫 행이나 끝 행, `updatedAt`이 늦은 행, ID가 작은 행을 고른다 | U-37 |
| 다시 물을 때 승인을 새로 골라 다른 ID로 부르거나 원장에 고른 ID를 적지 않는다 | U-38 |
| 대기 승인이 있는데 더 최근 `FAILED`의 ID로 만료한다 | U-39 |
| 맞지 않는 짝을 조용히 지나친다 | U-33 |
| 승인 상태를 읽지 못하면 '행 없음'으로 본다 | U-34 |
| 행 없이 만료한 묶음의 승인이 나중에 생기면 다시 알린다 | U-35 |
| 꽉 찬 목록을 드러내지 않는다 | U-36 |
| payment의 만료·승인 갱신에서 상태 조건이나 빈 `approval_id` 조건을 뺀다 | L-08, L-09 |
| 묶음 풀기에서 `FOR UPDATE`를 뺀다(지금 코드) | L-01~L-06 |
| `FOR UPDATE` 대신 `FOR NO KEY UPDATE`로 잠근다 | L-03, L-04 |
| 잠그기 전에 읽은 상태로 정한다 | L-01 |
| 저장소가 상태를 보지 않는다 | L-01, L-07 |
| 지급 건 확인을 잠금 앞에 둔다 | L-03 |
| 정산서를 먼저 풀고 묶음을 잠근다 | L-02 |

| 실행 기록을 조건 없이 저장한다(지금 코드) | U-41, U-42, L-10~L-12 |
| 409만 주고 건이나 경보를 남기지 않는다, 먼저 읽을 때 없던 묶음은 404로 끝낸다 | U-40, L-10 |
| 갱신이 0행인데 성공으로 답한다 | L-10, L-12 |
| 적힌 ID보다 상태를 먼저 본다 | U-46 |
| 건이나 경보의 대상을 묶음 ID로만 둔다 | U-40, L-10(까닭은 U-47) |
| 일괄 지급 ID를 200자까지 받는다, 또는 긴 ID를 키에서 잘라 다른 ID와 겹치게 한다 | U-44, U-48 |
| 되풀이마다 건·경보를 새로 연다, 성공이나 입력 오류에도 연다 | U-40 / U-41, U-44 |
| 같은 ID의 되풀이가 `COMPLETED`를 `SUBMITTED`로 되돌린다 | U-41 |
| 실행 끝의 묶음 쓰기가 먼저 읽은 행을 통째로 저장한다(지금 코드) | U-43 |

### 4.6 이미 있는 시험

고칠 새 시험 하나: U-18 '목록은 상태를 쿼리로 실어…'의 쿼리 단언을 `status=PREPARED,PENDING_APPROVAL`과 `limit=100`으로 바꾼다(목록 조건이 넓어졌다). 시험 이름의 'PREPARED 목록은'도 '만료 목록은'으로 고친다.

**예외로 고칠 수 있는 이미 있는 시험(감독 결정 2026-12-14)**: `services/ops-svc/test-int/payout-approval-expiry.int.test.ts`의 payment 가짜 `FakePayments`에서 `approveBatch`와 `executeBatch` 두 메서드만 고친다. 실제 payment처럼 자기 묶음의 상태를 `APPROVED`·`SUBMITTED`로 저장한 뒤 그 묶음을 돌려준다. 지금 가짜는 새 상태를 답에만 실어, 실행이 끝난 묶음이 목록에 `PENDING_APPROVAL`로 다시 나온다. 단언·시험 이름·다른 가짜 메서드는 바꾸지 않는다. '14:59:59.999에는…' 시험의 `{ expired: 0, failed: 0 }`도 그대로 둔다. 고친 파일은 기준 트리에서 지금처럼 8개가 모두 통과해야 하고, §2.9대로 만든 구현에서도 모두 통과해야 한다.

위 예외 말고 고치지 않고 통과해야 하는 파일: `services/ops-svc/test/`의 `payout-expiry-notify`·`payout-expiry-false-success`·`payout-expiry-port`·`approval-expiry-payout`·`approval-tick`·`payout-approval-contract`, `services/ops-svc/test-int/`의 `payout-approval-expiry`·`payout-approval-shared`, `services/payment-svc`의 만료 시험 전부와 `test/settlement.test.ts`의 CONS-V02(반려 뒤 새 묶음), `test/settlement.test.ts`의 실행 시험(268줄이 메모리 저장소의 `savePayoutBatch`로 상태를 되돌린다), `test/settlement-portone-execute.test.ts`·`settlement-portone-recon.test.ts`. 하나라도 고쳐야 통과한다면 구현을 멈추고 이 계획을 먼저 고친다.

## 5. 게이트

```bash
corepack pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=@peaket/ops-svc^...
pnpm --filter @peaket/ops-svc typecheck && pnpm --filter @peaket/ops-svc test
pnpm --filter @peaket/payment-svc typecheck && pnpm --filter @peaket/payment-svc test
pnpm lint
node tools/ci/migration-check.mjs check && node --test tools/ci/migration-check.test.mjs
node tools/ci/alert-check.mjs && node --test tools/ci/alert-check.test.mjs tools/ci/f0811-runbooks.test.mjs
# 아래는 Docker가 있는 자리(잠금을 잡은 로컬이나 CI)에서
pnpm --filter @peaket/ops-svc test:integration
pnpm --filter @peaket/payment-svc test:integration test-int/settlement-release-race.int.test.ts test-int/settlement-expiry.int.test.ts test-int/settlement.int.test.ts test-int/settlement-toss-payout.int.test.ts test-int/settlement-portone.int.test.ts
pnpm --filter @peaket/contracts gen:check && pnpm --filter @peaket/api-client test
node --test deploy/platform/observability/test/payout-expiry.test.mjs
python tools/doc-check/check_all.py && node tools/ci/roles-check.mjs
```

이 컴퓨터는 Docker가 꺼져 있다(2026-12-14). §4.3·§4.4·§4.4b·U-22의 promtool 부분은 실행 전에는 '미실행'으로 적고 통과했다고 적지 않는다. A등급이므로 이 시험들이 CI에서 초록이 되기 전에는 끝난 것으로 기록하지 않는다.

## 6. 배포 차례와 되돌리기

1. 영업일 15시 앞뒤 한 시간 [가정]과 온세일 동결 창을 피한다.
2. ops 마이그레이션 0065가 PreSync 잡으로 먼저 끝난다. 새 표만 더하므로 옛 ops는 모르고 지나간다(`docs/devops.md` §7.1 2·§7.2). 실패하면 롤아웃이 시작되지 않는다.
3. payment-svc를 먼저 배포하고 롤아웃이 끝난 것을 본다. 마이그레이션이 없고 응답 모양도 그대로라 옛 ops와 맞는다. 먼저 올리는 까닭은 새 ops가 '반려로 사라진 묶음은 만료된 적이 없다'를 증거로 쓰기 때문이다(§2.5 둘째 줄을 거치지 않는다).
4. ops-svc를 배포한다. 차례가 바뀌어도 호출은 깨지지 않고, 만료와 반려가 겹친 묶음의 빈 곳만 payment를 올릴 때까지 남는다. 경보 규칙은 지표가 생긴 뒤에 켜져도 된다.
5. **한 번 대조**: 배포 전 30일 [가정] 동안 `EXPIRED`가 된 묶음(payment `payout_batch`)의 판매자와 로그의 `dedupeKey`를 사람이 견줘, 빠진 알림이 있으면 CS가 알린다. 운영 배포가 없는 지금은 데모에서 할 일이 없다.
6. 다음 영업일 15시 10분에 열린 행이 0인지 본다(settlement §15).

**되돌리기**: 두 서비스는 따로 되돌릴 수 있다. payment를 되돌리면 §2.5의 '겹칠 때' 빈 곳만 돌아온다. ops는 이미지만 되돌린다. 표는 남기고 되돌리기 마이그레이션은 쓰지 않는다. 되돌린 동안에는 열린 행을 아무도 다시 묻지 않아 옛 빈 곳이 돌아오므로, 되돌리기 전에 열린 행의 수를 적어 둔다. 다시 올리면 남은 행을 이어 처리한다.

## 7. 남는 위험

| 위험 | 크기 | 지금의 대응 |
| --- | --- | --- |
| 알림·경보 포트가 로그 대역이다 | 크다. 이 묶음만으로 판매자가 연락을 받지는 않는다 | 실제 발송기를 잇는 후속 묶음. 중복 열쇠로 한 번만 보내는 일은 그 발송기의 완료 조건이다 |
| `settlement_batch_unapproved{pg}` 지표·경보 규칙이 없다 | 중간. commander 경보도 로그 줄뿐이다 | 후속 묶음으로 넘긴다(기록 담당이 BUILD_ORDER F-06-3 비고에 적는다) |
| 보낸 직후 죽으면 같은 알림이 한 번 더 간다 | 작다 | 중복 열쇠 |
| ops가 여러 날 멈춘 뒤 다시 부르면 미룬 지급일이 이미 지난 날일 수 있다 | 작다. 지금 코드도 같다 | 이 묶음에서 바꾸지 않는다. 경보가 먼저 울린다 |
| 멈춘 `EXECUTING` 승인은 묶음을 만료한 뒤에도 `EXECUTING`으로 남는다. 다시 승인하거나 반려할 수 없다 | 작다. 지금도 같다. 묶음과 정산서는 풀려 지급은 다음 묶음으로 간다 | 멈춘 실행을 닫는 후속 |
| 승인이 `FAILED`이고 payment 묶음은 `APPROVED`인 경우(승인은 됐는데 ops가 답을 잃었거나 실행이 실패함)는 만료하지 않는다(§2.9) | 중간. 지금도 같다. 정산서가 묶인 채 남지만 CS 처리함 건이 열려 있다. 지급 건이 없으면 반려로 풀 수 있고, 있으면 지급 쪽 다시 보내기가 잇는다 | 이미 승인된 돈이라 저절로 풀지 않는다 |
| 반려로 묶음은 지웠는데 ops가 승인을 저장하지 못하면 승인이 대기로 남는다(F15). 다시 반려해도 payment 404라 닫지 못한다 | 작다. 지금도 같다. 새 경보가 드러낸다 | ops `reject`가 404를 '이미 풀림'으로 읽는 후속 |
| 포트원 플랫폼 실행이 수기 정산건을 만든 직후 반려가 이기면 그 정산건이 결제사에 남는다(§2.8) | 작다. 지금도 같다. 정산건 ID가 정산서 ID라 다음 실행이 금액·정산일이 같으면 이어 쓰고, 다르면 502로 멈춘다 | 이 묶음에서 바꾸지 않는다 |
| 콘솔에서 지급했는데 기록 전에 반려로 묶음이 풀리면, 그 정산서는 다음 묶음에 다시 들어갈 수 있다. payment는 묶음이 지워져 어느 정산서였는지 모르므로 저절로 막지 못하고 CS 처리함 건과 SEV2로 사람에게 알린다(§2.10) | 중간(돈). 묶음이 `APPROVED`에 멈춘 채 사람이 절차(지급일 09시 실행 건)를 앞질러 콘솔에서 지급한 때에만 생긴다 | 건을 확인할 때까지 다음 포트원 묶음을 승인하지 않는다(안내 글). 포트원 플랫폼이 켜져 있으면 출금 대사가 30분 안에 이어지지 않는 출금으로 따로 잡는다 |
| 있을 수 없는 짝, 승인 읽기 실패, 꽉 찬 목록은 로그에만 남는다(§2.6). 정산서가 묶인 채 여러 날 남아도 새 SEV3가 울리지 않는다 | 작다. 코드로는 생기지 않는 짝이거나 다음 바퀴에 풀리는 실패다 | 관제 목록을 `status=PENDING_APPROVAL`로 걸러 사람이 본다. 지표는 후속 |
| 잘못 적은 일괄 지급 ID를 고치는 길이 없다(§2.10) | 작다. 묶음이 `SUBMITTED`라 두 번 지급되지는 않지만 지급 결과가 맞춰지지 않는다 | commander가 CS 처리함 건으로 확인한다. 고치는 길은 후속 |
| 회차 취소의 묶음 빼기와 반려·만료가 교착할 수 있다(§2.8) | 작다. 한쪽이 통째로 되돌려지고 다시 시도한다 | 잠금 차례를 맞추는 후속 |
| 은행 공휴일을 모르는 [가정] 달력 | 지금과 같다 | S1b 소유자 결정 그대로 |

### 7.1 후속 목록(이 묶음에서 고치지 않음)

- `services/ops-svc/src/modules/notification-deliveries/adapters/http-core-notification-deliveries.ts` `list`의 조건이 실리지 않는 것과, 그것을 굳힌 `services/ops-svc/test/http-core-notification-deliveries.test.ts` 82줄(§1.2).
- 실제 알림·경보 발송기와 중복 열쇠 처리.
- `settlement_batch_unapproved{pg}` 지표와 경보 규칙. 있을 수 없는 짝·승인 읽기 실패·꽉 찬 목록의 수도 함께 싣는다(시험 리뷰 DS-03).
- 잘못 적은 일괄 지급 ID를 두 사람이 고치는 길, 실패한 포트원 지급을 콘솔로 다시 지급한 뒤 새 일괄 지급 ID를 적는 길(`PARTIAL_FAILED`는 지금도 409다).
- 풀린 묶음의 정산서를 기록에 남겨, 실행 기록이 거절되면 그 정산서를 저절로 보류하기(§2.10).
- ops `reject`가 payment 404를 '이미 풀림'으로 읽기(F15).
- 멈춘 `EXECUTING` 승인을 닫는 길.
- 회차 취소의 묶음 빼기와 반려·만료의 잠금 차례 맞추기(§2.8).

## 8. 열린 질문

이 묶음을 막는 질문은 없다. 구현 뒤 리뷰가 다시 볼 것: ① 잡은 시간 안에 실제 발송기가 많은 판매자에게 다 보낼 수 있는가(발송기를 이을 때) ② 경보의 기준 시간이 만료 작업 간격과 맞는가 ③ 멈춘 `EXECUTING`을 가르는 15분 [가정]이 실행에 걸리는 시간보다 넉넉한가. 처음 열어 둔 '승인 행이 없거나 `FAILED`인 묶음'은 감독 결정(2026-12-14)으로 §2.9에 넣어 닫았다.

## 실패 확인

시험 담당(2026-12-14). 기준 트리는 계획 커밋 `9a372ab79`이고 제품 코드는 바꾸지 않았다.

**전제 확인**: payment는 첫 만료의 날짜·판매자 목록을 묶음 행에 남기고 다시 부르면 그 값을 준다. `Settlements.expireBatch`(`settlements.ts` 1747~1748·1776·1779~1782줄)와 `expirePayoutBatchAtomically`(`drizzle-settlement-store.ts` 1031~1065줄)로 확인했고, 두 칸을 쓰는 다른 문장은 없다. 그래서 첫 답을 주는 데에는 payment를 바꿀 것이 없다. 아래 '계획에 없던 것' 1·2는 따로 본다.

**기준 트리에서 돌린 것**

| 명령 | 결과 |
| --- | --- |
| `pnpm --filter @peaket/ops-svc exec vitest run test/payout-expiry- test/migration-0065` | 새 시험 94개 가운데 90개 실패, 4개 통과. 함께 돈 이미 있는 시험 23개는 통과 |
| `node --test --test-name-pattern="경보 파일\|런북" deploy/platform/observability/test/payout-expiry.test.mjs` | 2개 모두 실패(경보 파일 없음, RB-19에 단계 없음) |
| `pnpm --filter @peaket/ops-svc typecheck` | 오류 셋. 모두 구현이 없어서다: `PayoutApprovalStore.expiry`, `.wasReleased`, `PromPayoutExpirySignals` |

| 시험 | 실패 까닭 |
| --- | --- |
| U-01 첫째·U-03·U-05 답이 모름 14개·U-15·U-18 둘 | 동작: 다음 바퀴가 다시 묻지 않거나, 다시 물어도 첫 만료가 아니라며 알리지 않는다 |
| U-05b 승인 상태 여섯 | 동작: 다시 묻지 않아 실패 0 |
| U-06 14개 | 동작: 날짜·목록이 틀린 200을 만료로 센다. 본문이 null이거나 목록이 글자면 승인 갈래가 바퀴 전체를 멈춘다 |
| U-07 | 동작: 다른 ops가 만료한 뒤의 답을 실패로 센다(갈고리 안의 원장 읽기도 없음) |
| U-08 둘·U-09 둘·U-10 덜 보낸 묶음·U-17 셋 | 동작: 실패한 알림·경보를 다시 보내지 않는다 |
| U-18 목록 쿼리 | 동작: 실제 어댑터가 상태를 쿼리에 싣지 않는다(아래 1) |
| U-20 main.ts, U-21 셋 | 파일·등록 없음 |
| U-01 둘째·U-02 둘·U-04·U-05 거절·U-05 승인 행·U-05b 둘·U-08 실패 이름·U-10 모르던 묶음·U-11~U-14·U-16 셋·F5·F8·F10, U-19 14개, U-20 셋 | 바탕 없음: 저장소에 원장 칸이 없다는 전용 단언으로 실패한다. 동작 실패로 세지 않고 아래 틀린 구현으로 실패를 봤다 |

기준 트리에서 통과하는 넷: U-06 승인 갈래의 `status` 둘(S1a 때 생긴 동작, `out.status` 검사를 빼면 실패한다), U-10 처음 만료(잡기를 조건 없이 하면 실패한다), U-19 사례 수 확인(0개 실행 막기).

**틀린 구현**: 계획대로 만든 임시 구현에서 새 단위 시험과 이미 있는 만료·승인 시험이 모두 통과하는 것을 본 뒤, 한 번에 하나씩 틀리게 바꿔 돌렸다. 임시 구현은 지웠다(커밋에 없다).

| 틀린 구현 | 실패 수 | 잡은 시험 |
| --- | --- | --- |
| 부른 뒤에 시도를 적는다 | 4 | U-01 U-07 U-16 |
| 재시도에서도 `firstExpiry: false`면 알리지 않는다 | 30 | U-01 U-03~U-06 U-10 U-15 U-18 F5 |
| `firstExpiry: false`를 늘 무시한다 | 4 | U-07 U-15, S1c IR-01 |
| 던지면 만료로 센다 / 4xx를 모두 거절로 본다 | 33 / 15 | U-01 U-02 U-05 U-05b U-14 U-18 / U-05 U-05b |
| 404를 늘 모름 / 늘 거절 / 다른 묶음의 반려도 증거로 | 2 / 7 / 7 | U-05b / U-05 U-05b / U-05b U-19 |
| 알림·경보 전에 적는다 / 잡기 전에 끝을 적는다 | 5·3 / 14 | U-08~U-10 F8 / U-08~U-11 U-13 U-17 |
| 실패 뒤 모두에게 다시 / 경보도 다시 | 9 / 5 | U-08~U-10 U-17 F8 F10 |
| 잡기를 조건 없이 / 2분 경계를 `>=`로 | 7 / 2 | U-10 U-11 U-19 / U-11 U-19 |
| 승인 저장이 실패해도 알린다 | 2 | U-12, S1b |
| 남은 시도를 목록 뒤 같은 `try`에서 본다 | 42 | U-03 외 |
| 다시 계산한 날짜를 쓴다 | 5 | U-01 U-18 F5, S1b |
| 다시 부를 때 `requested_at`을 새로 쓴다 | 5 | U-01 U-02 U-19 U-20 |
| 남은 시도의 기한을 안 본다 / 정각을 뺀다 | 1 / 91 | U-04 / U-04 외 |
| 모양을 `status`만 본다 / 포트가 없어도 적는다 | 9 / 2 | U-06 / U-17 |
| 나중에 생긴 승인 ID를 채우지 않는다 / 거절 뒤 시도를 잇는다 | 2 / 2 | U-14 U-19 / U-07 U-19 |
| 끝을 수로만 센다 / 덜 보냄 나이를 `requested_at`으로 / 읽기 실패 때 0 | 1 / 2 / 1 | U-19 / U-19 U-20 / U-20 |
| 목록의 상태 필터를 쿼리에 싣지 않는다(지금 코드) | 3 | U-18 |
| 경보 기준 `>=`, `by (state)` 빠짐, sev2, `for` 5분 | 1씩 | U-22 경보 파일 |

'원장을 메모리로 조립한다'는 아래 '계획 고침 뒤에 더한 시험'에서 I-01·I-03·I-04·I-06이 잡는 것을 봤다.

**회귀**: 새 파일을 넣기 전 ops-svc 2,177개·payment-svc 3,752개가 모두 통과했다. 넣은 뒤 ops-svc 전체에서 실패는 새 시험 90개뿐이다(다른 검사와 겹쳐 준비 시간 10초를 넘긴 두 파일 42개는 따로 돌려 통과). 뿌리 린트와 문서 점검은 통과했다.

**통합 시험과 promtool**: 첫 시험 커밋 때는 Docker가 꺼져 돌리지 못했다. 아래에서 모두 돌렸다.

**시험이 정한 이름**(계획에 없어 시험이 먼저 정했다. 자리는 `services/ops-svc/test/payout-expiry-unknown-support.ts` `PlannedLedger`·`PlannedAttempt`): 시각 칸은 `…AtMs`(`notifyClaimedUntilMs` 포함) 숫자, 없는 값은 `null`, `backlog()`는 `{ unconfirmed, undelivered }`마다 `{ count, oldestAtMs }`, 지표 클래스는 `payouts/index.ts`의 `PromPayoutExpirySignals(source, { now, onError })`와 `register(registry)`.

**계획에 없던 것**(계획 담당이 정한다. 2026-12-14 계획 고침이 답했다: 1은 §1.1 D-08·§2.1, 2는 D-09·§2.8·§4.4b, 3은 §2.4와 U-23·U-24, 위 이름은 §2.3)

1. **구현 파일이 하나 빠졌다**: `HttpPayoutPaymentClient.listBatches`(`payment-http.ts` 40~41줄)가 필터를 `query`가 아니라 `params`(경로 값)로 넘겨 URL에 실리지 않는다. 실제 payment는 모든 상태의 최근 100묶음을 주므로, 지난 묶음이 바퀴마다 다시 만료 요청을 받고 J-T44 ① '세 번째 바퀴는 아무것도 하지 않는다'가 깨진다. 새 원장에서는 이미 알린 옛 묶음이 응답을 한 번만 잃어도 다시 알림 대상이 되고, 끝난 묶음마다 행이 생긴다. §2.1에 이 파일을 더해야 하고 U-18·E-01·E-02가 잡는다. 같은 잘못이 `listStatements`(116~117줄)에도 있다.
2. **D-07의 증거에 틈이 있다**: payment `releasePayoutBatch`(`drizzle-settlement-store.ts` 969~981줄)는 상태를 잠그지 않고 읽은 뒤 ID만으로 지운다. 만료와 반려가 겹치면 `EXPIRED`가 된 묶음이 감사와 함께 지워지고(`ON DELETE CASCADE`), ops는 404와 `REJECTED`를 보고 거절로 닫아 알림이 빠진다. 좁은 경합이고 payment를 고쳐야 닫히므로 이 묶음의 시험에는 넣지 않았다.
3. 단계 2의 `listOpen`이 실패했을 때 단계 3을 계속하는지 적혀 있지 않다. 시험하지 않았다.

### 계획 고침 뒤에 더한 시험(2026-12-14)

시험 담당. 기준 트리는 계획 커밋 `525736d05`이고 제품 코드는 바꾸지 않았다. 위의 수는 첫 시험 커밋 때의 것이고 아래가 지금 수다. 통합 시험은 Docker 자리를 잡고 파일 하나씩 돌렸다.

| 기준 트리에서 돌린 것 | 결과 |
| --- | --- |
| ops-svc 단위(`test/payout-expiry-`·`test/migration-0065`·`test/payout-payment`) | 새 시험 122개 가운데 111개 실패, 11개 통과. 이미 있는 시험 23개는 통과 |
| payment-svc 단위 `test/settlement-release.test.ts` | L-07 10개 통과(이미 있는 뜻을 굳히는 시험) |
| payment-svc 통합 `settlement-release-race` | 18개 가운데 **L-01~L-06 여섯 개 실패**, L-07 아홉 개·L-08 둘·L-09 통과 |
| ops-svc 통합 `payout-expiry-unknown`·`payout-expiry-lost-response` | 31개·5개 모두 실패. 새 표가 없어 준비에서 멈춘다 |
| 위 둘을 0065(§2.2의 SQL 그대로)만 임시로 넣고 | 31개 가운데 23개 실패(I-05 여덟 개는 표만 있으면 통과), 5개 모두 동작 차이로 실패 |
| `payout-expiry.test.mjs`(promtool 포함) | 5개 모두 실패(경보 파일·런북 단계 없음) |
| typecheck | payment-svc 오류 0. ops-svc 오류 둘, 모두 구현이 없어서다: `PayoutApprovalStore`에 `expiry`·`wasReleased`·`listByBatch` 없음, `PromPayoutExpirySignals` 없음 |

| 더한 시험 | 기준 트리의 실패 까닭 |
| --- | --- |
| L-01 / L-02 / L-03 / L-04 / L-05 / L-06 | 만료된 묶음이 지워진다 / 교착(40P01) / 지급 건이 묶음과 함께 지워진다 / 결제사 어댑터가 불린다 / 승인이 true를 준 뒤 묶음이 지워진다 / 둘 다 풀었다고 답한다. §4.4b '지금 코드' 칸과 같다 |
| E-01·E-02 / E-03 둘 / E-04 | 다시 물어도 알리지 않거나 세 번째 바퀴에 만료를 또 센다 / 필터가 듣지 않아 모든 행이 온다 / 우연히 만료되지만 `FAILED` 승인의 ID가 아니라 묶음 ID로 알린다 |
| U-27·U-28, U-18의 쿼리 | 쿼리가 비어 있다 |
| U-29, U-30 둘, U-32 기한 전, U-35, I-07 둘째 | 승인 대기로 남은 묶음을 만료하지 않는다 |
| U-33 어긋난 짝 넷·`FAILED`와 `DONE` 둘, U-36 99건 / U-33 섞여 온 상태 | 실패로 드러내지 않는다 / 다섯 묶음을 모두 부른다 |
| U-23·U-24·U-26·U-32 15분 경계·U-34, U-19 `listByBatch` | 바탕 없음(원장·`wasReleased`·`listByBatch`가 없다는 전용 단언) |
| U-25, U-31 둘, U-33 막 시작한 `EXECUTING` 셋, U-36 98건, L-07~L-09 | 통과. 아래 틀린 구현으로 실패를 봤다 |

**올바른 임시 구현**(§2.2·§2.4·§2.8·§2.9, 실제 DB 원장과 `FOR UPDATE` 포함)에서 새 단위·통합 시험이 모두 통과했고, ops-svc 단위 시험 전체 2,299개와 통합 `payout-approval-shared` 12개·payment `settlement-expiry` 13개도 고치지 않고 통과했다. `payout-approval-expiry`는 8개 가운데 하나가 실패한다(아래 '계획과 어긋난 것' 1). 임시 구현은 지웠다(커밋에 없다).

| 틀린 구현(단위) | 실패 수 | 잡은 시험 |
| --- | --- | --- |
| 열린 시도를 못 읽으면 멈춘다 / 세지 않는다 | 2 / 2 | U-23 U-24 |
| 알림 책임을 `listOpen` 목록으로 가린다 | 1 | U-23 |
| 필터를 묶음 목록만 / 정산서 목록만 `params`로 | 2 / 1 | U-18 U-27 / U-28 |
| 반려 여부를 못 읽으면 반려로 본다 / 만료에 진 반려도 저장한다 | 1 / 1 | U-26 / U-25 |
| 목록에서 `PENDING_APPROVAL`을 뺀다 / 행 없음을 건너뛴다 | 14 / 3 | U-18 U-29 U-30 U-32~U-35 / U-29 U-34 U-35 |
| 승인 상태를 안 보고 만료 / 갈래 A의 묶음을 다시 부른다 | 11 / 11 | U-31~U-33 / U-02 U-05b U-16 U-31 U-33 |
| `FAILED`를 뺀다 / `FAILED`를 `EXPIRED`로 바꾼다 | 2 / 1 | U-30 |
| `EXECUTING`을 늘 만료 / 늘 건너뜀 / `createdAt`으로 / 경계 `<=` | 4 / 2 / 4 / 1 | U-32(늘 만료·`createdAt`은 U-33도) |
| 여럿 가운데 `FAILED`만 본다 / 어긋난 짝을 지나친다 / 다른 상태도 부른다 | 4 / 6 / 1 | U-33 |
| 승인을 못 읽으면 행 없음으로 / 뒤늦은 승인에 다시 알린다 | 1 / 1 | U-34 / U-35 |
| 꽉 찬 목록을 안 드러낸다 / 99건부터 꽉 찼다고 본다 | 1 / 1 | U-36 |
| 메모리 풀기가 상태를 / 지급 건을 안 본다, `APPROVED`를 안 푼다, 결속을 안 푼다 | 5 / 1 / 1 / 2 | L-07 |

| 틀린 구현(실제 PostgreSQL) | 실패 수 | 잡은 시험 |
| --- | --- | --- |
| `FOR UPDATE` 없음(지금 코드) / `FOR NO KEY UPDATE` | 6 / 2 | L-01~L-06 / L-03 L-04 |
| 잠그기 전에 읽은 상태 / 상태를 안 봄 | 2 / 6 | L-01 L-06 / L-01 L-07 |
| 지급 건 확인을 잠금 앞에 / 정산서를 먼저 풂 | 1 / 10 | L-03 / L-02~L-05 L-07 |
| 만료의 조건: 상태만 뺌 / `approval_id`만 뺌 / 둘 다 뺌 | 2 / 1 / 1 | 이미 있는 S1c 동시 만료 / L-08 / L-08 |
| 승인의 조건: 상태만 뺌 / `approval_id`만 뺌 | 1 / 1 | L-09 / L-08 |
| 원장을 메모리로 조립 | 6 | I-01 I-03 I-04 I-06 |
| 잡기를 조건 없이 / 잡은 시간을 DB 시계로 | 6 / 6 | I-02~I-04 |
| 재시도에서 `firstExpiry: false`면 알리지 않음 / 필터를 `params`로 | 1 / 2 | E-01 / E-03 |
| 경보 기준 `>=` / 1,000초 / `by (state)` 빠짐 / `for` 5분 | 2 / 3 / 3 / 3 | U-22 |

L-08에 시험을 하나 더했다. 승인은 상태와 `approval_id`를 함께 바꾸므로 처음 쓴 L-08·L-09는 두 조건이 서로를 가려, 하나만 뺀 구현 셋을 놓쳤다(§8.6 '겹친 가드'). 승인 ID만 적힌 묶음으로 그 조건을 따로 본다.

**미실행**: 없다. CI 실행은 아직이다.

**계획과 어긋난 것**(계획 담당이 정한다. 2026-12-14 두 번째 고침이 답했다: 1은 §4.6의 예외, 2는 §2.9 '승인이 여럿일 때'와 U-37~U-39)

1. **이미 있는 시험 하나가 §2.9대로 만든 구현에서 깨진다**: `services/ops-svc/test-int/payout-approval-expiry.int.test.ts`의 '…14:59:59.999에는 만료하지 않고 승인을 저장한다'. 승인이 `DONE`이 된 뒤의 바퀴가 `{0,0}`이어야 하는데 `{0,1}`이다. 그 시험의 payment 가짜가 `approveBatch`·`executeBatch`의 새 상태를 답에만 싣고 자기 묶음에는 남기지 않아(82~89줄), 실행이 끝난 묶음이 `PENDING_APPROVAL`로 목록에 다시 나오고 §2.9의 '있을 수 없는 짝'이 된다. 실제 payment는 `SUBMITTED`라 목록에 나오지 않는다. 구현이 아니라 가짜가 틀렸으므로, 가짜가 상태를 저장하게 고치는 것을 추천한다. §4.6이 이 파일을 고치지 말라고 적어 시험 담당이 손대지 않았다. 정하지 않으면 구현 담당이 여기서 막힌다.
2. 승인이 여럿이고 모두 만료 대상일 때(예: `FAILED` 둘) 어느 승인 ID로 부르고 알릴지 §2.9에 없다. 묶음 하나에 승인은 보통 하나라 시험하지 않았다.

### 두 번째 계획 고침 뒤에 더한 시험(2026-12-14)

시험 담당. 기준 트리는 계획 커밋 `c4c39def7`이고 제품 코드는 바꾸지 않았다.

- **더한 시험**: U-37 여섯(ⓐⓑⓒ × 넣는 차례 둘), U-38 둘, U-39 하나. 이제 ops-svc 새 단위 시험은 131개이고 기준 트리에서 119개가 실패, 12개가 통과한다.
- **기준 트리의 실패 까닭**: U-37·U-38은 승인 대기로 남은 묶음을 만료하지 않아 `{0,0}`이다(동작). U-39는 지금도 승인 갈래만 돌아 통과하므로 아래 틀린 구현으로 실패를 봤다.
- **임시 구현**: 새 단위 시험과 이미 있는 만료 시험이 모두 통과했다(지웠고 커밋에 없다).
- **이미 있는 시험의 예외(§4.6)**: `payout-approval-expiry.int.test.ts`의 `FakePayments.approveBatch`·`executeBatch`가 상태를 저장하게 고쳤다. 단언·이름·다른 메서드는 그대로다. 실제 PostgreSQL에서 기준 트리 8개 통과, 임시 구현 8개 통과. 고치기 전에는 임시 구현에서 8개 가운데 하나가 실패했다.

| 틀린 구현 | 실패 수 | 잡은 시험 |
| --- | --- | --- |
| 대상 승인마다 부른다 / 대상 승인마다 알린다 | 8 / 6 | U-37 U-38 / U-37 |
| 저장소가 준 첫 행 / 끝 행 | 4 / 4 | U-37 U-38 |
| `updatedAt`이 늦은 행 / ID만 보고 큰 행 / 같은 시각에 ID가 작은 행 | 8 / 6 / 2 | U-37 U-38 / U-37 U-38 / U-37 |
| 다시 물을 때 승인을 새로 고른다 / 고른 ID를 원장에 적지 않는다 | 1 / 11 | U-38 / U-30 U-32 U-37 U-38 |
| 대기 승인이 있는데 더 최근 `FAILED`로 만료한다 | 8 | U-31 U-33 U-39 |

**미실행**: 없다. CI 실행은 아직이다.

### 시험 리뷰 RV-01~RV-06을 고친 시험(2026-12-14)

시험 담당. 여섯 모두 동의해 고쳤다. 기준 트리는 계획 커밋 `a77278249`이고 제품 코드는 바꾸지 않았다. 리뷰가 적은 틀린 구현을 임시 구현에 넣어 빨강을 보고, 올바른 임시 구현이 모두 통과하는 것을 본 뒤 지웠다.

| 지적 | 고친 시험 | 기준 트리의 실패 | 리뷰의 틀린 구현과 잡은 시험 |
| --- | --- | --- | --- |
| RV-01 | U-08·U-09(와 U-16)의 묶음에 승인 `FAILED`와 정확히 15분 멈춘 `EXECUTING`을 더했다. 승인 행이 한 칸도 바뀌지 않는 것을 함께 본다. U-12에 '만료를 저장한 뒤 답이 오기 전에 시계가 늦은 파드의 실제 `approve`가 들어옴'을 더했다. payment 가짜는 실제처럼 승인 대기가 아니면 409를 준다 | 만료하지 않아 `{0,0}`, 겹침은 둘째 바퀴 알림 0(동작) | 단계 2가 승인이 `EXPIRED`가 아니면 건너뜀 5(U-08 U-09 U-12) / `FAILED`만 3 / `EXECUTING`만 2 / 이어 보내며 `FAILED`를 `EXPIRED`로 바꿈 3 |
| RV-02 | U-12에 한 승인의 저장이 두 바퀴 계속 던지는 시험. 답을 모르던 시도·다른 대기 승인·`PREPARED` 묶음을 함께 두고 `{3,1}` | 던진 오류가 `expireDue` 밖으로 나온다(동작) | 저장을 감싸지 않음 1 / 저장이 던져도 알림 1(U-12) |
| RV-03 | U-05b에 승인 대기 + 묶음 없음(F15) | 원장이 없음(모양) | 404를 거절로 닫음 1 / 승인을 만료로 저장 1(U-05b) |
| RV-04 | F10에 같은 바퀴의 둘째 묶음, F8에 `recordAlerted`가 한 번 던지는 시험 | 원장이 없음(모양) | 보내기의 실패가 바깥으로 나감 2(F10 U-13) / 경보를 열기 전에 적음 6(F8 U-09 U-10) |
| RV-05 | U-33 여럿의 `FAILED`(없으면 `DONE`)를 더 최근에 만든 것으로 못 박았다 | 앞과 같음 | 가장 최근 하나만 보고 가름 6(U-33 다섯 줄 모두, U-37) |
| RV-06 | U-11에 만료 호출 동안 시계가 2분 흐르는 시험. 보내는 동안의 `notify_claimed_until`이 흐른 시각 + 2분이다 | 원장이 없음(모양) | 바퀴 시작 시각으로 잡음 1(U-11) |

RV-06의 근거는 §2.2 '시각은 부르는 쪽이 앱 시계 값으로 준다'와 docs/data.md §5의 잡은 시간 2분이다. 원장의 다른 시각 칸은 묶지 않았다.

### 세 번째 계획 고침 뒤에 더한 시험(2026-12-14, 포트원 실행 기록)

시험 담당. 기준 트리는 계획 커밋 `a77278249`의 제품 코드다.

- **더한 시험**: U-40~U-44 19개(`settlement-portone-record.test.ts`), U-45 3개(`payout-portone-record-refused.test.ts`), L-10~L-12 8개(`settlement-release-race.int.test.ts`). §4.4c 표보다 더 본 것은 넷이다: 흔적을 쓰지 못하면 409로 끝내지 않음(§2.10), 같은 ID의 겹친 요청(§2.10 차례 5), 처음 적을 때의 답, 실제 PostgreSQL에서 적을 수 없는 상태 다섯.
- **기준 트리의 단위 시험**: U-40~U-44는 19개 가운데 18개 실패, 1개 통과. 통과한 것은 토스 묶음의 409(U-44)이고 지금도 맞는 동작이다. U-45는 3개 모두 통과한다(계획이 받아들인 회귀 시험). 감사를 먼저 남기는 구현과 안내 글을 바꾸는 구현이 2개씩 실패하는 것을 봤다.
- **기준 트리의 실패 까닭**: 모두 동작이다. 없는 묶음은 404, 다른 상태는 흔적 없는 409, 다른 ID는 200으로 덮음, 되풀이는 `updatedAt`이 바뀌거나 409, 201자를 받음, 실행이 끝나면 도중에 적힌 ID가 사라짐.
- **기준 트리의 실제 PostgreSQL**: `settlement-release-race.int.test.ts` 26개 가운데 14개 실패, 12개 통과. L-10은 반려가 이긴 뒤에도 기록이 200이고 다른 상태 다섯은 흔적이 없다. L-11은 반려가 `{ released: true }`로 실행 기록을 지운다. L-12는 둘 다 200이다. L-01~L-06은 앞과 같다.
- **임시 구현**: U-40~U-44 19개, 실제 PostgreSQL 26개가 모두 통과했다. 이미 있는 정산 단위 시험 525개와 통합 시험 61개(`settlement-expiry` 13·`settlement` 27·`settlement-toss-payout` 10·`settlement-portone` 11)도 고치지 않고 통과했다(지웠고 커밋에 없다).
- ops-svc 새 단위 시험은 리뷰 고침까지 더해 145개이고 기준 트리에서 130개가 실패, 15개가 통과한다.

| 틀린 구현(단위) | 실패 수 | 잡은 시험 |
| --- | --- | --- |
| 조건 없이 저장(지금 코드) / 빈 ID 조건만 뺌 / 상태 조건만 뺌 | 7 / 2 / 5 | U-40~U-42 / U-41 U-42 / U-40 |
| 건과 경보를 안 남김 / 경보만 안 남김 / 흔적 쓰기 실패를 삼킴 | 8 / 8 / 1 | U-40 U-42 / U-40 U-42 / U-40 |
| 없던 묶음은 404 / 없던 묶음은 흔적 없는 409 | 2 / 2 | U-40 |
| 0행인데 성공 / 다른 ID를 `payout-batch-not-approved`로 | 6 / 1 | U-40 U-42 / U-42 |
| 되풀이마다 새 사건 / 묶음마다 사건 하나 / 성공에도 경보 | 8 / 8 / 5 | U-40 U-42 / U-40 U-42 / U-41 U-43 U-44 |
| 200자를 안 봄 / 토스도 거절 길로 | 1 / 1 | U-44 |
| 같은 ID의 되풀이가 다시 저장 / 빈칸째 비교 / 겹친 같은 ID를 다시 안 봄 | 5 / 3 / 1 | U-41 |
| 실행 끝에 통째로 저장: 둘 다(지금 코드) / 수기만 / 플랫폼만 | 3 / 2 / 1 | U-43 |
| 실행 끝이 `COMPLETED`도 바꿈 / 답에 ID가 없음 | 1 / 3 | U-43 ⓒ / U-43 |

| 틀린 구현(실제 PostgreSQL) | 실패 수 | 잡은 시험 |
| --- | --- | --- |
| `FOR UPDATE` 없음(지금 코드) | 8 | L-01~L-06 L-10 L-11 |
| 기록을 ID만으로 저장(지금 코드) / 상태 조건만 뺌 / 빈 ID 조건만 뺌 | 6 / 5 / 1 | L-10 L-12 / L-10 / L-12 |
| 0행인데 성공 / 흔적 없는 409 | 7 / 7 | L-10 L-12 |


**정하지 않은 곳**: 다른 일괄 지급 ID가 적힌 채 `COMPLETED`·`PARTIAL_FAILED`인 묶음의 409 종류는 §2.10의 표 두 줄에 모두 맞는다. 어느 쪽이든 덮지 않고 흔적이 남으므로 시험하지 않았다. → 계획 담당 답: '다른 ID'가 먼저다(§2.10 표의 차례, U-46).

**미실행**: 없다. CI 실행은 아직이다.

**U-46을 더했다**(2026-12-14, 계획 커밋 `a4397b269`): `COMPLETED`·`PARTIAL_FAILED` 두 줄이다. 기준 트리에서 둘 다 실패한다(지금 코드는 상태를 먼저 보고 흔적 없이 `payout-batch-not-approved`로 답한다, 동작). 올바른 임시 구현은 파일의 21개를 모두 통과했고, 적힌 ID보다 상태를 먼저 보는 구현은 U-46 둘만 실패했다. 파일 전체는 기준 트리에서 21개 가운데 20개 실패, 1개 통과다. 임시 구현은 지웠다.

### 다시 보기의 RV-07·RV-08을 고친 시험(2026-12-14)

시험 담당. 둘 다 동의해 고쳤다. 기준 트리는 계획 커밋 `8090bc66d`의 제품 코드다. 위 '세 번째 계획 고침' 절의 상한 200자는 이제 100자다.

- **고친 시험**: U-40·U-42·U-46·L-10·L-12는 건과 경보의 대상을 `{묶음 ID}:{일괄 지급 ID}`로 본다. U-44는 101자를 거절하고 100자를 받는다.
- **더한 시험**: U-47 둘(`cs-case-portone-refused.test.ts`, 대조 한 줄 포함), U-48 하나(끝 글자만 다른 100자 ID 둘, 사건 키 163자).
- **기준 트리**: U-40~U-44·U-46·U-48의 파일은 22개 가운데 21개 실패, 1개 통과(토스 묶음 409). U-47 둘은 통과한다(계획이 받아들인 회귀 시험). `settlement-release-race.int.test.ts`는 26개 가운데 14개 실패, 12개 통과로 앞과 같다.
- **임시 구현**: 단위 22개와 실제 PostgreSQL 26개가 모두 통과했다(지웠고 커밋에 없다).
- ops-svc 새 단위 시험은 147개이고 기준 트리에서 130개가 실패, 17개가 통과한다.

| 틀린 구현 | 실패 수 | 잡은 시험 |
| --- | --- | --- |
| 건의 대상을 묶음 ID로만 / 경보의 대상을 묶음 ID로만 | 단위 11 / 11, 실제 PostgreSQL 7 / 7 | U-40 U-42 U-46 U-48 L-10 L-12 |
| 일괄 지급 ID를 200자까지 받음 / 99자까지만 받음 | 1 / 2 | U-44 / U-44 U-48 |
| 긴 ID를 사건 키에서 자름 / 대상에서 자름 | 1 / 1 | U-48 |
| 적힌 ID보다 상태를 먼저 봄 | 2 | U-46 |
| ops가 대상을 보지 않고 열린 건에 합침 / 해결된 건의 되풀이를 새로 엶 | 1 / 1 | U-47 |

계획 담당이 코드로 확인한 실패: `payout-approvals.ts` `expireDue`의 PREPARED 갈래는 `expireBatch`가 던지면 `failed += 1; continue`이고, 다음 바퀴의 `listBatches({ status: ['PREPARED'] })`에는 `EXPIRED`가 된 묶음이 없다. U-01의 둘째 바퀴가 `{ expired: 0, failed: 0 }`·알림 0으로 실패해야 한다. 갈래 A의 발송 실패(U-08)와 저장 뒤 멈춤(U-13)도 지금은 다시 보내지 않는다.

## 시험 이의

구현 담당(2026-12-14). 시험 파일은 고치지 않았다. 아래 하나만 멈춰 둔다.

- **경보 수를 세는 시험이 이 계획의 새 경보와 맞지 않는다**: `tools/ci/alert-check.test.mjs` 551~554줄 `F0410P ③ 전역 alert-check는 20파일·40묶음·140경보를 막지 않고 통과한다`. §2.6이 정한 `payout-expiry.yaml`(파일·묶음·경보 하나씩)과 이미 고정된 규칙 시험 `payout-expiry.test.yaml`이 더해져 실제 값은 21파일·41묶음·141경보·규칙 시험 15개다. 경보를 빼지 않고는 맞출 수 없다. 시험 담당이 제목·머리 주석·정규식의 수 넷을 바꾸면 된다(앞선 같은 일: `f27ccae15`). 그 전까지 이 시험 하나가 빨강이고 `tools-check`가 막힌다.

## 시험 결과

구현 담당(2026-12-14). 시험 고정 커밋 `fa8a01a54` 위의 구현이다. 통합 시험은 Docker 자리를 잡고 파일 하나씩 돌렸다(Windows, 실제 PostgreSQL 18).

| 명령 | 결과 |
| --- | --- |
| `pnpm --filter @peaket/ops-svc exec vitest run --maxWorkers=8` | 276파일 2,324개 모두 통과(이 묶음의 새 단위 시험 147개 포함) |
| `pnpm --filter @peaket/payment-svc exec vitest run --maxWorkers=8` | 106파일 3,784개 모두 통과. 기본 병렬(`pnpm test`)로는 세 번 모두 HTTP 앱을 처음 띄우는 시험 10~11개가 5초를 넘겼다. 정산 시험이고 단언 실패는 없다. 그 가운데 둘은 따로 돌리면 구현 앞뒤 모두 통과한다 |
| 묶음의 통합 시험 | `settlement-release-race` 26, `payout-expiry-unknown` 31, `payout-expiry-lost-response` 5 모두 통과 |
| payment-svc 통합(정산·지급) | `settlement-expiry` 13·`settlement` 27·`settlement-toss-payout` 10·`settlement-portone` 11·`settlement-flow` 15·`settlement-a1v` 3·`settlement-recalculation` 11·`settlement-toss-start` 2·`compensation-transfer` 11 모두 통과 |
| ops-svc 통합(지급 승인·감사) | `payout-approval-expiry` 8·`payout-approval-shared` 12·`payout-approval` 4·`payout-approval-migration` 3·`approval-request` 11·`settlement-adjustment-approval` 7·`demo-two-person-approval` 2·`fraud-approval-roundtrip` 13·`audit-chain-mac` 11·`audit-public-anchor` 7·`audit-signing-authority` 4·`immutable-anchor` 3·`ops-command-audit` 15·`migrate-hooks` 7 모두 통과 |
| `node --test deploy/platform/observability/test/payout-expiry.test.mjs`(promtool) | 5개 통과 |
| 두 서비스 `typecheck`·`build`, `pnpm lint` | 오류 0 |
| `contracts gen:check` / `api-client` 시험 / `gateway-routes.mjs --check` | 같음 / 123개 통과 / 같음 |
| `migration-check.mjs check`와 그 시험 | 통과, 37개 통과 |
| `alert-check.mjs`와 `alert-check.test.mjs`·`f0811-runbooks.test.mjs` | 검사 통과(21파일·41묶음·141경보). 시험은 23개 가운데 22개 통과, 1개 실패(위 '시험 이의') |
| 그 밖의 저장소 검사 시험 열하나(`gateway-routes`·`service-openapi`·`observability-signals`·`f09-2-t3` 등)와 `tools/local/observability.test.mjs` | 194개 통과·1개 건너뜀, 13개 통과 |
| `ledger.mjs --scope "J-T44, settlement:v5.0.0-2.3.3, settlement:v5.0.0-2.3.4, settlement:v5.0.0-16.5.3" --require` | 13항목 모두 자동 시험. 장부 파일 다시 쓰기는 다른 묶음의 것까지 섞여 기록 담당에게 남긴다 |
| `check_all.py` | 오류 0 |

**미실행**: CI. 새 조회의 실행 계획(EXPLAIN)은 재지 않았다. 원장은 만료된 묶음만 한 행이라 작고, `listByBatch`·`wasReleased`는 이미 있는 인덱스(`payout_batch_approval_batch_idx`)의 칸으로 찾는다.

**계획과 다른 점**

1. 정본 `docs/observability.md` §5 '경보 규칙 검사'의 허용 라벨에 `state`를 더했다(추천 적용). 없으면 `alert-check`가 §2.6의 `by (state)`를 막는다.
2. openapi `CsCase.targetRef` 설명에 거절 건의 대상 꼴을 더했다(RV-10). 응답 모양은 그대로다.
3. 실행 도중 묶음이 `COMPLETED`가 됐으면 그 묶음을 그대로 주되, 수기 갈래의 정산서 전이는 지금처럼 이어서 시도한다. 이미 `PAID`인 정산서는 전이 조건이 막는다.
4. 원장의 `last_attempt_at`은 확인된 행을 다시 열 때도 바꾸고, 거절된 행을 다시 열면 `last_error`를 비운다(§2.3이 정하지 않은 곳).

**남겨 둔 것(지금도 있는 구조)**: 포트원 플랫폼 실행은 지급 건을 적기 전에 결제사를 부른다(§2.8·§7). 트랜잭션이나 행 잠금 안의 호출은 아니다.

## 리뷰

### 시험 리뷰

**판정: 고칠 것 있음. 중간 둘(RV-01·RV-02)이 닫힐 때까지 시험을 고정하지 않는다.** 리뷰 담당 `claude-ir02-impl-test-review`가 2026-12-14에 시험 커밋 셋(`f4184fc8d`·`9a3e2ae21`·`ab98cdb02`)과 그 사이 계획 고침의 바뀐 부분을 이 계획 §1~§4, ADR-0452, settlement §5.1·§13 J-T44, data.md §5, 지금 코드(ops `payouts`, payment `settlement`)와 대조했다. 감독 지시로 설치·시험 실행·Docker 없이 읽기로만 봤다. 아래 '통과하는 틀린 구현'은 시험의 길을 따라가며 확인한 것이고 돌려 본 것은 아니다. §4.5 표의 결과는 시험 담당의 기록을 그대로 받았다.

| 번호 | 심각도 | 자리 | 문제와 까닭 | 시험을 통과하는 틀린 구현 | 고치는 법 |
| --- | --- | --- | --- | --- | --- |
| RV-01 | 중간 | `services/ops-svc/test/payout-expiry-unknown.test.ts` 406~462(U-08·U-09 `branches`), 593~631(U-12·U-13), 841~864(U-30) | 확인은 됐지만 덜 보낸 묶음을 단계 2가 이어 보내는 시험의 승인 행이 없거나 `EXPIRED`뿐이다. ⑨로 만료한 묶음은 승인이 `FAILED`·`EXECUTING`으로 남고, 시계가 늦은 다른 서버가 14:59:59에 승인을 눌러 만료에 지면 승인이 `EXECUTING` → `FAILED`가 된다(갈래 A의 저장은 지고 원장은 `CONFIRMED`·덜 보냄). 두 경우의 이어 보내기를 보는 시험이 없다. 정본의 '승인이 `EXPIRED`로 저장된 뒤에만 보낸다'를 글자대로 옮기면 생기는 결함이다 | 단계 2의 `CONFIRMED`에서 `approvalId`가 있고 그 승인이 `EXPIRED`가 아니면 건너뛴다. U-13·I-04는 `EXPIRED`라, U-12는 `handled`라, U-30·U-32·U-37·U-38은 확인한 바퀴에 바로 다 보내서 모두 통과한다. 실제로는 그 판매자 알림이나 경보가 영영 나가지 않는다 | ① `branches`에 승인 `FAILED`인 승인 대기 묶음을 더해 U-08·U-09를 함께 돌린다(멈춘 `EXECUTING`도 한 줄). 둘째 바퀴에 실패한 것만 그 승인 ID로 나가고 승인 행은 그대로다 ② 겹침 시험: payment가 만료를 저장한 뒤 답하기 전(가짜에 커밋 뒤 갈고리를 더한다. 지금 `onExpire`는 커밋 앞이다) 시계가 `DUE - 1`인 다른 `PayoutApprovals`가 실제 `approve`를 부른다. payment 가짜의 `approveBatch`는 실제처럼 `EXPIRED`에 409를 준다. 첫 바퀴 `{0,1}`·알림 0, `executeBatch` 0회, 승인 `FAILED`. 다음 바퀴 `{0,0}`·판매자마다 알림 1·경보 1 |
| RV-02 | 중간 | 같은 파일 34~43(`LosingStore`), 593(U-12), 680(U-16) | 승인 저장이 **던지는** 때가 없다. `LosingStore`는 `false`만 돌려준다. 지금 코드는 갈래 A의 `store.save`를 감싸지 않아 던지면 `expireDue` 전체가 끝나고, 부르는 쪽(`approval-lifecycle.ts` 330~332줄)은 세지도 남기지도 않고 삼킨다. `DrizzlePayoutApprovalStore.save`는 감사 쓰기 실패, 잠금 시간 초과, 공용 판 어긋남(`drizzle-store.ts` 153줄)에서 던진다. 그러면 그 바퀴의 뒤 승인, 남은 시도, 갈래 P가 모두 멈추고 실패 수와 로그에도 남지 않는다. 한 승인만 계속 던지는 일이 얼마나 생길지는 추측이지만, 생기면 바퀴마다 모두 막힌다. §2.4 '묶음 하나의 실패(원장 쓰기 포함)는 다음 묶음을 막지 않는다'를 보는 시험은 `open`(U-16)과 `listByBatch`(U-34)뿐이다 | 새 원장을 쓰되 승인 저장은 지금처럼 감싸지 않는다. 저장이 던지는 시험이 없어 모두 통과한다. 아직 부르지 못한 묶음은 원장 행도 없어 새 SEV3도 울리지 않는다 | 한 승인의 저장만 계속 던지게 하고 그 승인을 먼저 처리되는 자리(`createdAt`이 가장 늦음)에 둔다. 같은 무대에 다른 대기 승인, 답을 모르던 시도, `PREPARED` 묶음을 하나씩 둔다. 기대: 던지지 않고 `{ expired: 3, failed: 1 }`, 셋은 한 번씩 알림, 막힌 묶음은 알림 0·승인 대기·원장 `CONFIRMED`. 저장이 살아난 바퀴에 한 번 알린다 |
| RV-03 | 낮음 | 같은 파일 329(U-05b 표) | F15(반려로 묶음은 지웠는데 승인이 대기로 남음)의 시험 칸은 ②인데 그 시험이 없다. 표에 `APPROVED`·`EXECUTING`·`DONE`·`FAILED`·`EXPIRED`·없음은 있고 `PENDING_APPROVAL`만 빠졌다 | 갈래 A의 404를 거절로 닫거나 승인을 `EXPIRED`로 저장한다. 앞의 것은 바퀴마다 새 시도로 다시 열려 나이가 늘 0에 가까워 경보가 울리지 않고, 뒤의 것은 거짓 만료다 | 승인 대기 + 묶음 없음 한 줄: 두 바퀴 모두 호출 1·`{0,1}`, 원장 `REQUESTED`·`attempts` 2·처음 `requestedAtMs`, 승인 `PENDING_APPROVAL`·감사 0·알림 0 |
| RV-04 | 낮음 | 같은 파일 534·559·613(F8·F10·U-13) | 보내는 도중의 원장 쓰기 실패 시험에 묶음이 하나뿐이고, 경보를 연 뒤 `recordAlerted`가 실패하는 짝이 없다(F8은 판매자 알림만 본다) | 지금 코드의 갈래 P 바깥 `try`를 그대로 두고 그 안에서 보낸다. 한 묶음의 `claimDelivery`·`recordDelivered`·`finishDelivery` 실패가 같은 바퀴의 나머지 묶음을 세지 않고 건너뛴다(다음 바퀴가 이어 가므로 5분 늦는 데 그친다) | F10에 뒤에 처리되는 둘째 묶음을 더해 같은 바퀴에 만료·알림되는지 본다. `recordAlerted`가 한 번 던지면 다음 바퀴에 경보만 한 번 더 열리고 닫히는 줄을 더한다 |
| RV-05 | 낮음 | 같은 파일 932~946(U-33 여럿) | 두 승인의 `createdAt`이 같고 ID가 무작위라, '가장 최근 승인 하나만 보고 판정한다'는 틀린 구현이 실행마다 다르게 걸린다(한 줄에 절반, 다섯 줄 모두 통과할 확률 1/32). 올바른 구현은 흔들리지 않는다 | 가장 최근 하나를 골라 그 상태로만 가른다 | 만료 대상(`FAILED`)의 `createdAt`을 더 늦게 못 박는다 |
| RV-06 | 낮음 | 같은 파일 48~60(`stage`의 `tick`), `test-int/payout-expiry-unknown.int.test.ts` 73~76 | 바퀴가 도는 동안 시계가 흐르지 않아, 잡은 시간의 기준이 바퀴를 시작한 시각인지 잡는 순간의 앱 시계인지 가리지 못한다. 만료 호출이 10초씩 시간 초과되면 바퀴가 2분을 넘을 수 있다. 잡자마자 이미 지난 시각이 되고, 작업 잠금이 끊긴 때(§1.2)에는 다른 파드가 겹쳐 보낸다. 같은 중복 열쇠라 돈에는 영향이 없다 | `claimDelivery(batchId, nowMs)`에 바퀴 시작 시각을 넘긴다 | `onExpire`에서 시계를 2분 흘린 뒤 원장의 `notifyClaimedUntilMs`가 흐른 시각 + 2분인지 본다 |

**설계 지적(시험과 따로, 이 묶음을 막지 않음)** — 계획 담당 답(2026-12-14): DS-01은 이 묶음에 넣었다(§2.10, U-40~U-45, L-10~L-12). DS-02는 §2.4에 적었고 시험은 RV-01이 맡는다. DS-03은 한계로 적었다(§2.6·§7).

| 번호 | 크기 | 내용 | 제안 |
| --- | --- | --- | --- |
| DS-01 | 중간(돈, 지금도 있는 빈 곳) | §2.8의 겹침 표에 포트원 실행 기록(`Settlements.recordPortoneExecution` → `savePayoutBatch`)이 없다. 이 길은 `APPROVED`이고 지급 건이 없는 묶음도 받고, ID만으로 고치며 바뀐 행 수를 보지 않는다. 반려가 먼저 묶음을 지우면 0행을 고치고도 200 `SUBMITTED`로 답하고 ops는 실행 감사를 남긴다. 콘솔에서 이미 나간 지급이라면 정산서는 풀려 다음 묶음에 다시 들어가 두 번 지급될 수 있다. 실행이 지급 건을 넣기 전에 실패한 묶음을 사람이 콘솔에서 지급한 때에만 생긴다(얼마나 일어날지는 추측) | 후속: 기록을 `APPROVED`·`SUBMITTED`일 때만 바꾸는 조건부 갱신으로 하고 0행이면 409. §7.1 목록에 더한다 |
| DS-02 | 낮음 | 정본의 '승인이 대기 중이었으면 `EXPIRED`로 저장된 뒤에만 보낸다'와 F6은, 만료가 이긴 뒤 승인이 늦은 승인 때문에 `FAILED`가 된 때를 말하지 않는다. §2.4 단계 2는 승인 상태를 보지 않고 보내므로 결과는 맞다 | §2.4에 '단계 2의 `CONFIRMED`는 승인 상태와 상관없이 보낸다' 한 줄 |
| DS-03 | 낮음 | 있을 수 없는 짝, 승인 읽기 실패, 꽉 찬 목록은 원장에 행을 남기지 않아 `approval-tick-failed` 로그에만 보인다. 정산서가 묶인 채 여러 날 남아도 새 SEV3가 울리지 않는다 | 후속: `settlement_batch_unapproved{pg}` 지표를 만들 때 함께 |

**확인했고 문제 없는 것**

| 관점 | 확인 |
| --- | --- |
| 돈이 두 번 나가거나 만료·반려된 묶음이 실행됨 | L-04·L-05·L-08·L-09가 결제사 호출 0, 지급 건 0행, 조건부 갱신의 두 조건을 따로 본다. 만료가 이긴 묶음은 payment에서 `APPROVED`가 될 길이 없다. payment 쪽 커밋 앞뒤는 E-01·E-02가 실제 DB로 본다 |
| payment 잠금 차례와 교착 | §2.8의 다섯 줄을 코드와 대조해 맞았다. L-01~L-06은 문지기 잠금으로 차례를 정하고 40P01을 단언한다. `REPEATABLE READ`나 `FOR NO KEY UPDATE`로 바꾼 구현도 L-03이 잡는다 |
| 경계 | 15:00은 U-04·U-29, 15분은 U-32(기준은 `updatedAt`), 2분은 U-11·U-19·I-04, 100건은 U-36이 양쪽을 본다 |
| §2.9 표 | 상태 일곱과 행 없음, 읽기 실패가 모두 있다. 여럿일 때는 U-37~U-39(RV-05만 고치면 됨) |
| 두 서비스의 판이 섞임 | 요청 두 칸·응답 다섯 칸이 그대로다(U-18 `toStrictEqual`). 옛 응답에 칸이 없는 때는 고치지 않는 S1b·S1c 시험이 지킨다. 목록 쿼리는 옛 payment도 읽는다 |
| 0065 | 새 표만 만들고 이미 있는 표를 바꾸지 않는다(U-21). CHECK·권한은 I-05. 번호 0065는 지금 모든 가지에서 비어 있다 |
| 흔들림 | 시계는 주입하고, 겹침은 장벽과 `pg_stat_activity` 되묻기로 만든다. 실제 시간을 쓰는 것은 E-02의 10초 한도 하나이고 까닭이 적혀 있다. 주입한 실패는 시험마다 새로 만든 객체에만 건다 |
| 가짜와 실제 | 새 `FakePayment`의 만료·풀기·목록 규칙은 실제 코드와 같다(404·409 이름, 처음 날짜·목록, 100건 상한). 다만 `approval_id`가 있는 승인 대기의 409는 흉내 내지 않고 L-08이 실제 DB로 본다. 고친 `FakePayments`는 §4.6이 허용한 두 메서드뿐이고 실제 payment의 상태(`APPROVED`·`SUBMITTED`)와 맞다. 단언은 바뀌지 않았다 |
| 이름 `payout-expiry-unknown-support.ts` | 받아들인다. `test/`의 다른 도움 파일과 같은 꼴이고 `*.test.ts`가 아니라 실행 대상이 아니다. `Planned…` 타입은 §2.3이 공개 모양으로 받았고 구현 뒤에도 타입 검사로 짝을 지킨다 |
| 구현을 지나치게 묶는가 | 순수 함수 이름(§2.1)은 시험하지 않는다. 묶는 것은 원장 메서드 이름, `store.expiry`가 늘 같은 객체인 것(가로채기 때문), 상태 쿼리의 차례, 0065의 권한 문장 셋이며 모두 계획에 적힌 것이다 |

#### 다시 보기(2026-12-14, `178573666`·`bfca88bfc`·`e96466212`)

**판정: RV-01~RV-06은 모두 닫혔다. 새로 더한 §2.10에서 중간 하나(RV-07)가 나와 시험을 아직 고정하지 않는다.** RV-07·RV-08을 고친 곳만 다시 보면 된다. 고친 곳과 새 시험, §2.10, 바뀐 정본만 보았고 앞과 같이 읽기로만 판정했다(시험 실행 결과는 시험 담당의 기록을 받았다).

| 지적 | 결과 |
| --- | --- |
| RV-01 | 닫힘. U-08·U-09가 `FAILED`와 멈춘 `EXECUTING`을 함께 돌고 승인 행이 그대로인지 본다. 늦은 승인의 겹침은 만료를 저장한 뒤의 갈고리에서 실제 `approve`를 부르고 실행 0회·다음 바퀴 한 번 알림을 본다 |
| RV-02 | 닫힘. 막힌 승인이 먼저 처리되게 두고 나머지 셋(답을 모르던 시도, 다른 대기 승인, `PREPARED`)이 같은 바퀴에 끝나는지, 막힌 묶음은 저장이 살아난 뒤에만 알리는지 본다 |
| RV-03~RV-06 | 닫힘. F15의 404, 둘째 묶음과 `recordAlerted` 실패, 만든 시각 고정, 잡는 순간의 시계를 모두 본다 |

**새 지적**

| 번호 | 심각도 | 자리 | 문제와 까닭 | 시험을 통과하는 틀린 구현 | 고치는 법 |
| --- | --- | --- | --- | --- | --- |
| RV-07 | 중간 | `services/payment-svc/test/settlement-portone-record.test.ts` `caseOf`, `test-int/settlement-release-race.int.test.ts` `traceOf`(둘 다 건의 대상을 묶음 ID로 못 박음), §2.10 '남기는 것' | 거절 건이 사람에게 닿지 않을 수 있다. ops는 같은 (종류, 대상)의 열린 건이 있으면 새 건을 열지 않고 **본문 글을 버린다**(`receive-case-requested.ts` 머리말, `drizzle-cs-case-store.ts` `#insertOpen`). 포트원 묶음을 만들 때 잔액이 원장 계산값과 다르면 이미 같은 종류·같은 대상(묶음 ID)의 건이 열린다(`settlements.ts` 1595줄, `portone-balance:{묶음}`). 그 건이 열려 있는 동안 거절이 생기면 처리함에는 잔액 차이 건만 있고 일괄 지급 ID와 '확인할 때까지 다음 묶음을 승인하지 않는다'가 없다. 같은 묶음의 두 번째 다른 ID도 첫 건에 묻힌다. SEV2는 따로 가지만 까닭 칸이 경보 종류 이름뿐이라 할 일을 말하지 않는다. §2.10에서 이중 지급을 막는 것은 이 글을 읽은 사람뿐이고, 정본 §5.3의 '두 ID를 적은 건을 하나씩 남긴다'도 이때는 사실이 아니다 | 계획 그대로 만든 구현이 그렇다. payment의 요청 행만 보고 ops가 실제로 연 건은 보지 않아 모두 통과한다 | 계획 담당이 먼저 정한다. 추천: 건의 대상을 `{묶음 ID}:{일괄 지급 ID}`로 한다(대상 칸은 형식 제한이 없는 글이고 본문에 묶음 ID가 있다). 시험의 대상 값을 맞추고, ops의 실제 `ReceiveCaseRequested`에 잔액 차이 건이 열린 채 거절 요청을 넣으면 본문 글이 있는 새 건이 열리는 시험 하나를 더한다 |
| RV-08 | 낮음 | 같은 단위 시험 U-44(200자를 받음) | 사건 키가 `portone-execution-refused:`(26) + 묶음 ID(36) + `:` + 일괄 지급 ID라, ID가 137자를 넘으면 200자를 넘는다. ops는 사건 키를 200자까지만 받고(`EVENT_KEY_MAX`, `cs_case_request`의 CHECK), 거절 세 번이면 영구 실패라 건이 열리지 않는다. 실제 ID가 그만큼 길 가능성은 작고(추측) SEV2는 길이 제한이 없어 간다 | 200자 ID를 받고 그대로 사건 키에 넣는다(계획 그대로) | ID 상한을 137자 이하(예: 100자 [가정])로 줄이거나 키에 ID의 해시를 쓴다. 시험은 상한 길이의 ID로 거절했을 때 사건 키가 200자를 넘지 않는지 본다 |

계획 담당 답(2026-12-14): 둘 다 고쳤다. RV-07은 건과 경보의 대상을 `{묶음 ID}:{일괄 지급 ID}`로(§2.10, U-40·L-10 고침, U-47 새), RV-08은 상한을 100자로(U-44 고침, U-48 새).

**이중 지급을 막는가(payment 안)**

| 길 | 확인 |
| --- | --- |
| 같은 ID 되풀이 | U-41이 상태 셋, 빈칸, 묵은 읽기로 겹친 요청까지 보고 묶음이 한 칸도 바뀌지 않는다 |
| 다른 ID | U-42·U-46·L-12. 덮지 않고 묶음은 묶인 채라 정산서가 다시 풀리지 않는다 |
| 사라진 묶음 | L-10이 실제 DB에서 반려가 이긴 뒤 성공으로 답하지 않는 것을 본다. 풀린 정산서가 다음 묶음에 드는 것 자체는 막지 못하고 사람에게 알린다(정본과 ADR이 한계로 적었다). 그래서 RV-07이 중요하다 |
| 기록이 먼저인 반려 | L-11. 상태가 `SUBMITTED`라 풀 수 없고 ID와 결속이 남는다 |
| 실행의 끝 쓰기 | U-43 ⓐⓑⓒ가 적힌 ID와 `COMPLETED`를 되돌리지 않는 것을 본다. 다른 묶음 쓰기는 바꿀 칸만 쓴다 |
| 흔적 쓰기 실패 | U-40이 409로 끝나지 않고 다시 부르면 하나씩 남는 것을 본다 |

**설계 지적의 정본**: DS-02(settlement §5.1 '누가 알리나', ADR-0452 12)와 DS-03(ADR-0452 남는 한계, §2.6)은 코드와 맞게 적혔다. DS-01(settlement §5.3, data.md §5, ADR-0452 11)은 조건부 저장과 한계가 맞고, 건이 늘 하나씩 열린다는 부분만 RV-07대로 고쳐야 한다.

#### 두 번째 다시 보기(2026-12-14, `71c17437f`·`8090bc66d`·`523b80f1e`)

**판정: RV-07·RV-08이 닫혔다. 중간 이상 지적이 없으므로 시험을 고정한다.** 고정한 시험은 커밋 `523b80f1e`의 것이다. 구현 담당은 시험을 고치지 못한다. 바뀐 곳만 읽기로 보았고, 시험 실행 결과는 시험 담당의 기록을 받았다.

| 지적 | 결과 |
| --- | --- |
| RV-07 | 닫힘. 건과 경보의 대상이 `{묶음 ID}:{일괄 지급 ID}`다. payment가 그 값을 쓰는지는 U-40·U-42·U-46·U-48과 실제 PostgreSQL의 L-10·L-12가, ops가 잔액 차이 건이 열린 채로도 본문 글이 있는 새 건을 여는지는 U-47이 본다. U-47의 대조 줄이 묶음 ID만 쓰면 묻힌다는 까닭을 굳힌다. ops의 열린 건 조회는 글자 그대로 견주고, 화면과 계약의 `targetRef`는 형식 제한이 없는 글이다 |
| RV-08 | 닫힘. 상한이 100자이고 양쪽(100·101자)을 본다. 가장 긴 ID의 사건 키가 163자라 ops 상한 200자 안이고, 끝 글자만 다른 두 ID가 따로 남는다 |
| 정본 | settlement §5.3, data.md 두 칸과 §5, ADR-0452 11, RB-19가 같은 대상과 할 일을 적는다. DS-01~DS-03이 모두 사실과 맞다 |

**남는 낮은 지적(고정을 막지 않음, 구현 리뷰가 본다)**

| 번호 | 내용 |
| --- | --- |
| RV-09 | 건 본문의 할 일('콘솔 출금을 확인할 때까지 다음 포트원 묶음을 승인하지 않는다')을 payment 시험이 단언하지 않는다. 두 ID와 까닭만 적은 구현도 통과한다. 구현은 §2.10의 본문 글을 그대로 쓴다 |
| RV-10 | openapi `CsCase.targetRef` 설명이 이 종류의 대상을 '이체 ID·파트너 ID·지급 묶음 ID'로만 적는다. 구현이 openapi를 고칠 때 `{묶음 ID}:{일괄 지급 ID}`를 더하고 함께 생성한다 |

### 구현 리뷰

**판정: 이 묶음이 바꾼 코드는 통과. 바꾼 코드에는 높음·중간 지적이 없다.** 다만 감독이 따로 물은 실행 경로에서, 앞부터 있던 중간 둘(IR-06·IR-07, 회차 취소의 다시 계산과 실행이 겹칠 때 두 번 지급)이 나왔다. 이 묶음이 만들거나 넓힌 것이 아니고 원인이 이 묶음이 손대지 않은 F-07-7·F-07-8의 쓰기라 **따로 떼어 먼저 할 묶음으로 만들기를 추천한다. 떼는 것은 감독이 정하고, 그렇게 정하면 이 묶음은 합쳐도 된다.** 낮음 다섯은 갈래 정리 목록으로 넘긴다(ADR-0381 결정 6). 리뷰 담당 `claude-ir02-impl-impl-review`가 2026-12-14에 `fa8a01a54` 다음 구현 커밋 아홉(`3bd361db7`~`ad975eca5`)의 바뀐 코드를 이 계획 §1~§7, ADR-0452, settlement §5, data.md, devops §7.1, RB-19와 대조했다. 감독 지시로 설치·시험 실행·Docker 없이 읽기로만 보았고, 위 '시험 결과'의 해석은 근거로 쓰지 않았다. CI는 아직 돌지 않았으므로 §5의 'CI에서 초록이 되기 전에는 끝난 것으로 기록하지 않는다'는 그대로 남는다. 경보 수를 세는 시험(위 '시험 이의')은 통합할 때 시험 담당이 다시 센다.

**지적**

| 번호 | 등급 | 종류 | 자리 | 문제와 까닭 | 잘못되는 입력·상태 | 고치는 법 |
| --- | --- | --- | --- | --- | --- | --- |
| IR-01 | 낮음 | 그 밖 | `services/payment-svc/src/modules/settlement/application/settlements.ts` 2012~2017줄 `#finishSubmit` | 실행의 끝 쓰기가 `COMPLETED`는 지키지만 `PARTIAL_FAILED`는 `SUBMITTED`로 되돌린다(§2.10이 적은 조건 그대로다). 이미 반영한 지급 결과는 다시 반영되지 않아 묶음 상태를 다시 셀 일이 없다 | 포트원 플랫폼 실행 도중 일괄 지급 ID가 적히고, 마지막 지급 건을 쓴 직후 끝 쓰기 전에 30분 동기화가 그 건들을 모두 반영하는데 하나가 실패함. 묶음이 끝났는데도 `SUBMITTED`로 남아 30분마다 다시 읽힌다. 겹칠 틈이 아주 짧고(확률은 추측) 지급 건·정산서 상태와 '지급 실패' 건은 맞으므로 돈에는 영향이 없다 | 기대 상태에서 `PARTIAL_FAILED`를 빼고, 0행일 때 `COMPLETED`처럼 다시 읽은 묶음을 그대로 준다 |
| IR-02 | 낮음 | 그 밖 | `services/ops-svc/src/modules/payouts/application/payout-expiry.ts` 234~236줄 | 운영 경보도 '보낸 뒤 적기'라 한 번 더 열릴 수 있는데, 판매자 알림과 달리 중복 열쇠도 묶음 ID도 싣지 않는다. ADR-0452 고침 4의 '나머지는 받는 쪽이 중복 열쇠로 거른다'가 경보에는 성립하지 않는다. 경보의 모양은 지금 코드와 같고(§2.4) 발송기가 로그 대역이라 지금은 로그 한 줄이 더 남을 뿐이다 | 승인 행이 없는 토스 일반·에스크로 묶음 둘이 같은 지급일에 만료하면 경보 둘의 내용이 똑같다. 받는 쪽은 '다른 묶음'과 '같은 묶음의 되풀이'를 가리지 못한다 | 실제 발송기를 잇는 후속(§7.1)에서 경보 포트에 `dedupeKey`(묶음 ID를 넣은 값)를 더한다. 그 후속의 완료 조건에 적는다 |
| IR-03 | 낮음 | 그 밖(앞부터 있던 구조) | `services/ops-svc/src/modules/payouts/application/payout-expiry.ts` 77줄, `services/ops-svc/src/modules/approvals/application/approval-lifecycle.ts` 330~332줄 | 맨 앞의 대기 승인 목록을 읽다 던지면 바퀴 전체가 끝나고, 부르는 쪽은 세지도 로그를 남기지도 않고 삼킨다. 원장 읽기 실패(§2.4 단계 2)는 `failed`로 드러나는데 이 읽기만 조용하다 | 승인 목록 조회만 계속 실패함(예: 문장 시간 한도 초과). 만료·다시 묻기·이어 보내기가 모두 멈추고, 처음 만료할 묶음은 원장 행도 없어 새 SEV3도 울리지 않는다. DB 전체 장애면 다른 경보가 먼저 울린다(추측) | `approval-lifecycle.ts`의 `catch`에서 `failed += 1`을 해 `approval-tick-failed` 로그에 남긴다 |
| IR-04 | 낮음 | 그 밖(앞부터 있던 구조) | `services/ops-svc/src/modules/payouts/application/payout-approvals.ts` 221줄 `recordPortoneExecution` | payment는 앞뒤 빈칸을 뗀 ID를 저장하는데 ops 감사는 받은 글을 그대로 남긴다. 이제 같은 ID의 되풀이가 정식 200이라, 되풀이마다 글자가 다른 감사가 쌓일 수 있다 | `' bulk-1 '`을 보냄: 묶음에는 `bulk-1`, 감사 체인에는 `' bulk-1 '`. 두 값을 글자 그대로 견주는 대조가 어긋난다 | 감사에는 payment 답의 `portoneBulkPayoutId`를 쓰거나 같은 규칙으로 빈칸을 뗀다 |
| IR-05 | 낮음 | 그 밖 | `services/payment-svc/test/settlement-portone-record.test.ts` 37~44줄, `services/payment-svc/src/modules/settlement/adapters/http-ops-alerts.ts` 2줄 | ① RV-09가 그대로 남았다. 건 본문의 할 일('다음 포트원 묶음을 승인하지 않는다')은 §2.10대로 들어갔지만 단언하는 시험이 없다. 이중 지급을 막는 것이 이 글을 읽은 사람뿐이라 나중에 빠져도 초록이다 ② 어댑터 머리말의 `source` 설명에 `{묶음 ID}:{일괄 지급 ID}`가 없다 | 잘못된 동작은 없다 | ① 단언 한 줄을 더한다 ② 머리말을 고친다(②는 시험 없음: 주석 글이다) |

| IR-06 | 중간 | 그 밖(돈, 앞부터 있던 결함) | `services/payment-svc/src/modules/settlement/application/settlements.ts` 1964~2006줄 `#submitPortonePlatform`, `application/event-recalculation.ts` 177~180줄 `UNBATCH_HOLD` | 포트원에 수기 정산건을 만든 뒤에야 지급 건을 쓴다. 그 사이의 흔적이 DB에 없어, 다시 계산은 '결제사 접수 전'으로 보고 정산건을 취소하지 않은 채 묶음에서 뺀다. 다시 계산한 새 판은 정산서 ID가 달라 정산건도 새로 생긴다. 정산서 ID로 겹침을 막는 장치가 이때만 듣지 않는다 | ① 정산서 S1의 정산건 요청이 나가 있는 동안(한 번에 10초까지) 그 회차의 취소로 S1이 묶음에서 빠져 `HELD`가 된다. 돌아온 쓰기는 `expect.payoutBatchId`에서 져 409이고 지급 건이 남지 않는다. 요청 뒤 프로세스가 죽거나 응답을 잃고 다시 실행하지 않은 채 회차가 취소돼도 같다 ② S1의 정산건은 옛 금액·옛 지급일로 포트원에 남는다 ③ 지급일에 operator가 콘솔에서 '그 정산일의 건'을 한꺼번에 지급하면 S1도 나간다 ④ 새 판 S2가 뒤에 또 지급된다. 09시 실행 건의 뺀 목록은 묶인 정산서만 봐 S1을 알리지 않는다. 30분 출금 대사가 '이어지지 않는 출금'으로 SEV2를 내지만 이미 나간 뒤다. 포트원 플랫폼을 켰을 때만 생긴다 | **따로 뗀다.** 포트원 플랫폼이 켜진 조립의 다시 계산은 묶인 `CONFIRMED`도 정산건 취소를 먼저 부른다(없음 404는 성공으로 본다). `#pullOut`의 `CONFIRMED`도 같다. 09시 실행 건은 정산 내역에 있는데 `SCHEDULED` 정산서가 없는 건을 뺄 목록에 적는다. 이미 있는 정산건을 이어 쓸 때 취소된 상태면 멈춘다(지금은 금액·날짜만 본다). 포트원 플랫폼을 켜기 전에 끝낸다 |
| IR-07 | 중간 | 그 밖(돈, 앞부터 있던 결함) | `services/payment-svc/src/modules/settlement/application/settlements.ts` 1906~1952줄 `#submitBatch`의 지급 건 넣기, `adapters/db/drizzle-settlement-store.ts` 1134줄 `insertPayouts`, `application/event-recalculation.ts` 167~180줄 | 지급 건을 넣을 때 정산서가 아직 그 묶음에 있는지 보지 않고, 묶음에서 뺄 때도 그 트랜잭션 안에서 지급 건이 생겼는지 다시 보지 않는다. 접수 뒤의 정산서 전이는 `optional`이라 져도 조용하다 | 토스 묶음 실행이 지문을 확인한 뒤 지급 건을 넣기 전에 회차 취소가 S1을 묶음에서 빼거나, 다시 계산이 지급 건 0개를 읽은 뒤 빼기 전에 실행이 지급 건을 넣는다. 토스에는 S1의 지급이 나가고 S1은 `HELD`로 남는다. 다시 계산은 S1의 묶음이 비어 지급 건을 보지 못하고 새 판 S2를 만들어 뒤에 또 지급한다. 겹칠 틈은 짧지만(확률은 추측) IR-06과 달리 지급 건 행이 있어 '이어지지 않는 출금'으로도 잡히지 않는다. 이 짝을 잡는 다른 대조는 코드에서 찾지 못했다 | **따로 뗀다(IR-06과 같은 묶음).** 지급 건 넣기를 한 트랜잭션으로 하고 묶음 → 정산서 차례로 잠근 뒤, 모든 정산서가 `CONFIRMED`이고 그 묶음에 붙어 있을 때만 넣는다. 묶음에서 빼는 쓰기도 정산서를 잠근 뒤 살아 있는 지급 건이 없을 때만 한다. 실제 PostgreSQL에서 두 차례를 모두 시험한다 |

**감독이 따로 물은 둘**

1. **포트원 플랫폼 실행이 지급 건을 적기 전에 결제사를 부르는 것**

| 물음 | 확인 |
| --- | --- |
| 그 호출로 돈이 나가는가 | 나가지 않는다. `POST /platform/transfers/manual`은 '지급할 건'을 올리는 일이고, 돈은 operator가 콘솔에서 일괄 지급할 때만 나간다(settlement §5.3) |
| 겹침을 막는 열쇠 | 정산건 아이디 = 정산서 ID다. 요청마다 만드는 값이 아니라 다시 실행해도 같다. 이미 있으면 409이고, 조회해 금액과 정산일이 같으면 이어 쓰고 다르면 502로 멈춘다 |
| 열쇠의 유효 기간 | 없다. 시간이 지나면 잊는 멱등 키가 아니라 정산건 자체의 이름이다. 흉내 서버도 지우지 않고, 취소한 건의 아이디도 409다. 정본(§5.3, guidelines §8, ADR-0370 결정 7)에도 기간이 없다. 다만 실제 포트원이 PEAKET이 정한 아이디를 받는지는 확인되지 않은 [가정]이다(F-07-7 계획 U-03). 받지 않으면 다시 실행할 때마다 정산건이 하나씩 늘어 두 번 지급될 수 있으므로, 계약 때 이것을 먼저 확인해야 한다 |
| 호출 뒤 죽거나 DB 쓰기가 실패한 다음의 실행 | 두 번 나가지 않는다. 묶음이 `APPROVED`로 남고, 같은 승인으로 다시 승인하면 처음 결과를 준 뒤 실행만 다시 한다. 같은 아이디·금액·날짜라 정산건은 그대로 하나이고 지급 건 한 행만 채운다 |
| 겹친 실행 | ops 승인의 판 조건부 저장이 먼저 하나만 보낸다. payment까지 둘이 와도 정산건은 하나이고, 지급 건은 유일 인덱스(`payout_ref_key`)와 정산서의 `CONFIRMED` 조건에서 한쪽이 409로 진다 |
| 반려로 풀린 뒤 새 묶음 | 정산서 ID가 같아 정산건은 여전히 하나다. 지급일이나 금액이 다르면 502로 멈춘다. 반려된 정산건이 옛 지급일에 콘솔로 나갈 수는 있지만 같은 정산서가 다시 나가지는 않는다(출금 대사가 SEV2로 알린다) |
| **두 번 나가는 길** | **있다. 정산서 ID가 바뀌는 다시 계산뿐이다(IR-06).** 토스는 지급 건을 먼저 적으므로 이 길이 아니고, 따라가다 다른 틈을 찾았다(IR-07) |

2. **실행 도중 묶음이 `COMPLETED`가 돼도 정산서 전이를 이어서 시도하는 것(계획과 다른 점 3)**: 잘못된 길을 찾지 못했다.
   - **잘못 `PAID`가 되지 않는다.** 옮길 상태는 다시 읽은 묶음이 아니라 어댑터의 답으로 정한다. 묶음이 먼저 끝났어도 목표는 `SCHEDULED`다. `PAID`가 되는 것은 어댑터가 `COMPLETED`를 답할 때뿐인데, 제품 조립에 그런 어댑터는 없다(콘솔 기록 어댑터는 늘 `SUBMITTED`이고, 토스 어댑터는 `groups`를 주어 이 함수로 오지 않는다).
   - **이미 끝난 정산서를 되돌리지 않는다.** 출발 상태가 `SCHEDULED`·`CONFIRMED`뿐이라 `PAID`·`FAILED`·`HELD`·`SUPERSEDED`는 바뀌지 않는다.
   - **반려로 풀린 정산서를 건드리지 않는다.** 이 전이에는 '그 묶음에 붙어 있을 때만'이라는 조건이 없다. 그래도 전이 앞에서 지급 건을 넣으므로, 반려가 먼저면 외래 키에서 실패해 여기까지 오지 못하고, 지급 건이 먼저면 반려가 409다. 다시 계산으로 빠진 정산서는 `HELD`라 조건에서 빠진다.
   - **지금 조립에서는 생기지 않는 겹침이다.** 포트원 플랫폼이 꺼져 있으면 지급 결과를 반영하는 일꾼이 없어 실행 도중 묶음이 끝날 수 없고, 켜진 갈래는 정산서를 끝 쓰기 앞에서 옮기며 묶음 조건도 건다. 안전망으로 `expect: { payoutBatchId }`를 더하는 것은 IR-07을 고칠 때 함께 하면 된다.

**시험 리뷰가 넘긴 목록과의 대조**(구현 담당이 파일에서 찾지 못했다고 한 것)

| 번호 | 약속 | 구현 | 결과 |
| --- | --- | --- | --- |
| 1 | `CONFIRMED` 행은 승인 상태와 상관없이 이어 보내고 승인 행은 그대로 둔다 | `payout-expiry.ts` 단계 2는 승인을 읽지 않고 `#deliver`만 부른다. 승인을 저장하는 곳은 단계 1의 `#closeApproval` 하나다 | 지킴 |
| 2 | 승인 저장·원장 쓰기 실패는 묶음마다 잡고 다음으로. 승인 저장이 던지면 `failed`. 보내는 중의 실패는 세지 않음 | `#ask`·`#closeApproval`·`#deliver`가 저마다 잡는다. `#deliver`는 값을 돌려주지 않아 셀 수 없다 | 지킴 |
| 3 | `claimDelivery`에 잡는 순간의 앱 시계 | `clock.now()`를 그 자리에서 읽는다(바퀴 시작 시각이 아니다) | 지킴 |
| 4 | `store.expiry`는 늘 같은 객체 | 두 저장소 모두 `readonly` 칸이고 한 번만 만든다 | 지킴 |
| 5 | 목록 상태 `PREPARED`, `PENDING_APPROVAL` 차례, 상한 100 | 글자 그대로이고 쿼리로 실린다 | 지킴 |
| 6 | 0065의 권한 문장 셋 | 파일 전체가 주석을 빼면 §2.2와 글자까지 같다(스크립트로 견줌) | 지킴 |
| 7 | 다른 일괄 지급 ID를 상태보다 먼저 본다 | 거절의 까닭과 종류 모두 적힌 ID를 먼저 본다 | 지킴 |
| 8 | 빈칸을 떼고 100자까지 | 떼고 나서 길이를 재며, 묶음을 읽기 전에 422다 | 지킴 |
| 9 | 건과 경보의 대상이 `{묶음 ID}:{일괄 지급 ID}`, `writePayoutChanges` 한 번 | 한 번의 호출, 한 트랜잭션이다 | 지킴 |
| 10 | 그 쓰기가 실패하면 던진다 | 감싸지 않아 오류가 그대로 나간다(5xx). `ok`가 거짓이어도 던진다 | 지킴 |
| 11 | 건 본문은 할 일까지 | §2.10의 글과 같다 | 지킴(단언은 IR-05 ①) |
| 12 | 실행 끝 쓰기 둘은 상태와 시각만, 답은 다시 읽은 묶음 | 둘 다 `#finishSubmit`을 쓴다 | 지킴(IR-01은 조건의 문제) |
| 13 | 메모리 저장소의 `savePayoutBatch`는 남긴다 | 남겼고 포트와 Drizzle에서는 뺐다. 제품 코드에 부르는 곳이 없다 | 지킴 |
| 14 | openapi 409 설명과 `CsCase.targetRef`, 생성물 둘 | 두 설명과 `contracts`·`api-client`·게이트웨이 해시가 함께 바뀌었다. 생성기를 다시 돌려 보지는 않았다 | 지킴 |
| 15 | RB-19의 '거절됐을 때' 절은 그대로 | 지운 줄이 없고 새 절만 더했다 | 지킴 |

**확인했으나 문제 없음**

| 관점 | 확인 |
| --- | --- |
| 같은 돈이 두 번 나감 | 실행 기록은 빈 ID에만 적는 조건부 문장 하나다. 0행이면 다시 읽어 같은 ID만 성공으로 답한다. 끝 쓰기가 적힌 ID를 지우던 길이 없어졌다. 반려로 풀린 뒤의 콘솔 지급은 사람이 막는다는 한계(§7)를 코드가 넓히지 않는다. 앞부터 있던 두 길은 IR-06·IR-07이다 |
| 거절·만료된 묶음이 지급됨 | 실행은 `APPROVED`만 받는다. 승인과 만료는 같은 행의 조건부 갱신이라 하나만 이긴다. 실행 도중 반려되면 지급 건 넣기가 외래 키에서 실패해 토스를 부르지 않는다. 포트원 플랫폼의 수기 정산건은 §7에 적힌 한계다 |
| 지급 건·감사·묶음이 지워짐 | 묶음 행을 지우는 곳은 `releasePayoutBatch` 하나뿐이고, `FOR UPDATE` 뒤의 새 문장으로 상태와 지급 건을 다시 본다. 승인된 묶음을 풀 때 payment 승인 감사가 함께 지워지는 것(`ON DELETE CASCADE`)은 앞부터 있던 규칙이고 ops 감사 체인에는 남는다 |
| 잠금 차례와 교착 | 반려·만료·승인·묶음 만들기가 모두 묶음 → 정산서다. 지급 건 넣기의 `FOR KEY SHARE`는 반려의 정산서 갱신과 서로 막지 않아 고리가 없다. 남는 고리는 §2.8의 회차 취소 하나다 |
| 트랜잭션 안의 외부 호출 | 원장 메서드는 문장 하나씩이고 호출·발송 동안 행 잠금이 없다. 바퀴 전체를 감싸는 `withTickLease`의 트랜잭션은 앞부터 있던 것이고, 원장과 잡기가 그 잠금에 기대지 않는다 |
| 바뀐 행 수 | `confirm`은 0행이면 던지고, 잡기·끝내기·실행 기록·묶음 쓰기는 행 수로 판정한다. `unknown`·`refuse`의 0행은 다른 파드가 먼저 닫은 것이라 무시해도 맞다. `#submitManual`의 정산서 전이 결과를 보지 않는 것은 앞부터 있던 코드다 |
| 알림이 빠지거나 되풀이됨 | 시도 → 호출 → 확인 → 승인 저장 → 잡기 → 보내기 → 기록 → 끝내기의 사이마다 죽었을 때 남는 행을 따라가 보았고(F1~F10), 어디서 죽어도 다음 바퀴가 이어 간다. 계속 실패하는 판매자는 끝없이 다시 보내지만 설계가 정한 것이고 SEV3가 드러낸다. 거절된 행이 바퀴마다 다시 열려 나이가 0으로 돌아가는 길은 있을 수 없는 짝에서만 생긴다 |
| 두 파드 동시 실행 | 둘이 함께 열면 늦은 쪽의 시도 수가 2라 알림 책임을 안다. 확인 뒤에 연 쪽은 책임을 새로 만들지 않고, 책임은 참으로만 커진다. 보내기는 잡은 쪽만 한다 |
| 시계 | 원장 시각은 모두 앱 시계다. 시계가 늦은 파드의 늦은 승인은 payment에서 409로 진다. 멈춘 실행의 15분은 payment의 조건부 갱신이 다시 막아, 시계가 어긋나도 돈에는 안전하다 |
| 판이 섞인 배포 | 만료 요청·응답이 그대로이고 옛 payment도 상태를 쉼표로 나눠 읽는다. 옛 ops는 404 대신 409를 그대로 전한다. §2.5의 표와 코드가 맞다 |
| 목록 필터가 실리면서 바뀌는 화면 | 콘솔은 지급일과 100건만 보내고, payment의 두 목록이 그 칸을 그대로 받는다. `limit`은 ops가 1~100만 통과시킨다 |
| 0065 | 새 빈 표라 이미 있는 표를 잠그지 않는다. 옛 ops는 표를 모르므로 이미지만 되돌려도 된다 |
| 원장의 크기 | 묶음마다 한 행이고 하루에 많아야 넷이라 인덱스 없이 훑어도 된다. 지우지 않는 것은 정본이 정했다 |
| 개인정보·내부 정보 | 원장과 로그에는 실패 이름만 남고 오류 원문이 없다. 지표 이름표는 `state`뿐이다. 건·경보에는 내부 묶음 번호와 일괄 지급 ID만 간다. 다만 그 ID는 operator가 손으로 적는 글이라 형식을 가리지 않는다(실제 형식은 계약 때 확인, §2.10) |
| 경보 | 식·기준·`for`·런북이 §2.6과 같고, 두 상태가 따로 울린다 |

**시험이 잡지 못하는 자리**: 건 본문의 할 일(IR-05 ①), 끝 쓰기의 `PARTIAL_FAILED`(IR-01), 대기 승인 목록 읽기 실패(IR-03), 실행과 다시 계산의 겹침(IR-06·IR-07), 되풀이된 경보의 구별(IR-02), 실행 계획(EXPLAIN), 실제 발송기가 2분 안에 다 보내는지(§8 ①).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-ir02-impl-plan | claude-opus-5-5 | 2026-12-14T10:12+09:00 | 2026-12-14T10:33+09:00 |
| test | claude-ir02-impl-test | claude-opus-5-5 | 2026-12-14T10:38+09:00 | 2026-12-14T11:36+09:00 |
| plan | claude-ir02-impl-plan-r3 | claude-opus-5-5 | 2026-12-14T11:44+09:00 | 2026-12-14T12:24+09:00 |
| test | claude-ir02-impl-test | claude-opus-5-5 | 2026-12-14T12:27+09:00 | 2026-12-14T14:09+09:00 |
| plan | claude-ir02-impl-plan-r3 | claude-opus-5-5 | 2026-12-14T14:16+09:00 | 2026-12-14T14:19+09:00 |
| test | claude-ir02-impl-test | claude-opus-5-5 | 2026-12-14T14:22+09:00 | 2026-12-14T14:49+09:00 |
| review | claude-ir02-impl-test-review | claude-opus-5-5 | 2026-12-14T14:53+09:00 | 2026-12-14T15:03+09:00 |
| plan | claude-ir02-impl-plan-r3 | claude-opus-5-5 | 2026-12-14T15:12+09:00 | 2026-12-14T15:17+09:00 |
| test | claude-ir02-impl-test | claude-opus-5-5 | 2026-12-14T15:22+09:00 | 2026-12-14T16:40+09:00 |
| plan | claude-ir02-impl-plan-r3 | claude-opus-5-5 | 2026-12-14T16:44+09:00 | 2026-12-14T16:47+09:00 |
| test | claude-ir02-impl-test | claude-opus-5-5 | 2026-12-14T16:49+09:00 | 2026-12-14T16:49+09:00 |
| review | claude-ir02-impl-test-review | claude-opus-5-5 | 2026-12-14T16:50+09:00 | 2026-12-14T16:55+09:00 |
| plan | claude-ir02-impl-plan-r3 | claude-opus-5-5 | 2026-12-14T16:56+09:00 | 2026-12-14T17:01+09:00 |
| test | claude-ir02-impl-test | claude-opus-5-5 | 2026-12-14T17:04+09:00 | 2026-12-14T17:56+09:00 |
| review | claude-ir02-impl-test-review | claude-opus-5-5 | 2026-12-14T18:02+09:00 | 2026-12-14T18:11+09:00 |
| impl | claude-ir02-impl-impl | claude-opus-5-5 | 2026-12-14T18:13+09:00 | 2026-12-14T19:19+09:00 |
| review | claude-ir02-impl-impl-review | claude-opus-5-5 | 2026-12-14T19:22+09:00 | 2026-12-14T19:36+09:00 |
