# F-06-3-ir02-impl 계획 — 15시 만료의 응답을 잃어도 지연 알림·경보가 빠지지 않게 한다

- **무엇**: 지급 묶음이 기한까지 승인되지 않으면 ops-svc가 payment-svc에 만료를 요청한다. payment가 만료를 저장한 뒤 응답이 사라지면 다음 바퀴가 그 묶음을 다시 보지 않아, 판매자 알림과 운영 경보가 영영 나가지 않는다(IR-02). [ADR-0452](../../adr/0452-payout-expiry-unknown-response.md)의 설계를 실제 코드와 맞춰 고친 뒤(같은 ADR '고침') 구현할 수 있게 정한다. 이 문서는 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **등급·차례**: A등급(`Batch-Grade: A`, 돈). 계획 → 시험 → 시험 리뷰(새 세션) → 시험 고정 → 구현 → 게이트 → 구현 리뷰(새 세션, `Review-Of: impl`) → 지적 반영 → 기록. 역할마다 다른 에이전트가 맡는다(`docs/architecture.md` §8.6, ADR-0372·0381).
- **작업 자리**: 가지 `feature/F-06-3-ir02-impl`, 폴더 `D:/ticketpass/.claude/worktrees/ir02-1214`, 기준 `origin/develop` `f30ca04da` 위에 설계 커밋 넷을 다시 쌓은 것.
- **정본(값은 옮기지 않고 자리만)**: `docs/features/settlement.md` §5.1 '15시 만료의 구현'·'만료 응답 유실', §11 경보 표, §13 J-T44, §15. `docs/data.md` `payout_expiry_attempt`·'지급 만료 시도 원장'·§5·§5.1. `docs/api/guidelines.md` §8.1 'payment-svc 지급 묶음 만료'. `docs/security/asvs/settlement.md` v5.0.0-2.3.3·2.3.4·16.5.3. `docs/devops.md` §7.
- **말 풀이**: **바퀴(tick)**는 만료 작업이 정해진 간격으로 한 번 도는 일이다. **원장**은 묶음마다 만료 시도와 결과를 한 행으로 남기는 새 표다. **갈래 P**는 승인 행이 없는 묶음(`PREPARED` 목록에서 찾음), **갈래 A**는 승인 행이 `PENDING_APPROVAL`인 묶음이다. **CAS**는 '아직 이 상태일 때만 바꾼다'는 조건부 갱신이다.
- **하지 않을 것**: payment-svc 제품 코드·표·계약 변경, 실제 알림·경보 발송기 연결, 승인 표 합치기 2단계(S2b-2), 은행 공휴일 달력, 화면·공개 API 변경, 배포 전에 이미 빠진 알림의 자동 복구.

## 1. 설계를 코드와 맞춰 본 결과

### 1.1 설계에서 바꾼 것

자세한 까닭은 ADR-0452 '고침'에 있다.

| 번호 | 처음 설계 | 코드에서 본 것 | 정한 것 |
| --- | --- | --- | --- |
| D-01 | payment에 `attemptId`와 새 표 `payout_expiry_result` | `Settlements.expireBatch`는 이미 `EXPIRED`인 묶음에 저장된 날짜·판매자 목록을 그대로 준다. 달라지는 것은 `firstExpiry`뿐이다 | payment는 바꾸지 않는다. '답을 모르는 시도가 앞에 있었다'는 원장의 기억으로 알림 책임을 가린다 |
| D-02 | 조회 경로 `GET …/expiry` | 다시 부르기가 이미 읽기와 같고 같은 DB에 기댄다 | 두지 않는다 |
| D-03 | 원장 칸에 결제사·지급일이 없음 | 목록에서 사라진 묶음은 경보에 넣을 `pg`·`payoutDate`와 기한 계산의 원천이 없다 | 칸을 더한다 |
| D-04 | 갈래 A는 문제없음 | 승인 저장 뒤 알림 전에 죽거나 발송이 던지면 알림이 사라진다(`catch`가 삼킨다) | 두 갈래가 같은 원장과 같은 보내기를 쓴다 |
| D-05 | `notified_at` CAS로 정확히 한 번 | 먼저 적으면 빠지고 나중에 적으면 겹친다 | 적어도 한 번 + 중복 열쇠. 보낸 뒤 적는다 |
| D-06 | 409·PENDING 등은 `FAILED` | 어댑터는 4xx를 모두 `ProblemError`로, 5xx·연결 실패도 던짐으로 준다 | 409 `payout-batch-not-expellable`과 반려된 묶음의 404만 `REFUSED`, 나머지는 모름 |
| D-07 | (없음) | 반려는 payment가 묶음 행을 지운 뒤 승인을 `REJECTED`로 저장한다(`releasePayoutBatch`). 답을 모르는 동안 반려하면 그 뒤 404가 끝없이 이어진다 | 404면 그 묶음의 승인이 `REJECTED`인지 보고, 맞으면 `REFUSED`로 닫는다 |

### 1.2 같이 드러난 사실

- `main.ts`가 꽂는 알림·경보 포트는 로그 줄만 남긴다. 이 묶음이 끝나도 판매자에게 메일·문자가 가지는 않는다. '보냄'은 포트가 던지지 않고 끝났다는 뜻이다.
- 정본 §11의 `settlement_batch_unapproved{pg}` 지표와 경보 규칙은 코드와 `deploy/`에 없다(로그 줄만 있다). 이 묶음에서 만들지 않고 '남는 위험'에 적는다.
- 작업 전체를 감싸는 `withTickLease`는 트랜잭션 하나에 묶인 advisory 잠금이다. 바퀴가 길어 그 연결이 끊기면 다른 파드가 함께 돌 수 있다. 그래서 원장과 보내기는 잠금 없이도 맞아야 한다.
- 공용 HTTP 클라이언트(`packages/platform/src/http-client.ts`)는 저절로 다시 보내지 않는다. 다시 부르는 것은 다음 바퀴뿐이다.
- 기한이 지난 승인은 `approve`가 409로 막고, 이미 만료된 묶음의 `reject`는 payment가 409로 막는다. payment에서 아직 만료되지 않은 묶음만 반려할 수 있고, 그때는 D-07이 닫는다.

## 2. 구현 명세

### 2.1 손댈 파일

| 파일 | 바꿀 것 |
| --- | --- |
| `services/ops-svc/migrations/0065_payout_expiry_attempt.sql`(새) | §2.2. 번호 0065는 모든 로컬·원격 가지에서 비어 있다(2026-12-14 확인). 합치기 직전에 다시 본다 |
| `services/ops-svc/src/modules/payouts/domain/payout-expiry.ts`(새) | 순수 함수: 답 판정(`expiryAnswerOf`), 던짐 판정(`expiryFailureOf`), 알림 책임(`ownsNotice`) |
| `services/ops-svc/src/modules/payouts/domain/ports.ts` | `PayoutExpiryAttempt`·`PayoutExpiryLedger`를 더하고 `PayoutApprovalStore`에 `readonly expiry: PayoutExpiryLedger`와 `wasReleased(batchId): Promise<boolean>`(그 묶음의 `REJECTED` 승인이 있는가). `expireBatch` 서명은 그대로 |
| `services/ops-svc/src/modules/payouts/application/payout-expiry.ts`(새) | 만료 한 바퀴(§2.4). `PayoutApprovals.expireDue`는 여기에 넘기기만 하고 서명·반환 모양은 그대로 |
| `services/ops-svc/src/modules/payouts/application/payout-approvals.ts` | `expireDue` 본문과 `#notifyPayoutPostponed`를 위 파일로 옮긴다 |
| `services/ops-svc/src/modules/payouts/adapters/db/schema.ts`·`adapters/db/drizzle-expiry-ledger.ts`(새)·`adapters/db/drizzle-store.ts` | 표 선언, 원장 구현, `expiry` 칸 |
| `services/ops-svc/src/modules/payouts/adapters/memory-expiry-ledger.ts`(새)·`adapters/memory-store.ts` | 메모리 원장(같은 계약), `expiry` 칸 |
| `services/ops-svc/src/modules/payouts/adapters/prom-payout-expiry-signals.ts`(새)·`index.ts`·`services/ops-svc/src/main.ts` | 지표 둘과 등록. 본보기는 `modules/compliance/adapters/prom-data-request-signals.ts` |
| `deploy/platform/observability/alerts/payout-expiry.yaml`(새) | §2.6 |
| `docs/runbooks/RB-19.md` | §2.6. 새 번호를 만들지 않는다(런북 수를 세는 시험이 있다) |

원장을 저장소의 칸으로 두는 까닭: 조립이 원장을 빠뜨릴 수 없고, 이미 있는 시험의 생성자 호출이 그대로 통과한다.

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
2  남은 시도: listOpen 가운데 handled에 없는 것마다 (handled에 넣는다)
     REQUESTED이고 기한이 지났으면: 부르기(행의 approvalId) → 확인이면 expired += 1, 보내기 / 아니면 failed += 1
     CONFIRMED면: payment를 부르지 않고 보내기만
3  갈래 P: listBatches(PREPARED) 가운데 handled에 없고 기한이 지난 것마다
     부르기 → 확인이면 expired += 1, 보내기 / 아니면 failed += 1

부르기(묶음):
  a  row = open(...)                          실패하면 payment를 부르지 않고 '모름'
  b  payments.expireBatch(...)                approvalId는 있으면 그 값, 없으면 지금처럼 system:{batchId}
  c  던짐: 409 payout-batch-not-expellable → refuse
           404이고 store.wasReleased(묶음) → refuse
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
- 모양이 맞는 답: `status`가 `EXPIRED`, `postponedPayoutDate`가 날짜 꼴, `promoterIds`가 없거나 글자 배열. `promoterIds`가 없으면 빈 목록이다(S1c IR-01의 지금 동작). `firstExpiry`가 없으면 처음으로 본다.
- 알림·경보의 모양(받는 사람, 날짜, `dedupeKey`, 승인 행이 없을 때 알림의 `approvalId`는 묶음 ID이고 경보는 비움)은 지금과 같다. 날짜와 목록은 원장에 적힌 처음 답을 쓴다.
- 알림 포트나 경보 포트가 꽂히지 않았으면 보낸 것으로 적지 않는다.
- 발송 실패는 `failed`로 세지 않는다(지금과 같다). 지표와 경보가 드러낸다.
- 실패 이름: `ProblemError`의 상태 5xx는 `UNAVAILABLE`, 4xx는 `REJECTED`, 그 밖의 던짐(시간 초과, 연결 끊김, 본문 해석 실패)은 `NO_RESPONSE`. 오류 원문은 DB와 로그에 넣지 않는다.

### 2.5 내부 계약과 네 조합

payment `POST /internal/v1/settlements/payout-batches/{batchId}/expiry`의 요청(`approvalId`·`postponedPayoutDate`)과 응답 다섯 칸은 바뀌지 않는다.

| payment | ops | 응답을 잃었을 때 |
| --- | --- | --- |
| 지금 배포본 | 옛 ops | 지금의 빈 곳 그대로 |
| 지금 배포본 | 새 ops | 닫힌다 |
| 다음 배포본 | 옛 ops | 지금의 빈 곳 그대로. payment를 바꾸지 않으므로 새로 깨지는 것은 없다 |
| 다음 배포본 | 새 ops | 닫힌다 |

옛 ops 파드와 새 ops 파드가 섞인 동안: 옛 파드가 만료하고 알린 묶음을 새 파드가 처음 부르면 `firstExpiry: false`라 알리지 않는다. 새 파드의 요청이 payment에 닿지 못한 뒤 옛 파드가 만료했다면 새 파드가 같은 중복 열쇠로 한 번 더 알린다.

### 2.6 지표·경보·런북

- 지표: settlement §11의 게이지 둘. 이름표는 `state`(`unconfirmed`·`undelivered`)뿐이고 묶음·판매자 ID는 싣지 않는다. 열린 행이 없으면 둘 다 0이다. 긁을 때 DB를 한 번 읽고, 읽지 못하면 직전 값을 둔 채 경고 로그를 남긴다.
- 경보 `payout_expiry_attempt_stuck`: `max by (state) (ops_payout_expiry_open_oldest_seconds)`가 §11의 기준을 넘으면 `for: 1m`, `severity: sev3`, `kind: cause`, 런북 RB-19, 대시보드 `/d/peaket-svc-ops-svc`, 평가 간격 30초.
- 런북 RB-19에 '지급 연기 확인·알림 밀림' 단계를 더한다: ① 경보의 `state`를 본다 ② 열린 행을 읽는 SQL(묶음·상태·시도 수·실패 이름·시각) ③ `unconfirmed`면 payment-svc 상태와 묶음 상세의 `status`를 본다(404가 이어지면 배포·주소·토큰을 먼저 의심한다. 반려로 풀린 묶음은 저절로 닫힌다) ④ `undelivered`면 로그에서 `dedupeKey`로 이미 나간 판매자를 확인한다 ⑤ 행을 손으로 고쳐 닫지 않는다. 고칠 일이 생기면 두 사람이 확인하고 인시던트 기록에 남긴다.
- 대시보드: 새 패널을 만들지 않는다(서비스 대시보드는 생성기가 모두 같은 모양으로 만든다).
- 감사: ops 감사 체인에 새 기록 종류를 더하지 않는다. 만료 자체의 감사는 payment `payout_batch_audit`(모든 묶음)과 ops `PAYOUT_APPROVAL_EXPIRED`(승인 행이 있는 묶음)가 지금처럼 남긴다. 감사 체크포인트는 원장을 읽지 않는다.

### 2.7 잠금 차례

ops: 바퀴 전체의 advisory 잠금 → 문장마다 원장 한 행. 갈래 A의 승인 저장 트랜잭션은 원장 행을 만지지 않으므로 서로 기다리는 고리가 없다. payment: 지금 차례 그대로(묶음 → 지급 건 확인 → 정산서 → 감사 → Outbox). 두 서비스의 DB 잠금은 이어지지 않는다.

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

## 4. 시험

새 시험 이름은 모두 `F-06-3 IR-02 J-T44 <동그라미 번호> …`로 시작한다. 이미 있는 시험 파일은 고치지 않는다. 지금 있는 만료 시험이 고치지 않고도 모두 통과하는 것이 조건이다(§4.6).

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

### 4.2 단위(그 밖)

| 번호 | 파일 | 볼 것 |
| --- | --- | --- |
| U-18 | `services/ops-svc/test/payout-expiry-lost-http.test.ts` | ② 실제 `HttpPayoutPaymentClient`와 로컬 HTTP 서버. 서버가 상태를 바꾼 뒤 ⓐ 소켓을 끊는다 ⓑ 본문을 반만 보낸다. 다음 바퀴가 U-01처럼 닫는다. 요청 본문의 칸이 지금과 같은 둘뿐인지도 본다 |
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

### 4.4 두 서비스를 함께 `services/ops-svc/test-int/payout-expiry-lost-response.int.test.ts`

가짜 payment는 우리가 믿는 모양일 뿐이다. 실제 payment 정산 모듈(`payment-svc/src`와 실제 PostgreSQL)을 HTTP로 띄우고, 그 앞에 응답만 끊는 작은 대리 서버를 둔다.

| 번호 | 볼 것 |
| --- | --- |
| E-01 | ⑥ 대리 서버가 payment의 200을 받은 뒤 소켓을 끊는다. 첫 바퀴 알림 0, payment 묶음은 `EXPIRED`. 둘째 바퀴 판매자마다 알림 1·경보 1. 정산서 지급일은 한 번 미뤄지고 `payout_batch_audit` `EXPIRED` 1행, `PAYOUT_HELD`는 정산서 수만큼 |
| E-02 | ⑥ 첫 요청을 payment 커밋 앞에서 붙잡아 둔 채 ops가 시간 초과로 포기하고, 둘째 바퀴가 다시 부른 뒤 첫 요청을 풀어 준다. 만료·감사는 한 번, 알림도 한 번 |

이 파일 때문에 ops-svc 통합 시험이 payment-svc 원본을 하나 더 읽는다. CLAUDE.md는 이미 그 관계를 적고 있어 고치지 않는다.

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

### 4.6 이미 있는 시험

고치지 않고 통과해야 하는 파일: `services/ops-svc/test/`의 `payout-expiry-notify`·`payout-expiry-false-success`·`payout-expiry-port`·`approval-expiry-payout`·`approval-tick`·`payout-approval-contract`, `services/ops-svc/test-int/`의 `payout-approval-expiry`·`payout-approval-shared`, `services/payment-svc`의 만료 시험 전부. 하나라도 고쳐야 통과한다면 구현을 멈추고 이 계획을 먼저 고친다.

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
node --test deploy/platform/observability/test/payout-expiry.test.mjs
python tools/doc-check/check_all.py && node tools/ci/roles-check.mjs
```

이 컴퓨터는 Docker가 꺼져 있다(2026-12-14). §4.3·§4.4·U-22의 promtool 부분은 실행 전에는 '미실행'으로 적고 통과했다고 적지 않는다. A등급이므로 이 시험들이 CI에서 초록이 되기 전에는 끝난 것으로 기록하지 않는다.

## 6. 배포 차례와 되돌리기

1. 영업일 15시 앞뒤 한 시간 [가정]과 온세일 동결 창을 피한다.
2. ops 마이그레이션 0065가 PreSync 잡으로 먼저 끝난다. 새 표만 더하므로 옛 ops는 모르고 지나간다(`docs/devops.md` §7.1 2·§7.2). 실패하면 롤아웃이 시작되지 않는다.
3. ops-svc를 배포한다. payment-svc는 배포할 것이 없다. 경보 규칙은 지표가 생긴 뒤에 켜져도 된다.
4. **한 번 대조**: 배포 전 30일 [가정] 동안 `EXPIRED`가 된 묶음(payment `payout_batch`)의 판매자와 로그의 `dedupeKey`를 사람이 견줘, 빠진 알림이 있으면 CS가 알린다. 운영 배포가 없는 지금은 데모에서 할 일이 없다.
5. 다음 영업일 15시 10분에 열린 행이 0인지 본다(settlement §15).

**되돌리기**: ops 이미지만 되돌린다. 표는 남기고 되돌리기 마이그레이션은 쓰지 않는다. 되돌린 동안에는 열린 행을 아무도 다시 묻지 않아 옛 빈 곳이 돌아오므로, 되돌리기 전에 열린 행의 수를 적어 둔다. 다시 올리면 남은 행을 이어 처리한다.

## 7. 남는 위험

| 위험 | 크기 | 지금의 대응 |
| --- | --- | --- |
| 알림·경보 포트가 로그 대역이다 | 크다. 이 묶음만으로 판매자가 연락을 받지는 않는다 | 실제 발송기를 잇는 후속 묶음. 중복 열쇠로 한 번만 보내는 일은 그 발송기의 완료 조건이다 |
| `settlement_batch_unapproved{pg}` 지표·경보 규칙이 없다 | 중간. commander 경보도 로그 줄뿐이다 | 후속 묶음으로 넘긴다(기록 담당이 BUILD_ORDER F-06-3 비고에 적는다) |
| 보낸 직후 죽으면 같은 알림이 한 번 더 간다 | 작다 | 중복 열쇠 |
| ops가 여러 날 멈춘 뒤 다시 부르면 미룬 지급일이 이미 지난 날일 수 있다 | 작다. 지금 코드도 같다 | 이 묶음에서 바꾸지 않는다. 경보가 먼저 울린다 |
| 은행 공휴일을 모르는 [가정] 달력 | 지금과 같다 | S1b 소유자 결정 그대로 |

## 8. 열린 질문

소유자 결정이 필요한 것은 없다. 두 가지만 구현 뒤 리뷰가 다시 본다: ① 잡은 시간 안에 실제 발송기가 많은 판매자에게 다 보낼 수 있는가(발송기를 이을 때) ② 경보의 기준 시간이 만료 작업 간격과 맞는가.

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

'원장을 메모리로 조립한다'는 I-01·I-06이 잡는 자리라 아직 보지 못했다.

**회귀**: 새 파일을 넣기 전 ops-svc 2,177개·payment-svc 3,752개가 모두 통과했다. 넣은 뒤 ops-svc 전체에서 실패는 새 시험 90개뿐이다(다른 검사와 겹쳐 준비 시간 10초를 넘긴 두 파일 42개는 따로 돌려 통과). 뿌리 린트와 문서 점검은 통과했다.

**미실행(Docker 꺼짐)**: I-01~I-06(28개), E-01·E-02, U-22의 promtool 셋. 통합 시험은 타입 검사만 했다. E-01·E-02는 같은 글을 메모리 저장소로 바꾼 임시 사본으로 실제 payment HTTP 모듈·대리 서버·10초 초과까지 돌려 통과를 봤고, 재시도 알림을 빼면 E-01이, 어댑터를 고치지 않으면 둘 다 실패했다. 실제 PostgreSQL에서는 실행한 적이 없다.

**시험이 정한 이름**(계획에 없어 시험이 먼저 정했다. 자리는 `services/ops-svc/test/payout-expiry-unknown-support.ts` `PlannedLedger`·`PlannedAttempt`): 시각 칸은 `…AtMs`(`notifyClaimedUntilMs` 포함) 숫자, 없는 값은 `null`, `backlog()`는 `{ unconfirmed, undelivered }`마다 `{ count, oldestAtMs }`, 지표 클래스는 `payouts/index.ts`의 `PromPayoutExpirySignals(source, { now, onError })`와 `register(registry)`.

**계획에 없던 것**(계획 담당이 정한다)

1. **구현 파일이 하나 빠졌다**: `HttpPayoutPaymentClient.listBatches`(`payment-http.ts` 40~41줄)가 필터를 `query`가 아니라 `params`(경로 값)로 넘겨 URL에 실리지 않는다. 실제 payment는 모든 상태의 최근 100묶음을 주므로, 지난 묶음이 바퀴마다 다시 만료 요청을 받고 J-T44 ① '세 번째 바퀴는 아무것도 하지 않는다'가 깨진다. 새 원장에서는 이미 알린 옛 묶음이 응답을 한 번만 잃어도 다시 알림 대상이 되고, 끝난 묶음마다 행이 생긴다. §2.1에 이 파일을 더해야 하고 U-18·E-01·E-02가 잡는다. 같은 잘못이 `listStatements`(116~117줄)에도 있다.
2. **D-07의 증거에 틈이 있다**: payment `releasePayoutBatch`(`drizzle-settlement-store.ts` 969~981줄)는 상태를 잠그지 않고 읽은 뒤 ID만으로 지운다. 만료와 반려가 겹치면 `EXPIRED`가 된 묶음이 감사와 함께 지워지고(`ON DELETE CASCADE`), ops는 404와 `REJECTED`를 보고 거절로 닫아 알림이 빠진다. 좁은 경합이고 payment를 고쳐야 닫히므로 이 묶음의 시험에는 넣지 않았다.
3. 단계 2의 `listOpen`이 실패했을 때 단계 3을 계속하는지 적혀 있지 않다. 시험하지 않았다.

계획 담당이 코드로 확인한 실패: `payout-approvals.ts` `expireDue`의 PREPARED 갈래는 `expireBatch`가 던지면 `failed += 1; continue`이고, 다음 바퀴의 `listBatches({ status: ['PREPARED'] })`에는 `EXPIRED`가 된 묶음이 없다. U-01의 둘째 바퀴가 `{ expired: 0, failed: 0 }`·알림 0으로 실패해야 한다. 갈래 A의 발송 실패(U-08)와 저장 뒤 멈춤(U-13)도 지금은 다시 보내지 않는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-ir02-impl-plan | claude-opus-5-5 | 2026-12-14T10:12+09:00 | 2026-12-14T10:33+09:00 |
| test | claude-ir02-impl-test | claude-opus-5-5 | 2026-12-14T10:38+09:00 | 2026-12-14T11:36+09:00 |
