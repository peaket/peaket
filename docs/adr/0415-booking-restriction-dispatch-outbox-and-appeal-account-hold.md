# ADR-0415: 예매 제한 집행 사본의 영속 보낼 사본과 소명 건의 계정 병합 막기(2026-12-03)

- **상태**: 채택(2026-12-03, 추천 적용. 기능 F-06-4(GAT-310)의 남은 몫을 구현하며 정본이 "작업 워커가 다시 보낸다"고만 적은 보내기의 저장 모양을 정했다. 방향을 바꾸는 결정은 없다).
- **관련**: [docs/features/queue-admission.md](../features/queue-admission.md) §6 '예매 제한 확인', [docs/features/transfer-refund.md](../features/transfer-refund.md) §7.1 '소명이 들어오는 길'·§7.4, [docs/data.md](../data.md) `booking_restriction`·`booking_restriction_dispatch`·`appeal_account`·`cs_case_dispatch`·`account_hold`, `docs/api/proto/peaket/identity/v1/identity.proto` `AccountHoldService`, [ADR-0148](0148-deferred-internal-grpc-contract-drafts.md) 결정 5, [ADR-0171](0171-post-sale-forensics-in-launch-scope.md), [ADR-0364](0364-cs-inbox-business-days-deadlines-and-assignment.md) 결정 8·9, 계획 [docs/review/plans/F-06-4.md](../review/plans/F-06-4.md) '잔여 2026-12-03'
- **관련 ID**: GAT-310, R-T30, R-T32, R-T34, Q-T59

## 맥락

- 정본은 예매 제한을 걸거나 풀 때 ops-svc가 queue-svc·purchase-svc에 `SetBookingRestriction`을 보내고, "하나라도 실패하면 ops-svc 작업 워커가 다시 보낸다", "10분 [가정]마다 ACTIVE인 제한을 같은 판으로 다시 보낸다"고 적는다(queue-admission §6). 첫 구현은 승인 실행 안에서 두 곳을 차례로 직접 부르고, 10분 작업이 ops DB의 ACTIVE 행을 다시 직접 보냈다. 보내다 프로세스가 죽거나 풀기(LIFTED)가 한 곳에서 실패하면 그 사실이 어디에도 남지 않아, 풀린 제한이 사본에 ACTIVE로 남을 수 있었다(10분 작업은 ACTIVE만 다시 보낸다).
- 정본은 소명이 열리고 닫힐 때 ops-svc가 identity-svc `SetAccountHold`(kind `APPEAL`)를 보낸다고 적고(transfer-refund §7.1), proto는 "건 상태 변경과 같은 트랜잭션에 보낼 일을 적고, 실패하면 작업 워커가 성공할 때까지 다시 보낸다"고 적는다. 받는 쪽(identity `AccountHoldService`, kind APPEAL)은 이미 있다. ops-svc에는 추가 검증 이의(`VERIFICATION_APPEAL`)의 같은 호출이 `cs_case_dispatch`(ops 0031)로 있고, 소명 건(`APPEAL`)에는 없었다.
- 소명 건 요청(`support.cases-requested`·내부 HTTP)에는 계정이 없다(본문 없음, 정본). 정본은 ops-svc가 support 내부 API로 소명의 계정을 읽는다고 적지만 그 API는 proto 초안에 아직 없다. 지금 계정을 아는 곳은 ops 내부 소명 접수 경로(`/internal/v1/fraud-cases/{caseId}/appeals`·`…/by-restriction/{restrictionId}/appeals`)뿐이고, core-svc가 그 경로를 건 요청보다 먼저 부른다.

## 결정

### 1. 예매 제한 보낼 사본 표 `booking_restriction_dispatch`(ops 0057)

- 계정·받는 곳(`QUEUE`·`PURCHASE`)마다 한 행이다. 받는 쪽 사본(`q:rst:{account}`·`s:rst:{account}`)이 계정 단위라서다. 행은 보낼 값(제한 ID·`ACTIVE`/`LIFTED`·끝 시각·판)과 보내기 상태(`PENDING`·`APPLIED`·`FAILED`, 시도 수, 다음 시각, 잡음 끝, 마지막 gRPC 상태 이름)를 담는다.
- 제한을 거는 트랜잭션(`booking_restriction` 넣기·갱신)과 푸는 트랜잭션(`LIFTED`, 판 +1)에 두 행을 함께 넣는다. 판이 같거나 클 때만 바꿔 넣고(같은 판은 다시 보냄), 넣으면 `PENDING`·시도 0·지금 보냄·잡음 풀림이다. 판이 더 큰 행은 건드리지 않는다.
- 승인 실행은 그 계정의 두 행을 바로 한 번 보내 본다(다음 시각과 상관없이). 두 곳이 그 판 이상으로 반영되지 않았으면 지금처럼 승인은 `FAILED`이고, 행은 남아 작업 워커가 계속 보낸다.
- 작업 워커는 10초 [가정]마다 보낼 때가 된 행을 50개 [가정]씩 30초 [가정] 잡고(`FOR UPDATE SKIP LOCKED`, 앱 시계) 보낸다. 다시 보내기 간격·상한·`FAILED` 시점은 CS 처리함 보낼 호출(bot-defense §12)과 같다: n번째 실패 + min(10초 × 2^(n−1), 10분), 8번째 실패에서 `FAILED`(그 뒤에도 10분마다). `INVALID_ARGUMENT`만 바로 `FAILED`이고 다시 보내지 않는다.
- 결과는 판과 상태가 그대로일 때만 적는다. 보내는 사이 더 큰 판이 들어오면 옛 판의 결과는 버리고(`stale`) 새 판을 보낸다. 받는 쪽도 판이 같거나 작으면 바꾸지 않으므로 순서가 뒤바뀌어도 사본은 큰 판으로 모인다.
- 10분 다시 세우기는 직접 부르지 않고, 끝나지 않은 ACTIVE 제한(계정마다 가장 큰 판)을 같은 판으로 다시 넣는다. 반영된 행은 다시 `PENDING`이 되고, 다시 보내는 중인 같은 판의 행은 미룬 시각을 그대로 둔다. 더 큰 판(LIFTED)이 있는 계정은 넣지 않는다.
- 지표: `ops_booking_restriction_dispatch_total{target,result}`(applied·retry·failed·stale), `ops_booking_restriction_dispatch_backlog{state}`(PENDING·FAILED 행 수, 바퀴마다). 반영 실패 경보는 두지 않고 로그(계정·제한 ID 없음)로 남긴다.
- 메모리 조립(local 일부·단위 시험)은 보낼 사본이 없어 지금처럼 직접 부른다. identity `SetRestrictedCiHold`와 화면용 사본 `SetBookingRestrictionView`는 이 표에 넣지 않는다(지금처럼 승인 안에서 직접 부른다).
- [ADR-0422](0422-restriction-execution-wait-dispatch-alert-abuse-flag.md)가 바꿈(2026-12-04): 바로 보내기가 못 한 승인은 `FAILED`가 아니라 `EXECUTING`으로 기다려 마무리가 Done으로 끝내고(결정 1), 반영 실패 경보 `BOOKING_RESTRICTION_DISPATCH_FAILED`(SEV3)를 둔다(결정 2).

### 2. 소명 건의 `SetAccountHold`(kind APPEAL)는 `cs_case_dispatch`로 보낸다

- 소명 건(`APPEAL`)을 처음 여는 트랜잭션에 `ACCOUNT_HOLD_OPEN`(연 때의 판), 해결하는 갱신 트랜잭션에 `ACCOUNT_HOLD_CLOSE`(해결한 판)를 넣는다. 보내기·다시 보내기·반영 실패 경보(`CS_CASE_DISPATCH_FAILED`, 건 종류 `APPEAL`)는 추가 검증 이의와 같은 작업이 한다. `source_ref`는 그 건 ID, kind는 `ACCOUNT_HOLD_KIND_APPEAL`이다(proto).
- 계정은 소명 ID → 계정 링크 표 `appeal_account`(ops 0058)에서 읽는다. ops 내부 소명 접수 경로가 사건·제한과 대조하기 **전에** 링크를 적는다(`ON CONFLICT DO NOTHING`). 적지 못하면 접수하지 않고 503이다(core-svc가 503으로 전하고 팬이 다시 낸다).
- 링크가 아직 없으면 보내지 않고 시도 수를 그대로 둔 채 10분 [가정] 뒤로 미룬다(`last_error` `APPEAL_ACCOUNT_MISSING`). 링크를 적을 때 그 소명 건에서 링크를 기다리던 호출을 지금으로 당긴다. 그래서 건 요청이 먼저 와도(Kafka 순서) 링크가 오는 바퀴에 간다.

### 3. 하지 않는 것

- 승인 업무가 작업 워커의 반영을 기다렸다가 스스로 Done이 되고, 처리 기한(1영업일) 안에 끝나지 않으면 `APPROVAL_EXECUTION_FAILED`가 되는 흐름(R-T34 ⑤ 뒷부분)은 이번에 하지 않는다. 지금은 바로 보내기가 실패하면 승인이 `FAILED`이고 다시 승인하면 Done이다. 사본은 그 사이 작업 워커가 반영한다.
- support 모듈의 소명 읽기 API(정본 '소명이 들어오는 길')가 생기면 링크 대신 그 API로 계정을 읽을 수 있다. 그때 `appeal_account`를 거둘지 정한다.
- `appeal_account`의 파기는 소명 건 보존(3년, data.md §6 '소명 본문')과 함께 정비 작업이 한다(후속).
- [ADR-0422](0422-restriction-execution-wait-dispatch-alert-abuse-flag.md)가 바꿈(2026-12-04): 위 첫째(기다림·처리 기한 뒤 실행 실패)는 결정 1, 셋째(`appeal_account` 파기)는 결정 5로 한다.

## 결과

- 정본: data.md `booking_restriction_dispatch`·`appeal_account` 칸과 `cs_case_dispatch.call`·`last_error`의 뜻, §5.1 '예매 제한 보낼 사본' 행. queue-admission §6 '예매 제한 확인'의 첫 구현 줄, transfer-refund §7.1 '소명이 들어오는 길'의 첫 구현 줄.
- 마이그레이션은 ops-svc 0057(`booking_restriction_dispatch`)과 0058(`appeal_account`)이다. 받는 쪽(queue·purchase `SetBookingRestriction`, identity `SetAccountHold`)은 바꾸지 않는다.
- 남는 한계: 바로 보내기가 실패한 승인은 사본이 작업 워커로 반영돼도 `FAILED`로 남아 사람이 다시 승인해야 Done이다. 같은 계정에 사건이 다른 제한이 둘 있으면 사본은 판이 큰 하나만 따른다(계정 단위 사본의 성질, 첫 구현과 같다). → [ADR-0422](0422-restriction-execution-wait-dispatch-alert-abuse-flag.md) 결정 7이 바꿈(2026-12-04): 판은 계정 안에서 한 줄로 올리고(풀기도 계정 최대 판 + 1), 사본은 늘 그 계정의 끝나지 않은 ACTIVE 제한 가운데 끝이 가장 늦은 하나를 싣는다.
