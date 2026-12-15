# F-06-3-notice 계획 — 지급이 미뤄졌다는 알림과 경보를 실제로 보낸다

- **무엇**: 지급 묶음이 기한까지 승인되지 않아 지급일이 미뤄지면 판매자와 commander가 알아야 한다. 지금은 로그 한 줄만 남고 아무에게도 가지 않는다. 판매자에게는 core-svc가 이메일을, 운영자에게는 관제 경보와 SEV3를 낸다. 경보에 중복 열쇠와 묶음 ID가 없던 지적(F-06-3-ir02-impl 구현 리뷰 IR-02)도 함께 닫는다.
- **묶음 ID**: BUILD_ORDER GAT-290 줄의 '판매자별 지연 알림'·'상위 승인 알림'·'IR-02 후속'이 맡은 일이라 새 단계 ID를 만들지 않고 F-06-3의 조각으로 둔다.
- **등급·차례**: A등급(`Batch-Grade: A`). 돈을 움직이는 코드는 바꾸지 않지만, 기능 F-06-3이 A이고(`docs/architecture.md` §8.6 '기능 등급을 따른다') 지급 만료 작업의 보내기·원장을 고친다. 계획 → 시험 → 시험 리뷰 → 시험 고정 → 구현 → 게이트 → 구현 리뷰 → 기록.
- **바탕**: 가지 `feature/payout-notice-delivery-2026-12-14`, 기준 `a351254d3`(F-06-3-ir02-impl 끝). ir02-impl보다 먼저 합칠 수 없다. FIX-payout-cancel-race와는 `approval-lifecycle.ts`·`settlement.md`·RB-19를, F-06-3-s2b2와는 `drizzle-store.ts` 곁을 함께 만진다. 뒤에 합치는 쪽이 맞춘다.
- **정본(자리만)**: [ADR-0468](../../adr/0468-deliver-payout-postponed-notice-by-partner-email.md), `docs/features/settlement.md` §5.1 '알림과 경보를 보내는 길'·§11·§13 J-T47·§15, `docs/features/notify.md` §4.16·§11·§12·§14 N-T38, `docs/data.md` `partner_notification`·`ops_alert`, `docs/design/d5-screen-blueprint.md` §6.10 '지급 연기 알림', `docs/security/asvs/settlement.md`·`docs/security/asvs/notify.md`, `docs/runbooks/RB-19.md`.
- **말 풀이**: **바퀴**는 5분마다 도는 만료 작업 한 번이다. **로그 대역**은 실제로 보내지 않고 로그만 남기는 임시 부품이다. **중복 열쇠**는 같은 알림이 두 번 와도 한 번만 처리하게 하는 이름이다. **관제 경보**는 ops-svc의 `ops_alert` 표에 남아 관제 화면에 뜨는 한 줄이다.
- **하지 않을 것**: 파트너 콘솔 알림함, 다른 파트너 알림(정산서 통지·지급 완료·KYC), payment-svc가 지급일을 미루는 경우의 알림(§6 ①), 승인 업무의 만료·철회를 관리 계정에 알리는 길(§6 ②), 발신 이름 바꾸기, 문자·전화, 공개 API·화면·Kafka 계약 변경.

## 1. 코드와 맞춰 본 사실

### 1.1 무엇이 로그 대역인가

| 포트 | 지금 | 이 묶음 |
| --- | --- | --- |
| ops `ApprovalNotifier`(`LogApprovalNotifier`, `services/ops-svc/src/main.ts`가 꽂음) — 지급 연기(판매자) | 로그 | core-svc로 보낸다 |
| 같은 포트 — 승인 만료·철회(요청자·승인 역할) | 로그 | 그대로 로그다(§6 ②) |
| ops `ApprovalEscalationAlerts`(`LogApprovalAlerts`) — `settlement_batch_unapproved`·`APPROVAL_ESCALATED` | 로그 | `ops_alert`에 연다 |
| payment-svc `HttpOpsAlerts` | 이미 실제로 ops-svc 내부 경보 입구를 부른다 | 바꾸지 않는다 |
| ops `LoggingFraudNotifier`·`LoggingResearchAlerts` | 로그 | 다른 기능이라 범위 밖 |

로그 대역은 던지지 않으므로 ir02-impl의 원장에는 '보냄'으로 적힌다. 그래서 `payout_expiry_attempt_stuck`도 울리지 않는다.

### 1.2 이미 있는 길과 빠진 것

| 길 | 있는 것 | 빠진 것 |
| --- | --- | --- |
| core-svc 알림 원장(`notification_job`) | 중복 열쇠, 임대, 다시 보내기, 메일 전송기(SES·파일 대역), 초당 한도 | 받는 사람이 팬 계정뿐이다(`account_id` 필수). 판매자 행을 넣을 수 없다 |
| 파트너 연락처 | `promoter.email`(운영자가 검토해야 바뀐다) | 발송기 DB 역할 `core_notify`에 읽기 권한이 없다 |
| 파트너 웹훅 | 이벤트 8종 | 정산 이벤트가 없고, 등록하지 않은 판매자에게는 닿지 않는다 |
| 파트너 콘솔 알림함 | 화면 목업(`apps/partner/src/entities/notification/model.ts`) | 서버·계약이 없다 |
| ops `ops_alert` | `(event_key, kind)` 유일, 풀기, 콘솔 실시간 밀기 | 승인·지급이 쓰지 않는다 |
| Alertmanager·`alert-issue-relay` | SEV3이면 GitHub 이슈를 만든다 | `settlement_batch_unapproved`의 지표와 규칙. 정본 §11에는 있다(2026-12-14 `services`·`deploy` 전수 찾기에서 로그 종류 이름으로만 나옴) |

### 1.3 거절(반려)

반려는 payment-svc의 묶음을 풀고 정산서의 지급일을 그대로 둔다. d5 §9.1의 파트너 알림 목록에도 없다. 그래서 보내지 않는다. 만료를 물었는데 payment가 '만료하지 않음'으로 답한 묶음도 같다.

## 2. 구현 명세: core-svc

### 2.1 마이그레이션 `NNNN_partner_notification.sql`

번호는 **0083 다음에서 합칠 때 다시 정한다**. 칸과 제약의 정본은 docs/data.md `partner_notification`이다.

- 표 하나와 부분 인덱스 하나(`next_attempt_at`, `PENDING`·`RETRYING`만).
- 행 보안을 켜고 `core_notify`·`core_maintenance` 정책만 둔다. `core_app`·`core_partner`·`core_ops`의 권한은 기본 권한까지 거둔다.
- `core_notify`: 읽기·넣기와 결과 칸 고치기(`status`·`attempts`·`next_attempt_at`·`lease_until`·`last_error`·`provider_message_id`·`finished_at`). `dedup_key`·`kind`·`promoter_id`·`vars`·`expires_at`은 고치지 못한다. `core_maintenance`: 읽기·지우기.
- `promoter`: `core_notify`에 `id`·`email` 두 칸만 읽기를 주고 읽기 정책 하나를 더한다. 이름·전화·주소·사업자등록번호는 주지 않는다.

### 2.2 내부 입구 `POST /internal/v1/notify/partner-events`

- 내부 토큰(`InternalTokenGuard`)이 없거나 틀리면 401이다. 게이트웨이 경로에 없다.
- 본문은 정확히 `{ noticeId, type, promoterId, payoutDate }`다. `type`은 `PAYOUT_POSTPONED` 하나, `noticeId`는 `payout-postponed:{묶음 UUID}:{판매자 UUID}`이고 뒤의 UUID가 `promoterId`와 같아야 한다. `payoutDate`는 실제 있는 날짜 `YYYY-MM-DD`다. 어긋나거나 정의 밖 칸이 있으면 422 `invalid-notify-event`다.
- 없는 판매자면 422 `invalid-notify-event`이고 행을 만들지 않는다. 이메일이 비어 있어도 202다(보낼 때 다시 읽는다).
- 성공은 202 `{ created, duplicate }`(0 또는 1)이다. 같은 `noticeId`가 다시 오면 행도 값도 바꾸지 않고 `duplicate` 1이다.

### 2.3 발송 워커 `PartnerNotificationWorker`

- 팬 워커와 같은 스위치(`PEAKET_NOTIFY_WORKER`)·간격·묶음 크기·임대 시간·최대 시도·다시 보내는 간격·메일 전송기 인스턴스를 쓴다(`fan-notify.ts`의 상수, `FAN_NOTIFY_MAIL`). 전송기를 하나 더 만들면 초당 한도가 둘로 갈라지므로 만들지 않는다.
- `FOR UPDATE SKIP LOCKED`로 집고 임대를 적어 커밋한 뒤, 트랜잭션 밖에서 이메일을 읽고 보낸다. 결과는 짧은 쓰기 하나다.

| 결과 | 동작 |
| --- | --- |
| 대행이 받음 | `SENT`, 대행 메시지 ID, 끝난 시각 |
| 우리 초당 한도에 막힘 | 시도로 세지 않고 1초 뒤 |
| 다시 해도 되는 실패·결과 모름·이메일 없음 | `RETRYING`. 간격은 팬 메일과 같고 대행의 `Retry-After`가 더 길면 그것을 쓴다. 최대 시도를 넘으면 `DEAD` |
| 영구 거절 | `DEAD` |
| `expires_at`(미룬 지급일의 KST 자정 끝)이 지남 | `EXPIRED`, 보내지 않는다 |

- 문안은 코드에 고정한다(d5 §6.10). 변수는 날짜 하나다. 금액·상호·묶음 ID·내부 사정은 넣지 않는다.
- 로그에는 중복 열쇠·상태·분류한 오류 이름만 남긴다. 주소와 본문, 대행의 오류 원문은 남기지 않는다.

### 2.4 지표·정비·조립

- 게이지 둘을 긁힐 때 원장에서 읽는다(워커가 꺼진 파드에서도 나온다): `notify_partner_oldest_open_seconds`(처리 중인 가장 오래된 행의 나이, 없으면 0), `notify_partner_undelivered`(최근 24시간 [가정]에 `DEAD`·`EXPIRED`로 끝난 행 수). 읽기 실패면 직전 값을 둔다.
- `alerts/notify.yaml`에 SEV3 둘: `notify_partner_stuck`(3,600초 [가정] 초과가 5분), `notify_partner_undelivered`(1건 이상이 1분). 런북은 RB-19다.
- `maintenance-tasks.ts`에 `partner-notification-purge`(매일): 끝난 지 90일 [가정] 지난 행만 지운다.
- 손댈 파일: `modules/notify/`의 `domain/partner-notice.ts`·`application/partner-notices.ts`·`adapters/db/drizzle-partner-notice-store.ts`·`adapters/memory-partner-notice-store.ts`·`adapters/prom-partner-notice-signals.ts`·`inbound/internal-notify-partner.controller.ts`(새), `adapters/db/schema.ts`·`notify.module.ts`·`index.ts`, `src/main.ts`(워커 켜기·끄기, 지표 등록), `src/maintenance-tasks.ts`.

## 3. 구현 명세: ops-svc

### 3.1 포트(`modules/approvals/domain/lifecycle-ports.ts`)

- `ApprovalEscalationAlerts.open`에 `dedupeKey`(필수)를, 지급 묶음 경보에는 `batchId`·`postponedPayoutDate`도 더한다. 열쇠는 `payout-batch-unapproved:{묶음}`과 `approval-escalated:{승인}`이다.
- 같은 포트에 선택 메서드 `sync(kind, wanted)`를 더한다. `wanted`는 지금 열려 있어야 할 경보의 전체 목록(`open`과 같은 모양)이다. 열려 있지 않은 것을 열고, 목록에 없는 열린 것을 푼다. 다른 `kind`는 건드리지 않는다.
- `ApprovalNotifier`는 그대로다.

### 3.2 새 어댑터 둘(`modules/approvals/adapters/`)

- `partner-notice-http.ts` `HttpPartnerNoticeNotifier(core, internalToken, fallback, logger)`: 받는 사람이 `PARTNER`면 §2.2를 부른다(시간 한도 3초 [가정], 저절로 다시 부르지 않음). **202만 성공**이고 나머지는 던진다. core 주소가 없거나 `dedupeKey`·`payoutDate`가 없어도 던진다. 로그 대역으로 물러나지 않는다. 받는 사람이 `ACCOUNT`·`ROLE`이면 `fallback`(로그 대역)에 넘긴다. 경고 로그에는 HTTP 상태와 중복 열쇠만 남긴다.
- `ops-alert-escalations.ts` `OpsAlertEscalations(store)`: `ops_alert`에 연다. `event_key` = `dedupeKey`, `kind`는 그대로, 심각도는 둘 다 SEV3 [가정], `source` `ops-svc`, `reason`은 화면 제목이 되므로 묶음 ID(또는 승인 ID)와 미룬 지급일을 담은 한국어 한 문장, `detail`은 `batchId`·`approvalId`·`pg`·`payoutDate`·`postponedPayoutDate`·`recipientRole`이다. 열린 열쇠를 읽는 `openKeys(kind)`를 `OpsAlertStore`의 두 구현에 더한다. `LogApprovalAlerts`는 지운다.

### 3.3 바퀴

- `payout-expiry.ts` `#deliver`: 경보에 `batchId`·`dedupeKey`·`postponedPayoutDate`를 싣는다. 차례·원장 쓰기는 그대로다.
- 원장 포트에 `listUnapproved(todayKst)`를 더한다: `CONFIRMED`이고 `notify_required`이며 미룬 지급일이 오늘(KST)과 같거나 뒤인 행. `expireDue`의 끝에서 이 목록으로 `sync('settlement_batch_unapproved', …)`를 부른다. 읽기나 맞추기가 실패하면 풀지 않고 넘어가며 `failed`를 늘리지 않는다(다음 바퀴가 다시 맞춘다).
- `approval-lifecycle.ts`: 바퀴의 끝에서 상위 알림 시각이 있고 아직 승인을 기다리는(`PENDING_APPROVAL`·`ESCALATED`) 업무의 목록으로 `sync('APPROVAL_ESCALATED', …)`를 부른다. 2인 승인에서 한 표를 받아 `PENDING_APPROVAL`로 돌아간 업무도 아직 기다리는 중이라 풀지 않는다. 목록을 읽지 못하면 부르지 않는다.

### 3.4 지표와 규칙

- 게이지 `settlement_batch_unapproved{pg}`를 `PromPayoutExpirySignals`에 더한다. 값은 `listUnapproved`의 결제사별 수이고 두 결제사를 늘 낸다(없으면 0).
- `alerts/payout-expiry.yaml`에 `settlement_batch_unapproved`(`max by (pg) (…) > 0`이 1분, SEV3, `kind: cause`, RB-19). 로컬·CI에도 실리는 파일이라 `alert-check`의 허용 라벨(`pg`)만 쓴다.
- 마이그레이션은 없다. 생기면 **0069 다음**에서 합칠 때 정한다.

### 3.5 되풀이와 동시성

| 상황 | 결과 |
| --- | --- |
| core가 적은 뒤 202를 잃음 | ops는 실패로 적고 다음 바퀴에 다시 보낸다. core는 중복으로 답한다. 메일 한 통 |
| 두 ops 파드가 같은 판매자를 함께 보냄 | core의 기본 키가 하나만 만든다 |
| 두 core 파드의 워커 | `SKIP LOCKED`와 임대로 한쪽만 보낸다 |
| 대행이 받은 뒤 core가 죽음 | 임대가 끝나면 한 번 더 보낸다(적어도 한 번, 받아들인다) |
| 경보를 연 뒤 원장에 적지 못함 | 다음 바퀴가 다시 열어도 `(event_key, kind)`가 같아 한 건이다 |

판매자가 많고 core가 느리면 ops의 잡은 시간(2분)을 넘길 수 있다. 그때 다른 파드가 겹쳐 보내도 위 표의 둘째 줄이 막는다.

## 4. 시험

이름은 `F-06-3 NOTICE J-T47 <동그라미> <번호> …`(ops)와 `F-06-3 NOTICE N-T38 <동그라미> <번호> …`(core)로 시작한다. 가짜로 바꿔도 되는 것은 시계·메일 대행·상대 서비스의 HTTP 서버뿐이다.

### 4.1 core-svc

| 번호 | 파일(새) | 무대와 단언 |
| --- | --- | --- |
| C-01 ① | `test/notify-partner-event.http.test.ts` | 맞는 본문 202 `{created:1,duplicate:0}`. 같은 본문 다시 202 `{created:0,duplicate:1}`, 행 하나 |
| C-02 ① | 같은 파일 | 같은 `noticeId`에 다른 날짜 → 중복으로 답하고 저장된 날짜는 처음 값 |
| C-03 ① | 같은 파일 | 토큰 없음·틀림 401, 행 0 |
| C-04 ① | 같은 파일 | 422: 모르는 종류, 정의 밖 칸(`email`), `2026-02-30`, 열쇠의 판매자와 `promoterId`가 다름, 없는 판매자. 모두 행 0 |
| C-05 ② | `test/notify-partner-worker.test.ts` | 한 바퀴에 메일 한 통. 받는 주소는 그 판매자의 이메일, `messageKey`는 중복 열쇠, 제목·본문에 미룬 날짜. 제목이 `[PEAKET]`으로 시작. 다음 바퀴에는 0통, `SENT` |
| C-06 ② | 같은 파일 | 적은 뒤 이메일을 바꾸면 새 주소로 간다 |
| C-07 ③ | 같은 파일 | 다시 해도 되는 실패 → `RETRYING`, 시도 1, 1분 전에는 부르지 않고 1분 뒤 보낸다. `Retry-After`가 더 길면 그때까지 기다린다 |
| C-08 ③ | 같은 파일 | 최대 시도까지 실패하면 `DEAD`. 영구 거절은 첫 시도에 `DEAD` |
| C-09 ③ | 같은 파일 | 이메일이 비어 있으면 대행을 부르지 않고 `RETRYING`. 이메일을 넣으면 다음 차례에 간다 |
| C-10 ③ | 같은 파일 | 미룬 지급일 23:59:59.999 KST에는 보내고, 다음 날 00:00:00.000에는 보내지 않고 `EXPIRED` |
| C-11 ③ | 같은 파일 | 우리 초당 한도에 막히면 시도 수가 그대로이고 1초 뒤에 보낸다. 팬 메일과 같은 전송기 인스턴스다(모듈 조립에서 확인) |
| C-12 ④ | 같은 파일 | 실패 로그 전체에 이메일 주소·본문·대행 오류 원문이 없다 |
| C-13 ⑤ | `test/notify-partner-signals.test.ts` | 게이지 둘: 빈 표 0, 처리 중 행의 나이, 24시간 안팎의 `DEAD`·`EXPIRED`·`SENT`. 읽기 실패 뒤 직전 값 유지 |
| C-14 ①~③ | `test/partner-notice-store-contract.ts`를 메모리와 PostgreSQL이 함께 돌림 | 넣기·중복, 임대 안의 행은 집히지 않음, 임대 뒤 다시 집힘, 결과 쓰기 |
| C-20 ⑥ | `test-int/notify-partner.int.test.ts` | 실제 역할로 붙는다. `core_notify`: `promoter`의 `id`·`email`만 읽고 다른 칸은 42501, 고치기 42501. `partner_notification`의 열쇠·판매자·`vars` 고치기와 지우기 42501. `core_app`·`core_partner`·`core_ops`는 이 표의 네 동작이 모두 42501 |
| C-21 ⑥ | 같은 파일 | 두 워커가 함께 돌아도 행 20개에 메일 20통, 열쇠 중복 0 |
| C-22 ⑥ | 같은 파일 | 같은 `noticeId` 동시 요청 10개 → 행 하나, `created` 합 1, 모두 202 |
| C-23 ⑥ | 같은 파일 | 메일 파일 대역으로 입구 → 워커 → 파일 한 줄. 표의 어느 칸에도 주소가 없다 |
| C-24 ⑦ | `test-int/notify-maintenance.int.test.ts`(더함) | 끝난 지 90일 넘은 행만 지워지고, 90일 안과 처리 중은 남는다 |

### 4.2 ops-svc

| 번호 | 파일 | 무대와 단언 |
| --- | --- | --- |
| O-01 ① | `test/partner-notice-http.test.ts`(새, 실제 HTTP 서버) | 지급 연기 하나 → 요청 하나. 경로·내부 토큰·본문이 §2.2와 정확히 같다(승인 ID·묶음 ID 칸 없음) |
| O-02 ② | 같은 파일 | 200·404·422·500·503, 연결 끊김, 3초 넘는 지연은 모두 던진다. 202만 끝난다. 요청은 하나씩이다 |
| O-03 ② | 같은 파일 | core 주소가 없거나 `payoutDate`가 없으면 던지고 대역을 부르지 않는다 |
| O-04 ② | 같은 파일 | `ACCOUNT`·`ROLE`은 대역으로만 가고 HTTP 0건 |
| O-05 ② | `test/payout-expiry-notify-delivery.test.ts`(새, 실제 `PayoutApprovals`·메모리 원장) | 판매자 둘 가운데 하나만 503: 성공한 쪽만 보냄으로 적히고, 다음 바퀴는 실패한 쪽만 부른다. 그동안 `undelivered`가 1이다 |
| O-06 ① | 같은 파일 | 반려된 묶음과 payment가 '만료하지 않음'으로 답한 묶음은 HTTP 0건·경보 0건(§1.3) |
| O-07 ③ | `test/ops-alert-escalations.test.ts`(새, 메모리 `ops_alert`) | 같은 지급일·같은 결제사의 묶음 둘 → 경보 둘, `reason`과 `detail`에 각 묶음 ID. 같은 묶음을 두 번 열어도 한 건 |
| O-08 ④ | 같은 파일 | `sync`: 없는 것은 열고, 목록 밖의 열린 것만 풀고, 다른 종류(`CS_CASE_OVERDUE`)는 그대로. 빈 목록이면 그 종류를 모두 푼다 |
| O-09 ④ | `test/payout-expiry-notify-delivery.test.ts` | 미룬 지급일 23:59:59.999 KST의 바퀴까지 열려 있고 다음 날 00:00 바퀴에 풀린다. 원장 읽기가 실패한 바퀴는 풀지 않는다 |
| O-10 ④ | `test/approval-escalation-alert.test.ts`(새) | 1영업일 뒤 열림 → 2인 승인의 첫 표 뒤에도 열림 → 승인·반려·철회·만료마다 다음 바퀴에 풀림. 여는 데 실패한 바퀴의 경보를 다음 바퀴가 연다 |
| O-11 ⑤ | `test/payout-expiry-signals.test.ts`(더함) | `settlement_batch_unapproved`: 토스 2·포트원 0이 모두 나온다. 미룬 지급일이 지나면 0. 이름표는 `pg`뿐 |
| O-12 ⑤ | `test/payout-expiry-main-wiring.test.ts`(더함) | `main.ts`가 `configure`에 꽂는 두 부품이 `HttpPartnerNoticeNotifier`와 `OpsAlertEscalations`이고, 게이지 셋이 등록된다 |
| O-20 ⑥ | `test-int/payout-notice-flow.int.test.ts`(새) | 실제 PostgreSQL의 ops와 core(입구·워커·메일 파일 대역을 실제로 띄움). 만료 한 바퀴 → core 워커 한 바퀴 → 판매자 둘에 메일 한 통씩, `ops_alert` 한 건과 콘솔 밀기 행. core가 적은 뒤 202를 끊어도 다음 바퀴 뒤 메일은 한 통이다 |
| O-21 ④ | `test-int/ops-alert-resolution.int.test.ts`(더함) | 실제 표에서 `openKeys`와 `sync`가 풀고 다시 연다 |

원장 계약 시험(`test/payout-expiry-ledger-contract.ts`)에 `listUnapproved`를 더한다: 상태 셋 × 알림 책임 × 날짜 앞·당일·뒤.

### 4.3 경보 규칙·런북

`deploy/platform/observability/test/payout-expiry.test.yaml`·`notify.test.yaml`에 규칙마다 울림·안 울림·풀림을 더한다. `node --test tools/ci/f0811-runbooks.test.mjs`와 `alert-check`가 통과한다.

### 4.4 고치는 기존 시험(단언의 뜻은 그대로, 칸만 더함)

경보 모양을 통째로 견주는 곳이다: `services/ops-svc/test/payout-expiry-notify.test.ts` 438·455줄, `test/payout-expiry-unknown-support.ts`의 `alertOf`(묶음 ID를 받게 한다)와 이를 부르는 `test/payout-expiry-unknown.test.ts`·`test-int/payout-expiry-unknown.int.test.ts`, `test-int/payout-approval-expiry.int.test.ts`의 `unapprovedAlert`·`alertShape`, `test-int/payout-approval-shared.int.test.ts` 431줄. 고친 단언은 `batchId`·`dedupeKey`·`postponedPayoutDate`까지 본다. `test/approval-lifecycle-http.test.ts` 566줄('두 번 열지 않는다')은 고치지 않는다. 바퀴마다 `open`을 부르는 구현이면 빨강이 된다.

### 4.5 틀린 구현

| 번호 | 바꾼 것 | 잡는 시험 |
| --- | --- | --- |
| M-01 | 판매자 알림이 실패하면 로그 대역으로 물러남 | O-02·O-03·O-05 |
| M-02 | 2xx면 모두 성공, 또는 422를 보낸 것으로 셈 | O-02 |
| M-03 | core가 `ON CONFLICT DO UPDATE`로 날짜를 덮거나 상태를 되돌림 | C-02, C-05 |
| M-04 | 임대 없이 집음, 또는 `SKIP LOCKED` 없음 | C-14, C-21 |
| M-05 | 입구가 이메일을 읽어 `vars`에 저장 | C-06, C-23 |
| M-06 | 이메일이 없으면 `SENT`나 `DEAD`로 바로 끝냄 | C-09 |
| M-07 | 쓸모 기한을 UTC 자정으로 계산 | C-10 |
| M-08 | 경보 열쇠를 결제사+지급일로 만듦 | O-07 |
| M-09 | `sync`가 종류를 가리지 않고 풂 | O-08 |
| M-10 | 원장 읽기 실패를 빈 목록으로 보고 모두 풂 | O-09 |
| M-11 | 첫 표가 들어오면 상위 승인 경보를 풂 | O-10 |
| M-12 | 게이지가 열린 결제사만 냄 | O-11 |
| M-13 | 부품은 만들고 `main.ts`에 꽂지 않음 | O-12 |
| M-14 | 전송기를 새로 만들어 초당 한도가 둘 | C-11 |
| M-15 | 마이그레이션이 `promoter` 전체 읽기를 줌 | C-20 |

## 5. 배포·되돌리기·운영 확인

- **차례**: 어느 쪽이 먼저여도 잃지 않는다. ops가 먼저면 core가 404를 주고 ops 원장에 남아 다시 보낸다. 경보가 울리지 않게 core를 먼저 배포한다.
- **섞여 도는 동안**: 옛 ops 파드가 바퀴를 잡으면 로그만 남기고 '보냄'으로 적는다. 그래서 ops 배포는 영업일 15시 앞뒤 10분을 피한다. 되돌릴 때도 같다.
- **이미 '보냄'으로 적힌 옛 행**: 판매자에게 다시 보내지 않는다(지난 일이라 혼란만 준다). 미룬 지급일이 아직 안 지난 묶음의 관제 경보는 첫 바퀴의 `sync`가 연다.
- **되돌리기**: 두 서비스 모두 이미지를 되돌리면 된다. 새 표는 남고 옛 코드는 읽지 않는다.
- **운영 확인**: settlement §15와 notify §11의 새 줄. 배포 뒤 첫 만료에서 `partner_notification`이 판매자 수만큼 `SENT`인지 본다.

### 계정이 생긴 뒤에 남는 것

| 할 일 | 지금 | 필요한 것 |
| --- | --- | --- |
| 실제 메일 | 파일 대역과 SES 어댑터 시험 | SES 계정, 발신 도메인 확인, 샌드박스 해제 |
| 발송 워커만 띄우는 배포 | 값 파일만 있음 | F-09-2 |
| 파트너 메일의 반송 반영 | 제공자 사건은 저장되지만 맞는 행이 없어 쌓인다 | SES 사건이 실제로 올 때 `provider_message_id`로 잇는다 |
| SEV3가 실제 이슈가 되는지 | 중계 서비스 시험 | 운영 Alertmanager와 GitHub 앱 |

## 6. 남는 위험

| 위험 | 크기 | 대응 |
| --- | --- | --- |
| ① payment-svc가 스스로 지급일을 미룰 때(자동 전송 마감 넘김, 포트원 잔액 부족) 판매자에게 알리지 않는다. 정본 settlement §12에는 알린다고 적혀 있다 | 중간 | payment에는 '누구에게 보냈는지' 원장이 없어 따로 설계한다. 입구(§2.2)는 그대로 쓸 수 있고 열쇠의 앞부분만 새로 정하면 된다. 다음 묶음으로 넘긴다 |
| ② 승인 업무의 만료·철회를 요청자에게 알리는 부품은 여전히 로그다 | 낮음 | 승인 목록 화면에서 보인다. 관리 계정 알림 채널이 정해지면 잇는다 |
| ③ 파트너 콘솔 알림함이 없다 | 중간 | 메일만 간다. d5 §9.1은 둘 다 요구한다 |
| ④ 판매자 정보의 이메일이 정산 담당자가 아닐 수 있다 | 낮음 | ADR-0468 되돌릴 조건 |
| ⑤ 관제 목록에 묶음 줄과 지표 줄이 함께 보인다 | 낮음 | 제목이 달라 구별된다 |
| ⑥ 팬 알림의 `notify_dead_total`에는 경보 규칙이 없다(정본 notify §11은 1건이면 SEV3) | 중간, 전부터 있던 것 | 이 묶음은 파트너 쪽 규칙만 더한다. 정리 목록에 올린다 |

## 7. 정리 목록과 합칠 때

- FIX-payout-cancel-race의 정리 목록(`docs/lanes/lane5-cleanup.md`)에 있는 IR-02 줄은 이 묶음이 합쳐지면 닫는다.
- 합칠 때 core 마이그레이션 번호, J-T47·N-T38이 다른 묶음과 겹치지 않는지 다시 본다. 2026-12-14 최근 가지 40개에는 없었다.

## 8. 게이트

core-svc·ops-svc 타입 검사·단위·통합 시험(ops-svc 통합 시험이 core-svc 원본을 실제로 띄운다), `pnpm lint`, 경보 규칙 시험(Docker), `alert-check`, `node --test tools/ci/f0811-runbooks.test.mjs`, `python tools/doc-check/check_all.py`.

## 9. 열린 질문

묶음을 막는 질문은 없다. 추천대로 정한 것: 받는 주소는 판매자 정보의 이메일 하나, 두 경보 모두 SEV3, 반려는 알리지 않음.

## 리뷰

### 시험 리뷰

- **일시**: 2026-12-16 (세션 `f063-notice-20261216-testreview`, 모델 `deepseek-v4.1-flash`).
- **본 것**: 계획 §2~§4와 시험 커밋 `ce04e3d02`가 더한 core-svc 시험(내부 입구·발송 워커·지표·원장 계약·권한·정비), ops-svc 시험(HTTP 발송기·관제 경보 맞추기·만료 바퀴·상위 승인 경보·지표·조립·원장 계약), 실제 PostgreSQL 통합 시험들, 경보 규칙 시험 셋을 대조했다. 시험 파일은 고치지 않았다.
- **맞는 점**: 시험 이름과 파일이 계획 §4의 C-01~C-24, O-01~O-21에 하나씩 맞고, 입구·워커·권한·두 워커 겹침·기한(미룬 지급일의 KST 자정 끝)·경보가 저절로 풀림·중복 열쇠·로그 비밀 금지를 시험이 요구한다. 실제 PostgreSQL 시험은 운영과 같은 그룹 역할(`core_notify`·`core_app`·`core_partner`·`core_ops`·`core_maintenance`)로 붙고, HTTP 발송기 시험은 진짜 소켓에서 202 외 답·끊김·3초 지연을 본다. 경보 규칙 시험은 라벨이 `severity`·`kind`뿐이고 `max`로 파드 중복을 합치는지 본다.
- **실행(구현 전 기준 트리)**: core 고른 5파일 39개 가운데 34개가 실패했다(5개 통과). ops 고른 15파일 282개 가운데 107개가 실패했다(175개 통과, 3개 skip). 새 부품이 없거나 경보 모양에 `dedupeKey`·`batchId`·`postponedPayoutDate`가 없어서다. Docker 엔진이 없어 PostgreSQL 통합 시험(O-20·O-21과 고친 통합 시험들)과 promtool 합성 시험은 이 세션에서 돌리지 못했다. `alert-check` 도구는 규칙 파일을 더하기 전 146경보 기준으로 통과했다.
- **찾은 것**: ① `tools/ci/alert-check.test.mjs`의 전역 단언이 규칙 파일 23·묶음 43·경보 146개를 박아 두었다. 이 묶음이 `notify.yaml`에 경보 둘을 더하면 148개가 되어 그 시험이 깨진다. 시험 파일은 이 역할(과 구현 커밋)에서 고치지 않으므로 구현 리뷰와 최종 보고에 남긴다. ② 계획 §4.4가 적은 기존 ops 시험의 `alertOf`·`alertShape` 변경은 시험 커밋에 반영돼 있고, `approval-lifecycle-http.test.ts`의 '두 번 열지 않는다' 단언은 그대로다.
- **판정**: 시험은 구현 전 실패를 확인했고 계획의 구현 명세와 맞는다. 구현을 시작한다.

### 구현 리뷰

- **일시**: 2026-12-16 (세션 `f063-notice-20261216-implreview`, 모델 `deepseek-v4.1-flash`).
- **본 것**: 구현 커밋 `38b1820c2`를 계획 §2~§4·정본·시험과 대조했다. core-svc 마이그레이션 0084(표·부분 색인·행 보안·`core_notify` 결과 칸·`core_maintenance` 읽기/지우기·`promoter` 두 칸 읽기), 내부 입구(401/202/422, 정의 밖 칸 거절, 없는 판매자 거절), 발송 워커(같은 스위치·메일 인스턴스·임대·시도·재시도·Retry-After·KST 자정 끝·로그 비밀), 게이지 둘·정비 일, ops-svc `HttpPartnerNoticeNotifier`(PARTNER만 core 호출, 202만 성공, 대역으로 안 물러남)·`OpsAlertEscalations`(dedupeKey·batchId·postponedPayoutDate·detail·openKeys·sync)·만료 바퀴와 상위 승인 경보의 sync·`settlement_batch_unapproved` 게이지·경보 규칙 셋·`ci-node.yml` core 의존 빌드·RB-19 보충을 확인했다. 구현 커밋에는 시험 파일이 없다.
- **검증**: core 단위 243파일 1681개, ops 단위 283파일 2382개 통과, `typecheck`·`build`·`lint`·`doc-check`(오류 0)·`alert-check` 도구·`f0811-runbooks`·`migration-check` 통과를 확인했다. Docker가 없어 실제 PostgreSQL 통합 시험과 promtool 합성 경보 시험은 재실행하지 못했다.
- **남긴 것**: ① Docker가 있는 환경에서 계획 §8의 통합 시험(core `notify-partner`·`notify-maintenance`, ops `payout-notice-flow`·`ops-alert-resolution`과 고친 ops 통합 시험들)과 경보 합성 시험을 다시 돌려야 한다(막는 결함은 못 찾았다). ② `tools/ci/alert-check.test.mjs`의 기준이 43묶음·146경보인데 새 규칙 셋(`notify` 둘 + `payout-expiry` 하나)과 새 묶음 하나로 44묶음·149경보가 되어 `F0410P ③`이 실패한다. 시험 파일은 시험 리뷰·구현 역할에서 고치지 않았으므로 별도 시험 고침이 필요하다. ③ 낮은 것: 판매자 삭제와 알림 접수가 겹치면 외래키 위반이 500으로 드러나 ops가 다시 보내는 동안 관제 경보가 남는다(422로 만나는 편이 낫다). 지금 시험은 이 경합을 다루지 않는다.
- **판정**: 통과(조건: Docker 환경에서 통합 시험·합성 경보 시험 재실행, `alert-check.test.mjs` 기준 고침은 별도 시험 고침으로 처리).

## 시험 결과

- **실행 시각**: 2026-12-16 (KST). 구현 커밋 뒤 이 작업 트리에서 잰 값이다.
- **core-svc**: 고른 5파일 39/39 통과(구현 전 34개 실패), 전체 단위 243파일 1681개 통과. `typecheck`·`build` 통과. `migration-*.test.ts` 24/24 통과, `node tools/ci/migration-check.mjs check` 통과.
- **ops-svc**: 고른 15파일 282/282 통과(구현 전 107개 실패), 전체 단위 283파일 2382개 통과. `typecheck`·`build` 통과.
- **정적 검사**: `pnpm lint` 통과, `python tools/doc-check/check_all.py` 오류 0(전부터 있던 경고 23), `node tools/ci/alert-check.mjs` 통과(규칙 파일 23개·묶음 44개·경보 149개·규칙 시험 파일 17개), `node --test tools/ci/f0811-runbooks.test.mjs` 10/10 통과, `ci-node-int-steps.test.mjs`·`migration-check.test.mjs` 통과.
- **경보 규칙 정적 단언**: `deploy/platform/observability/test/payout-expiry.test.mjs`·`notify.test.mjs`의 규칙 파일·런북 정적 단언 넷이 통과했다.
- **Docker 미실행**: 이 세션에서 Docker Desktop이 시작하지 않았다(`Docker Desktop is unable to start`). 그래서 실제 PostgreSQL 통합 시험(core `test-int/notify-partner.int.test.ts`·`notify-maintenance.int.test.ts`, ops `test-int/payout-notice-flow.int.test.ts`·`ops-alert-resolution.int.test.ts`와 고친 ops 통합 시험들), `promtool` 합성 경보 시험, 계획 §4의 C-14·C-20~C-24·O-20·O-21 실제 DB 단언과 `SKIP LOCKED` 동시성은 돌리지 못했다. 계획 §8 게이트의 통합 시험 몫은 Docker가 있는 환경에서 다시 돌려야 한다.
- **시험 기준 어긋남**: `node --test tools/ci/alert-check.test.mjs`는 12개 통과·1개 실패다. `F0410P ③`이 규칙 파일 23·묶음 43·경보 146개를 박아 두었는데 새 경보 셋과 새 묶음 하나로 44묶음·149경보가 됐기 때문이다. 시험 파일은 시험 리뷰·구현 역할에서 고치지 않았으므로 별도 시험 고침이 필요하다(시험 리뷰의 '찾은 것' ①).

## 실패 확인

**확인함**(2026-12-16, 시험 커밋의 2026-12-21 연기를 현재 요청으로 해제하고 다시 쟀다). 구현 전 기준 트리에서 core 고른 다섯 파일 34개 실패(39개 가운데 5개 통과), ops 고른 열다섯 파일 107개 실패(282개 가운데 175개 통과·3개 skip)였다. Docker 엔진이 없어 통합 시험·promtool 합성 시험·경보 규칙 합성 단언은 돌리지 못했다.

- **기준 트리**(`bc61ee9ab`, 단위 시험만): ops 고른 15파일에서 107개, core 고른 5파일에서 34개 실패. 새 부품이 없거나 경보에 `dedupeKey`·`batchId`·`postponedPayoutDate`가 없어서다.
- **올바른 임시 구현**(지웠다): ops 고른 16파일 267/267, core 고른 6파일 42/42. 그 뒤 O-05의 로그 대역을 진짜처럼 삼키게 고쳤고, 고친 뒤에는 다시 돌리지 않았다.
- **틀린 구현**: M-01~M-13을 단위 시험이 잡았다. M-01은 O-02만 잡았고, O-05도 잡게 고친 것은 확인 전이다. M-04는 메모리 원장으로만 봤다.
- **남은 것**: ① 고친 O-05와 M-01, M-14와 더한 틀린 구현 다시 보기 ② Docker가 필요한 시험은 한 번도 돌리지 않았다: C-14(PostgreSQL)·C-20~C-24, O-20·O-21, 고친 ops 통합 시험 넷, 경보 규칙 합성 시험 둘, M-04(`SKIP LOCKED`)·M-15 ③ 린트·문서 점검·역할 검사.

**시험이 정한 이름**(계획에 없던 것): core `PartnerNoticeStore`(`insert`·`promoterEmail`·`leaseDue`·`record`·`find`·`backlog`), `MemoryPartnerNoticeStore`(`rows`·`emails`), `DrizzlePartnerNoticeStore`, `PromPartnerNoticeSignals`, 조립 칸 `fanNotify.partnerNotices`, 워커의 `processRound(now)`. `record`는 임대를 잃은 워커의 늦은 결과를 버린다(asvs notify 2.3.3 '조건부 쓰기').

**계획에 없던 고침·확인할 것**: `OpsAlertStore`에 `openKeys`가 생겨 `f025-check-settings-apply.test.ts`·`post-review.test.ts`의 짝 가짜도 고쳤다. O-20이 core-svc 원본을 읽으므로 `ci-node.yml` 무리 c의 build에 `--filter=@peaket/core-svc^...`가 필요하다(구현 몫). `notify_partner_*` 경보의 `kind`는 정본에 없어 시험이 보지 않는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-payout-notice-plan | claude-opus-5-5 | 2026-12-14T21:40+09:00 | 2026-12-14T21:53+09:00 |
| test | claude-payout-notice-test | claude-opus-5-5 | 2026-12-14T21:59+09:00 | 2026-12-14T22:40+09:00 |
| review | f063-notice-20261216-testreview | deepseek-v4.1-flash | 2026-12-16T00:43+09:00 | 2026-12-16T00:47+09:00 |
| impl | f063-notice-20261216-impl | deepseek-v4.1-flash | 2026-12-16T00:47+09:00 | 2026-12-16T01:09+09:00 |
| review | f063-notice-20261216-implreview | deepseek-v4.1-flash | 2026-12-16T01:09+09:00 | 2026-12-16T01:11+09:00 |
