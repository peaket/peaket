# 작업 계획: F-05-11-merge — ticket-svc 계정 병합 확인 gRPC(CheckAccountMerge)

- **무엇**: ticket-svc에 계약 `docs/api/proto/peaket/ticket/v1/ticket.proto` 520~552행의 `AccountMergeCheckService.CheckAccountMerge`를 구현하는 작업 목록이다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 정본 값은 옮겨 적지 않고 자리만 가리킨다. 정본에 없는 값은 [가정]으로 적는다.
- **쉬운 말**: 한 사람이 피켓 계정을 둘 만들었다가 하나로 합치려 하면(계정 병합), 회원 서비스(identity-svc)는 합치기 전에 구매·티켓·카탈로그 세 서비스에 '합치면 안 되는 까닭이 있나'를 묻는다. 티켓 서비스(ticket-svc)가 답할 것은 둘이다. ① 없어져야 할 쪽 계정(흡수 계정)에 티켓이 있는가(있으면 데이터가 어딘가 잘못된 것이다) ② 어느 계정이든 지금 입장이 진행 중인 공연의 티켓을 들고 있는가(입장 중에는 티켓 주인과 입장 키를 바꾸지 않는다). 지금 ticket-svc는 이 질문을 받는 입구가 아예 없어 gRPC(서비스끼리 부르는 원격 함수 호출)가 '구현 안 됨(UNIMPLEMENTED)'으로 답하고, identity는 답을 못 받았으니 병합 제안을 만들지 않는다. 그래서 데모·운영 모두 계정 병합이 되지 않는다.
- **한 줄 결론(먼저 읽을 것)**: ticket-svc 쪽은 작은 읽기 기능(질의 둘 + gRPC 입구 하나)이라 이 묶음으로 닫을 수 있다. 다만 **purchase-svc에도 같은 `AccountMergeCheckService`가 없다**(아래 '감독에게' 1). identity는 세 서비스를 `Promise.all`로 함께 부르므로, 이 묶음이 끝나도 데모 무대의 병합(N-T23 ⑥·POL-034 ①)은 purchase 쪽 UNIMPLEMENTED로 계속 막힐 것이 거의 확실하다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/vibrant-goldberg-dd44ce`(가지 `claude/vibrant-goldberg-dd44ce`), 출발 develop `2f68c0374`. 2026-12-04 알림 갈래가 F-06-1 kind 2차 창에서 찾았다(`docs/review/plans/F-06-1.md` '2026-12-04 kind 2차 창 실패와 고침' 표 B행).
- **묶음 ID와 차례**: 묶음 ID `F-05-11-merge`. 새 기능 행을 만들지 않고 BUILD_ORDER 기능 표의 F-05-11(현장 입장, **A등급**, ticket-svc 탈퇴 참여자가 든 행)에 붙인다(감독 결정). 그래서 `tools/ci/release-scope.mjs`의 `FEATURE_COUNT`와 v1 범위는 바꾸지 않는다. A등급 절차(ADR-0381): 계획 → 시험(기준 트리에서 실패) → **시험 리뷰(새 세션)** → 반영 → 고정 → 구현 → **구현 리뷰(새 세션)** → 반영 → 고친 곳 다시 보기 → 게이트 → 기록. 계획 커밋 꼬리말 `Batch-Grade: A`.
- **정본(자리만)**: 계약 `ticket.proto` 517~552행(부르는 쪽·데드라인 1초 [가정]·`MergeBlockReason` 두 값·`ref_id` 뜻), `docs/features/identity.md` 108행(병합 차단 사유, ticket은 '티켓·입장 중 회차')·129~131행(계정 병합의 첫 구현: identity가 `TICKET_IN_ENTRY_WINDOW` → `ENTRY_STARTED`로 옮기고 흡수 계정 티켓은 불변식 위반 → BLOCKED + `identity_merge_invariant_violation_total` SEV3), `docs/planning/03-policies-glossary.md` 48행 POL-034('흡수 계정은 본인확인 전 계정이라 티켓·관람 후기가 없으므로 … 있으면 불변식 위반으로 병합을 막는다'), ADR-0148 결정 3·4·9, ADR-0051 결정 10(입장 중 소유권·키 동결), `docs/features/offline-gate.md` 123행(동결 구간과 그 끝), `docs/features/transfer-refund.md` 153행(동결의 끝: `entry_close.closed_at`, 모르면 공연 시작 + 50시간 [가정]), `docs/data.md` §5.1 쿼리-인덱스 표·`ticket` 표 `status`(1706행), 장부 `docs/review/ledger/identity.md` 108행 I-T31(세부 번호 없음).

## 감독에게

1. **[알림 — 다음 묶음 필요] purchase-svc도 `CheckAccountMerge`가 없다**
   - 사실(코드): `docs/api/proto/peaket/purchase/v1/account.proto` 16행에 `AccountMergeCheckService`가 있지만 `services/purchase-svc/src`·`services/bundle/src` 어디에도 `CheckAccountMerge`·`AccountMergeCheck`가 없다. purchase-svc 업무 gRPC 목록(`services/purchase-svc/src/start.ts` 1153~1212행)은 EventRefund·FraudCancellation·PriorityPurchase·WithdrawalParticipant·BookingRestriction뿐이다. 데모 identity는 `PEAKET_PURCHASE_GRPC_URL=bundle.purchase.svc.cluster.local:50053`(`deploy/envs/local/demo/identity-svc.yaml` 31행)이라 대역이 아니라 실제 호출을 한다.
   - identity는 세 확인기를 `Promise.all`로 부르고(`services/identity-svc/src/modules/session/application/plan-merge.ts` 74행) 처음 실패한 서비스 하나만 로그에 남긴다(90행). 2차 창 로그가 `service=ticket`만 보인 것은 ticket이 먼저 거절됐기 때문으로 보인다.
   - 추천: 이 묶음은 ticket만 닫는다(감독 지시 범위). purchase 쪽(진행 중 홀드·구매 세션·결제 승인 대기 주문, 흡수 계정 주문 수 `absorbed_orders`)은 같은 모양의 다음 묶음으로 둔다. 그 전에는 kind `N-T23 ⑥`·`POL-034 ①`이 통과할 수 없다.
2. **[정본과 코드가 다름 — 이 묶음은 코드 쪽 규칙을 따른다, 소유자 결정은 따로] 입장 시작 시각**
   - 정본은 입장 시작을 core `event.entry_opens_at`으로 적는다(ADR-0051 결정 10, offline-gate 123행). ticket-svc의 양도·돌려주기·탈퇴 참여자는 모두 `ticket.event_starts_at`(공연 시작)을 입장 시작으로 쓴다(`domain/transfer.ts` 166~169행 `beforeEntryStart`, 252~257행 `ownershipFrozen`). 부스 재발급만 core 정책의 `entry_opens_at`을 읽고 못 읽으면 `event_starts_at`으로 물러난다(`application/booth.ts` 60·104행).
   - 추천 (가): 병합 확인도 `ownershipFrozen`을 그대로 쓴다. 같은 티켓에 대해 '돌려주기는 막히는데 병합은 된다'(또는 그 반대) 같은 엇갈림이 없고, 1초 기한 안에 core HTTP 호출을 더하지 않는다. 남는 틈: 입장 시작(`entry_opens_at`) ~ 공연 시작 사이에는 병합이 막히지 않는다. 이 틈은 양도 수락·돌려주기에도 이미 있다. 맞추려면 ticket-svc 동결 규칙 전체를 한 번에 `entry_opens_at`으로 옮기는 별도 묶음이 필요하다(감독 정리 목록 후보).
   - (나): 병합만 부스처럼 core 정책을 읽는다. 정본에 더 가깝지만 같은 서비스 안 규칙이 둘이 되고 core 장애가 병합 확인 실패로 번진다. 추천하지 않는다.
3. **[감독 결정 D-1] 흡수 계정 판정에 결제자 칸도 볼까**
   - 추천 (가): 보유자(`account_id`)나 결제자(`payer_account_id`)가 흡수 계정인 티켓을 모두 센다. 근거: 본인확인 전 계정은 티켓을 살 수도(POL-001) 양도로 받을 수도(POL-017) 없으므로 둘 다 불변식 위반이고, 결제자가 흡수 계정인 표를 두고 병합하면 그 표의 돌려주기·환급이 `MERGED`로 잠긴 계정을 가리킨다. 대가: `payer_account_id` 전용 인덱스가 없어(있는 것은 `ticket_fraud_lock_idx`의 부분 인덱스뿐, 0022) 1초 기한 안에서 표 전체를 훑지 않도록 마이그레이션 **`0025_ticket_payer_account_idx.sql`** 하나를 더한다(ticket 마지막은 `0024_transfer_reclaim.sql`, F-04-14 계획이 0025를 예약했으나 쓰지 않음).
   - (나): 보유자만 본다. 마이그레이션이 없지만 결제자 쪽 위반을 놓친다.
4. **[감독 결정 D-2, 추천대로면 묻지 않아도 됨] 호출자 확인 방식**
   - 사실: identity의 병합 확인 클라이언트는 `createGrpcClient`로 만들어(`grpc-merge-checkers.ts` 74행) 내부 gRPC 토큰 머리는 싣지만 `caller` 머리는 싣지 않는다(탈퇴 참여자 클라이언트는 `caller`를 싣는다, `grpc-withdrawal-participants.ts` 122행). ticket-svc의 다른 처리기는 `verifyInternalGrpcActor(…, { caller })`로 호출자까지 본다(`inbound/transfer-withdrawal.grpc.ts`).
   - 추천: `peaket.ticket.v1.AccountMergeCheckService`를 `start.ts`의 `internal.services`(서버 가로채기, 토큰만 확인)에 넣고 처리기에서는 호출자를 보지 않는다. identity를 고치지 않아도 되고, core의 같은 서비스는 토큰조차 보지 않는 것(`services/core-svc/src/grpc-services.ts` `CORE_INTERNAL_TOKEN_GRPC_SERVICES`에 없음)보다 한 단계 강하다. 읽기 전용이고 돌려주는 것은 티켓·회차 ID뿐이다. 처리기가 `caller: 'identity-svc'`를 요구하는 쪽은 identity 클라이언트에 `caller`를 더해야 하므로 이 묶음 밖이다(남은 몫 4).

### 감독 결정 자리(감독이 채운다)

- D-1(흡수 계정 판정 칸): (가) 보유자·결제자 둘 다 본다. 마이그레이션은 `0025_ticket_payer_account_idx.sql`(origin/develop 2f68c0374의 ticket 마지막 번호 0024 다음, 2026-12-05 확인). 인덱스 만들기 방식(트랜잭션 안 `CREATE INDEX`인지 `CONCURRENTLY`인지)은 ticket-svc 기존 마이그레이션과 `tools/ci/migration-check` 규칙을 따른다(구현 리뷰가 본다).
- D-2(호출자 확인): 추천대로 `internal.services`에 넣어 토큰만 본다. identity 클라이언트에 caller를 더하는 것은 이 묶음 밖(남은 몫 4).
- 1(purchase 다음 묶음)·2(입장 시작 기준 정렬)의 처리: 1은 코드로 다시 확인했다(purchase-svc·bundle `src`에 `CheckAccountMerge` 없음, 데모 identity `PEAKET_PURCHASE_GRPC_URL=bundle…:50053`). 이 묶음은 ticket만 닫고, purchase 몫은 이 세션을 띄운 전체 감독에게 새 묶음 후보로 넘긴다. 그래서 끝난 뒤 kind `N-T23 ⑥`·`POL-034 ①` 다시 돌리기는 '닫기'가 아니라 'ticket이 더는 거절하지 않는지(이제 purchase가 막는지)' 확인이다. 2는 추천 (가)대로 `ownershipFrozen` 재사용, `entry_opens_at` 정렬은 정리 목록 후보로 넘긴다.

## 계획

계획 담당 `claude-ticket-merge-plan`(claude-opus-5-5), 2026-12-05. 시험·제품 코드는 쓰지 않았다.

### 1. 범위와 비목표

- **끝내는 것**
  1. ticket-svc 업무 gRPC 포트에 `peaket.ticket.v1.AccountMergeCheckService`를 싣고 `CheckAccountMerge`가 §3 규칙대로 막는 사유 목록을 돌려준다.
  2. 판정 규칙(도메인 함수), 읽기 포트, 메모리·Drizzle 어댑터 둘, 유스케이스, 받는 층, 시작 파일 조립.
  3. (D-1 (가)일 때) 마이그레이션 0025(결제자 인덱스).
  4. 구현 커밋이 정본에 판정 규칙을 적는다: `docs/features/identity.md` 129~131행 '계정 병합의 첫 구현'의 ticket 줄(상태 범위·두 칸·입장 창 기준·응답 순서·상한), `docs/data.md` §5.1 쿼리-인덱스 표 두 줄(D-1 (가)면 인덱스도), `docs/security/asvs/auth.md` 계정 병합 통제 메모(267행 근처)에 'ticket-svc 받는 쪽은 내부 gRPC 토큰 가로채기, 계정 ID는 로그에 남기지 않음' 한 줄.
- **비목표(하지 않는 것)**
  - purchase-svc의 `CheckAccountMerge`('감독에게' 1). core-svc의 후기·한정 MD 사유(core 계획 §13 잔여).
  - identity 쪽 변경(클라이언트 `caller` 머리, 사유 해석 `toCheckResult`, 지표). identity는 사유 이름 `ABSORBED_HAS_TICKETS`·`TICKET_IN_ENTRY_WINDOW`만 받고 ticket 응답의 개수 칸은 없다(계약 `CheckAccountMergeResponse`는 `blocks`만). 계약(proto)은 바꾸지 않으므로 `gen`을 돌리지 않는다.
  - 입장 시작을 `entry_opens_at`으로 옮기기('감독에게' 2).
  - 새 지표·경보. 위반은 identity가 `identity_merge_invariant_violation_total`(SEV3)로 세고, 호출 수·실패는 플랫폼 gRPC 서버 지표가 센다. ticket-svc는 처리 실패 로그 한 줄만 남긴다.
  - 데모·배포 값(`deploy/`). 주소·포트·토큰·망 정책은 F-06-1이 맞다고 확인했다(F-06-1.md 984행 근처 B행).

### 2. 지금 상태(2026-12-05, `2f68c0374`에서 직접 확인)

| 무엇 | 자리 | 상태 |
| --- | --- | --- |
| 계약 | `ticket.proto` 520~552행, 생성물 `packages/contracts/src/gen/proto/peaket-ticket-v1-ticket.ts` | 있다. 생성물에 `AccountMergeCheckService`가 이미 들어 있다 |
| ticket-svc 받는 층 | `src/start.ts` 603~689행 `startGrpcServer` | `AccountMergeCheckService` 없음. `internal.services`는 ScannerDevice·WithdrawalParticipant·FanTicketQuery 셋(687행) |
| 패키지 타입 | `src/modules/ticket/inbound/ticket.grpc.ts` 12~21행 `TicketPackage` | `AccountMergeCheckService` 칸 없음 |
| 입장 동결 규칙 | `domain/transfer.ts` 83행 `ENTRY_FREEZE_FALLBACK_MS`, 252~257행 `ownershipFrozen(startsAtMs, entryClosesAtMs, nowMs)` | 있다. 시작 전·시작 모름은 동결 아님, 마감을 모르면 시작 + 50시간 |
| 끝난 상태 집합 | `domain/transfer.ts` 172행 `ENDED_STATUSES`(REFUNDED·VOIDED·CANCEL_REQUESTED·FLAGGED), `domain/ticket.ts` 295행 주석('이미 끝난 상태(환급·무효)') | 양도용과 회차 취소용이 다르다(§3 2) |
| 마감 읽기 | `adapters/db/drizzle-transfer-store.ts` 889~894행 `#entryClose`(`select closed_at from entry_close where event_id = …`) | 있다(비공개 메서드, 이 묶음은 같은 표를 조인한다) |
| 인덱스 | `migrations/0000_ticket.sql` 37행 `ticket_wallet_idx (account_id, created_at, id)`, 0020 `ticket_event_idx (event_id)`, 0022 `ticket_fraud_lock_idx (event_id, payer_account_id) WHERE …` | 보유자는 인덱스가 있고 결제자 전용은 없다 |
| identity 클라이언트 | `services/identity-svc/src/modules/session/adapters/grpc-merge-checkers.ts` | 사유 접두 `MERGE_BLOCK_REASON_`을 떼고 모르는 사유면 '응답이 틀렸다'(MergeCheckUnavailable)로 본다. `caller` 머리 없음 |
| 본보기 | core `src/modules/catalog/inbound/account-merge-check.grpc.ts`·`test/account-merge-check-grpc.test.ts`, ticket `inbound/transfer-withdrawal.grpc.ts`·`fan-ticket-query.grpc.ts` | 입력 검사·INTERNAL 처리·실제 포트 시험의 꼴 |
| 시작 파일 시험 | `test-int/scanner-f055.int.test.ts`·`wallet-tickets.int.test.ts`(실제 `start()`의 gRPC 포트를 부른다), `test/booth-start-wiring.test.ts`(소스 경계) | 둘 다 쓸 수 있다(§5) |

### 3. 판정 규칙(정본 근거와 추천)

1. **`ABSORBED_HAS_TICKETS`(흡수 계정 불변식)**: 보유자나 결제자(D-1 (가))가 흡수 계정인 티켓을 **상태와 상관없이** 모두 센다. 근거: POL-034·identity 108행·계약 주석은 '흡수 계정에 티켓이 있다'를 존재 여부로 적고, 본인확인 전 계정은 어떤 상태의 표도 가질 수 없었다(환급·무효된 표라도 한때 사거나 받았다는 뜻이다). 블록은 티켓마다 하나: `account_id` = 흡수 계정, `ref_id` = 티켓 ID. 보유자이자 결제자인 표도 한 번만.
2. **`TICKET_IN_ENTRY_WINDOW`(입장 중 회차)**: **보유자**(`account_id`)가 두 계정 가운데 하나이고, 상태가 **REFUNDED·VOIDED가 아니며**, `ownershipFrozen(event_starts_at, entry_close.closed_at, now)`가 참인 표. 블록은 (계정, 회차)마다 하나: `account_id` = 그 보유 계정, `ref_id` = 회차 ID. 같은 회차 여러 장은 블록 하나, 두 계정이 같은 회차를 들고 있으면 계정마다 하나씩.
   - 보유자만 보는 까닭: 동결이 막는 것은 '지금 입장 키를 가진 사람의 소유권·키 변경'이다(ADR-0051 결정 10). 양도로 남에게 간 표의 결제자는 그 회차의 키를 갖지 않는다.
   - REFUNDED·VOIDED만 빼는 까닭: 둘만 다시 바뀌지 않는 끝 상태다(`domain/ticket.ts` 295행 회차 취소의 '이미 끝난 상태'). CANCEL_REQUESTED는 입장 시작 뒤 취소가 입장 기록 대조를 기다리는 중이고(POL-032), FLAGGED는 대조에서 입장 기록이 나와 CS가 무효·환급을 정할 표다(`docs/data.md` 1070행). 스캐너도 FLAGGED를 막지 않는다(`src/modules/scanner/adapters/db/drizzle-scanner-gate-store.ts` 415행). 양도용 `ENDED_STATUSES`를 쓰면 이 둘을 놓친다. 많이 막는 쪽의 비용은 '마감 뒤 다시 시도'뿐이다.
   - 입장 시작 기준은 '감독에게' 2의 (가): `ownershipFrozen` 재사용.
3. **흡수 계정의 표가 입장 창 안이면** 두 사유가 함께 나온다(흡수 계정 블록 둘). identity는 어차피 BLOCKED다.
4. **응답 순서(시험이 정확히 단언한다)**: `ABSORBED_HAS_TICKETS` 블록 전부(티켓 ID 오름차순) → `TICKET_IN_ENTRY_WINDOW` 블록(대표 계정 먼저, 그다음 흡수 계정, 계정 안에서는 회차 ID 오름차순). ID 비교는 소문자 UUID 글자 순(PostgreSQL `uuid` 정렬과 같다).
5. **상한 [가정]**: 사유마다 블록 100개까지(`MERGE_BLOCKS_PER_REASON_MAX`). identity는 사유가 있는지만 쓰고, 불변식 위반이 수백 건이면 조사 대상이지 응답 크기를 키울 까닭이 아니다. 100개를 넘으면 앞의 100개(위 순서)만 준다.
6. **블록이 없으면** `blocks: []`(빈 목록).
7. **입력**: 두 칸 모두 UUID여야 한다(앞뒤 공백 제거, 대소문자 무시 → 소문자로 견줌). 빈 값·UUID 아님 → `INVALID_ARGUMENT`. 두 계정이 같으면 → `INVALID_ARGUMENT`(identity는 같은 계정으로 부르지 않는다, 오면 부르는 쪽 결함). 잘못된 입력에서는 저장소를 부르지 않는다.
8. **실패**: 저장소·DB 실패 → `INTERNAL`('계정 병합 확인에 실패했다'), 빈 목록으로 답하지 않는다(모르면 막는 쪽으로, ADR-0148 결정 4). 오류 로그에는 메서드 이름과 플랫폼 `errorSummary(err)`(이름·글, 쿼리 매개변수 값 제외)만 싣고 계정 ID는 싣지 않는다. 응답 `details`에도 계정 ID를 싣지 않는다.
9. **인증**: 서버 가로채기(`internal.services`)가 내부 gRPC 공유 토큰(`PEAKET_INTERNAL_GRPC_TOKEN`)만 본다. 토큰이 없거나 틀리면 `UNAUTHENTICATED`. 처리기는 `caller`를 보지 않는다('감독에게' 4). local·ci에서 토큰이 설정되지 않으면 검사가 없다(플랫폼 `internalGrpcTokenFromEnv`, 다른 서비스와 같다).
10. **읽기 시각**: 유스케이스가 `Clock`에서 한 번 읽은 `nowMs`를 두 판정에 같이 쓴다. 두 질의는 트랜잭션 없이 따로 읽는다(확정 직전 다시 부르는 구조라 순간 일관이면 된다, ADR-0148 결정 6).

### 4. 공개 인터페이스(시험이 기댈 이름. 다르면 '시험 이의')

```ts
// services/ticket-svc/src/modules/ticket/domain/account-merge.ts (새)
import type { TicketStatus } from './ticket.js';
export type MergeBlockReason = 'ABSORBED_HAS_TICKETS' | 'TICKET_IN_ENTRY_WINDOW';
export interface MergeBlock { readonly reason: MergeBlockReason; readonly accountId: string; readonly refId: string }
/** 입장 창 후보: 보유자·회차마다 한 줄. 시작은 ticket.event_starts_at, 마감은 entry_close.closed_at(없으면 생략) */
export interface MergeEntryCandidate { readonly accountId: string; readonly eventId: string; readonly eventStartsAtMs: number; readonly entryClosesAtMs?: number }
/** 입장 창에서 세지 않는 끝 상태 */
export const MERGE_WINDOW_EXCLUDED_STATUSES: ReadonlySet<TicketStatus>; // REFUNDED·VOIDED
export const MERGE_BLOCKS_PER_REASON_MAX: number; // 100 [가정]
/** §3 1~6. 후보에 ownershipFrozen(domain/transfer.ts)을 적용하고, 겹침 제거·순서·상한을 맞춘다 */
export function mergeBlocksOf(i: {
  readonly primaryAccountId: string; readonly absorbedAccountId: string;
  readonly absorbedTicketIds: readonly string[]; readonly entryCandidates: readonly MergeEntryCandidate[]; readonly nowMs: number;
}): MergeBlock[];
/** 읽기 포트(메모리·Drizzle 둘이 같은 계약을 통과한다) */
export interface AccountMergeReads {
  /** 보유자나 결제자(D-1 (나)면 보유자만)가 accountId인 티켓 ID. 상태 무관, 겹침 없이 오름차순, limit개까지 */
  absorbedTicketIds(i: { readonly accountId: string; readonly limit: number }): Promise<readonly string[]>;
  /**
   * 보유자가 accountIds 가운데 하나, 상태가 REFUNDED·VOIDED 아님, event_starts_at이 있고 ≤ nowMs,
   * entry_close 행이 없거나 closed_at > nowMs인 (보유자, 회차) 후보. 50시간 대체값은 여기서 적용하지 않는다(도메인 몫)
   */
  entryCandidates(i: { readonly accountIds: readonly string[]; readonly nowMs: number }): Promise<readonly MergeEntryCandidate[]>;
}

// services/ticket-svc/src/modules/ticket/application/account-merge-check.ts (새)
export class AccountMergeCheck {
  constructor(d: { readonly reads: AccountMergeReads; readonly clock: Clock }); // Clock: @peaket/platform
  /** 입력은 받는 층이 검사·소문자화한 UUID. 두 읽기를 함께 부르고 mergeBlocksOf로 묶는다. 읽기 실패는 그대로 던진다 */
  check(i: { readonly primaryAccountId: string; readonly absorbedAccountId: string }): Promise<readonly MergeBlock[]>;
}

// services/ticket-svc/src/modules/ticket/inbound/account-merge-check.grpc.ts (새)
export interface AccountMergeCheckUseCases { readonly check: AccountMergeCheck['check'] }
/** §3 7·8. 응답 { blocks: [{ reason: 'MERGE_BLOCK_REASON_<사유>', account_id, ref_id }] }. 토큰은 서버 가로채기가 본다 */
export function accountMergeCheckHandlers(uc: AccountMergeCheckUseCases, onError: (method: string, err: unknown) => void): grpc.UntypedServiceImplementation;

// services/ticket-svc/src/modules/ticket/adapters/memory-account-merge-reads.ts (새)
export class MemoryAccountMergeReads implements AccountMergeReads {
  putTicket(t: { ticketId: string; accountId: string; payerAccountId: string; eventId: string; status: TicketStatus; eventStartsAtMs?: number }): void;
  putEntryClose(eventId: string, closedAtMs: number): void;
}
// services/ticket-svc/src/modules/ticket/adapters/db/drizzle-account-merge-reads.ts (새)
export class DrizzleAccountMergeReads implements AccountMergeReads { constructor(database: Database) }
```

- `TicketPackage`(`inbound/ticket.grpc.ts`)에 `AccountMergeCheckService: grpc.ServiceClientConstructor`를 더한다.
- `modules/ticket/index.ts`가 위 이름(도메인 형·상수·함수, `AccountMergeCheck`, `accountMergeCheckHandlers`, 두 어댑터)을 내보낸다. 시험은 `index.ts`나 파일 경로 어느 쪽으로 가져와도 된다(기존 시험과 같다).
- `start.ts`: `new AccountMergeCheck({ reads: new DrizzleAccountMergeReads(database), clock: systemClock })`, `services`에 `{ definition: ticketPackage().AccountMergeCheckService.service, handlers: accountMergeCheckHandlers(…, (method, err) => logger.error({ method, err: errorSummary(err) }, 'AccountMergeCheckService 처리 실패')) }`, `internal.services`에 `'peaket.ticket.v1.AccountMergeCheckService'`.
- Drizzle 질의 모양(추천, 구현이 정한다): `absorbedTicketIds`는 `select id from ticket where account_id = $1 union select id from ticket where payer_account_id = $1 order by id limit $2`(두 인덱스를 각각 탄다), `entryCandidates`는 `select distinct t.account_id, t.event_id, t.event_starts_at, c.closed_at from ticket t left join entry_close c on c.event_id = t.event_id where t.account_id = any($1::uuid[]) and t.status not in ('REFUNDED','VOIDED') and t.event_starts_at is not null and t.event_starts_at <= $2 and (c.closed_at is null or c.closed_at > $2)`. 50시간 대체값을 SQL에 두지 않아 규칙의 원천은 `ownershipFrozen` 하나다. `EXPLAIN` 결과를 data.md §5.1에 적는다.

### 5. 판정 항목별 시험

- 시험 이름 꼴: `F-05-11-merge T<n>-<원문자> I-T31 …`(예 `F-05-11-merge T2-③ I-T31 대표 계정이 든 표는 입장 마감 시각에 막지 않는다`). 장부(`tools/ci/ledger.mjs`)는 이름 속 `I-T31`을 찾고(I-T31은 세부 번호가 없는 항목이라 ID만 있으면 '자동 시험'이다), `T<n>-<원문자>`는 ID 뒤가 아니라 세부로 읽히지 않는다. I-T31 바로 뒤에 원문자를 붙이지 않는다(정본이 나중에 세부를 나누면 엉뚱한 세부로 잡힌다).
- 단언 값은 정본(§3의 근거 자리)에서 가져오고 코드 상수를 가져오지 않는다: 50시간은 `50 * 3_600_000`으로 시험 안에 적고, 상한 100도 숫자로 적는다. 시계는 플랫폼 `fakeClock`. 시각은 정본 예와 다른 값(예 공연 시작 `2026-12-19T19:37:00+09:00`). 고정 대기 금지(`.claude/skills/peaket-test-antipatterns/SKILL.md`).
- 응답은 목록 전체를 `toEqual`로 단언한다(순서·개수·칸 셋). '블록이 있다'만 보지 않는다.

| 시험 | 판정(§3) | 파일 | Docker | 기준 트리 처음 기대 |
| --- | --- | --- | --- | --- |
| `T1-①~⑤` 흡수 계정 불변식 | ① 흡수 계정이 보유한 표 일곱 상태(ISSUED·ACTIVE·TRANSFER_PENDING·CANCEL_REQUESTED·REFUNDED·FLAGGED·VOIDED) 각각 → 그 티켓 ID 블록 ② 결제자만 흡수 계정(보유자는 제3 계정)인 표 → 블록(D-1 (가)) ③ 보유자·결제자 모두 흡수 계정인 표 → 블록 하나 ④ 대표 계정·제3 계정의 표는 이 사유 0 ⑤ 101장 → 앞 100개(티켓 ID 오름차순) | `test/account-merge-check-grpc.test.ts`(실제 gRPC 포트 + `MemoryAccountMergeReads` + `fakeClock`) | 불필요 | 모듈 없음(세지 않음, 아래 '실패 확인 방법') |
| `T2-①~⑨` 입장 창 경계 | 대표 계정 보유 ACTIVE 표, 마감 행 없음: ① 시작 −1ms → 0 ② 시작 정각 → 회차 블록 ③ 시작 + 50h −1ms → 블록 ④ 시작 + 50h → 0. 마감 행 있음(시작 + 3h 17m): ⑤ 마감 −1ms → 블록 ⑥ 마감 정각 → 0 ⑦ 마감이 50h보다 늦으면(시작 + 61h) 시작 + 55h에 블록(대체값을 쓰지 않는다). ⑧ `event_starts_at` 없음 → 0 ⑨ 상태: ISSUED·ACTIVE·TRANSFER_PENDING·CANCEL_REQUESTED·FLAGGED → 블록, REFUNDED·VOIDED → 0 | 같은 파일 | 불필요 | 모듈 없음 |
| `T3-①~⑤` 묶기·순서 | ① 같은 회차 3장 → 블록 하나 ② 대표 계정 두 회차 + 흡수 계정 한 회차 → 대표(회차 ID 오름차순) 다음 흡수 ③ 결제자만 대표 계정인 입장 창 표(보유자 제3 계정) → 0 ④ 흡수 계정 표가 입장 창 안 → `ABSORBED_HAS_TICKETS` 다음 `TICKET_IN_ENTRY_WINDOW`, 둘 다 흡수 계정 ⑤ 아무것도 없으면 `{ blocks: [] }`. 사유 글자는 정확히 `MERGE_BLOCK_REASON_ABSORBED_HAS_TICKETS`·`MERGE_BLOCK_REASON_TICKET_IN_ENTRY_WINDOW` | 같은 파일 | 불필요 | 모듈 없음 |
| `T4-①~④` 입력 | ① 빈 값·칸 없음·UUID 아님(각 칸) → `INVALID_ARGUMENT` ② 두 계정이 같음(대소문자만 다른 것 포함) → `INVALID_ARGUMENT` ③ ①②에서 읽기 포트 호출 0(호출 수 세는 짝 감싸기) ④ 대문자·앞뒤 공백 UUID는 받아 소문자와 같은 결과 | 같은 파일 | 불필요 | 모듈 없음 |
| `T5-①~②` 실패는 막는 쪽 | ① 읽기 둘 중 하나가 던지면(각각) `INTERNAL`이고 `OK`+빈 목록이 아니다 ② `details`에 두 계정 ID가 없고 `onError`가 메서드 이름 `CheckAccountMerge`로 한 번 불린다. 던진 오류의 글에 계정 ID를 넣어(드라이버 오류 흉내) 새지 않는지 본다 | 같은 파일 | 불필요 | 모듈 없음 |
| `T6-①~⑦` 읽기 포트 계약(메모리) | 공용 계약 `test/account-merge-reads-contract.ts`를 `MemoryAccountMergeReads`로: ① `absorbedTicketIds` 보유자·결제자·둘 다·상태 무관·오름차순·겹침 없음 ② limit 경계(limit = 개수 −1·개수) ③ 다른 계정 0 ④ `entryCandidates` 시작 = now 포함, now −1ms 시작도 포함, now +1ms 시작 제외 ⑤ 마감 = now 제외, now +1ms 포함, 마감 행 없음 포함(60시간 전 시작이어도 포함, 대체값은 도메인 몫) ⑥ REFUNDED·VOIDED 제외·나머지 다섯 포함, 결제자만인 표 제외 ⑦ 같은 (보유자, 회차) 여러 장은 한 줄, 마감 시각이 실린다 | `test/account-merge-reads.test.ts` | 불필요 | 모듈 없음 |
| `T7-①~⑧` 읽기 포트 계약(실제 PostgreSQL) | 같은 계약을 `DrizzleAccountMergeReads`로(심기는 SQL `insert into ticket`·`entry_close`). ⑧ (D-1 (가)) `pg_indexes`에 `ticket_payer_account_idx`(첫 칸 `payer_account_id`)가 있다. 실행 계획은 시험하지 않고 구현이 data.md §5.1에 적는다 | `test-int/account-merge-reads.int.test.ts` | 필요 | 모듈·인덱스 없음 |
| `T8-①~④` 시작 파일(실제 서버) | `start()`를 실제 PostgreSQL·`PEAKET_ENV: 'ci'`·`PEAKET_INTERNAL_GRPC_TOKEN`·`PEAKET_GRPC_PORT`로 띄우고(본보기 `test-int/scanner-f055.int.test.ts`), 클라이언트는 identity와 같은 방법(플랫폼 `createGrpcClient`, `internalToken`만, `caller` 없음)으로 만든다. ① 심은 표대로 두 사유가 그 순서로 온다 ② 토큰 없음·틀린 토큰 → `UNAUTHENTICATED` ③ 흡수 계정 표 없음·입장 창 없음 → `{ blocks: [] }` ④ 장애 주입: 시험이 `alter table entry_close rename to entry_close_t8`로 질의를 깨면 `INTERNAL`이고, 로그 출력(`logDestination`)에 'AccountMergeCheckService 처리 실패' 한 줄이 있고 그 줄과 전체 로그에 두 계정 ID가 없다. 되돌린 뒤 같은 호출이 다시 `OK`(되돌림) | `test-int/account-merge-start.int.test.ts` | 필요 | **①② 실패**: 둘 다 `UNIMPLEMENTED`(지금 결함 그대로, ②는 기대 `UNAUTHENTICATED`) |
| `T9-①` 시작 파일 소스 경계 | Docker 없는 CI 지킴이: `start.ts`(주석 뺀 코드)에 `ticketPackage().AccountMergeCheckService.service` 정의가 있고, `internal.services` 배열에 `'peaket.ticket.v1.AccountMergeCheckService'`가 있으며, 처리 실패 로그가 `errorSummary(`를 쓴다(본보기 `test/booth-start-wiring.test.ts`) | `test/account-merge-start-wiring.test.ts` | 불필요 | **실패**(정의·목록에 없음) |
| `T10-①` 마이그레이션(D-1 (가)) | `0025_ticket_payer_account_idx.sql`에 `CREATE INDEX IF NOT EXISTS ticket_payer_account_idx`·`ON ticket (payer_account_id`(본보기 `test/migration-0022.test.ts`) | `test/migration-0025.test.ts` | 불필요 | **실패**(파일 없음, 읽기 오류가 아니라 단언 실패가 되게 `existsSync`로 먼저 단언) |

- 틀린 구현 표본(시험 리뷰가 시험이 잡는지 읽어 본다):

| # | 결함 | 잡아야 할 시험 |
| --- | --- | --- |
| M1 | 흡수 계정 판정을 끝나지 않은 표(또는 ACTIVE)만 센다 | T1 ①(REFUNDED·VOIDED·FLAGGED) |
| M2 | 흡수 계정 판정이 보유자만 본다(D-1 (가)) | T1 ②, T6 ①·T7 ① |
| M3 | 입장 창에 양도용 `ENDED_STATUSES`를 쓴다(CANCEL_REQUESTED·FLAGGED 빠짐) | T2 ⑨, T6 ⑥ |
| M4 | 마감 대신 늘 50시간을 쓰거나, 마감이 있어도 50시간에서 끊는다 | T2 ⑥⑦ |
| M5 | `<`·`<=`를 바꾼다(시작·마감·50시간) | T2 ①②③④⑤⑥, T6 ④⑤, T7 같은 칸 |
| M6 | 결제자도 입장 창에 센다 | T3 ③, T6 ⑥ |
| M7 | 회차·계정 겹침을 없애지 않거나 계정이 다른 같은 회차를 하나로 합친다 | T3 ①②, T6 ⑦ |
| M8 | 읽기 실패를 빈 목록으로 삼킨다(조용히 병합 허용) | T5 ①, T8 ④ |
| M9 | 처리기가 `caller: 'identity-svc'`를 요구한다(identity 클라이언트가 머리를 안 실어 늘 거절) | T8 ① |
| M10 | `internal.services`에 넣지 않는다(토큰 없이도 답함) | T8 ②, T9 |
| M11 | 오류 로그에 `err`를 그대로 실어 드라이버 매개변수(계정 ID)가 남는다 | T8 ④, T9 |
| M12 | 사유 글자를 `ABSORBED_HAS_TICKETS`처럼 접두 없이 보낸다(identity가 모르는 사유로 503) | T3 글자 단언 |
| M13 | 두 계정이 같아도 답한다 | T4 ② |
| M14 | SQL이 50시간을 따로 적어 도메인과 어긋난다(대체값을 SQL·도메인 두 곳에서 지킴) | T6 ⑤ '60시간 전 시작이어도 포함'이 Drizzle에서도 같아야 한다(T7) |
| M15 | 상한을 사유 합계로 걸거나 순서를 정하지 않은 채 자른다 | T1 ⑤ |

- 장부: F-05-11 행 장부 범위에 `I-T31`을 더한 뒤 `node tools/ci/ledger.mjs --batch F-05-11 --require`가 그대로 통과해야 한다(I-T31은 이미 identity·web 시험으로 '자동 시험'이고 이 묶음이 ticket-svc 증거를 더한다). 범위 더하기는 BUILD_ORDER 기록 몫(§10 5).

### 6. 바뀔 파일(구현 담당, 시험 파일 제외)

| 파일 | 할 일 |
| --- | --- |
| `services/ticket-svc/src/modules/ticket/domain/account-merge.ts` | 새. §4 형·상수·`mergeBlocksOf`·포트 |
| `services/ticket-svc/src/modules/ticket/application/account-merge-check.ts` | 새. `AccountMergeCheck` |
| `services/ticket-svc/src/modules/ticket/inbound/account-merge-check.grpc.ts` | 새. `accountMergeCheckHandlers` |
| `services/ticket-svc/src/modules/ticket/adapters/memory-account-merge-reads.ts` | 새 |
| `services/ticket-svc/src/modules/ticket/adapters/db/drizzle-account-merge-reads.ts` | 새 |
| `services/ticket-svc/src/modules/ticket/adapters/db/schema.ts` | (D-1 (가)) `ticket` 표 인덱스 선언에 `ticket_payer_account_idx` |
| `services/ticket-svc/migrations/0025_ticket_payer_account_idx.sql` | (D-1 (가)) 새 |
| `services/ticket-svc/src/modules/ticket/inbound/ticket.grpc.ts` | `TicketPackage`에 칸 하나, 머리 주석의 '채우는 RPC' 목록 |
| `services/ticket-svc/src/modules/ticket/index.ts` | 내보내기 |
| `services/ticket-svc/src/start.ts` | 조립·`services`·`internal.services`·`errorSummary` |
| `docs/features/identity.md`(129~131행 근처) | §3 규칙을 ticket 줄로 적음('추천 적용 2026-12-05, F-05-11-merge') |
| `docs/data.md` §5.1 | 두 질의 줄(인덱스·`EXPLAIN` 모양·볼 것). D-1 (가)면 `ticket` 인덱스 목록 |
| `docs/security/asvs/auth.md` | 계정 병합 통제 메모 한 줄(§1 4) |
| 이 계획 파일 '시험 결과'·담당 표 | 구현 담당 |

### 7. 정할 것과 추천

'감독에게' 3·4(D-1·D-2)와 §3의 추천이 전부다: 입장 시작은 `ownershipFrozen` 재사용, 입장 창 상태는 REFUNDED·VOIDED만 뺌, 상한 사유마다 100 [가정], 같은 계정 둘은 `INVALID_ARGUMENT`(빈 목록은 부르는 쪽 결함을 숨긴다), 50시간 대체값은 SQL에 두지 않음(M14), 새 지표 없음. 메모리 어댑터는 시험·계약 짝 전용이다(`start()`는 늘 Drizzle). 구현 커밋이 이 추천을 정본(§6의 identity.md 줄)에 '추천 적용 2026-12-05, F-05-11-merge'로 적는다.

### 8. 게이트(구현 담당이 돌린다, 저장소 뿌리 기준)

1. `pnpm exec turbo run typecheck --filter=@peaket/ticket-svc`(Windows에서 `pnpm-native.exe`가 막히면 `corepack pnpm --filter @peaket/ticket-svc exec tsc --noEmit`, 까닭을 적는다).
2. ticket-svc 단위 전체: `pnpm --filter @peaket/ticket-svc test`(실패 0).
3. 통합(Docker 잠금 안에서 한 번에 하나, 끝나면 시험이 띄운 컨테이너를 `docker rm -f -v`로 지운다): `pnpm exec turbo run build --filter=@peaket/ticket-svc^...` 뒤 `pnpm --filter @peaket/ticket-svc test:integration test-int/account-merge-reads.int.test.ts test-int/account-merge-start.int.test.ts`. 마이그레이션을 더했으면(D-1 (가)) 회귀로 `test-int/transfer.int.test.ts test-int/entry-close.int.test.ts`도 돌린다.
4. `pnpm lint`(층 의존 방향 포함).
5. `python -I -X utf8 tools/doc-check/check_all.py`(오류 0).
6. `node tools/ci/ledger.mjs --batch F-05-11 --require`(장부 범위에 I-T31을 더한 뒤, 통과).
7. 계약을 바꾸지 않으므로 `gen:check`는 돌리지 않는다. identity·core·purchase 코드는 바꾸지 않으므로 그쪽 시험은 돌리지 않는다.

### 9. 자주 놓친 결함(§8.6 4, 시험·구현 지시문에 넣는다)

이 묶음에 걸리는 것: 돌려준 목록 전체·순서 단언, 경계 양쪽(`<`·`<=`, 빈 목록, 100·101), 시간 경계는 −1ms와 경계를 가짜 시계로 재고 정본 값(50시간)을 적되 시험 마감은 50시간과 다르게(3시간 17분·61시간), 목록 밖 값마다 거부(상태 일곱, 토큰 없음·틀림), 세 상태의 가운데 값(마감 행 없음·시작 모름·읽기 실패), 판정 함수만이 아니라 바깥 경계(실제 gRPC 포트·실제 `start()`), 두 곳에 나뉜 규칙은 따로 잡기(SQL 후보 거르기는 T6·T7, 50시간은 T2, M14), 시작 파일 조립을 따로 띄우기(T8·T9), 장애 주입은 끊김과 되돌림을 둘 다 단언(T8 ④). 표본 M1~M15가 각 항목의 틀린 구현이다.

### 10. 차례

1. 감독: D-1·D-2를 '감독 결정 자리'에 적는다(추천대로면 그 뜻 한 줄).
2. 시험 담당: §5 시험을 쓰고 기준 트리 실패를 '실패 확인'에 적는다.
3. 시험 리뷰(새 세션) → 지적은 시험 담당이 `Fix-By: test`로 고치고 리뷰가 확인 → 시험 고정.
4. 구현 담당: §6 → §8 게이트 → '시험 결과'.
5. 구현 리뷰(새 세션, ADR-0381) → 반영 → 고친 곳 다시 보기.
6. 감독(기록): BUILD_ORDER F-05-11 행 장부 범위에 `I-T31`을 더하고 비고에 'F-05-11-merge: ticket-svc CheckAccountMerge(흡수 계정 티켓·입장 중 회차)' 한 구절을 적는다. `FEATURE_COUNT`·v1 범위는 그대로.
7. 감독: F-06-1의 막힌 kind 시험을 다시 돈다(남은 몫 1).

### 11. 남은 몫과 남은 위험(이 묶음이 하지 않는 것)

1. **F-06-1 kind 시험 다시 돌리기(감독)**: `tools/local/e2e/notify-f061.e2e.mjs`의 `N-T23 ⑥ kind에서 병합을 확정하면 …`·`POL-034 ① kind 병합 뒤 …` 두 건, 무대는 BAT-087 로컬 데모 클러스터 `lane4-demo`(F-06-1.md 306행). 게이트웨이 시작 포트를 19441로 옮겨 띄운 무대라면 `PEAKET_DEMO_GATEWAY_BASE_PORT=19441`(`tools/local/demo-objects.mjs` 63·82행)을 그대로 준다. 다시 빌드할 이미지는 `peaket/ticket-svc:demo`다. '감독에게' 1 때문에 purchase 쪽이 풀리기 전에는 여전히 실패할 것으로 본다. 그때 identity 로그의 `service=` 값이 `purchase`로 바뀌면 ticket 쪽은 닫힌 것이다.
2. **purchase-svc `CheckAccountMerge`**: 다음 묶음('감독에게' 1).
3. **입장 시작을 `entry_opens_at`으로 정렬**: ticket-svc 동결 규칙 전체('감독에게' 2).
4. **identity 클라이언트 `caller` 머리**: 더하면 ticket·purchase·core가 호출자까지 볼 수 있다. 세 서비스 받는 층과 함께 바꿀 일이라 이 묶음 밖.
5. **core의 같은 서비스는 토큰을 보지 않는다**(`CORE_INTERNAL_TOKEN_GRPC_SERVICES`에 없음): 감독 정리 목록 후보.
6. **남은 위험**: 확인과 확정 사이 수백 ms에 대표 계정 표가 입장 창에 들어갈 수 있다(공연 시작 정각을 지나는 경우). identity는 확정 직전에 다시 부르므로 틈은 그 한 번의 왕복이다(ADR-0148 결정 6과 같은 성격).

## 실패 확인

(시험 담당이 채운다. 아래는 방법.)

- 기준 트리: 시험 커밋 바로 앞(이 계획 커밋). 제품 코드는 `2f68c0374`와 같다.
- §8.6 7에 따라 '모듈이 없어 실행조차 안 되는 실패'는 실패 증명으로 세지 않는다. 그래서 T1~T7의 '모듈 없음'은 까닭만 적고, 실패 증명은 다음 셋으로 한다.
  - **T8 ①**(Docker): 실제 `start()`의 gRPC 포트가 `UNIMPLEMENTED`로 답해 단언이 실패한다. kind에서 본 결함과 같은 모양이라 가장 중요한 증거다. 명령: `pnpm exec turbo run build --filter=@peaket/ticket-svc^...` 뒤 `pnpm --filter @peaket/ticket-svc test:integration test-int/account-merge-start.int.test.ts`. T8 ②도 가로채기 목록에 없어 `UNIMPLEMENTED`로 끝나므로 `UNAUTHENTICATED` 단언이 실패한다.
  - **T9 ①**: 소스에 정의·목록이 없어 단언 실패.
  - **T10 ①**(D-1 (가)): 파일이 없다는 단언 실패.
- 그 밖에 적을 것: 바꾼 시험 파일, 돌린 명령, 시험 수·실패 수·까닭 한 줄(출력 붙여 넣기 금지), 시험이 §4와 다르게 정한 모양.

### 결과(시험 담당 `claude-ticket-merge-test`, 2026-12-05, 기준 트리 = 계획 커밋 `5c062dce2`, 제품 코드 없음)

준비: `corepack pnpm install --frozen-lockfile`, `pnpm exec turbo run build --filter=@peaket/ticket-svc^...`(통과). 통합 시험은 Docker 잠금(`lock.sh take docker ticket-merge-test`) 안에서 이 묶음 두 파일만 돌리고 바로 놓았다. 남은 시험 컨테이너 없음(`docker ps -a --filter ancestor=postgres:18-alpine` 빈 목록).

| 시험 | 파일 | 명령 | 결과 | 까닭 |
| --- | --- | --- | --- | --- |
| T1~T5 | `services/ticket-svc/test/account-merge-check-grpc.test.ts` | `pnpm --filter @peaket/ticket-svc test test/account-merge-check-grpc.test.ts …`(아래 넷을 한 번에) | 파일 실패, 시험 0개 실행 | 모듈 없음(`adapters/memory-account-merge-reads.js`). §8.6 7에 따라 실패 증명으로 세지 않는다 |
| T6 | `test/account-merge-reads.test.ts`(계약 `test/account-merge-reads-contract.ts`) | 같은 명령 | 파일 실패, 0개 | 모듈 없음(같은 메모리 짝) |
| T9 ① | `test/account-merge-start-wiring.test.ts` | 같은 명령 | 1개 중 1 실패(**단언**) | `ticketPackage().AccountMergeCheckService.service: expected false to be true` — 시작 파일에 정의가 없다 |
| T10 ① | `test/migration-0025.test.ts` | 같은 명령 | 1개 중 1 실패(**단언**) | `migrations/0025_ticket_payer_account_idx.sql: expected false to be true` — 파일 없음(`existsSync` 단언) |
| T8 ①~④ | `test-int/account-merge-start.int.test.ts` | `pnpm --filter @peaket/ticket-svc test:integration test-int/account-merge-start.int.test.ts test-int/account-merge-reads.int.test.ts` | 5개 중 5 실패(**단언**) | ① `expected { code: 'UNIMPLEMENTED', … } to deeply equal { code: 'OK', … }` — kind 2차 창 결함과 같은 모양 ② 토큰 없음·틀린 토큰 둘 다 `UNIMPLEMENTED`(기대 `UNAUTHENTICATED`) ③ `UNIMPLEMENTED`(기대 빈 목록) ④ `UNIMPLEMENTED`(기대 `INTERNAL`) |
| T7 ①~⑧ | `test-int/account-merge-reads.int.test.ts` | 위와 같은 실행 | 파일 실패, 0개 | 모듈 없음(`adapters/db/drizzle-account-merge-reads.js`) |

- 단위 실행 합계: 시험 파일 4개 실패, 실행된 시험 2개 중 2 실패(T9 ①·T10 ①). 통합 실행 합계: 파일 2개 실패, 실행된 시험 5개 중 5 실패(T8).
- 시험 담당이 따로 확인한 것: 공용 도우미 `test/account-merge-grpc.ts`(계약에서 서비스 정의를 바로 만들고 `makeUnaryRequest`로 부름, 타입 탈출 없음)는 일회용 시험(커밋하지 않고 지움)으로 응답 모양(`{ blocks: [{ reason, account_id, ref_id }] }`·빈 목록 `{ blocks: [] }`·실패 `{ code, details }`)을 확인했다. `tsc --noEmit`에서 새 시험 파일의 오류는 모듈 없음과 그에서 번진 암시적 any뿐이다(T8 파일·도우미는 오류 없음).
- §4·§5와 다르게(또는 더) 정한 모양:
  - 시험은 받는 층 패키지 타입(`TicketPackage`) 대신 계약 설명(`@peaket/contracts/proto`의 `ticketV1Ticket`)에서 서비스 정의를 만든다(identity 클라이언트와 같은 원천). 시작 파일이 `ticketPackage().AccountMergeCheckService`를 쓰는지는 T9가 본다.
  - 단위 시험은 처리기에 `{ check: (i) => check.check(i) }`를 넘긴다(`AccountMergeCheckUseCases` 모양).
  - T3 ①에 '두 계정이 같은 회차를 들면 계정마다 하나'(§3 2, M7 뒷부분)를, T4 ③에 '올바른 입력이면 세기 감싸기가 실제로 센다'(호출 0 단언이 늘 0인 감싸기로 거짓 통과하지 않게)를, T6·T7 ②에 개수 +1을, T6·T7 ⑦에 '묻지 않은 계정은 싣지 않는다'를 더했다.
  - T10은 감독 결정 D-1이 만들기 방식을 구현 리뷰에 맡겼으므로 `CREATE INDEX (CONCURRENTLY )?IF NOT EXISTS`를 둘 다 받는다.
  - T8은 `start()`가 실제 시계를 쓰므로 표의 공연 시작을 실제 지금에서 1시간 전·7일 뒤로 잡았다(`// real-time:` 표기). 클라이언트 기한은 5초(기한은 이 시험의 판정이 아님). '토큰 없음'은 `createGrpcClient`가 `process.env.PEAKET_INTERNAL_GRPC_TOKEN`으로 물러나지 않게 `vi.stubEnv`로 비우고 되돌린다.

## 리뷰

### 시험 리뷰

#### 시험 리뷰(claude-ticket-merge-test-review, 기준 `c3b30a654`, 2026-12-05T03:02+09:00)

읽은 것: 계획 전체, 시험 8개(`account-merge-check-grpc.test.ts`·`account-merge-grpc.ts`·`account-merge-reads-contract.ts`·`account-merge-reads.test.ts`·`account-merge-start-wiring.test.ts`·`migration-0025.test.ts`·`account-merge-reads.int.test.ts`·`account-merge-start.int.test.ts`), 정본(ticket.proto 520~552행·identity.md 108행·POL-034·ADR-0051 결정 10), `domain/transfer.ts` `ownershipFrozen`, `start.ts` 685행 `internal` 블록. 시험은 돌리지 않았다(구현이 없어 모듈 없음으로 실패하는 것이 정상이고 시험 담당이 실패 확인을 적었다). `node tools/ci/ledger.mjs --batch F-05-11`은 I-T31 포함 전 항목 '자동 시험'(13) 그대로다.

| 번호 | 등급 | 자리 | 내용 | 정본 근거 | 고칠 방향 |
| --- | --- | --- | --- | --- | --- |
| RV-01 | 중간 | `test/account-merge-check-grpc.test.ts` 138~147행(T1-⑤) | **상한이 사유별인지 시험이 가르지 못한다(M15 뒷부분).** 상한 시험은 `ABSORBED_HAS_TICKETS` 101장뿐이고 입장 창 블록은 0개다. 그래서 (a) 상한을 두 사유 합계 100으로 거는 구현(흡수 100 + 입장 창이 있으면 입장 창이 잘림), (b) `TICKET_IN_ENTRY_WINDOW`에는 상한을 안 거는 구현이 모두 통과한다. 둘 다 identity가 보는 '사유가 있는가'를 틀리게 만들 수 있다(흡수 표 100장이 입장 창 사유를 밀어내면 BLOCKED 이유가 하나 사라진다). | 계획 §3 5 '사유마다 블록 100개'(상한값은 [가정]이나 '사유마다'는 계획 규칙)·M15 | 시험 둘 추가: ① 흡수 계정 표 정확히 100장 + 대표 계정 입장 창 회차 1개 → 블록 101개(앞 100은 흡수 계정 사유, 마지막이 입장 창 사유, 합계로 자르면 실패) ② 대표 계정이 서로 다른 입장 창 회차 101개 → 앞 100개(회차 ID 오름차순)만. 100장 정확히 일 때 전부 오는 것(경계 100)도 ①이 겸한다. |
| RV-02 | 중간 | 같은 파일 207~213행(T3-① 둘째)·215~222행(T3-②), 31~33행 상수 | **'대표 계정 블록이 흡수 계정 블록보다 먼저'가 '계정 ID 오름차순'과 구별되지 않는다.** `PRIMARY`(…b101)가 `ABSORBED`(…b102)보다 글자 순으로 앞이라, 입장 창 블록을 (계정 ID, 회차 ID) 순으로 정렬하는 구현도 T3-①·② 단언을 그대로 통과한다. T3-②가 회차 ID만의 정렬은 막았지만(흡수 회차 E1이 가장 작음) 계정 ID 정렬은 못 막는다. 응답 순서는 시험이 정확히 단언하겠다고 계획이 정한 항목이다. | 계획 §3 4 '대표 계정 먼저, 그다음 흡수 계정' | T3-② 한 건에서 두 계정 ID의 크기를 뒤집는다: 그 시험만 `primary`를 `…b1ff`, `absorbed`를 `…b100`처럼 흡수 쪽이 글자 순으로 앞서게 새로 정해 호출한다(`s.call(primaryBig, absorbedSmall)`, `put`·`absorbedBlock`·`windowBlock`은 계정 ID를 인자로). |
| RV-03 | 낮음 | 같은 파일 251~259행(T4-① 표)·269~273행(T4-②) | 입력 경계 두 줄이 빠졌다. (a) 앞뒤 공백만 있는 값(`'  '`)은 빈 값으로 봐야 하는데, 공백만 제거하고 길이만 보는 구현이 통과할 틈이 있다. (b) 공백 붙은 같은 값(`` ` ${PRIMARY}` `` 대 `PRIMARY`)은 '같은 계정' 판정이 정규화 뒤여야 하는데 정규화 앞에서 견주면 읽기를 부른 채 빈 목록을 줄 수 있다(M13 변형). | 계획 §3 7 '앞뒤 공백 제거, 대소문자 무시 → 소문자로 견줌' | T4-① 표에 `['대표 공백만', '   ', ABSORBED]`를, T4-② 표에 `['공백만 다름', PRIMARY, ` ${PRIMARY}\t`]`를 더한다(읽기 호출 0 단언이 그대로 쓰인다). |
| RV-04 | 낮음 | `test/account-merge-start-wiring.test.ts` 206행 | 정규식 `/[{,]\s*err\s*[,}]/`는 `{ method, err }`만 잡고 `{ method, err: err }`·`{ err: e }` 꼴은 지나간다. 이 틈은 Docker가 있는 T8-④(로그에 계정 ID 없음)가 막으므로 Docker 없는 CI 지킴이의 정밀도 문제일 뿐이다. | 계획 §3 8, M11 | 정규식을 `/\berr\s*(?::\s*(?!errorSummary\()|[,}])/`처럼 'err 키의 값이 errorSummary( 호출이 아님'을 막는 꼴로 바꾸거나, `errorSummary(err)` 대신 `err: errorSummary(` 한 덩어리가 있고 `err:` 뒤 값이 모두 errorSummary인지 본다. 안 고쳐도 T8-④가 잡는다. |
| RV-05 | 낮음 | 같은 단위 시험 T2-⑨(187~192행) | 끝난 상태 제외(REFUNDED·VOIDED)와 동결 판정이 대표 계정 보유 표로만 시험되고, 흡수 계정 보유 표의 입장 창 제외는 읽지 않는다. 구현이 두 계정에 같은 함수를 쓸 것이라 현실 위험은 작다(계약 시험 T6-⑥은 계정 무관 제외를 보장한다). | 계획 §3 2 | 흡수 계정 보유 REFUNDED 표(입장 창 안)는 `ABSORBED_HAS_TICKETS`만 내고 `TICKET_IN_ENTRY_WINDOW`는 내지 않는다는 한 건을 T3-④ 곁에 더한다. 선택 사항. |

**틀린 구현 표본 M1~M15 대조**: M1 T1-①(상태 일곱) 잡음, M2 T1-②·T6/T7-① 잡음, M3 T2-⑨·T6/T7-⑥ 잡음, M4 T2-⑥⑦ 잡음, M5 시작(①②)·50시간(③④)·마감(⑤⑥) 양쪽 경계와 T6/T7-④⑤가 잡음, M6 T3-③·T6/T7-⑥ 잡음, M7 T3-① 둘·T6/T7-⑦ 잡음, M8 T5-①·T8-④ 잡음, M9 T8-①(caller 없는 클라이언트) 잡음, M10 T8-②·T9 잡음, M11 T8-④·T9 잡음(T9는 RV-04 한계), M12 T3-④·T8 글자 단언 잡음(다만 선 위에서는 enum이 계약 이름으로만 직렬화되므로 이 표본은 사실상 계약 이름 일치를 본다), M13 T4-② 잡음(RV-03 보강), M14 T6/T7-⑤(60시간 전 시작 마감 행 없음 포함) 잡음, **M15는 순서 쪽(T1-⑤)만 잡고 사유별 상한은 못 잡음(RV-01)**.

**확인했으나 문제 없음**
- 계약의 두 사유 글자·`ref_id` 뜻(티켓 ID·회차 ID)·`account_id`(그 사유가 걸린 계정)를 T3-④·T8-①이 정확한 `toEqual`로 본다. 목록 전체·순서·칸 셋 단언이다.
- 흡수 계정 불변식: 보유자·결제자·둘 다·상태 일곱 가지·대표/제3 계정 제외·101장 상한 순서(무작위 UUID라 삽입 순서와 다르다)를 본다. D-1 (가)와 맞다.
- 입장 창 경계: 시작 −1ms·정각, 50시간 −1ms·정각, 마감 −1ms·정각, 마감이 50시간보다 늦은 경우(61시간), 시작 모름, 상태별. 50시간·시각을 정본 값으로 시험 안에 적었고 코드 상수를 가져오지 않았다. 시계는 플랫폼 `fakeClock`이다.
- 읽기 포트 계약 짝: 메모리(T6)와 PostgreSQL(T7)이 같은 `accountMergeReadsContract`를 돈다. 이름 세부 번호도 같다. 마감 행 조인이 회차별인지(마감 있는 회차와 없는 회차를 한 계정에 섞음), `entryClosesAtMs`가 null이 아니라 빠진 칸이어야 `toEqual`이 통과하는 점, 둘째 계정을 묻지 않았을 때 싣지 않는 것까지 본다.
- 입력: 빈 값·칸 없음·UUID 아님·뒤 글자·같은 계정·대소문자만 다름이 `INVALID_ARGUMENT`이고 읽기 포트 호출 0이며, 호출 수 감싸기가 올바른 입력에서는 실제로 센다는 대조(T4-③)가 있어 늘 0인 감싸기로 거짓 통과하지 않는다. 대문자·공백 입력이 소문자 결과와 같다(T4-④).
- 실패: 읽기 둘 각각 → `INTERNAL`, `OK`·빈 목록이 아님, 응답과 `onError` 둘 다에서 계정 ID가 새는지(던진 글에 ID를 넣어 흉내) 대소문자 모두 확인, `onError`는 메서드 이름 `CheckAccountMerge`로 한 번. 로그의 개인정보는 T8-④가 실제 `start()`의 로그 출력으로 보고 끊김 뒤 되돌림까지 단언한다.
- 내부 토큰: T8-②가 토큰 없음·틀린 토큰을 `UNAUTHENTICATED`로 보며, 환경 변수 대체를 막으려 `vi.stubEnv`로 비우고 `afterEach`에서 되돌린다. identity와 같은 `createGrpcClient`·caller 없음이다(M9 대비).
- 시작 파일 조립: T8(실제 `start()`·실제 PostgreSQL)이 `UNIMPLEMENTED`로 실패하는 결함(kind 2차 창 결함)을 직접 잡고, T9가 Docker 없이 정의·`internal.services`·`errorSummary`를 본다. `start.ts` 685행 `internal: {` 블록 모양과 T9의 잘라내기가 맞는지 읽어 확인했다.
- 마이그레이션: T10-①이 `existsSync`로 파일 없음을 단언 실패로 만들고 두 인덱스 만들기 방식을 받으며, T7-⑧이 실제 `pg_indexes`로 첫 칸 `payer_account_id`를 본다.
- 안티패턴: 고정 대기·`skip`·`.only`·`as unknown as`·`as any` 없음. 가짜는 저장소 포트(메모리 짝, 계약 시험으로 짝지음)와 시계뿐이고 업무 로직(도메인·유스케이스·받는 층)은 진짜다. 호출 수·장애 주입 감싸기는 포트를 `implements`한다. 단위 시험의 실제 포트 열기(`startGrpcServer` port 0)는 기존 `held-tickets.grpc.test.ts` 등과 같은 이 저장소 관행이다. `protoLoader.fromJSON(... as Parameters<…>[0])`는 admission-ctrl·core-svc 본 코드와 같은 계약 설명 형 변환이라 짝 없는 가짜 끼우기가 아니다. 실제 시계 의존(T8)은 `// real-time:` 표기가 있고 경계는 T2가 가짜 시계로 본다. 통합 시험은 실행마다 새 UUID를 쓰고(TA-V09) CI ticket-svc 통합 잡(`ci-node.yml` 218행 `test:integration` 전체)에 자동으로 들어간다(TA-V15).
- 이름: 모든 시험 이름에 `F-05-11-merge T<n>-<원문자> I-T31`이 있고 I-T31 바로 뒤에 원문자가 붙지 않는다(계획 §5 규칙). 계약 짝 이름은 `id()`로 T6·T7 번호가 붙는다. 장부 대조 통과.

**판정**: 고칠 것 2(중간 RV-01·RV-02, 낮음 RV-03~05는 권장) 뒤 다시 보기. RV-01·RV-02는 시험 담당이 `Fix-By: test`로 고치고, 고친 시험도 구현 전 트리에서 모듈 없음 말고 쓸모 있는 실패(또는 틀린 구현에서 실패)를 보인 뒤 리뷰가 확인한다.

#### 지적 반영(시험 담당, 2026-12-05T03:00+09:00)

- RV-01: `test/account-merge-check-grpc.test.ts` T1 묶음에 `T1-⑤` 둘을 더했다. ① 흡수 계정 표 정확히 100장(7일 뒤 공연이라 입장 창 밖) + 대표 계정 입장 창 회차 하나 → 블록 101개 전체(앞 100은 흡수 계정 사유 티켓 ID 오름차순, 마지막이 입장 창 사유), 합계로 자르면 실패하고 경계 100도 겸한다. ② 대표 계정 입장 창 회차 101개 → 회차 ID 오름차순 앞 100개만, 101번째 없음.
- RV-02: T3-②만 계정 ID를 바꿔 흡수 계정(`…b100`)이 대표 계정(`…b1ff`)보다 글자 순으로 앞서게 했다(`absorbedBlock`이 계정 ID를 인자로 받음). 계정 ID 순 정렬 구현은 이제 이 단언에서 실패한다.
- RV-03: T4-① 표에 '대표 공백만'(`'   '`), T4-② 표에 '공백만 다름'(`` ` ${PRIMARY}\t` `` 대 `PRIMARY`)을 더했다. 둘 다 INVALID_ARGUMENT와 읽기 호출 0을 그대로 단언한다.
- RV-04: `test/account-merge-start-wiring.test.ts` T9-① 정규식을 `/\berr\s*(?::(?!\s*errorSummary\()|[,}])/`로 바꿨다. `{ err }`·`{ err: err }`·`{ err: e }`·`{ err:err }`는 걸리고 `{ method, err: errorSummary(err) }`와 처리기 인자 `(method, err) =>`는 걸리지 않는 것을 node로 따로 확인했다.
- RV-05: T3-④ 곁에 '흡수 계정이 든 입장 창 안 REFUNDED 표는 `ABSORBED_HAS_TICKETS`만 내고 `TICKET_IN_ENTRY_WINDOW`는 내지 않는다' 한 건을 더했다.
- 기준 트리 다시 확인(제품 코드 없음, 단위만): `pnpm --filter @peaket/ticket-svc test test/account-merge-check-grpc.test.ts test/account-merge-reads.test.ts test/account-merge-start-wiring.test.ts test/migration-0025.test.ts` → 파일 4개 실패, 실행된 2개 중 2 실패. T9 ①·T10 ①은 전과 같은 단언 실패, T1~T6은 모듈 없음. 통합 파일은 고치지 않았으므로 통합 기준 실패 확인은 다시 돌리지 않았다. `tsc --noEmit`에서 새 오류는 없다(모듈 없음과 거기서 번진 암시적 any뿐).
- RV-01·RV-02로 더하거나 고친 시험은 기준 트리에서 모듈 없음으로 돌지 않는다. 시험 담당은 구현을 쓰지 않으므로 틀린 구현(합계 상한·계정 ID 정렬)에서의 실패는 직접 보이지 못했다. 대신 각 시험의 기대 목록이 그 틀린 구현의 출력과 다름을 위 줄에 적었다(합계 상한은 101번째 입장 창 블록이 빠지고, 계정 ID 정렬은 `windowBlock(absorbedSmall, E1)`이 대표 계정 블록보다 앞에 온다). 구현 리뷰나 다시 보기에서 확인해 달라.

### 시험 리뷰 다시 보기(claude-ticket-merge-test-review, 기준 `458160769`, 2026-12-05T03:12+09:00)

고친 곳(`test/account-merge-check-grpc.test.ts`·`test/account-merge-start-wiring.test.ts`)만 읽었다. 시험은 돌리지 않았다(구현이 없다). 정규식은 node로 직접 돌려 확인했다.

| 지적 | 결과 | 확인한 것 |
| --- | --- | --- |
| RV-01 | 해결 | T1-⑤ 둘째: 흡수 계정 표 정확히 100장(공연이 7일 뒤라 입장 창 밖, 결제자 제3 계정) + 대표 계정 입장 창 회차 1개 → 101개 블록 전체를 `toEqual`로 단언한다. 두 사유 합계로 100에서 자르면 마지막 입장 창 블록이 빠져 실패하고, 100장 경계도 겸한다. T1-⑤ 셋째: 대표 계정 입장 창 회차 101개(무작위 UUID, 심은 차례와 다름) → 회차 ID 오름차순 앞 100개만. 입장 창에 상한이 없거나 정렬 없이 자르는 구현은 실패한다. 둘 다 정본 값 100·101을 숫자로 적었다. |
| RV-02 | 해결 | T3-②만 계정 ID를 `…b1ff`(대표)·`…b100`(흡수)로 뒤집었다. 입장 창 블록을 (계정 ID, 회차 ID)로 정렬하는 구현은 `windowBlock(absorbedSmall, E1)`이 대표 블록보다 앞에 와 실패한다. 회차 ID만 정렬하는 구현도 E1이 가장 작아 계속 실패한다. 두 계정 ID와 E1~E3 모두 올바른 UUID 모양이다. 다른 T3 시험은 기존 상수를 써서 영향 없다. |
| RV-03 | 해결 | T4-① 표에 공백만(`'   '`)과 T4-② 표에 공백 붙은 같은 값(`` ` ${PRIMARY}	` ``)이 들어가 INVALID_ARGUMENT와 읽기 호출 0을 그대로 단언한다. 정규화 앞에서 견주는 구현은 읽기를 부르고 빈 목록을 주므로 실패한다. |
| RV-04 | 해결(낮음 부작용 하나, RV-06) | 새 정규식 `/\berr\s*(?::(?!\s*errorSummary\()|[,}])/`: `{ err }`·`{ err: err }`·`{ e: err }`·`{ error: err }`는 걸리고, `{ method, err: errorSummary(err) }`(한 줄·여러 줄)·`(method, err) =>`는 걸리지 않음을 확인했다. `errorSummary` 속 `err`(`\berr` 뒤가 `o`)도 오탐하지 않는다. 제안 꼴과 다르게 '키 err의 값이 errorSummary( 호출이 아님'을 직접 막는 꼴이라 더 짧고 정확하다. 판단에 동의한다. |
| RV-05 | 해결 | T3-④ 곁에 흡수 계정 보유 입장 창 안 REFUNDED 표 → `ABSORBED_HAS_TICKETS`만. 끝난 상태 제외가 흡수 계정에도 적용되는지 가른다. |

**새로 본 지적**
- RV-06 (낮음, 막지 않음) `test/account-merge-start-wiring.test.ts` 새 정규식: 처리기 콜백 인자에 타입을 적으면(`(method: string, err: unknown) =>`) `err:` 뒤가 `errorSummary(`가 아니라서 오탐으로 실패한다(node로 확인). 계약 타입(`onError`)에서 추론되므로 타입을 적을 필요가 없고 계획 §4 예시도 타입이 없다. 구현 담당이 인자 타입을 적지 않으면 되고, 시험 담당이 원하면 `(?!\s*(?:errorSummary\(|unknown\b))`로 좁혀도 된다. 시험 고정을 막지 않는다. 구현 지시문에 '콜백 인자에 타입을 적지 않는다' 한 줄을 넣으면 충분하다.
- 새 빈틈은 더 없다. 더한 시험들은 모두 기준 트리에서 모듈 없음으로 돈다(시험 담당이 적은 대로이며 단언 실패 증명은 T8·T9·T10이 이미 한다). 틀린 구현(합계 상한·계정 ID 정렬)에서의 실패는 기대 목록과 그 구현의 출력이 다름을 위에서 손으로 대조해 확인했다.

**판정**: 통과, 시험 고정. (RV-06은 고정 뒤 구현 지시문으로 처리하는 낮음 한 건.)

### 구현 리뷰(claude-ticket-merge-impl-review, 기준 `4489b571a`, 2026-12-05T03:21+09:00)

읽은 것: `git diff 7450d852e..4489b571a`(제품 코드 10파일·정본 3파일·계획), 계획 전체, 장부(`ledger.mjs --batch F-05-11`, I-T31 '자동 시험'), 정본(ticket.proto 515~552행, identity.md 108·132행, POL-034, ADR-0051 결정 10, data.md §5.1, asvs/auth.md, devops.md §7.2·§7.3, architecture.md §8.6 4), 부르는 쪽 `grpc-merge-checkers.ts`·`domain/merge.ts` `mapBlocks`, 플랫폼 `internal-grpc.ts`·`grpc-channel.ts`·`migrations.ts`·`keyed-consumer.ts` `errorSummary`, `domain/transfer.ts` `ownershipFrozen`. 돌린 것: `pnpm --filter @peaket/ticket-svc test` 이 묶음 단위 4파일(61개 통과). Docker는 쓰지 않았다.

| 번호 | 등급 | 종류 | 자리 | 내용 | 정본 근거 |
| --- | --- | --- | --- | --- | --- |
| IR-01 | 중간 | 그 밖 | `services/ticket-svc/migrations/0025_ticket_payer_account_idx.sql:7`, `packages/platform/src/migrations.ts:332·355` | **동시 생성이 중간에 끊기면 쓸 수 없는 인덱스가 조용히 남는다.** 실행기는 트랜잭션 밖 문장에도 `statement_timeout` 기본 30초를 건다. 운영 규모(data.md §5.1의 3,500만 장)의 `ticket` 전체 인덱스 만들기는 30초를 넘기 쉽고, `CREATE INDEX CONCURRENTLY`가 시간 초과·잠금 실패로 끊기면 PostgreSQL은 같은 이름의 INVALID(쓰이지 않는) 인덱스를 남긴다. 잡이 다시 돌면 `IF NOT EXISTS`가 그 이름을 보고 건너뛰고 실행기는 적용 기록을 남겨, 결제자 찾기는 표 전체 훑기가 되어 1초 기한을 넘긴다(identity는 MergeCheckUnavailable로 막는 쪽이라 불변식은 지키지만 병합이 멈춘다). 운영 환산 실행 시간도 재지 않았다(1/100 규모 측정 없음). 고칠 방향: 같은 파일에서 `DROP INDEX CONCURRENTLY IF EXISTS ticket_payer_account_idx` `--> statement-breakpoint` 뒤 지금 문장(실행기는 성공한 파일만 기록하므로 다시 돌 때만 지운다), 또는 실행기가 no-transaction 파일 뒤 `pg_index.indisvalid`를 확인(플랫폼 몫). 고정 시험 T10 정규식과 맞는다. 운영 전이라 정리 목록으로 넘겨도 된다 | devops.md §7.2 '무거운 변경은 정비 시간에'·§7.3 '실행 시간', F-09-2 계획 72행 '트랜잭션 밖 파일은 다시 돌려도 안전해야 한다' |
| IR-02 | 낮음 | 그 밖 | `0025_ticket_payer_account_idx.sql:7`, `adapters/db/schema.ts:76` | **정본이 이미 정한 결제자 인덱스 꼴과 다르다.** data.md §5.1 '후기 자격(ticket)' 줄은 `ticket (payer_account_id, event_id)`를 새로 둘 인덱스로 적었고, 지금 코드에도 (회차, 결제자)로 거르는 질의가 있다(`drizzle-ticket-store.ts:620`, `drizzle-transfer-store.ts:860`). 한 칸 인덱스를 먼저 만들면 뒤에 같은 첫 칸의 두 칸 인덱스가 하나 더 생겨 쓰기 많은 `ticket` 표의 갱신 비용이 둘이 된다. 두 칸 인덱스 하나가 이 묶음의 `payer_account_id = $1`도 맡는다(첫 칸). 고정 시험 T7-⑧·T10은 `payer_account_id[,)]`라 두 칸 꼴도 받는다. 고치면 data.md 두 줄의 인덱스 설명도 맞춘다 | data.md §5.1 '후기 자격(ticket)' 줄 |
| IR-03 | 낮음 | 그 밖 | `docs/data.md` §5.1 '계정 병합 확인' 두 줄(3808·3809행) | 실행 계획 증거가 `EXPLAIN (ANALYZE, BUFFERS)` 20만 장뿐이고 정본이 요구하는 `EXPLAIN (GENERIC_PLAN)`이 없다. 두 질의 모두 바인드 변수만 쓰고 부분 인덱스 조건이 없어 일반 계획도 같을 가능성이 크지만 확인하지 않았다(시험 없음: 쿼리 계획이라 단언하기 어렵다. 3,500만 장 측정 때 함께 뜬다) | devops.md §7.3 '실행 계획 검사', data.md §5.2 |
| IR-04 | 낮음 | 그 밖 | `docs/features/identity.md` 132행 새 줄 끝, `docs/security/asvs/auth.md` 268행 | 정본 줄이 '세부 규칙'의 자리로 계획 파일(`docs/review/plans/F-05-11-merge.md` §3·§11 4)을 가리킨다. 계획 파일은 스스로 '검토 기록이고 규범이 아니다'라고 적었고, 규칙은 이미 identity.md 새 줄에 다 있다. '세부 규칙' 대신 '근거 기록'으로 부르거나, 남은 틈(입장 시작 기준, 호출자 머리)은 정리 목록·open-items 자리를 가리키게 한다 | CLAUDE.md '절대 규칙'(docs/ 정본, 계획은 정본 아님), 계획 머리 '무엇' |
| IR-05 | 낮음 | 그 밖 | `domain/account-merge.ts:3`(판정 범위) | 흡수 계정이 **받는 사람**인 열린 양도 요청(`transfer_offer` 표 `to_account_id`, 상태 OFFERED)은 보지 않는다. 받는 사람은 본인확인 회원으로 한정되므로(POL-017) 결제자 칸과 같은 성격의 불변식 위반이고, 병합 뒤에는 요청이 MERGED 계정을 가리킨다. 계약 `MergeBlockReason`에 이 값이 없고 '티켓이 있다'만 정본이라 이 묶음의 결함은 아니다. 정본에 사유를 더할지 감독 정리 목록 후보 | POL-017, POL-034, ticket.proto `MergeBlockReason` |

**확인했으나 문제 없음**
1. 판정 기준 대조: 두 사유 글자(`MERGE_BLOCK_REASON_` 접두)·`account_id`·`ref_id`(티켓 ID·회차 ID)가 계약과 같다. 흡수 계정은 보유자·결제자 union·상태 무관·겹침 없음·`order by id limit $2`(묶기 전에 걸어도 union이 이미 겹침을 없애고 순서가 같아 앞 100개가 같다). 입장 창은 보유자만·REFUNDED·VOIDED만 제외·SQL `event_starts_at <= now`(NULL은 비교에서 빠짐)·`closed_at > now`가 `ownershipFrozen`의 `nowMs < startsAtMs`·`nowMs < closes`와 경계가 같다. 50시간 대체값은 도메인에만 있다(M14). `entry_close`는 회차가 기본 키라 마감 행이 여럿일 수 없고 `group by … c.closed_at`이 줄을 늘리지 않는다. 메모리 짝과 Drizzle 짝은 같은 (보유자, 회차)의 시작을 둘 다 '거른 뒤 최솟값'으로 낸다. 시각은 `timestamptz`(0000)와 JS `Date`라 시간대가 끼지 않는다. 상한은 사유마다(흡수 100 + 입장 창 100) 묶은 뒤 자른다. 입장 시작을 `event_starts_at`으로 보는 것은 감독 결정 2 (가)대로이고 정본 줄에 남은 틈으로 적었다.
2. A 불변식: 읽기 실패는 `then`의 거절 처리기에서 `INTERNAL`이고 빈 목록으로 바뀌는 길이 없다. `Promise.all`이라 한쪽 실패도 전체 실패다. 모르는 상태는 제외 목록(둘) 밖이라 막는 쪽으로 센다. 입력은 소문자로 맞추고 PostgreSQL `uuid` 출력도 소문자라 계정 비교·정렬이 어긋나지 않는다. identity `toCheckResult`는 접두를 떼고 두 사유만 받으며(`REASONS.ticket`), `mapBlocks`가 `TICKET_IN_ENTRY_WINDOW` → `ENTRY_STARTED`, 나머지 → 불변식 위반으로 쓴다. 이 응답 모양과 맞다.
3. 동시 실행·장애: 질의 둘을 함께 보내 왕복 하나, 둘 다 보유자 `ticket_wallet_idx`와 새 결제자 인덱스로 계정 범위만 읽는다. 저장소 실패 → `INTERNAL`, 로그 한 줄. 시작 조립은 기존 `database`·`systemClock`을 쓰고 새 자원(연결·타이머)이 없어 종료에 더할 것이 없다. 쓰기·트랜잭션·Outbox가 없다. 확인과 확정 사이의 틈은 계획 §11 6대로 identity가 확정 직전에 다시 부르는 구조가 맡는다.
4. 멱등: 읽기 전용. 흡수 블록은 티켓 ID, 입장 창 블록은 역할 순(대표 → 흡수) 다음 회차 ID로 정렬해 같은 데이터·같은 시각이면 같은 응답이다(`Map`·`Set` 삽입 순서에 기대지 않는다).
5. 시험이 덮지 않는 곳: `internal.services`의 `'peaket.ticket.v1.AccountMergeCheckService'`가 proto 패키지·서비스 이름과 같아 가로채기의 경로 앞머리(`/<이름>/`) 비교에 걸린다. 처리 실패 로그는 `errorSummary`(이름·글만, 드라이버 매개변수 없음)이고 응답 `details`에 계정 ID가 없다. 응답의 계정 ID는 부른 쪽이 보낸 값 그대로다. 마이그레이션 방식 판정: `-- peaket:no-transaction` + `CONCURRENTLY`가 정본에 맞다. devops §7.2는 큰 표 인덱스를 동시 생성으로, §7.3 Squawk는 동시 생성이 아닌 인덱스를 막는다. 다른 서비스의 '운영 전이라 트랜잭션 안'은 파일 주석의 관례이고 정본 규칙이 아니다. 실행기(`packages/platform/src/migrations.ts` `NO_TRANSACTION_MARKER`, 첫 줄만 인정, 문장 단위·`lock_timeout` 재시도)와 `tools/ci/migration-check.mjs`(첫 줄 표시·BEGIN 금지)가 이 꼴을 지원하고 D-T9 시험이 있다. 남는 문제는 IR-01. `schema.ts` 선언(`ticket_payer_account_idx` on `payerAccountId`)과 SQL이 같다. `payer_account_id`는 발권 뒤 바뀌지 않아 HOT 갱신을 막지 않는다.
6. 자주 놓친 결함: 겹친 가드(SQL의 시작·마감 거르기와 도메인 `ownershipFrozen`)는 각각을 T6·T7(포트 계약)과 T2(도메인 50시간)가 따로 잡는다. 부르는 쪽이 결과를 쓰는지는 2에서 identity 코드로 확인했다. 시간 상수는 새로 두지 않고 `ENTRY_FREEZE_FALLBACK_MS`를 다시 쓴다. 시작 파일 조립은 T8(실제 `start()`)·T9(소스)가 따로 본다. 처리기 인자에 타입을 적지 않아 RV-06 오탐도 없다.

**판정**: 합쳐도 된다. 높음·보안·통과 기준 지적이 없다. IR-01·IR-02(중간·낮음)는 운영 전이라 이 묶음을 막지 않지만, 0025가 아직 어느 환경에도 적용되지 않은 지금 고치는 편이 가장 싸다(갈래 정리 목록으로 넘길지는 감독이 정한다). IR-03~05는 정리 목록.

#### 구현 리뷰 지적 반영 — 시험(시험 담당, 2026-12-05T03:25+09:00)

감독 결정: IR-01·IR-02를 이 묶음에서 고친다. 시험 먼저라 시험 담당은 시험 파일과 이 절만 바꿨다(구현·마이그레이션 파일은 구현 담당 몫).

- **IR-02 (인덱스 꼴)**: 결제자 인덱스는 data.md §5.1 '후기 자격(ticket)' 줄이 정한 두 칸 `ticket (payer_account_id, event_id)` 하나로 한다. **이름은 `ticket_payer_account_idx` 그대로 둔다**(data.md 1700·3808행과 시험이 이미 이 이름을 쓰고, 후기 자격 줄에는 이름이 없다). 시험: `test/migration-0025.test.ts` T10-①을 `ON ticket (payer_account_id, event_id)`로 좁혔고, `IR-02 ①`(schema.ts 선언이 `.on(t.payerAccountId, t.eventId)`)을 더했다. `test-int/account-merge-reads.int.test.ts` T7-⑧은 `indexdef`가 `(payer_account_id, event_id)`로 끝나야 한다. 구현이 고칠 것: 0025 SQL, `adapters/db/schema.ts` 76행, data.md 1700·3808행 설명.
- **IR-01 (끊긴 동시 생성)**: 0025는 같은 파일에서 `DROP INDEX CONCURRENTLY IF EXISTS ticket_payer_account_idx`를 먼저, `--> statement-breakpoint`로 나눈 따로 된 문장으로 두고 그 뒤 `CREATE INDEX CONCURRENTLY IF NOT EXISTS …`를 둔다. 실행기는 성공한 파일만 적용 기록에 남기므로 DROP은 끊긴 뒤 다시 돌 때만 무언가를 지운다(처음 돌 때는 인덱스가 없다).
  - 실행기 사실(`packages/platform/src/migrations.ts` 114~121행 `statementsOf`, 352~380행): `-- peaket:no-transaction` 첫 줄인 파일은 그 줄을 떼고 `--> statement-breakpoint`로 나눠 **문장마다 따로 `client.query`로 보낸다**(문장마다 `lock_timeout` 재시도). 나누지 않으면 한 문자열이 한 번에 가서 PostgreSQL이 여러 문장을 암묵 트랜잭션으로 묶으므로 `CONCURRENTLY`가 '트랜잭션 블록 안에서 돌 수 없다'로 실패한다. 트랜잭션 안 파일은 나누지 않고 파일 전체를 한 번에 보낸다.
  - `IR-01 ①`(단위, `test/migration-0025.test.ts`): 실행기의 `readMigrationFiles`로 읽은 0025가 트랜잭션 밖 파일이고, 그 문장 목록에서 홀로 한 문장인 DROP이 홀로 한 문장인 두 칸 CREATE보다 앞선다. 나누지 않으면 둘 다 못 찾는다. 올바른 꼴의 파일로는 찾힘(0, 1)을 일회용 복사 폴더로 따로 확인했다.
  - `IR-01 ②`(통합, `test-int/account-merge-reads.int.test.ts`): 시험 컨테이너의 슈퍼유저로 `update pg_index set indisvalid = false`와 적용 기록(`peaket_migration`)의 0025 줄 지우기로 끊긴 뒤 상태를 흉내 낸 뒤(두 전제를 단언한다), `migrateTicket`를 다시 부르면 `indisvalid = true`이고 칸이 `[payer_account_id, event_id]`인 인덱스 하나와 적용 기록 한 줄이 남는다. 0025가 마지막 파일이라 지운 줄만 다시 돈다(뒤에 0026이 생기면 이 흉내는 순서 오류가 나므로 그때 고친다).
- **지금 구현(`4489b571a`의 한 칸·DROP 없음)에서 실패 확인**:
  - 단위 `pnpm --filter @peaket/ticket-svc test test/migration-0025.test.ts`: 3개 중 3 실패(단언). T10-① 정규식 불일치, IR-01 ① 문장 목록이 `CREATE … (payer_account_id);` 하나뿐이라 `{ dropAt: false, createAt: false }`, IR-02 ① schema.ts 정규식 불일치.
  - 통합(Docker 잠금 `take docker ticket-merge-test` → 이 파일만 → `drop`) `pnpm --filter @peaket/ticket-svc test:integration test-int/account-merge-reads.int.test.ts`: 9개 중 2 실패·7 통과. T7-⑧은 `indexdef`가 한 칸이라 불일치, IR-01 ②는 전제 단언(INVALID·기록 없음)은 통과한 뒤 다시 적용해도 `IF NOT EXISTS`가 건너뛰어 `[{ valid: false, … }]`. 나머지 T7 계약 7개는 통과. 남은 시험 컨테이너 없음.

#### 구현 리뷰 지적 반영 — 구현(구현 담당, 2026-12-05T03:35+09:00)

감독 결정대로 IR-01~04를 고쳤다(IR-05는 정리 목록, 고치지 않음). 시험 파일은 읽기만 했다(시험 커밋 `9e6089e9e` 그대로).

- **IR-01**: `0025_ticket_payer_account_idx.sql`을 `-- peaket:no-transaction` 그대로 두고 `DROP INDEX CONCURRENTLY IF EXISTS ticket_payer_account_idx;` → `--> statement-breakpoint` → `CREATE INDEX CONCURRENTLY IF NOT EXISTS …`로 나눴다. 단위 IR-01 ①, 통합 IR-01 ②(INVALID 흉내 뒤 다시 적용하면 쓸 수 있는 인덱스) 통과.
- **IR-02**: 인덱스를 두 칸 `ticket (payer_account_id, event_id)`로(이름 그대로), `adapters/db/schema.ts` 선언도 `.on(t.payerAccountId, t.eventId)`. data.md `ticket.payer_account_id` 설명·§5.1 계정 병합 줄·'후기 자격(ticket)' 줄에 같은 인덱스를 함께 쓴다고 적었다. T10-①·IR-02 ①·T7-⑧ 통과.
- **IR-03**: Docker 잠금 창 안 일회용 PostgreSQL 18(마이그레이션 뒤 합성 20만 장)에서 두 질의의 `EXPLAIN (ANALYZE, BUFFERS)`와 `EXPLAIN (GENERIC_PLAN)`을 떴다. 두 칸 인덱스로도 결제자 쪽은 `Bitmap Index Scan on ticket_payer_account_idx`(`Index Cond`는 첫 칸), 일반 계획도 같은 모양이다. data.md §5.1 두 줄에 적었다.
- **IR-04**: identity.md ticket 줄과 asvs/auth.md 받는 쪽 줄이 계획 파일을 가리키던 곳을 계약 `ticket.proto`·`domain/account-merge.ts`·data.md §5.1·identity 클라이언트 코드로 바꾸고, 남은 틈(입장 시작 기준)은 정본 줄에 직접 적었다. data.md §5.1 줄의 상한 자리도 계획 대신 `MERGE_BLOCKS_PER_REASON_MAX`를 가리킨다.

#### 다시 보기(구현 리뷰 담당, 2026-12-05T03:40+09:00)

고친 곳만 봤다: `git diff 758fc93e9..9a5af6704`(시험 `9e6089e9e`, 구현 `9a5af6704`), 위 두 '지적 반영' 절과 '시험 결과'. 돌린 것: `test/migration-0025.test.ts`(3개 통과), `node tools/ci/migration-check.mjs check`(통과). Docker는 쓰지 않았다.

| 지적 | 결과 | 확인한 것 |
| --- | --- | --- |
| IR-01 | 해결(남은 몫 하나는 정리 목록) | 실행기 `statementsOf`(`packages/platform/src/migrations.ts` 114~121행)는 표시 줄을 떼고 `--> statement-breakpoint`로 나눠, 실행 고리(352~380행)가 문장마다 따로 `client.query`를 보낸다(문장마다 `lock_timeout` 재시도). 앞 문장은 주석 + `DROP INDEX CONCURRENTLY IF EXISTS` 한 문장이라 암묵 트랜잭션이 생기지 않는다. 처음 실행은 인덱스가 없어 DROP이 알림만 내고 CREATE가 만든다. 실행기는 파일의 모든 문장이 성공한 뒤에만 기록하므로 끊긴 뒤 다시 돌 때만 DROP이 INVALID 인덱스를 지운다. CREATE 성공 뒤 기록 전에 죽은 드문 경우도 쓸 수 있는 인덱스를 지우고 다시 만들 뿐이라 안전하다. `migration-check.mjs`는 DROP·CREATE CONCURRENTLY 모두 첫 줄 표시 파일이라 받는다. IR-01 ①(실행기가 읽은 문장 목록)·②(`indisvalid` 흉내 뒤 다시 적용)가 이 꼴을 직접 잡는다. **남은 몫**: 실행기의 문장 시간 상한(기본 30초)은 그대로라 운영 규모에서 CREATE가 매번 끊기면 이제 조용히 지나가지 않고 잡이 실패한다(바른 쪽). 운영 환산 실행 시간(devops §7.3)은 3,500만 장 측정 때 함께 재고, 넘으면 정비 시간 지정이나 `statementTimeoutMs` 조정. 정리 목록 |
| IR-02 | 해결 | SQL·`schema.ts`가 `(payer_account_id, event_id)`로 같다. data.md §5.1 결제자 줄의 증거는 `Bitmap Index Scan on ticket_payer_account_idx`이고 `Index Cond`가 첫 칸뿐이라 두 칸 인덱스를 첫 칸 범위로 쓴다. 결제자 한 사람의 표는 적어 둘째 칸이 붙어도 읽는 페이지가 거의 늘지 않는다. '후기 자격' 줄은 같은 인덱스를 가리킨다. 계획 증거는 Docker 실행 결과라 이 리뷰가 다시 뜨지 않았다 |
| IR-03 | 해결 | 두 줄에 `EXPLAIN (GENERIC_PLAN)`이 `ANALYZE`와 같은 모양이라고 적었다. 3,500만 장 측정이 아직인 것은 그대로 적혀 있다 |
| IR-04 | 해결 | identity.md 132행은 계약·`domain/account-merge.ts`·data.md §5.1을 가리키고, 남은 틈(입장 시작을 `event_starts_at`으로 봄, ADR-0051 결정 10과 다름)과 purchase-svc 미구현을 정본 줄에 직접 적었다. asvs/auth.md 268행은 identity 클라이언트 코드를 가리킨다. data.md 줄은 상한 값을 옮겨 적지 않고 코드 상수 자리를 가리킨다. 계획 파일을 규칙 자리로 가리키는 곳이 남지 않았다 |
| IR-05 | 넘김 | 감독 결정대로 정리 목록 |

**T8-① 한 번 실패(세 파일 함께 돈 첫 실행, 488ms)에 대한 판단**
- 시작 순서·포트·실제 시계 쪽은 까닭으로 보기 어렵다. `start()`는 gRPC 서버를 연 뒤에 돌아오고(`await startGrpcServer`), 시험은 그 뒤에 부른다. 포트는 gRPC 0번(운영체제가 고름)이다. 표의 시작은 1시간 전·7일 뒤라 실제 시계가 조금 흔들려도 경계에 닿지 않는다. 시험의 기한은 5초라 488ms 실패는 기한 초과가 아니다. 입장 기록 마감 반복은 `PEAKET_CORE_HTTP_URL`이 없어 켜지지 않아 회차를 먼저 닫을 수 없다. 통합 파일은 각자 컨테이너를 띄우므로 IR-01 ②의 인덱스 조작이 T8 DB에 닿지 않는다.
- **가장 그럴듯한 까닭(추정, Docker 없이 확인 못 함)**: ticket-svc DB 풀은 `profile: 'hot'`(`start.ts` 125행)이라 새 연결 대기 한도가 100ms다(`packages/platform/src/database.ts` 18행). T8-①은 그 서버의 첫 병합 확인이고, 유스케이스가 두 질의를 `Promise.all`로 함께 보내 쉬는 연결이 없으면 새 연결 둘을 맺는다. 세 파일이 함께 돌아 PostgreSQL 컨테이너 셋과 마이그레이션이 CPU를 다툴 때 연결 맺기가 100ms를 넘으면 'timeout exceeded when trying to connect'로 저장소가 던지고 처리기가 `INTERNAL`을 준다. 실패 로그는 시험이 모아 두는 `logs` 배열에만 남아 출력이 없었던 것과도 맞는다. 뒤 시험(②~④)은 풀에 쉬는 연결이 남아 통과한다(쉬는 한도 10초).
- 판정: 제품 결함은 아니다. 연결을 못 받으면 막는 쪽(`INTERNAL` → identity 503)으로 가고, 운영에서는 다른 요청이 풀을 데워 둔다. 시험 쪽 흔들림이다. **IR-06(낮음, 그 밖, 정리 목록)**: T8(`test-int/account-merge-start.int.test.ts`)이 실패 때 원인을 보이지 않는다. ① 단언 실패 메시지에 `logs`의 'AccountMergeCheckService 처리 실패' 줄을 함께 싣거나 ② `beforeAll`에서 한 번 예열 호출을 한다(①이 원인을 남겨 더 낫다). 시험 담당 몫이고, 고정 시험이라 이 묶음을 막지 않는다.

**처리 절차 메모(감독)**: ADR-0381 결정 6의 '시험 리뷰 담당이 재현 시험만 짧게 본다' 단계(`Role: review`, `Review-Of: test`)가 이 계획 파일에 기록되어 있지 않다. 이 다시 보기에서 IR-01 ①②·IR-02 ①·T7-⑧·T10-①의 단언이 고친 꼴을 가르는지(지금 구현 앞에서 3개·2개 단언 실패를 적었다) 읽어 확인했지만, 역할이 다르므로 합치기 전 손 확인에서 볼 것.

**판정**: 합쳐도 된다. IR-01~04 모두 해결, 새 높음·보안·통과 기준 지적 없음(새 지적은 IR-06 낮음 하나, IR-01 남은 몫과 함께 정리 목록).

### 재현 시험 리뷰(claude-ticket-merge-test-review, 기준 `9e6089e9e`, 2026-12-05T03:46+09:00)

`9e6089e9e`의 시험 두 파일(`test/migration-0025.test.ts`·`test-int/account-merge-reads.int.test.ts`)과 구현 쪽 `migrations/0025_…sql`·`schema.ts` 선언·실행기 `statementsOf`(`packages/platform/src/migrations.ts` 114~121행)를 읽었다. `pnpm --filter @peaket/ticket-svc test test/migration-0025.test.ts`: 3개 통과(Docker 안 씀). 통합은 돌리지 않았다(Docker 안 씀, 시험 담당이 지금 구현에서 2 실패를 적었고 구현 담당·구현 리뷰가 통과를 적었다).

| 지적의 틀린 꼴 | 잡는 시험 | 판단 |
| --- | --- | --- |
| DROP 없음(INVALID 인덱스가 IF NOT EXISTS에 건너뛰어짐) | IR-01 ①(문장 목록에 홀로 된 DROP이 없으면 `dropAt: false`), IR-01 ②(INVALID 흉내 뒤 다시 적용해도 `valid: false`로 남음) | 잡는다. ①은 정적이고 ②는 실제 PostgreSQL에서 동작을 본다. ②의 전제(INVALID·적용 기록 0줄)도 단언해 흉내가 안 된 채 초록이 되지 않는다. |
| DROP이 CREATE 뒤 | IR-01 ①의 `dropAt < createAt` | 잡는다. 둘이 같은 문장으로 합쳐져도 두 정규식이 각각 홀로 된 문장을 요구해 실패한다. |
| breakpoint 없이 한 문자열 | IR-01 ①이 `readMigrationFiles`가 낸 `statements`를 본다 | 잡는다. 실행기가 나눈 그대로를 보므로(한 문자열이면 한 문장으로 읽혀 두 정규식 모두 불일치) 실제 실행 방식과 같은 기준이다. 첫 문장 앞 줄 주석은 `bare`가 빼서 오탐이 없다. |
| 트랜잭션 파일로 바뀜(CONCURRENTLY 실패) | IR-01 ①의 `noTransaction` 단언, 정규식의 `CONCURRENTLY` 요구 | 잡는다. 계획보다 엄격하다(둘 다 `CONCURRENTLY`를 요구하는 것은 지금 결정과 맞다). |
| 한 칸 인덱스 | T10-①(`ON (public.)?ticket (payer_account_id, event_id)`), IR-02 ①(schema.ts `.on(t.payerAccountId, t.eventId)`), T7-⑧(`indexdef`가 `(payer_account_id, event_id)`로 끝남, `$` 고정) | 잡는다. 정본 data.md §5.1 '후기 자격' 줄(두 칸)과 같다. 세 겹이라 파일·선언·실제 인덱스 어느 하나만 어긋나도 걸린다. |

안티패턴: 고정 대기·skip·타입 탈출 없음. 가짜 부품 없이 실행기와 실제 PostgreSQL을 쓴다. 통합 시험은 같은 파일 안에서 T7 계약(인덱스를 건드리지 않음)·T7-⑧ 다음에 IR-01 ②가 돌고, ②는 끝에 쓸 수 있는 인덱스·적용 기록 1줄을 되돌려 놓으므로 순서 의존이 없다.

낮음(막지 않음): (a) T10-① 앞 정규식 `CREATE INDEX (CONCURRENTLY )?IF NOT EXISTS …`는 파일 전체 텍스트에 걸려 주석 속 글에도 맞을 수 있다. 문장 단위로 보는 IR-01 ①과 실제 인덱스를 보는 T7-⑧·IR-01 ②가 막아 주므로 실질 위험은 없다. (b) IR-01 ②의 흉내는 0025가 마지막 파일이라는 가정에 기대며(0026이 생기면 순서 오류) 시험 담당이 이를 적어 두었다. (c) `update pg_index`는 시험 컨테이너 슈퍼유저 전용이라 실제 운영 DB에서는 못 쓰는 흉내이지만, 실제 끊김 뒤 상태(INVALID 인덱스·기록 없음)와 같은 상태를 만들고 시험은 일회용 컨테이너에서만 돈다.

**판정**: 통과(IR-01·IR-02 재현 시험이 지적의 틀린 꼴을 실제로 가른다).

## 시험 결과

구현 담당 `claude-ticket-merge-impl`(claude-opus-5-5), 2026-12-05. 시험 파일은 고치지 않았다(고정 커밋 `7450d852e`, 리뷰 반영 시험 `9e6089e9e` 그대로). 시험 이의 없음. 아래는 구현 리뷰 반영(IR-01~04) 뒤 다시 돌린 값이다.

| 게이트 | 명령(저장소 뿌리) | 결과 |
| --- | --- | --- |
| 타입 | `pnpm exec turbo run typecheck --filter=@peaket/ticket-svc`(그리고 `pnpm --filter @peaket/ticket-svc exec tsc --noEmit -p .`) | 통과(작업 7개 성공), 오류 0 |
| 단위(전체) | `pnpm --filter @peaket/ticket-svc test` | 파일 70개, 시험 596개 통과(리뷰 반영 시험 IR-01 ①·IR-02 ① 포함). 첫 실행에서 `tenant-rate-limit-wiring.test.ts` D-T50 ⑦ 하나가 7.8초 걸려 실패했고(이 묶음 밖, 시간 초과 흔들림) 그 파일 단독·전체 다시 실행 모두 통과 |
| 통합(Docker 잠금 `ticket-merge-impl` 안) | `pnpm exec turbo run build --filter=@peaket/ticket-svc^...` 뒤 `pnpm --filter @peaket/ticket-svc test:integration test-int/account-merge-reads.int.test.ts test-int/account-merge-start.int.test.ts test-int/ticket.int.test.ts` | 파일 3개, 시험 46개 통과(T7 8개·IR-01 ② 1개·T8 5개·회귀 `ticket.int` 32개). 첫 실행에서 T8-① 하나가 488ms에 실패했고(세 파일 동시, 출력을 남기지 못함) 바로 두 번 다시 돌린 세 파일 실행과 T8 파일 단독 실행은 모두 통과했다. 구현 리뷰가 흔들림으로 볼지 판단해 달라. 잠금은 끝나자 놓았고(03:30~03:33) 남은 시험 컨테이너 없음 |
| lint | `pnpm lint` | 통과(오류 0) |
| 문서 | `python -I -X utf8 tools/doc-check/check_all.py` | 오류 0(경고 14는 이 묶음 밖) |
| 마이그레이션 | `node tools/ci/migration-check.mjs check`, `node tools/ci/migration-check.mjs n1 --files services/ticket-svc/migrations/0025_ticket_payer_account_idx.sql` | 둘 다 통과. Squawk는 로컬에 없어 돌리지 않았다(CI 몫) |
| 장부 | `node tools/ci/ledger.mjs --batch F-05-11 --require` | 통과(자동 시험 13). 장부 범위에 I-T31 더하기는 감독 기록 몫(§10 6) |

- 마이그레이션 0025의 만들기 방식(감독 결정 D-1이 구현에 맡김): `ticket`은 쓰기가 많은 큰 표라 첫 줄 `-- peaket:no-transaction` + `CREATE INDEX CONCURRENTLY IF NOT EXISTS`로 썼다. 다른 서비스의 '운영 전이라 트랜잭션 안' 파일(purchase 0028 등)과 다르지만, 트랜잭션 안 `CREATE INDEX`는 Squawk `require-concurrent-index-creation`에 걸려 예외 등록(ops 0060·purchase 0048처럼)이 필요하고 동시 생성은 그것이 없다. 구현 리뷰 반영 뒤에는 끊긴 동시 생성을 다시 돌 수 있게 DROP을 먼저 따로 된 문장으로 두고, 인덱스는 두 칸 `(payer_account_id, event_id)`다(IR-01·IR-02).
- 실행 계획(계획 §4 'EXPLAIN 결과를 data.md §5.1에'): 같은 Docker 잠금 안에서 일회용 PostgreSQL 18에 마이그레이션 뒤 합성 20만 장(계정 2만·회차 500·마감 행 250)을 넣고 `EXPLAIN (ANALYZE, BUFFERS)`를 떴다. 리뷰 반영 뒤 두 칸 인덱스로 다시 떴고 `EXPLAIN (GENERIC_PLAN)`도 같은 모양이다(IR-03). 흡수 계정 찾기는 `ticket_wallet_idx`·`ticket_payer_account_idx` 두 `Bitmap Index Scan`의 `Append → Sort → Unique → Limit`(버퍼 26), 입장 중 회차는 `ticket_wallet_idx` `Bitmap Index Scan` + `entry_close` 해시 조인(버퍼 19)이다. data.md §5.1 두 줄에 적었고 3,500만 장 측정은 아직이다.
- 정본에 적은 것: `docs/features/identity.md` '계정 병합의 첫 구현'의 ticket-svc 줄, `docs/data.md` §5.1 두 줄과 `ticket.payer_account_id` 인덱스 설명, `docs/security/asvs/auth.md` 계정 병합 메모의 받는 쪽 한 줄.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-ticket-merge-plan | claude-opus-5-5 | 2026-12-05T02:25+09:00 | 2026-12-05T02:39+09:00 |
| test | claude-ticket-merge-test | claude-opus-5-5 | 2026-12-05T02:41+09:00 | 2026-12-05T03:27+09:00 |
| review | claude-ticket-merge-test-review | claude-sonnet-5-5 | 2026-12-05T02:56+09:00 | 2026-12-05T03:46+09:00 |
| impl | claude-ticket-merge-impl | claude-opus-5-5 | 2026-12-05T03:04+09:00 | 2026-12-05T03:36+09:00 |
| review | claude-ticket-merge-impl-review | claude-opus-5-5 | 2026-12-05T03:14+09:00 | 2026-12-05T03:39+09:00 |
