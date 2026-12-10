# 작업 계획: F-05-11-merge-purchase — purchase-svc 계정 병합 확인 gRPC(CheckAccountMerge)

- **무엇**: purchase-svc에 계약 `docs/api/proto/peaket/purchase/v1/account.proto` 11~51행의 `AccountMergeCheckService.CheckAccountMerge`(응답 `blocks`·`absorbed_orders`)를 구현하는 작업 목록이다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 정본 값은 옮겨 적지 않고 자리만 가리킨다. 정본에 없는 값은 [가정]으로 적는다.
- **쉬운 말**: 한 사람이 피켓 계정을 둘 만들었다가 하나로 합치려 하면(계정 병합), 회원 서비스(identity-svc)는 합치기 전에 구매·티켓·카탈로그 세 서비스에 '합치면 안 되는 까닭이 있나'를 묻는다. 구매 서비스(purchase-svc)가 답할 것은 셋과 숫자 하나다. ① 두 계정 가운데 하나가 지금 좌석을 잡아 두었나(좌석 홀드: 결제하는 동안 다른 사람이 가져가지 못하게 좌석을 잠시 잡아 두는 것) ② 지금 예매 화면 안에 있나(구매 세션: 대기열을 지나 좌석을 고르고 결제하는 동안 열려 있는 예매 창구) ③ 결제가 끝나지 않은 주문이 있나 ④ 없어질 쪽 계정(흡수 계정)의 주문이 몇 건이라 합친 뒤 '내 주문'에 함께 보이나. 지금 purchase-svc는 이 질문을 받는 입구가 아예 없어 gRPC(서비스끼리 부르는 원격 함수 호출)가 '구현 안 됨(UNIMPLEMENTED)'으로 답하고, identity는 답을 못 받았으니 병합 제안을 만들지 않는다. 그래서 데모·운영 모두 계정 병합이 되지 않는다.
- **한 줄 결론(먼저 읽을 것)**: 주문 쪽(③④)은 있는 인덱스로 바로 된다. 어려운 것은 ①②다. 좌석 홀드와 구매 세션은 좌석 Redis에 회차·세션 단위로만 있고 '이 계정의 홀드·세션'을 찾는 색인이 없다. 추천은 핫 경로(홀드 Lua·세션 열기)를 건드리지 않고, DB 홀드 원장 `seat_hold`에 계정 인덱스 하나를 더해 후보를 찾은 뒤 구매 세션만 좌석 Redis의 세션 키로 살아 있는지 확인하는 것이다('감독에게' 1·2). 마이그레이션 하나(`0049`)가 든다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/hungry-ishizaka-1c95e0`(가지 `claude/hungry-ishizaka-1c95e0`), 출발 develop `0e13fa64a`(계획 쓰는 동안 origin/develop이 `3515e4255`로 갔다. 그 사이 커밋은 roles-check·§8.6 문서뿐이라 이 계획의 코드 사실은 그대로다). 바로 앞 묶음 `docs/review/plans/F-05-11-merge.md`('감독에게' 1, 남은 몫 2)가 이 일을 다음 묶음으로 넘겼다.
- **묶음 ID와 차례**: 묶음 ID `F-05-11-merge-purchase`(추천, '감독에게' 7). 새 기능 행을 만들지 않고 BUILD_ORDER 기능 표의 F-05-11(**A등급**, 이미 판정에 '계정 병합 확인'과 `I-T31`이 있고 F-06-1 kind 병합 시험의 막힘을 맡은 행)에 붙인다. 그래서 `tools/ci/release-scope.mjs`의 `FEATURE_COUNT`와 v1 범위는 바꾸지 않는다. A등급 절차(ADR-0381, docs/architecture.md §8.6): 계획 → 시험(기준 트리에서 실패) → **시험 리뷰(새 세션)** → 반영 → 고정 → 구현 → **구현 리뷰(새 세션)** → 반영 → 고친 곳 다시 보기 → 게이트 → 기록. 계획 커밋 꼬리말 `Batch-Grade: A`. '리뷰' 절의 하위 절 제목은 글자 그대로 `### 시험 리뷰`·`### 구현 리뷰`이고 회차·반영·다시 보기는 그 아래 `####`로 적는다(§8.6 '계획 파일' 줄, 2026-12-05).
- **정본(자리만)**: 계약 `account.proto` 11~51행(부르는 쪽·데드라인 1초 [가정]·`MergeBlockReason` 세 값·`ref_id` 뜻·`absorbed_orders` 뜻), `docs/features/identity.md` 108행(병합 차단 사유: '진행 중인 온세일 좌석 홀드·구매 세션·결제 승인 대기 주문', 흡수 계정은 본인확인 전이라 홀드·구매 세션을 가질 수 없음은 107행)·129~134행(계정 병합의 첫 구현: purchase 사유를 `ACTIVE_PURCHASE_SESSION`·`PENDING_PAYMENT`로 옮김 131행, ticket 줄 132행이 본보기, '옮길 항목 수'의 purchase 주문 수 133행), `docs/planning/03-policies-glossary.md` 48행 POL-034('사건·원장 기록은 계정 묶음으로 조회해 내 주문에 함께 보인다', 막는 사유)·23행 POL-009(구매 세션의 최대 체류), ADR-0148 결정 3·4·6, `docs/features/seat-hold.md` §5 '시간 연장 정책'(1회 연장)·§6 '홀드 원장 적재의 첫 구현'(344~350행), `docs/features/payment.md` §3 상태 전이·§4.1 '탈퇴 참여자의 첫 구현'(641~649행, 같은 모양의 선례), `docs/data.md` §2 `seat_hold`(900행)·`purchase_order`(849행)·§3 `s:session:{jti}`·§5.1 쿼리-인덱스 표('좌석 비트맵 다시 만들기' 3786행, '탈퇴 참여자의 계정 주문 찾기' 3830행, '쓰기가 많은 표는 인덱스를 아낀다' 3841행)·파티션 표 규칙(3254~3266행), `docs/devops.md` §7.2 '파티션 표의 인덱스'(624행)·§7.3 Squawk(632~633행), 장부 `docs/review/ledger/identity.md` 108행 I-T31(세부 번호 없음).

## 감독에게

1. **[감독 결정 D-1] 좌석 홀드·구매 세션을 무엇으로 볼까(데이터 출처)**
   - 사실(코드·정본): 홀드는 좌석 Redis `s:{event:E}:hold:{seat}`(좌석 색인 키), 구매 세션은 `s:session:{jti}`(칸 `acct`·`event`·`max` 등, `services/purchase-svc/src/modules/inventory/adapters/purchase-session-lua.ts` 열기 Lua)와 회차별 정리 색인 `s:{event:E}:sessions`(멤버는 jti)에만 있다. 계정 → 홀드·세션 색인은 없다. 1인 한도 키 `s:{event:E}:quota:{account}`는 홀드와 묶인(팔린) 좌석을 함께 세어 '진행 중 홀드'를 가르지 못한다. DB 홀드 원장 `seat_hold`는 회차 ID 범위 월 파티션 표이고(마이그레이션 0000), 적재 소비자가 Stream → Kafka → DB로 비동기로 쓴다(`adapters/db/drizzle-seat-hold-ledger.ts`). 칸 `account_id`·`status`(HELD·RELEASED·EXPIRED)·`kind`(FAN·PRIORITY)·`held_at`·`expires_at`·`purchase_session_id`(0002)가 있지만 계정 인덱스는 없다(기본 키 `(event_id, seat_id, fencing_token)`과 `seat_hold_active_key`뿐).
   - 원장의 한계 셋(코드로 확인): ① 연장 Lua(`hold-lifecycle-lua.ts` `HOLD_EXTENSION_MS`, 1회 연장)는 Stream 항목을 내지 않아 원장 `expires_at`이 처음 만료 그대로다. ② 묶여(pin) 팔린 좌석의 홀드는 끝 사건이 없어 원장에 HELD로 남는다(다시 만들기의 `saleHolds`가 이 행을 읽는다, `drizzle-seat-rebuild.ts` 9행). 그래서 다시 만들기(RB-06)도 '살아 있는 홀드'를 `status = 'HELD' and expires_at > now()`로 본다(같은 파일 86~94행). ③ 적재는 몇 초 늦다(릴레이 1초 틱 + Kafka + 소비자).
   - 추천 (가) **원장 + 계정 인덱스 + 세션 키 확인**: 원장에 `(account_id, held_at)` 인덱스를 더하고('감독에게' 2), 최근 창 W([가정] 2시간, POL-009 최대 체류보다 넉넉하게) 안의 두 계정 행만 읽는다.
     - `SEAT_HOLD`: 그 창의 HELD·FAN 행 가운데 '원장 만료 + 1회 연장 길이 > 지금'인 (계정, 회차). 연장을 놓치지 않고, 팔린 좌석의 HELD 행은 처음 만료 + 연장 길이 뒤에는 세지 않는다(그 전에는 막는 쪽으로 센다).
     - `PURCHASE_SESSION`: 그 창의 FAN 행(상태 무관)에 적힌 구매 세션 ID마다 좌석 Redis `s:session:{jti}`를 있는 `RedisPurchaseSessionStore.read`로 읽어, 세션이 있고 계정이 같고 최대 체류 시각이 지금보다 뒤면 그 (계정, 회차). 핫 경로를 바꾸지 않고, 회차 색인을 훑지 않으며, 읽는 키 수는 후보 세션 수뿐이다.
     - 못 보는 것(남는 틈): 좌석을 한 번도 잡지 않은 빈 구매 세션. 그 세션에는 병합이 바꿀 상태가 없다(대표 계정 ID는 그대로이고, 흡수 계정은 본인확인 전이라 정본상 세션을 가질 수 없으며 가졌다면 identity의 `control.sessions-terminated`로 끝난다). 이 해석을 구현 커밋이 identity.md purchase 줄에 '남은 틈'으로 적는다.
     - PRIORITY(우선 구매 보류, 48시간 [가정])는 세지 않는다. 온세일 홀드가 아니고 구매 세션이 없으며(seat-hold §5 '우선 구매 보류'), 권리는 결제자(본인확인 계정 = 대표 쪽) 것이라 병합이 바꾸지 않는다. 막으면 대표 계정 병합이 최대 48시간 막힌다.
   - (나) 원장만, `PURCHASE_SESSION`은 내지 않는다: 위 `SEAT_HOLD`와 주문만 본다. Redis 읽기가 없어 가장 작다. 대신 '좌석을 놓고 다시 고르는 중'인 세션을 못 본다. 정본 '구매 세션' 사유와 계약 값 하나가 쓰이지 않는다(정본 줄 해석 바꾸기가 필요).
   - (다) 좌석 Redis에 계정 색인을 새로 둔다(세션 열기 뒤 `s:acct:{account}` 같은 키): 빈 세션까지 정확하지만 세션 열기(T=0에 몰리는 핫 경로)에 쓰기 하나와 그 실패 처리가 더해진다. 이 묶음 밖(감독 정리 목록 후보).
   - (라) 회차 목록 `s:ctl:events` × 세션 색인을 훑거나, Redis 한도 키와 DB `purchase_quota.used`의 차이로 홀드를 추정: 온세일 중 세션 수만큼 Redis를 읽고(1초 기한 안 위험), 한도 키는 판매 종료 + 1일에 사라지고 환불·다시 만들기와 어긋나 틀린다. 추천하지 않는다.
2. **[감독 결정 D-2] 원장 인덱스 마이그레이션의 방식**
   - 사실: purchase 마지막 마이그레이션은 `0048_compensation_failure_case.sql`이라 새 파일은 **`0049_seat_hold_account_held_idx.sql`**(develop `3515e4255`에서 확인, 다른 세션(F-03-8 `AuthorityDataService`)이 purchase 번호를 먼저 쓰면 구현 직전 다음 번호로 옮긴다). purchase는 drizzle 스냅샷·journal을 쓰고(0047·0048은 손으로 맞춤), `tools/ci/migration-check.mjs`가 이름·번호·journal·첫 줄 `-- peaket:no-transaction`·Squawk(`tools/ci/squawk.toml`, 예외는 `tools/ci/squawk-exceptions.json`에 까닭·`expiresAt`)·N-1 축소를 본다. 파티션 표 부모에는 `CREATE INDEX CONCURRENTLY`를 쓸 수 없다(devops §7.2 624행: 파티션마다 동시 생성 + 부모 `ON ONLY` + `ATTACH PARTITION`). 새 파티션은 `ensureMonthlyPartitions`가 `create table (like …)` 뒤 `attach partition`으로 붙이므로(`packages/platform/src/partitions.ts` 106~107행) 부모 인덱스가 있으면 붙일 때 같은 인덱스가 만들어진다.
   - 추천 (가) 트랜잭션 파일 하나에 `CREATE INDEX IF NOT EXISTS "seat_hold_account_held_idx" ON "seat_hold" USING btree ("account_id","held_at")`(부모에 걸면 있는 파티션마다 만들어진다) + Squawk 예외(`require-concurrent-index-creation`) 한 줄. 까닭: 운영 전이고(0028·0048·ops 0060과 같은 관례 'purchase는 운영 전이라 트랜잭션 안'), 파티션 이름이 날짜로 정해져 정적 파일이 파티션마다 `CONCURRENTLY`를 쓸 수 없다. 인덱스를 만드는 동안 원장 적재가 잠깐 기다릴 뿐이다(적재는 비동기). 운영 뒤 같은 일이 생기면 (나)로 한다.
   - (나) devops §7.2 정식: `-- peaket:no-transaction` 파일에 부모 `ON ONLY` + `scripts/migrate.mjs` `afterMigrate`에서 있는 파티션마다 `CREATE INDEX CONCURRENTLY` + `ALTER INDEX … ATTACH PARTITION`을 도는 플랫폼 도우미를 새로 만든다. 정본 꼴이지만 플랫폼 코드와 그 시험이 더해져 묶음이 커진다(ticket 묶음 IR-01처럼 끊긴 동시 생성의 INVALID 인덱스 처리까지 필요).
   - 쓰기 비용: `seat_hold`는 '인덱스를 아끼는 표'다(data.md §5.1 3841행). 이 인덱스로 홀드 한 번에 인덱스 항목이 둘 는다(HELD 넣기, 끝 사건의 상태 갱신. `status`가 부분 유일 인덱스 조건에 있어 갱신은 이미 HOT이 아니다). 쓰는 쪽은 홀드 Lua가 아니라 비동기 적재 소비자다. 0028(`purchase_order_account_idx`)과 같은 '계정으로 찾을 길이 달리 없다' 예외로 data.md에 적는다.
3. **[감독 결정 D-3] `PAYMENT_PENDING_ORDER`의 주문 상태**
   - 사실: 주문 상태는 열셋(data.md 854행, payment §3). 탈퇴 참여자는 한 문장으로 CREATED·AUTHENTICATED·ACCEPTED·RESERVED·UNKNOWN·AWAITING_DEPOSIT를 읽고(`drizzle-withdrawal-orders.ts` 11행 `WITHDRAWAL_OPEN`), 앞 다섯을 '결제 결과 대기'로 센다(`process-account-withdrawal.ts` 22행). APPROVED는 결제사 승인이 끝나고 발권만 남은 상태다.
   - 추천 (가): 여섯(`WITHDRAWAL_OPEN`과 같음, AWAITING_DEPOSIT 포함, APPROVED 제외). 정본 말은 '결제 승인 대기 주문'(POL-034 `PENDING_PAYMENT`)이고 가상계좌 입금 대기도 돈이 아직 들어오지 않은 결제 대기다. 같은 서비스에서 '열린 주문'의 뜻이 하나로 남는다. 대가: 입금 기한까지 병합이 막힌다(막는 쪽).
   - (나): 다섯(탈퇴의 '결제 결과 대기'와 같음). 입금 대기 주문은 탈퇴처럼 따로 처리할 길이 병합에는 없어 추천하지 않는다.
   - `ref_id` = 주문 ID(계약 43~44행). 블록은 주문마다 하나.
4. **[감독 결정 D-4] `absorbed_orders`에 무엇을 셀까**
   - 사실: 계약 49행은 '흡수 계정의 주문 수(대표 계정의 내 주문에 함께 보일 것)'. '내 주문'(`application/list-orders.ts`, `adapters/db/drizzle-order-history.ts` 89행)은 계정 묶음(`DrizzleMergedAccounts.accountIdsOf`: 최종 대표 + 그 대표에 흡수된 계정들)의 주문 가운데 EXPIRED만 빼고 보인다(`domain/order-history.ts` `historyVisible`). identity는 이 값을 `counts.orders`로 받아 `MergeProposal.moved.orders`에 더한다(`grpc-merge-checkers.ts` 49행, `domain/merge.ts` 101행).
   - 추천 (가): '내 주문'과 같은 기준. 흡수 계정의 계정 묶음(`accountIdsOf(흡수 계정)`, 앞서 흡수 계정에 합쳐진 계정 포함)의 주문 가운데 `historyVisible`인 것(EXPIRED만 뺌, 결제 대기 주문도 센다)을 센다. 규칙 함수를 다시 쓰므로 '내 주문'과 어긋나지 않는다. 상한은 두지 않는다(계정 묶음 하나의 주문 수, 인덱스 `purchase_order_account_idx`). 실제로는 흡수 계정이 본인확인 전이라 주문을 만들 수 없어(POL-001, I-T8) 거의 늘 0이다.
   - (나): 흡수 계정 ID 하나만 센다. 단순하지만 사슬 병합(A→B 뒤 B→C)에서 '내 주문'에 실제로 옮겨 보일 수와 다르다.
5. **[추천대로면 묻지 않아도 됨] 흡수 계정 사유·순서·상한·입력·실패**
   - identity는 purchase 사유 셋을 계정과 상관없이 막는 사유로만 옮긴다(`domain/merge.ts` 88~89행, 불변식 위반으로 보지 않는다). 그래서 purchase는 두 계정을 같은 규칙으로 보고, 흡수 계정에서 나온 사유를 따로 표시하지 않는다(계약에 그런 값이 없다). 흡수 계정의 홀드·세션·결제 대기는 정본상 불변식 위반이지만 SEV3로 올릴지는 identity 몫이다(남은 몫 3).
   - 응답 순서(§3 4), 사유마다 100개 [가정](ticket과 같은 꼴), 입력은 ticket과 같은 꼴(앞뒤 공백 제거·소문자로 맞춘 UUID, 같은 계정은 `INVALID_ARGUMENT`, 계약이 같은 모양이라 세 서비스가 같게 답한다. purchase 탈퇴 참여자는 대문자를 거절하지만 그 계약은 '소문자 UUID'를 적었고 이 계약은 적지 않았다), 실패는 모두 `INTERNAL`(빈 목록으로 답하지 않는다, ADR-0148 결정 4), 로그는 `errorSummary`만, 응답 `details`·로그에 계정 ID 없음.
6. **[추천대로면 묻지 않아도 됨] 호출자 확인**: `peaket.purchase.v1.AccountMergeCheckService`를 `start.ts`의 `startPurchaseGrpcServer` `internal.services`(서버 가로채기, 토큰만)에 넣고 처리기는 `caller`를 보지 않는다. identity 클라이언트가 `caller` 머리를 싣지 않기 때문이다(`grpc-merge-checkers.ts` 93행, 탈퇴 참여자 클라이언트는 싣는다). ticket 묶음 D-2와 같다. 메시 허용은 이미 있다(`deploy/platform/mesh/port-allow.yaml` 234행 `peaket.purchase.v1.AccountMergeCheckService: [identity-svc]`).
7. **[감독 결정 D-5] 어느 기능 행에 붙일까**
   - 사실: purchase 탈퇴 참여자(PRF-169)는 기능 표 행이 아니라 BAT-010 묶음 줄이다. 기능 표에서 계정 병합 확인과 I-T31을 든 행은 F-05-11(A, ticket 묶음이 붙음, 비고에 'F-06-1 kind 병합 시험의 UNIMPLEMENTED 막힘을 이 행이 맡았다')뿐이다. F-06-1(GAT-250)은 B다.
   - 추천 (가): F-05-11에 붙인다. 묶음 ID는 `F-05-11-merge`가 이미 쓰였으므로 **`F-05-11-merge-purchase`**. 장부 범위에 I-T31이 이미 있어 장부·`FEATURE_COUNT`·v1 범위를 바꾸지 않는다. 행 이름(현장 입장)과 어긋나는 것은 비고 한 구절로 밝힌다.
   - (나) 새 행(예 F-06-12 '계정 병합 확인(purchase)', A): 분류는 맞지만 같은 커밋에서 `tools/ci/release-scope.mjs` `FEATURE_COUNT`, `docs/release/v1-scope.md`·`.json` 분류 표를 함께 바꿔야 한다. 묶음 ID는 그대로 둔다(계획 파일 이름이 바뀌면 roles-check가 못 찾는다).
   - (다) F-06-1에 붙임: B행이라 A 절차·`Batch-Grade: A`와 맞지 않는다. 추천하지 않는다.
   - 시험 이름 꼴: `F-05-11-merge-purchase T<n>-<원문자> I-T31 …`. I-T31 바로 뒤에 원문자를 붙이지 않는다(ticket 계획 §5와 같은 까닭).
8. **[알림] bundle과 데모**: 합본(`services/bundle`)은 purchase를 `@peaket/purchase-svc/start`의 `start()`로 띄운다(`src/bundle.ts` 160행, 프로세스 나눔 모드는 `src/service-worker.ts` 45행). 데모 값은 `PEAKET_BUNDLE_MODE: split`이고 purchase 본체 프로세스가 50053을 연다(홀드 전용 프로세스는 `PEAKET_GRPC_PORT`를 지운다, service-worker 34~37행). 그래서 purchase `start.ts`만 고치면 합본에도 실린다. 다만 등록을 `if (database)` 안에 두므로 purchase DB 주소가 없는 프로세스에서는 계속 UNIMPLEMENTED다(막는 쪽). kind 다시 돌리기 전에 다시 빌드할 이미지는 `peaket/bundle:demo`다.
9. **[알림] 같은 파일을 고치는 다른 묶음**: F-03-8(OPS-400)이 `AuthorityDataService`를 purchase에 열 차례라(메시 허용 236행은 이미 있음) `start.ts`의 gRPC 등록·`internal.services` 목록과 마이그레이션 번호가 겹칠 수 있다. 구현 담당은 커밋 직전 develop을 보고 다시 쌓는다.

### 감독 결정 자리(감독이 채운다)

- D-1(데이터 출처): (가) 원장 + 계정 인덱스 + 세션 키 확인, PRIORITY 뺌, 창 2시간 [가정]. 빈 구매 세션을 못 보는 틈은 구현 커밋이 identity.md purchase 줄에 '남은 틈'으로 적고, 좌석 Redis 계정 색인((다))은 감독 정리 목록 후보로 넘긴다(감독 claude-purchase-merge-supervisor, 2026-12-05).
- D-2(마이그레이션 방식): (가) `0049` 트랜잭션 파일 + Squawk 예외 한 줄(`expiresAt`는 다른 운영 전 예외와 같은 꼴). 번호는 구현 직전 develop의 purchase 마지막 번호 다음으로 다시 확인한다. 운영 뒤 같은 일이면 (나).
- D-3(결제 대기 상태): (가) 여섯(`WITHDRAWAL_OPEN`과 같음, APPROVED 뺌).
- D-4(`absorbed_orders`): (가) '내 주문' 기준(흡수 계정의 계정 묶음, `historyVisible`, 상한 없음).
- D-5(맡을 행): (가) F-05-11, 묶음 ID `F-05-11-merge-purchase`, 새 행 없음(`FEATURE_COUNT`·v1 범위·장부 범위 그대로). 행 이름과 어긋남은 기록 때 비고 한 구절로 밝힌다.
- 5·6·8·9: 추천대로(두 계정 같은 규칙, 순서·사유마다 100 [가정]·입력·INTERNAL·`errorSummary`, `internal.services` 토큰만, 데모는 `peaket/bundle:demo` 다시 빌드, F-03-8과 `start.ts`·번호 겹침은 구현 직전 develop 위로 다시 쌓기). 리뷰 역할은 sonnet(전체 감독 할당량 지시).

## 계획

계획 담당 `claude-purchase-merge-plan`(claude-opus-5-5), 2026-12-05. 시험·제품 코드는 쓰지 않았다.

### 1. 범위와 비목표

- **끝내는 것**
  1. purchase-svc 업무 gRPC 포트에 `peaket.purchase.v1.AccountMergeCheckService`를 싣고 `CheckAccountMerge`가 §3 규칙대로 막는 사유 목록과 `absorbed_orders`를 돌려준다.
  2. 판정 규칙(도메인 함수), 읽기 포트, 메모리·Drizzle 어댑터 둘, 유스케이스, 받는 층, 시작 파일 조립(booking 모듈).
  3. (D-2 (가)) 마이그레이션 `0049`(원장 계정 인덱스)·스냅샷·journal·`schema.ts` 선언·Squawk 예외 한 줄.
  4. 구현 커밋이 정본에 적는다: `docs/features/identity.md` 129~134행 '계정 병합의 첫 구현'에 purchase-svc 줄(사유 셋의 판정·창·연장 여유·PRIORITY 뺌·상태 여섯·`absorbed_orders` 기준·순서·상한·남은 틈)과 ticket 줄 끝 'purchase-svc 쪽은 아직 없다'를 지움, `docs/data.md` `seat_hold.account_id` 설명과 §5.1 쿼리-인덱스 표 줄(원장 두 질의·주문 두 질의, 인덱스·`EXPLAIN` 모양·볼 것, 3841행 예외 한 구절), `docs/features/seat-hold.md` §6 원장 줄에 '계정 병합 확인도 원장을 읽는다'는 한 구절, `docs/security/asvs/auth.md` 계정 병합 통제 메모(268행 근처)에 'purchase-svc 받는 쪽은 내부 gRPC 토큰 가로채기, 계정 ID는 로그에 남기지 않음' 한 줄.
- **비목표(하지 않는 것)**
  - identity 쪽 변경(클라이언트 `caller` 머리, 흡수 계정 purchase 사유를 SEV3로 올리기). 계약(proto)은 바꾸지 않으므로 `gen`을 돌리지 않는다.
  - 좌석 Redis 계정 색인('감독에게' 1 (다)), 빈 구매 세션 찾기.
  - 새 지표·경보. 호출 수·실패는 플랫폼 gRPC 서버 지표가 세고, purchase-svc는 처리 실패 로그 한 줄만 남긴다.
  - 데모·배포 값(`deploy/`). 메시 허용은 이미 있고, 주소·포트·토큰은 F-06-1이 맞다고 확인했다.
  - core-svc의 같은 서비스, ticket-svc(앞 묶음에서 끝).

### 2. 지금 상태(2026-12-05, `0e13fa64a`에서 직접 확인)

| 무엇 | 자리 | 상태 |
| --- | --- | --- |
| 계약 | `account.proto` 11~51행, 생성물 `packages/contracts/src/gen/proto/`(`purchaseV1Account`) | 있다. 생성물에 `AccountMergeCheckService`가 이미 들어 있다(identity 클라이언트가 같은 것을 읽는다) |
| 받는 층 | `src/start.ts` 1144~1231행 업무 gRPC 목록 | `AccountMergeCheckService` 없음. `internal.services`는 EventRefund·FraudCancellation·WithdrawalParticipant 셋(1227행). 탈퇴 참여자는 `if (database)` 안(1178~1216행) |
| 패키지 함수 | `modules/booking/inbound/withdrawal-participant.grpc.ts` 21행 `withdrawalParticipantPackage()`, `booking-restriction.grpc.ts` 14행 | 같은 꼴로 `accountMergeCheckPackage()`를 둔다 |
| 홀드 원장 | `migrations/0000`(파티션 표, `seat_hold_active_key`), `0002`(`hold_id`·`purchase_session_id`), `0027`(`hold_limit`), 쓰기 `inventory/adapters/db/drizzle-seat-hold-ledger.ts`, 파티션 `scripts/migrate.mjs` `ensureMonthlyPartitions` | 계정 인덱스 없음. 연장은 원장에 없고 팔린 좌석 홀드는 HELD로 남는다('감독에게' 1) |
| 다시 만들기의 '살아 있는 홀드' | `inventory/adapters/db/drizzle-seat-rebuild.ts` 86~94행 | `status = 'HELD' and expires_at > now()`(이 묶음 규칙의 바탕) |
| 연장 길이 | `inventory/domain/hold-lifecycle.ts` 6행 `HOLD_EXTENSION_MS` | 있다. `inventory/index.ts`가 아직 내보내지 않는다 |
| 세션 읽기 | `inventory/adapters/redis-purchase-sessions.ts` 112행 `RedisPurchaseSessionStore.read(jti)` → `StoredSession`(`accountId`·`eventId`·`maxStayUntilMs`), 메모리 짝 `MemoryPurchaseSessionStore`, 시작 파일 340행 `sessionStore` | 있다. 그대로 다시 쓴다 |
| 주문 계정 인덱스 | `migrations/0028` `purchase_order_account_idx (account_id, id)` | 있다 |
| 열린 주문 상태 | `booking/adapters/db/drizzle-withdrawal-orders.ts` 11행 `WITHDRAWAL_OPEN`, `application/process-account-withdrawal.ts` 22행 | 여섯·다섯 |
| '내 주문' 기준 | `booking/domain/order-history.ts` 154행 `historyVisible`, `adapters/db/drizzle-merged-accounts.ts` `accountIdsOf`, 시작 파일 700행 | 있다 |
| identity 클라이언트 | `services/identity-svc/src/modules/session/adapters/grpc-merge-checkers.ts` 33~51행 `toCheckResult`, `domain/merge.ts` 84~95행 `mapBlocks` | 사유 접두 `MERGE_BLOCK_REASON_`을 떼고 모르는 사유면 MergeCheckUnavailable, `absorbed_orders`를 `counts.orders`로. `caller` 머리 없음 |
| 본보기 | ticket `src/modules/ticket/{domain/account-merge.ts,application/account-merge-check.ts,inbound/account-merge-check.grpc.ts,adapters/memory-account-merge-reads.ts,adapters/db/drizzle-account-merge-reads.ts}`, 시험 `services/ticket-svc/test/account-merge-*.test.ts`·`test-int/account-merge-*.int.test.ts` | 꼴·입력 검사·INTERNAL·실제 포트 시험 |
| purchase 시험 본보기 | `test-int/withdrawal-participant.int.test.ts`(실제 PostgreSQL, identity 실제 클라이언트를 상대 경로로 가져옴), `test-int/start-control-sync.int.test.ts`·`f021-sale-pause-control.int.test.ts`(실제 `start()` + Valkey + `PEAKET_GRPC_PORT`), `test/start-fraud-grpc.test.ts`(시작 파일 소스 경계), `test-int/purchase-migration.int.test.ts` | 쓸 수 있다(§5) |
| 합본 | `services/bundle/src/bundle.ts` 160행, `service-worker.ts` 34~45행, `deploy/envs/local/demo/bundle.yaml`(`split`, 50053) | purchase `start()`를 그대로 쓴다('감독에게' 8) |

### 3. 판정 규칙(정본 근거와 추천)

1. **창**: 유스케이스가 `Clock`에서 한 번 읽은 `nowMs`를 모든 판정에 쓴다. 원장은 `held_at > nowMs − MERGE_LEDGER_WINDOW_MS`([가정] 2시간, POL-009 최대 체류보다 길어야 한다)인 두 계정의 행만 본다. 창은 후보를 줄이는 값이고 판정 경계는 아니다(아래 2·3이 판정한다).
2. **`SEAT_HOLD`**(D-1 (가)): 창 안 `status = 'HELD'`·`kind = 'FAN'` 행을 (계정, 회차)로 묶어 가장 늦은 원장 만료를 구하고, `그 만료 + HOLD_EXTENSION_MS > nowMs`이면 블록 하나(`account_id` = 그 계정, `ref_id` = 회차 ID). 같은 회차의 좌석·홀드 여럿은 블록 하나, 두 계정이 같은 회차를 잡았으면 계정마다 하나. RELEASED·EXPIRED·PRIORITY는 세지 않는다. 연장 길이는 inventory 상수를 다시 쓴다(값을 새로 적지 않는다). 연장 여유를 SQL에 두지 않는다(규칙의 원천은 도메인 함수 하나, ticket M14와 같은 까닭).
3. **`PURCHASE_SESSION`**(D-1 (가)): 창 안 `kind = 'FAN'`이고 `purchase_session_id`가 있는 행(상태 무관)에서 겹침 없는 (계정, 회차, 세션 ID) 후보를 얻고, 세션 ID마다 세션 저장소 `read`로 읽어 '세션이 있고 `accountId`가 후보 계정과 같고 `maxStayUntilMs > nowMs`'면 살아 있다. 살아 있는 후보의 (계정, 회차)마다 블록 하나(`ref_id` = 회차 ID). 같은 회차 세션 여럿은 하나. 유휴 시한은 보지 않는다(정리 반복이 지우기 전의 짧은 틈은 막는 쪽으로 센다). 세션이 없거나(끝남·만료) 계정이 다르면 세지 않는다. `SEAT_HOLD`와 같은 (계정, 회차)여도 따로 낸다(겹침을 서로 지우지 않는다, identity가 같은 막는 사유로 합친다).
4. **`PAYMENT_PENDING_ORDER`**(D-3 (가)): 두 계정의 주문 가운데 상태가 CREATED·AUTHENTICATED·ACCEPTED·RESERVED·UNKNOWN·AWAITING_DEPOSIT인 것마다 블록 하나(`ref_id` = 주문 ID). 다른 일곱 상태(APPROVED·CONFIRMED·FAILED·EXPIRED·COMPENSATED·PARTIALLY_REFUNDED·REFUNDED)는 세지 않는다. 두 계정 ID만 본다(대표 계정에 앞서 흡수된 계정의 주문은 보지 않는다 [가정]).
5. **응답 순서(시험이 정확히 단언한다)**: `SEAT_HOLD` 전부 → `PURCHASE_SESSION` 전부 → `PAYMENT_PENDING_ORDER` 전부(계약의 enum 차례). 각 사유 안에서는 대표 계정 먼저, 그다음 흡수 계정, 계정 안에서는 `ref_id` 오름차순(소문자 UUID 글자 순 = PostgreSQL `uuid` 정렬).
6. **상한 [가정]**: 사유마다 블록 100개까지(`MERGE_BLOCKS_PER_REASON_MAX`). 넘으면 위 순서의 앞 100개. 합계로 자르지 않는다.
7. **`absorbed_orders`**(D-4 (가)): `accountIdsOf(흡수 계정)`의 주문 가운데 `historyVisible`(EXPIRED 아님)인 것의 수. 대표 계정의 주문은 세지 않는다. 블록 목록과 상관없이 늘 싣는다(없으면 0).
8. **블록이 없으면** `{ blocks: [], absorbed_orders: <수> }`.
9. **입력**: 두 칸 모두 UUID(앞뒤 공백 제거, 대소문자 무시 → 소문자로 견줌). 빈 값·공백만·UUID 아님 → `INVALID_ARGUMENT`. 정규화 뒤 두 계정이 같으면 `INVALID_ARGUMENT`. 잘못된 입력에서는 어떤 읽기도 부르지 않는다.
10. **실패**: 원장·주문 읽기, 계정 묶음 읽기, 세션 저장소 읽기 가운데 하나라도 던지면 → `INTERNAL`('계정 병합 확인에 실패했다'), 빈 목록으로 답하지 않는다(ADR-0148 결정 4). 오류 로그에는 메서드 이름과 플랫폼 `errorSummary(err)`만 싣고 계정 ID는 싣지 않는다. 응답 `details`에도 계정 ID가 없다.
11. **읽기 방식**: DB 질의 넷은 읽기 전용 트랜잭션 하나(연결 하나)에서 차례로 돈다. 문장 시간 한도 400ms [가정](탈퇴 참여자와 같은 꼴). 핫패스 풀(최대 16)을 쓰므로 연결을 여럿 잡지 않는다(ticket 묶음 IR-06: `Promise.all` 질의 둘이 새 연결 둘을 맺다 풀 대기 한도에 걸린 흔들림). 계정 묶음 읽기와 세션 읽기는 그 뒤에 한다. 세션 읽기는 후보 세션마다 한 번이고 함께 보내도 된다.
12. **인증**: 서버 가로채기(`internal.services`)가 내부 gRPC 공유 토큰(`PEAKET_INTERNAL_GRPC_TOKEN`)만 본다. 토큰이 없거나 틀리면 `UNAUTHENTICATED`. 처리기는 `caller`를 보지 않는다. local·ci에서 토큰이 설정되지 않으면 검사가 없다(플랫폼 `internalGrpcTokenFromEnv`).
13. **남은 틈(정본 줄에 적는다)**: 좌석을 잡지 않은 빈 구매 세션은 못 본다. 원장 적재 지연(보통 몇 초) 동안 새로 잡은 홀드는 못 본다(identity가 확정 직전에 다시 부르고, 병합 뒤 한도는 계정 묶음으로 센다, ADR-0148 결정 6). 팔린 좌석의 HELD 원장 행은 처음 만료 + 연장 길이까지 `SEAT_HOLD`로 센다(막는 쪽).

### 4. 공개 인터페이스(시험이 기댈 이름. 다르면 '시험 이의')

```ts
// services/purchase-svc/src/modules/booking/domain/account-merge.ts (새)
import type { OrderStatus } from './order.js';
export type MergeBlockReason = 'SEAT_HOLD' | 'PURCHASE_SESSION' | 'PAYMENT_PENDING_ORDER';
export interface MergeBlock { readonly reason: MergeBlockReason; readonly accountId: string; readonly refId: string }
/** 결제 대기로 세는 주문 상태 여섯(D-3 (가)) */
export const MERGE_PAYMENT_PENDING_STATUSES: readonly OrderStatus[];
export const MERGE_BLOCKS_PER_REASON_MAX: number; // 100 [가정]
export const MERGE_LEDGER_WINDOW_MS: number; // 2시간 [가정]
/** 원장 HELD·FAN 행을 (계정, 회차)로 묶은 것. latestExpiresAtMs = 그 묶음의 가장 늦은 원장 만료 */
export interface MergeHeldHold { readonly accountId: string; readonly eventId: string; readonly latestExpiresAtMs: number }
/** 원장 FAN 행(상태 무관)의 겹침 없는 (계정, 회차, 세션) */
export interface MergeSessionCandidate { readonly accountId: string; readonly eventId: string; readonly sessionId: string }
export interface MergePendingOrder { readonly accountId: string; readonly orderId: string }
/** §3 2~6. 세션 생존은 유스케이스가 판정해 aliveSessions로 넘긴다 */
export function mergeBlocksOf(i: {
  readonly primaryAccountId: string; readonly absorbedAccountId: string;
  readonly heldHolds: readonly MergeHeldHold[]; readonly aliveSessions: readonly MergeSessionCandidate[];
  readonly pendingOrders: readonly MergePendingOrder[]; readonly nowMs: number; readonly holdExtensionMs: number;
}): MergeBlock[];
/** §3 3의 생존 판정(세션 저장소가 읽은 값 → 참·거짓) */
export function mergeSessionAlive(c: MergeSessionCandidate, s: MergeSessionState | undefined, nowMs: number): boolean;
export interface MergeSessionState { readonly accountId: string; readonly eventId: string; readonly maxStayUntilMs: number }
/** 세션 저장소에서 쓰는 것만(운영은 inventory RedisPurchaseSessionStore, 시험은 MemoryPurchaseSessionStore가 모양으로 맞는다) */
export interface MergeSessionReads { read(sessionId: string): Promise<MergeSessionState | undefined> }
/** 읽기 포트(메모리·Drizzle 둘이 같은 계약을 통과한다). 계정 ID는 소문자 UUID */
export interface AccountMergeReads {
  /** held_at > sinceMs이고 HELD·FAN인 행을 (계정, 회차)로 묶어 가장 늦은 expires_at. 계정·회차 오름차순 */
  heldHolds(i: { readonly accountIds: readonly string[]; readonly sinceMs: number }): Promise<readonly MergeHeldHold[]>;
  /** held_at > sinceMs이고 FAN이며 purchase_session_id가 있는 행의 겹침 없는 (계정, 회차, 세션). 상태 무관 */
  sessionCandidates(i: { readonly accountIds: readonly string[]; readonly sinceMs: number }): Promise<readonly MergeSessionCandidate[]>;
  /** 그 계정의 MERGE_PAYMENT_PENDING_STATUSES 주문을 주문 ID 오름차순으로 limit개까지 */
  pendingOrders(i: { readonly accountId: string; readonly limit: number }): Promise<readonly MergePendingOrder[]>;
  /** accountIds의 주문 가운데 historyVisible인 것의 수 */
  visibleOrderCount(i: { readonly accountIds: readonly string[] }): Promise<number>;
}

// services/purchase-svc/src/modules/booking/application/account-merge-check.ts (새)
export class AccountMergeCheck {
  constructor(d: { readonly reads: AccountMergeReads; readonly sessions: MergeSessionReads; readonly accounts: MergedAccounts; readonly clock: Clock; readonly holdExtensionMs: number });
  /** 입력은 받는 층이 검사·소문자화한 UUID. §3 11의 차례로 읽고 mergeBlocksOf로 묶는다. 읽기 실패는 그대로 던진다 */
  check(i: { readonly primaryAccountId: string; readonly absorbedAccountId: string }): Promise<{ readonly blocks: readonly MergeBlock[]; readonly absorbedOrders: number }>;
}

// services/purchase-svc/src/modules/booking/inbound/account-merge-check.grpc.ts (새)
export function accountMergeCheckPackage(): { AccountMergeCheckService: grpc.ServiceClientConstructor };
export interface AccountMergeCheckUseCases { readonly check: AccountMergeCheck['check'] }
/** §3 9·10. 응답 { blocks: [{ reason: 'MERGE_BLOCK_REASON_<사유>', account_id, ref_id }], absorbed_orders }. 토큰은 서버 가로채기가 본다 */
export function accountMergeCheckHandlers(uc: AccountMergeCheckUseCases, onError: (method: string, err: unknown) => void): grpc.UntypedServiceImplementation;

// services/purchase-svc/src/modules/booking/adapters/memory-account-merge-reads.ts (새)
export class MemoryAccountMergeReads implements AccountMergeReads {
  putHold(h: { accountId: string; eventId: string; status: 'HELD' | 'RELEASED' | 'EXPIRED'; kind: 'FAN' | 'PRIORITY'; heldAtMs: number | null; expiresAtMs: number; sessionId?: string }): void;
  putOrder(o: { orderId: string; accountId: string; status: OrderStatus }): void;
}
// services/purchase-svc/src/modules/booking/adapters/db/drizzle-account-merge-reads.ts (새)
export class DrizzleAccountMergeReads implements AccountMergeReads { constructor(o: { database: Database; statementTimeoutMs?: number }) }
```

- `inventory/index.ts`가 `HOLD_EXTENSION_MS`를 내보낸다. `booking/index.ts`가 위 이름을 내보낸다. 시험은 `index.ts`나 파일 경로 어느 쪽으로 가져와도 된다.
- `start.ts`: `if (database)` 블록 안에서 `new AccountMergeCheck({ reads: new DrizzleAccountMergeReads({ database }), sessions: sessionStore, accounts: new DrizzleMergedAccounts({ database }), clock: systemClock, holdExtensionMs: HOLD_EXTENSION_MS })`, `grpcServices.push({ definition: accountMergeCheckPackage().AccountMergeCheckService.service, handlers: accountMergeCheckHandlers({ check: (i) => merge.check(i) }, (method, err) => service.logger.error({ err: errorSummary(err), method }, 'AccountMergeCheckService 처리 실패')) })`, `internal.services`에 `'peaket.purchase.v1.AccountMergeCheckService'`.
- `inventory/adapters/db/schema.ts`의 `seat_hold` 선언에 `index('seat_hold_account_held_idx').on(t.accountId, t.heldAt)`.
- Drizzle 질의 모양(추천, 구현이 정한다): `heldHolds` = `select account_id, event_id, max(expires_at) from seat_hold where account_id = any($1::uuid[]) and held_at > $2 and status = 'HELD' and kind = 'FAN' group by account_id, event_id order by account_id, event_id`, `sessionCandidates` = `select distinct account_id, event_id, purchase_session_id from seat_hold where account_id = any($1::uuid[]) and held_at > $2 and kind = 'FAN' and purchase_session_id is not null`, `pendingOrders` = `select id, account_id from purchase_order where account_id = $1 and status in (…여섯) order by id limit $2`, `visibleOrderCount` = `select count(*) from purchase_order where account_id = any($1::uuid[]) and status <> 'EXPIRED'`. 상태 목록은 도메인 상수에서 만든다(SQL에 따로 적지 않는다, 탈퇴 참여자의 글자 목록과 다르게).
- 기대 실행 계획(측정 전 추정, 구현이 `EXPLAIN (GENERIC_PLAN)`과 합성 데이터 `EXPLAIN (ANALYZE, BUFFERS)`로 확인해 data.md §5.1에 적는다): 원장 두 질의는 회차 조건이 없어 파티션 가지치기가 없고 `Append` 아래 파티션마다 `Index Scan using seat_hold_<파티션>_account_id_held_at_idx`(`Index Cond: account_id = ANY($1) AND held_at > $2`, `Filter: status·kind`)다. 파티션은 회차 생성 달 단위이고 판매 종료 + 90일 [가정] 뒤 지우므로 수가 많지 않다(data.md 3262행). 계정 둘 × 파티션마다 몇 쪽이라 1초 기한보다 훨씬 작다. 주문 두 질의는 `Index Scan using purchase_order_account_idx`(`Filter: status`)이고 계정 하나의 주문 수만큼이다.

### 5. 판정 항목별 시험

- 시험 이름 꼴: `F-05-11-merge-purchase T<n>-<원문자> I-T31 …`(예 `F-05-11-merge-purchase T1-③ I-T31 원장 만료 + 연장 길이에 닿으면 좌석 홀드로 세지 않는다`). 장부(`tools/ci/ledger.mjs`)는 이름 속 `I-T31`을 찾는다.
- 단언 값은 정본에서 가져오고 코드 상수를 가져오지 않는다: 연장 길이는 seat-hold §5 '시간 연장 정책'의 값을 시험 안에 숫자로 적고, 창 2시간·상한 100도 숫자로 적는다([가정] 값이라 계획 §3을 근거로 적는다). 시계는 플랫폼 `fakeClock`. 시각은 정본 예와 다른 값(예 `2026-12-19T19:43:00+09:00`). 고정 대기 금지(`.claude/skills/peaket-test-antipatterns/SKILL.md`).
- 응답은 목록 전체와 `absorbed_orders`를 `toEqual`로 단언한다(순서·개수·칸). '블록이 있다'만 보지 않는다.
- 계정 ID 크기 차례: 앞 묶음 RV-02 교훈대로 '대표 먼저'를 가르는 시험 하나는 흡수 계정 ID가 글자 순으로 앞서게 잡는다.

| 시험 | 판정(§3) | 파일 | Docker | 기준 트리 처음 기대 |
| --- | --- | --- | --- | --- |
| `T1-①~⑧` 좌석 홀드 | 대표 계정 HELD·FAN 행, 지금 = T: ① 원장 만료 = T + 1ms → 회차 블록 ② 원장 만료 = T − 연장 길이 + 1ms(연장했으면 아직 살아 있음) → 블록 ③ 원장 만료 = T − 연장 길이 → 0 ④ RELEASED·EXPIRED(만료가 미래여도) → 0 ⑤ PRIORITY HELD → 0 ⑥ 같은 회차 좌석 셋·홀드 둘(만료가 다름) → 블록 하나, 늦은 만료로 판정(이른 것은 ③ 경계 밖, 늦은 것은 안) ⑦ 두 회차 → 회차 ID 오름차순 둘 ⑧ 두 계정이 같은 회차 → 계정마다 하나, 대표 먼저 | `test/account-merge-check-grpc.test.ts`(실제 gRPC 포트 + `MemoryAccountMergeReads` + 메모리 세션 저장소 + 메모리 계정 묶음 + `fakeClock`) | 불필요 | 모듈 없음(세지 않음) |
| `T2-①~⑧` 구매 세션 | 대표 계정 FAN 행(RELEASED, 세션 S): ① S가 살아 있음(계정 같음, 최대 체류 = T + 1ms) → 회차 블록 ② 최대 체류 = T → 0 ③ S 없음 → 0 ④ S의 계정이 다름 → 0 ⑤ 행에 세션 ID 없음·PRIORITY → 후보 아님(세션 저장소 호출 0) ⑥ 같은 회차 세션 둘 다 살아 있음 → 블록 하나 ⑦ HELD 행이면서 세션도 살아 있음 → `SEAT_HOLD`와 `PURCHASE_SESSION` 둘 다 ⑧ 창 경계: held_at = T − 2h → 후보 아님, T − 2h + 1ms → 후보(세션 읽기 1회) | 같은 파일 | 불필요 | 모듈 없음 |
| `T3-①~④` 결제 대기 주문 | ① 여섯 상태 각각 → 그 주문 ID 블록 ② 일곱 상태 각각 → 0 ③ 대표 둘·흡수 하나 → 대표(주문 ID 오름차순) 다음 흡수. 이 시험만 흡수 계정 ID가 글자 순으로 앞선다 ④ 제3 계정 주문 → 0 | 같은 파일 | 불필요 | 모듈 없음 |
| `T4-①~⑤` 흡수 계정 주문 수 | ① 흡수 계정의 CONFIRMED·REFUNDED·CREATED 하나씩 → 3(결제 대기도 센다) ② EXPIRED → 세지 않음 ③ 대표 계정 주문 → 세지 않음 ④ 앞서 흡수 계정에 합쳐진 계정 X의 주문 → 센다(메모리 계정 묶음에 X → 흡수 계정) ⑤ 아무것도 없으면 `absorbed_orders: 0`이고 칸이 있다 | 같은 파일 | 불필요 | 모듈 없음 |
| `T5-①~④` 순서·상한·글자 | ① 세 사유가 다 있으면 `SEAT_HOLD` → `PURCHASE_SESSION` → `PAYMENT_PENDING_ORDER` ② 결제 대기 주문 정확히 100 + 좌석 홀드 하나 → 블록 101(합계로 자르지 않음) ③ 대표 계정 결제 대기 주문 101 → 앞 100(주문 ID 오름차순), 좌석 홀드 회차 101 → 앞 100 ④ 사유 글자는 정확히 `MERGE_BLOCK_REASON_SEAT_HOLD`·`MERGE_BLOCK_REASON_PURCHASE_SESSION`·`MERGE_BLOCK_REASON_PAYMENT_PENDING_ORDER`, 아무것도 없으면 `{ blocks: [], absorbed_orders: 0 }` | 같은 파일 | 불필요 | 모듈 없음 |
| `T6-①~④` 입력 | ① 빈 값·칸 없음·공백만·UUID 아님(각 칸) → `INVALID_ARGUMENT` ② 두 계정이 같음(대소문자·앞뒤 공백만 다른 것 포함) → `INVALID_ARGUMENT` ③ ①②에서 읽기 포트·세션 저장소·계정 묶음 호출 0(호출 수 세는 짝 감싸기, 올바른 입력이면 실제로 세는지도 함께 단언) ④ 대문자·앞뒤 공백 UUID는 받아 소문자와 같은 결과 | 같은 파일 | 불필요 | 모듈 없음 |
| `T7-①~③` 실패는 막는 쪽 | ① 읽기 넷·세션 읽기·계정 묶음 읽기가 각각 던지면 `INTERNAL`이고 `OK`+빈 목록이 아니다 ② `details`에 두 계정 ID가 없고 `onError`가 메서드 이름 `CheckAccountMerge`로 한 번 불린다. 던진 오류 글에 계정 ID를 넣어(드라이버 오류 흉내) 새지 않는지 본다 ③ 세션 후보가 있을 때만 세션 읽기를 부른다(후보 0이면 세션 저장소가 던지게 해도 `OK`) | 같은 파일 | 불필요 | 모듈 없음 |
| `T8-①~⑧` 읽기 포트 계약(메모리) | 공용 계약 `test/account-merge-reads-contract.ts`를 `MemoryAccountMergeReads`로: ① `heldHolds` HELD·FAN만, (계정, 회차)마다 한 줄, 가장 늦은 만료 ② `held_at` 창 경계(= since 제외, since + 1ms 포함), `held_at` 없는 행 제외 ③ 묻지 않은 계정 제외 ④ `sessionCandidates` 상태 무관·FAN만·세션 ID 없는 행 제외·겹침 없음·창 경계 ⑤ `pendingOrders` 여섯 포함·일곱 제외·주문 ID 오름차순·limit 경계(개수 −1·개수·+1) ⑥ 다른 계정 주문 제외 ⑦ `visibleOrderCount` EXPIRED만 제외·여러 계정 합·0 ⑧ 만료·창 판정을 포트가 하지 않는다(만료가 이미 지난 HELD 행도 낸다, 연장 여유는 도메인 몫) | `test/account-merge-reads.test.ts` | 불필요 | 모듈 없음 |
| `T9-①~⑪` 읽기 포트 계약(실제 PostgreSQL)과 인덱스 | 같은 계약 ①~⑧을 `DrizzleAccountMergeReads`로(마이그레이션 `migratePurchase` + `ensureSeatHoldPartitions`, 심기는 SQL `insert into seat_hold`·주문은 `test-int/order-fixtures.ts`의 주문 전이 함수). ⑨ `pg_indexes`에 부모 `seat_hold_account_held_idx`(칸 `(account_id, held_at)`)가 있고 `pg_index.indisvalid` ⑩ 마이그레이션 뒤 새로 만든 달 파티션에도 같은 칸의 인덱스가 붙어 있다(`pg_inherits`로 부모 인덱스에 이어짐) ⑪ 문장 시간 한도: `statementTimeoutMs: 1`로 만든 어댑터가 `pg_sleep`이 든 잠금 대기 없이도 시간 초과를 던진다(빈 목록이 아니다) | `test-int/account-merge-reads.int.test.ts` | 필요 | 모듈·인덱스 없음 |
| `T10-①~⑥` 시작 파일(실제 서버) | `start()`를 실제 PostgreSQL·Valkey·`PEAKET_ENV: 'ci'`·`PEAKET_INTERNAL_GRPC_TOKEN`·`PEAKET_GRPC_PORT`로 띄운다(본보기 `test-int/start-control-sync.int.test.ts`). 클라이언트 둘: ⓐ identity와 같은 방법(플랫폼 `createGrpcClient`, `internalToken`만, `caller` 없음)의 날 응답, ⓑ identity의 실제 `GrpcMergeChecker('purchase', 주소)`(상대 경로 가져오기, `withdrawal-participant.int.test.ts`와 같은 꼴). ① 원장 HELD 행(만료 = 지금 + 5분)·원장 RELEASED 행 + 같은 세션을 `RedisPurchaseSessionStore.open`으로 연 살아 있는 세션·CREATED 주문·흡수 계정 X 묶음의 CONFIRMED 주문을 심으면 ⓐ가 세 사유를 그 순서로, `absorbed_orders`를 정확히 준다 ② 같은 상태에서 ⓑ가 `{ blocks: [purchase SEAT_HOLD, PURCHASE_SESSION, PAYMENT_PENDING_ORDER], counts: { orders } }`이고 identity `mapBlocks`가 `ACTIVE_PURCHASE_SESSION`·`PENDING_PAYMENT`, 불변식 위반 거짓 ③ 토큰 없음·틀린 토큰 → `UNAUTHENTICATED` ④ 심은 것 없음 → `{ blocks: [], absorbed_orders: 0 }`이고 ⓑ가 MergeCheckUnavailable을 던지지 않는다 ⑤ 장애 주입: `alter table seat_hold rename to seat_hold_t10`이면 `INTERNAL`, 로그 출력(`logDestination`)에 'AccountMergeCheckService 처리 실패' 한 줄이 있고 전체 로그에 두 계정 ID가 없다. 되돌린 뒤 같은 호출이 다시 `OK` ⑥ 같은 꼴로 세션 저장소 장애: Valkey 컨테이너를 멈추지 않고, 그 세션 키를 해시가 아닌 형(`SET`)으로 덮어 읽기가 WRONGTYPE으로 던지게 하면 `INTERNAL`, 지우면 다시 `OK` | `test-int/account-merge-start.int.test.ts` | 필요 | **①②③④ 실패**: 모두 `UNIMPLEMENTED`(kind 2차 창의 purchase 결함과 같은 모양) |
| `T11-①` 시작 파일 소스 경계 | Docker 없는 CI 지킴이(본보기 `test/start-fraud-grpc.test.ts`): `start.ts`(주석 뺀 코드)에서 `accountMergeCheckPackage().AccountMergeCheckService.service`를 `grpcServices.push` 안에서 올리고, 그 위치가 `if (database)` 블록 안이며, `internal.services` 배열에 `'peaket.purchase.v1.AccountMergeCheckService'`가 있고, 처리 실패 로그가 `err: errorSummary(`를 쓰고(`err` 키 값이 `errorSummary(` 호출이 아닌 꼴은 실패), 올린 뒤에 `services: grpcServices`로 서버를 연다 | `test/account-merge-start-wiring.test.ts` | 불필요 | **실패**(정의·목록에 없음) |
| `T12-①~③` 마이그레이션(D-2 (가)) | ① `migrations/0049_seat_hold_account_held_idx.sql`이 있다(`existsSync`를 먼저 단언), 첫 줄이 `-- peaket:no-transaction`이 아니고, 실행기 `readMigrationFiles`가 읽은 문장에 `CREATE INDEX IF NOT EXISTS "seat_hold_account_held_idx" ON "seat_hold"`·칸 `("account_id","held_at")`이 있으며 `ON ONLY`·`CONCURRENTLY`가 없다 ② `meta/_journal.json`에 `0049_seat_hold_account_held_idx` 태그가 있다 ③ `inventory/adapters/db/schema.ts` 선언이 `.on(t.accountId, t.heldAt)`이고 `tools/ci/squawk-exceptions.json`에 이 파일의 `require-concurrent-index-creation` 예외와 `expiresAt`이 있다 | `test/migration-0049.test.ts` | 불필요 | **실패**(파일 없음) |

- 틀린 구현 표본(시험 리뷰가 시험이 잡는지 읽어 본다):

| # | 결함 | 잡아야 할 시험 |
| --- | --- | --- |
| M1 | 좌석 홀드를 원장 만료 > 지금으로만 본다(연장을 놓침) | T1 ② |
| M2 | 연장 여유를 SQL과 도메인 두 곳에 두거나 SQL에서 만료로 거른다 | T8 ⑧, T9 같은 칸 |
| M3 | `<`·`<=`를 바꾼다(만료 + 연장, 세션 최대 체류, 창) | T1 ②③, T2 ①②⑧, T8 ②④ |
| M4 | PRIORITY 보류를 센다 | T1 ⑤, T2 ⑤, T8 ① |
| M5 | 구매 세션을 원장 HELD 행에서만 찾는다(놓은 뒤 다시 고르는 세션을 놓침) | T2 ① |
| M6 | 세션 생존에서 계정을 견주지 않는다 | T2 ④ |
| M7 | 세션 키가 있기만 하면 산다고 본다(최대 체류를 보지 않음) | T2 ② |
| M8 | 결제 대기를 다섯으로(AWAITING_DEPOSIT 빠짐) 하거나 APPROVED를 넣는다 | T3 ①②, T8 ⑤ |
| M9 | `absorbed_orders`에 대표 계정을 더하거나 흡수 계정 하나만 세거나 EXPIRED를 센다 | T4 ②③④ |
| M10 | 사유 안 정렬을 계정 ID 글자 순으로 한다(대표 먼저가 아님) | T3 ③ |
| M11 | 상한을 사유 합계로 건다 | T5 ② |
| M12 | 읽기 실패를 빈 목록으로 삼킨다 | T7 ①, T10 ⑤⑥ |
| M13 | 처리기가 `caller: 'identity-svc'`를 요구한다 | T10 ①② |
| M14 | `internal.services`에 넣지 않는다 | T10 ③, T11 |
| M15 | 오류 로그에 `err`를 그대로 실어 드라이버 매개변수(계정 ID)가 남는다 | T10 ⑤, T11 |
| M16 | 사유 글자를 접두 없이 보내거나 `absorbed_orders`를 빼먹는다(identity가 모르는 사유로 503, 주문 수 0) | T5 ④, T10 ② |
| M17 | 질의를 `Promise.all`로 여러 연결에 흩는다 | 시험으로 단언하지 않는다(§3 11, 구현 리뷰가 본다) |
| M18 | 부모에 `ON ONLY`만 걸고 있는 파티션에 붙이지 않는다 | T9 ⑨⑩, T12 ① |
| M19 | 등록을 `if (database)` 밖에 두어 DB 없는 프로세스에서 늘 실패한다(또는 반대로 등록을 빠뜨린다) | T11 |

- 장부: F-05-11 행 장부 범위에 I-T31이 이미 있으므로 `node tools/ci/ledger.mjs --batch F-05-11 --require`가 그대로 통과해야 한다(이 묶음이 purchase-svc 증거를 더한다).

### 6. 바뀔 파일(구현 담당, 시험 파일 제외)

| 파일 | 할 일 |
| --- | --- |
| `services/purchase-svc/src/modules/booking/domain/account-merge.ts` | 새. §4 형·상수·`mergeBlocksOf`·`mergeSessionAlive`·포트 |
| `services/purchase-svc/src/modules/booking/application/account-merge-check.ts` | 새. `AccountMergeCheck` |
| `services/purchase-svc/src/modules/booking/inbound/account-merge-check.grpc.ts` | 새. `accountMergeCheckPackage`·`accountMergeCheckHandlers` |
| `services/purchase-svc/src/modules/booking/adapters/memory-account-merge-reads.ts` | 새 |
| `services/purchase-svc/src/modules/booking/adapters/db/drizzle-account-merge-reads.ts` | 새 |
| `services/purchase-svc/src/modules/booking/index.ts`, `src/modules/inventory/index.ts` | 내보내기(inventory는 `HOLD_EXTENSION_MS`) |
| `services/purchase-svc/src/modules/inventory/adapters/db/schema.ts` | `seat_hold` 인덱스 선언 |
| `services/purchase-svc/migrations/0049_seat_hold_account_held_idx.sql`, `meta/0049_snapshot.json`, `meta/_journal.json` | (D-2 (가)) 새·더함. 머리 주석에 0028과 같은 '계정으로 찾을 길이 달리 없다'·'운영 전이라 트랜잭션 안' 까닭 |
| `tools/ci/squawk-exceptions.json` | 0049 예외 한 줄(까닭·`expiresAt`) |
| `services/purchase-svc/src/start.ts` | 조립·`grpcServices`·`internal.services`·`errorSummary` |
| `docs/features/identity.md`(129~134행 근처) | purchase 줄(§3 규칙과 남은 틈, '추천 적용 2026-12-05, F-05-11-merge-purchase'), ticket 줄의 'purchase-svc 쪽은 아직 없다' 지움 |
| `docs/data.md` | `seat_hold.account_id` 설명, §5.1 네 줄(인덱스·`EXPLAIN` 모양·볼 것), 3841행 '인덱스를 아낀다'의 예외 한 구절 |
| `docs/features/seat-hold.md` §6 원장 줄 | '계정 병합 확인이 계정 인덱스로 원장을 읽는다' 한 구절 |
| `docs/security/asvs/auth.md` | 계정 병합 통제 메모 한 줄(§1 4) |
| 이 계획 파일 '시험 결과'·담당 표 | 구현 담당 |

### 7. 정할 것과 추천

'감독에게' 1~7(D-1~D-5와 5·6)과 §3의 추천이 전부다: 원장 창 2시간 [가정], 연장 여유는 inventory 상수 재사용, PRIORITY 뺌, 세션 생존은 계정·최대 체류로, 결제 대기 여섯, `absorbed_orders`는 '내 주문' 기준, 상한 사유마다 100 [가정], 같은 계정 둘은 `INVALID_ARGUMENT`, 질의는 연결 하나·문장 한도 400ms [가정], 새 지표 없음. 메모리 어댑터는 시험·계약 짝 전용이다(`start()`는 늘 Drizzle과 Redis 세션 저장소). 구현 커밋이 이 추천을 정본(§6의 identity.md 줄)에 '추천 적용 2026-12-05, F-05-11-merge-purchase'로 적는다. ADR은 새로 쓰지 않는다(0028의 계정 인덱스 예외와 ticket 묶음처럼 정본 줄에 적는다. 감독이 원장 인덱스를 ADR로 남기라 하면 구현 커밋에 더한다).

### 8. 게이트(구현 담당이 돌린다, 저장소 뿌리 기준)

1. `pnpm exec turbo run typecheck --filter=@peaket/purchase-svc --filter=@peaket/bundle`(Windows에서 `pnpm-native.exe`가 막히면 패키지별 `corepack pnpm --filter <패키지> exec tsc --noEmit`, 까닭을 적는다). 시험이 identity-svc 원본을 상대 경로로 읽으므로 identity를 고치지 않아도 purchase 타입 검사가 그 파일을 함께 본다.
2. purchase-svc 단위 전체: `pnpm --filter @peaket/purchase-svc test`(실패 0).
3. 통합(Docker 잠금 안에서 한 번에 하나, 끝나면 시험이 띄운 컨테이너를 `docker rm -f -v`로 지운다): `pnpm exec turbo run build --filter=@peaket/purchase-svc^...` 뒤 `pnpm --filter @peaket/purchase-svc test:integration test-int/account-merge-reads.int.test.ts test-int/account-merge-start.int.test.ts`. 회귀로 `test-int/purchase-migration.int.test.ts test-int/seat-hold-ledger.int.test.ts test-int/seat-rebuild.int.test.ts test-int/withdrawal-participant.int.test.ts`.
4. `pnpm lint`(층 의존 방향 포함, booking → inventory는 `index.ts`로만).
5. `node tools/ci/migration-check.mjs check`, `node tools/ci/migration-check.mjs n1 --files services/purchase-svc/migrations/0049_seat_hold_account_held_idx.sql`(Squawk가 로컬에 없으면 CI 몫이라 적는다).
6. `python -I -X utf8 tools/doc-check/check_all.py`(오류 0).
7. `node tools/ci/ledger.mjs --batch F-05-11 --require`(통과).
8. 계약을 바꾸지 않으므로 `gen:check`는 돌리지 않는다.

### 9. 자주 놓친 결함(§8.6 4, 시험·구현 지시문에 넣는다)

이 묶음에 걸리는 것: 돌려준 목록 전체·순서·`absorbed_orders` 단언, 경계 양쪽(`<`·`<=`, 0·100·101, 창 = since), 시간 경계는 −1ms와 경계를 가짜 시계로 재고 정본 값(연장 길이)을 적되 [가정] 값(창 2시간, 상한 100)은 계획을 근거로, 목록 밖 값마다 거부(주문 상태 열셋, 홀드 상태·종류, 토큰 없음·틀림), 세 상태의 가운데 값(세션 없음·최대 체류 지남·계정 다름), 판정 함수만이 아니라 바깥 경계(실제 gRPC 포트·실제 `start()`·identity 실제 클라이언트), 두 곳에 나뉜 규칙은 따로 잡기(원장 후보 거르기는 T8·T9, 연장 여유는 T1, M2), 시작 파일 조립을 따로 띄우기(T10·T11), 장애 주입은 끊김과 되돌림을 둘 다 단언(T10 ⑤⑥), 부르는 쪽이 결과를 쓰는지(T10 ②가 identity `toCheckResult`·`mapBlocks`까지 본다), 마이그레이션이 새 파티션에도 이어지는지(T9 ⑩). 표본 M1~M19가 각 항목의 틀린 구현이다.

### 10. 차례

1. 감독: D-1~D-5를 '감독 결정 자리'에 적는다(추천대로면 그 뜻 한 줄).
2. 시험 담당: §5 시험을 쓰고 기준 트리 실패를 '실패 확인'에 적는다.
3. 시험 리뷰(새 세션, `Review-Of: test`) → 지적은 시험 담당이 `Fix-By: test`로 고치고 리뷰가 확인 → 시험 고정.
4. 구현 담당: §6 → §8 게이트 → '시험 결과'.
5. 구현 리뷰(새 세션, 시험 리뷰와 다른 세션, `Review-Of: impl`, ADR-0381) → 반영 → 고친 곳 다시 보기.
6. 감독(기록): BUILD_ORDER F-05-11 행 비고에 'F-05-11-merge-purchase: purchase-svc CheckAccountMerge(좌석 홀드·구매 세션·결제 대기 주문, 흡수 계정 주문 수, 마이그레이션 0049)' 한 구절. `FEATURE_COUNT`·v1 범위·장부 범위는 그대로(D-5 (가)).
7. 감독: F-06-1의 막힌 kind 시험을 다시 돈다(남은 몫 1).

### 11. 남은 몫과 남은 위험(이 묶음이 하지 않는 것)

1. **F-06-1 kind 시험 다시 돌리기(감독)**: `tools/local/e2e/notify-f061.e2e.mjs`의 `N-T23 ⑥`·`POL-034 ①` 두 건, 무대는 BAT-087 로컬 데모 클러스터 `lane4-demo`(F-06-1.md 306행). 다시 빌드할 이미지는 `peaket/bundle:demo`다('감독에게' 8). 이 묶음과 F-05-11-merge가 모두 들어가면 세 서비스 가운데 core만 남는다. core는 같은 서비스가 이미 있다(`services/core-svc/src/grpc-services.ts`).
2. **빈 구매 세션**: 좌석 Redis 계정 색인('감독에게' 1 (다)), 감독 정리 목록 후보.
3. **흡수 계정의 purchase 사유를 불변식 위반(SEV3)으로**: identity `mapBlocks`가 `account_id == 흡수 계정`인 purchase 블록을 따로 볼지. identity 몫, 정리 목록 후보.
4. **identity 클라이언트 `caller` 머리**: 더하면 세 서비스가 호출자까지 볼 수 있다(ticket 묶음 남은 몫 4와 같음).
5. **운영 전 마이그레이션 관례**: D-2 (가)는 운영 전이라 된다. 운영 뒤 파티션 표 인덱스는 devops §7.2 정식 꼴과 `afterMigrate` 도우미가 필요하다(정리 목록 후보).
6. **남은 위험**: 원장 적재가 멈추면(Kafka·소비자 장애) 그동안 잡은 홀드를 못 봐 병합이 열린다. 그 장애는 원장 적재 경보가 따로 잡고, 대표 계정의 홀드는 병합이 바꾸지 않으며(흡수 계정은 정본상 홀드가 없다), 병합 뒤 한도는 계정 묶음으로 센다(ADR-0148 결정 6). 원장 인덱스의 쓰기 비용(홀드마다 인덱스 항목 둘)은 측정 창(K1·K7)에서 원장 적재 지연으로 드러난다. 이 묶음은 재지 않는다.

## 실패 확인

(시험 담당이 채운다. 아래는 방법.)

- 기준 트리: 시험 커밋 바로 앞(이 계획 커밋). 제품 코드는 `0e13fa64a`와 같다.
- §8.6 7에 따라 '모듈이 없어 실행조차 안 되는 실패'는 실패 증명으로 세지 않는다. 그래서 T1~T9의 '모듈 없음'은 까닭만 적고, 실패 증명은 다음 셋으로 한다.
  - **T10 ①~④**(Docker): 실제 `start()`의 gRPC 포트가 `UNIMPLEMENTED`로 답해 단언이 실패한다. kind에서 본 결함과 같은 모양이라 가장 중요한 증거다. 명령: `pnpm exec turbo run build --filter=@peaket/purchase-svc^...` 뒤 `pnpm --filter @peaket/purchase-svc test:integration test-int/account-merge-start.int.test.ts`. ③은 가로채기 목록에 없어 `UNIMPLEMENTED`로 끝나므로 `UNAUTHENTICATED` 단언이 실패한다. ②는 identity 클라이언트가 MergeCheckUnavailable을 던진다.
  - **T11 ①**: 소스에 정의·목록이 없어 단언 실패.
  - **T12 ①~③**: 파일이 없다는 단언 실패.
- 그 밖에 적을 것: 바꾼 시험 파일, 돌린 명령, 시험 수·실패 수·까닭 한 줄(출력 붙여 넣기 금지), 시험이 §4와 다르게 정한 모양.

### 결과(시험 담당 claude-purchase-merge-test, claude-opus-5-5, 2026-12-05)

기준 트리는 계획 커밋 `901f70bd1`(제품 코드 없음). 이 worktree에는 `node_modules`가 없어 `pnpm install --frozen-lockfile`을 먼저 돌렸고, `pnpm`(pnpm-native)은 막히지 않아 `corepack` 없이 그대로 썼다. 의존 dist는 `pnpm exec turbo run build --filter=@peaket/purchase-svc^...`(4개, 캐시)로 만들었다. 통합 시험은 Docker 잠금(`lock.sh take docker purchase-merge-test`) 안에서 한 파일씩 돌렸고, 시험이 띄운 컨테이너는 남지 않았다(`docker ps -a`로 확인, 지운 것 없음).

| 파일 | 시험 수 | 명령 | 기준 트리 결과 |
| --- | --- | --- | --- |
| `services/purchase-svc/test/account-merge-check-grpc.test.ts`(T1~T7) | 73 | `pnpm --filter @peaket/purchase-svc test test/account-merge-check-grpc.test.ts` | 모듈 없음: `Cannot find module '../src/modules/booking/adapters/memory-account-merge-reads.js'`, 시험 0개 실행(§8.6 7에 따라 실패 증명으로 세지 않음) |
| `services/purchase-svc/test/account-merge-reads.test.ts`(T8, 계약 `test/account-merge-reads-contract.ts`) | 9 | `… test test/account-merge-reads.test.ts` | 모듈 없음: 같은 메모리 어댑터, 시험 0개 실행 |
| `services/purchase-svc/test-int/account-merge-reads.int.test.ts`(T9 ①~⑪) | 12 | `pnpm --filter @peaket/purchase-svc test:integration test-int/account-merge-reads.int.test.ts` | 모듈 없음: `Cannot find module '../src/modules/booking/adapters/db/drizzle-account-merge-reads.js'`, 시험 0개 실행. 인덱스 단언(⑨⑩)도 같은 파일이라 돌지 못했다 |
| `services/purchase-svc/test-int/account-merge-start.int.test.ts`(T10 ①~⑥) | 7 | `… test:integration test-int/account-merge-start.int.test.ts` | **7개 모두 단언 실패**. 심기(원장 행·좌석 Redis 세션 열기·주문·`merged_account`)는 모두 통과했고, 실제 `start()`의 gRPC 포트가 모든 호출에 `UNIMPLEMENTED`로 답했다(대표 글 `expected { code: 'UNIMPLEMENTED', … } to deeply equal { code: 'OK', value: { … } }`). ③은 `UNAUTHENTICATED` 대신 `UNIMPLEMENTED`, ⑤는 `INTERNAL` 대신 `UNIMPLEMENTED`. ②는 identity 클라이언트를 부르기 전 같은 상태의 날 응답 확인(연결 데우기)에서 `UNIMPLEMENTED`로 먼저 실패했다(구현 뒤에는 그다음 단언이 identity `GrpcMergeChecker`·`mapBlocks`를 본다). ⑥도 기준 단언(세션이 살아 있어 막음)에서 먼저 실패 |
| `services/purchase-svc/test/account-merge-start-wiring.test.ts`(T11 ①) | 1 | `… test test/account-merge-start-wiring.test.ts` | **1개 단언 실패**: `accountMergeCheckPackage().AccountMergeCheckService.service: expected -1 to be greater than -1`. 앞의 도구 확인(탈퇴 참여자는 `if (database)` 안, 예매 제한은 밖)은 통과했다 |
| `services/purchase-svc/test/migration-0049.test.ts`(T12 ①~③) | 3 | `… test test/migration-0049.test.ts` | **3개 모두 단언 실패**: ① `migrations/0049_seat_hold_account_held_idx.sql: expected false to be true` ② journal 태그 목록에 `0049_seat_hold_account_held_idx` 없음 ③ `schema.ts`가 `index('seat_hold_account_held_idx').on(t.accountId, t.heldAt)`와 맞지 않음 |
| `services/purchase-svc/test/account-merge-grpc.ts` | (도우미) | — | 계약 `purchaseV1Account`에서 만든 서비스 정의·한 번 부르기·사유 글자 |

- 합계 105개(단위 86, 통합 19). 실패 증명은 T10 7개·T11 1개·T12 3개, 나머지는 모듈 없음.
- `pnpm lint` 통과, `python -I -X utf8 tools/doc-check/check_all.py` 오류 0(경고 14, 이 묶음과 무관). 타입 검사(`tsc --noEmit`)의 오류는 새 모듈이 없어서 생기는 TS2307과 그 때문에 처리기 인자 형을 모르는 TS7006뿐이다.
- 계획 밖으로 더한 시험(같은 판정의 반대쪽): T1-⑥ 둘째(같은 회차 산 행 셋), T4-③에 대표 계정에 앞서 합쳐진 계정 Y, T4-④ 둘째(흡수 계정에 앞서 합쳐진 X의 결제 대기 주문은 수에는 들지만 블록은 아님, §3 4 [가정]), T7-① 기준(실패를 넣지 않은 같은 상태는 OK와 세 사유).
- §4 공개 인터페이스는 그대로 썼다(파일 경로로 가져옴). 시험 쪽에서 정한 모양:
  1. 계정 묶음 포트(`MergedAccounts`)의 메모리 짝이 src에 없어, 단위 시험 파일 안에 포트를 `implements`한 `MemoryMergedAccounts`(최종 대표 + 그 대표에 흡수된 계정 오름차순, `DrizzleMergedAccounts` 계약대로)를 두었다(본보기 `test/order-history-http.test.ts`의 `FakeMergedAccounts`). 진짜 `DrizzleMergedAccounts` 경로는 T10 ①②가 `merged_account` 행으로 본다. 이 짝의 계약 시험은 따로 두지 않았다(시험 리뷰가 볼 것).
  2. T1~T7은 ticket 본보기처럼 루프백 빈 포트에 실제 grpc-js 서버를 띄운다(`// real-time:` 예외 표기). 세션 저장소는 inventory `MemoryPurchaseSessionStore`를 그대로 쓰고, 지금보다 30분 앞의 가짜 시계로 세션을 연 뒤 부르기 직전에 지금으로 옮긴다(최대 체류 = 지금인 세션도 키는 남아 있어 M7을 가른다).
  3. T9의 주문 심기는 `order-fixtures.ts`의 전이 함수가 아니라 `withdrawal-participant.int.test.ts`의 `order()`와 같은 꼴(주문 행 + 첫 이력 행을 한 트랜잭션에)로 했다. 원장 행은 SQL `insert into seat_hold`, 회차 ID는 이번 달 파티션에 드는 UUIDv7.
  4. T9-⑩은 새 달 파티션(가짜 시계로 약 1년 뒤)에 더해, 인덱스를 지우고 이 마이그레이션 파일의 문장(실행기 `readMigrationFiles`가 읽은 그대로)을 파티션이 이미 있는 표에 다시 돌린 뒤에도 파티션마다 이어지는지 본다. 새 DB에서는 `afterMigrate`가 마이그레이션 뒤에 파티션을 만들어 '이미 있던 파티션'(운영 DB의 모양)을 따로 만들어야 M18을 잡기 때문이다. 파일은 이름 끝(`_seat_hold_account_held_idx.sql`)으로 찾아 번호가 바뀌어도 된다.
  5. T9-⑪은 `pg_sleep` 없이 다른 연결의 열린 트랜잭션이 `seat_hold`·`purchase_order`를 `access exclusive`로 잠근 동안 `statementTimeoutMs: 1` 어댑터의 네 읽기가 각각 오류 원인 사슬에 `57014`(문장 시간 초과)를 갖고 던지는지 본다. 빠른 인덱스 질의는 잠금 없이 1ms 안에 끝날 수 있어 잠금이 없으면 결정적으로 실패하지 않는다. 한도가 없는 구현은 잠금을 기다리다 시험 시간 한도(30초)로 실패한다.
  6. T12-①의 문장 모양은 `CREATE INDEX IF NOT EXISTS "seat_hold_account_held_idx" ON "seat_hold" [USING btree ]("account_id",[ ]"held_at")` 하나로 고정했다(drizzle-kit 꼴). 번호가 0049가 아니게 되면(D-2 '번호는 구현 직전 다시 확인') 시험 담당이 `Fix-By: test`로 이 시험의 `STEM`과 파일 이름을 바꾼다.
- 시험 이의: 없음(§4와 다르게 쓴 이름·모양 없음).
- 시험 리뷰 1회차 반영(`Fix-By: test`, 2026-12-05): `test/account-merge-check-grpc.test.ts`에 RV-01 둘(`T5-③` 결제 대기 대표 60·흡수 60 → 합쳐 100블록·absorbed_orders 60, `T5-③` 좌석 홀드 대표 100·흡수 1 → 흡수 블록 잘림)과 RV-02 둘(`T1-⑨` held_at = 지금 − 2시간 → 0블록, + 1ms → 블록 하나)을 더해 이 파일은 77개(합계 109개). 기준 트리에서 `pnpm --filter @peaket/purchase-svc test test/account-merge-check-grpc.test.ts`는 그대로 모듈 없음(`memory-account-merge-reads.js`, 0개 실행)이다. RV-03(기록 몫)·RV-04(고치지 않음)는 감독 지시대로 두었다.

## 리뷰

### 시험 리뷰

(시험 리뷰 담당이 채운다. 회차·지적 반영·다시 보기·재현 시험 리뷰는 이 아래 `####` 제목으로 적는다.)

#### 1회차(claude-purchase-merge-test-review, 기준 `12287e2d9`, 2026-12-05)

읽은 것: 계획 전체(§3·§4·§5·§9, 감독 결정 D-1~D-5, '실패 확인'), 시험 커밋 `12287e2d9`의 시험 파일 9개 전체(`account-merge-check-grpc.test.ts`·`account-merge-grpc.ts`·`account-merge-reads-contract.ts`·`account-merge-reads.test.ts`·`account-merge-start-wiring.test.ts`·`migration-0049.test.ts`·`account-merge-reads.int.test.ts`·`account-merge-start.int.test.ts`), 정본(계약 `account.proto` 11~51행, `identity.md` 107~108·129~134행, identity `grpc-merge-checkers.ts`·`domain/merge.ts`), 기존 코드(`MemoryPurchaseSessionStore`·`RedisPurchaseSessionStore.read`, `DrizzleMergedAccounts`, `ensureMonthlyPartitions`, `readMigrationFiles`). 돌린 것: `pnpm --filter @peaket/purchase-svc test test/migration-0049.test.ts test/account-merge-start-wiring.test.ts`(4개 모두 단언 실패, 기대한 까닭), `node tools/ci/ledger.mjs --batch F-05-11 --require`(통과, 미검증 0·다른 단계 0). Docker 통합 시험은 돌리지 않았다.

**판정: 고쳐야 함**(중간 1, 낮음 3). RV-01을 시험 담당이 `Fix-By: test`로 고치고 리뷰가 확인한 뒤 고정한다. 낮음 셋은 권장이다.

| 번호 | 등급 | 자리 | 내용 | 정본 근거 | 고칠 방향 |
| --- | --- | --- | --- | --- | --- |
| RV-01 | 중간 | `test/account-merge-check-grpc.test.ts` 477~508행(T5-②·③) | **상한이 '사유마다 합계 100'인지 계정마다 100인지 시험이 가르지 못한다.** T5-③은 대표 계정 한 쪽만 101을 만들고, T5-②는 사유 사이(결제 대기 100 + 좌석 홀드 1)만 본다. 그래서 `pendingOrders`를 계정마다 `limit: 100`으로 부르고 대표 100 + 흡수 100 = 200블록을 그대로 돌려주는 구현(합계로 자르지 않는 구현)이 모든 시험을 통과한다. 좌석 홀드(회차)·구매 세션 사유도 같다. 계획 §3 6은 '사유마다 100개까지, 넘으면 §3 5 순서의 앞 100개'(두 계정 합)다. 같은 틈이 ticket 묶음 RV-01이었다. | 계획 §3 5·6(감독 결정 5·6 추천대로), §9 '0·100·101' | T5에 두 계정 걸친 시험을 더한다. 예: 대표 계정 결제 대기 주문 60 + 흡수 계정 60이면 응답의 결제 대기 블록은 정확히 100개이고 앞 60은 대표(주문 ID 오름차순), 뒤 40은 흡수 계정의 앞 40(주문 ID 오름차순)이며 흡수 계정의 나머지 20은 없다. 좌석 홀드도 대표 회차 100 + 흡수 계정 회차 1이면 흡수 블록이 빠지는지 같은 꼴로 본다(대표 먼저라 마지막 하나가 잘림). `absorbed_orders`는 상한과 상관없이 흡수 계정의 실제 수다(60)임도 함께 단언. |
| RV-02 | 낮음 | 같은 파일 233~294행(T1)·357~373행(T2-⑧), 계획 §3 1 | **원장 창이 `SEAT_HOLD` 조회에는 시험되지 않는다.** 창 경계(= T − 2시간 제외, + 1ms 포함)는 세션 후보(T2-⑧)와 포트 계약(T8·T9 ②)만 본다. 유스케이스가 `heldHolds`를 부를 때 `sinceMs`를 따로 계산해 틀리게(0, 1시간, 3시간) 넘겨도 T1은 모두 `held_at = T − 5분`이라 통과한다. 창이 후보를 줄이는 값이라 현실 피해는 작지만 계획 §9가 경계 양쪽을 요구하고 M3이 '창'을 든다. | 계획 §3 1·2, M3 | T1에 ⑨ 둘을 더한다. HELD·FAN 행 `held_at = T − 2시간`, 원장 만료 = 지금 + 4분 → 0블록, `held_at = T − 2시간 + 1ms` → 블록 하나. `MemoryAccountMergeReads`가 `since`를 주는 대로 거르는 계약(T8 ②)이라 유스케이스가 넘긴 값이 그대로 드러난다. |
| RV-03 | 낮음 | `test-int/account-merge-start.int.test.ts` 18~22행(가져오기), 계획 §5 T10 | **T10이 identity-svc 원본 셋(`grpc-merge-checkers.ts`·`domain/merge.ts`·`domain/ports.ts`)을 상대 경로로 가져온다.** CLAUDE.md '의존 선언 밖 상대 경로' 목록에는 purchase-svc → identity-svc가 없다(기존 `withdrawal-participant.int.test.ts`가 이미 `grpc-withdrawal-participants.js`를 같은 꼴로 가져오는데 그것도 목록에 없다). identity의 이 셋을 고치면 purchase 통합 시험이 깨지는데 `--affected`는 이를 못 잡는다. 시험 쪽 결함은 아니고(계획이 정한 꼴, '부르는 쪽이 결과를 쓰는지'를 보는 가치가 있다) 기록 몫이다. | CLAUDE.md '큰 그림' 마지막 줄, 계획 §5 T10 | 시험은 그대로 둔다. 기록 때 감독이 CLAUDE.md의 그 줄에 'purchase-svc 통합 시험은 identity-svc의 회원 탈퇴 참여자·병합 확인 클라이언트 원본(`session/adapters`·`domain/merge.ts`·`domain/ports.ts`)을 읽는다, 그쪽을 고치면 purchase-svc 통합 시험도 돈다'를 더한다. 구현 게이트(§8)에 identity-svc 변경이 없음을 확인하는 줄을 넣어도 된다. |
| RV-04 | 낮음 | `test/account-merge-check-grpc.test.ts` 64~75행(`MemoryMergedAccounts`) | **짝 가짜의 계약 시험이 따로 없다(시험 담당이 스스로 밝힘).** 이 가짜가 `DrizzleMergedAccounts`와 어긋나도 T4-③④(사슬 묶음)는 가짜 위에서만 초록이다. 현실 위험은 낮다. 진짜 경로는 T10 ①②(`merged_account` 행)가 같은 판정(흡수 계정에 합쳐진 계정 X의 주문을 센다)으로 보고, `DrizzleMergedAccounts` 자체는 `test-int/merged-account.int.test.ts`가 `[대표, ...흡수 오름차순]`·이력 없으면 `[그 계정]`·사슬 접기를 본다. 가짜의 모양(대표 + 흡수 오름차순)이 그 시험의 기대와 같음을 읽어 확인했다. | peaket-test-antipatterns 짝 없는 가짜 | 선택. 가짜 위에 '실제 `DrizzleMergedAccounts`는 `test-int/merged-account.int.test.ts` 145~147행이 같은 모양을 본다'는 주석이 이미 63행에 있으므로 그대로 두어도 된다. 굳이 고치려면 `order-history-http.test.ts`의 `FakeMergedAccounts`와 공용 계약으로 묶는다(이 묶음 밖이라 권장하지 않음). |

**틀린 구현 표본 M1~M19 대조**(시험 본문을 읽어, 그 틀린 구현이 어느 단언에서 실제로 실패하는지 확인)

| # | 잡는 시험(실제로 읽은 것) | 판단 |
| --- | --- | --- |
| M1 연장을 놓침 | T1-②(원장 만료 = T − 3분 + 1ms → 블록 하나). 원장 만료 > 지금만 보면 이 행이 빠져 실패 | 잡음 |
| M2 연장 여유를 SQL에도 둠 | T8 ⑧·T9 ⑧(만료가 하루 전·3분 전인 HELD·FAN 행도 만료와 함께 냄). SQL이 만료로 거르면 두 어댑터 모두 실패 | 잡음(실제 PostgreSQL은 통합 시험) |
| M3 경계 `<`·`<=` | 홀드 T1-②③(−3분 + 1ms·−3분), 세션 T2-①②(최대 체류 T + 1ms·T), 창 T2-⑧ 둘·T8 ②·④(= since 제외, + 1ms 포함). 세 경계 모두 양쪽 단언. 홀드 창은 RV-02(낮음) | 잡음(홀드 창만 틈) |
| M4 PRIORITY를 셈 | T1-⑤(HELD PRIORITY, 두 계정), T2-⑤(세션 ID 있는 PRIORITY 둘 + 세션 읽기 0회), T8 ①④ | 잡음 |
| M5 세션을 HELD 행에서만 찾음 | T2-①(후보 행이 RELEASED) | 잡음 |
| M6 세션 계정 안 견줌 | T2-④(세션 계정이 THIRD) | 잡음 |
| M7 키만 있으면 산다고 봄 | T2-②(최대 체류 = 지금, 메모리 짝은 `expiresAtMs + 60초` 뒤까지 키를 남겨 키는 읽힌다 — `memory-purchase-session-store.ts` 59행으로 확인) | 잡음 |
| M8 결제 대기 상태 오류 | T3-① 여섯·T3-② 일곱 각각(`test.each`), T8 ⑤(포트), T4-①(CREATED도 수에 듦) | 잡음 |
| M9 `absorbed_orders` 오류 | T4-①(3), ②(EXPIRED 뺌, FAILED는 셈 → 1), ③(대표·대표에 합쳐진 Y 제외), ④(흡수 계정에 합쳐진 X 포함), ⑤(0) | 잡음 |
| M10 계정 ID 순 정렬 | T3-③·T1-⑧·T5-①이 흡수 계정 ID(…c100·…c1ff 짝)·주문 ID가 글자 순으로 앞서게 짰다. ID 전체 정렬이든 계정 ID 정렬이든 대표 블록이 뒤로 가 실패 | 잡음 |
| M11 상한을 사유 합계로 | T5-②(결제 대기 100 + 좌석 홀드 1 → 101). 다만 '계정마다 100'은 RV-01 | 반쪽(RV-01) |
| M12 읽기 실패를 삼킴 | T7-① 여섯 지점(읽기 넷·세션 읽기·계정 묶음 읽기) 각각 + 실패 없는 기준 T7-①, T10 ⑤(테이블 이름 바꿈)·⑥(WRONGTYPE) 끊김과 되돌림 | 잡음 |
| M13 `caller` 요구 | T10 ①②(caller 머리 없는 `createGrpcClient`와 실제 `GrpcMergeChecker`) | 잡음(Docker) |
| M14 `internal.services` 누락 | T10 ③(토큰 없음·틀린 토큰 → `UNAUTHENTICATED`), T11 ④ | 잡음 |
| M15 `err` 그대로 로그 | T10 ⑤(실제 Drizzle 오류가 쿼리 매개변수를 싣는다. 응답·전체 로그에 두 계정 ID 없음), T11 ⑤(`errorSummary(`, `err` 칸 정규식), T7-②(응답 `details`) | 잡음 |
| M16 사유 글자·`absorbed_orders` 누락 | T5-④(세 글자 정확히·빈 응답 칸), 모든 `okResponse`가 `absorbed_orders`를 `toEqual`로 본다, T10 ②(identity `toCheckResult`가 모르는 사유면 던지므로 실제 클라이언트까지) | 잡음 |
| M17 `Promise.all` 연결 흩뿌림 | 계획이 시험 밖으로 둠(구현 리뷰) | 해당 없음(계획대로) |
| M18 부모에 `ON ONLY`만 | T9 ⑩(인덱스를 지우고 이 파일 문장을 파티션이 있는 표에 다시 돌려 파티션마다 이어졌는지, 새 달 파티션도), T12-①(`ON ONLY`·`CONCURRENTLY` 금지) | 잡음(⑩은 Docker, 한 번도 안 돌았다 — 아래 확인 참고) |
| M19 등록 위치 | T11(`if (database)` 안 판정 도구를 탈퇴 참여자·예매 제한으로 먼저 검증해 거짓 통과 방지, 정의·유스케이스 둘 다 블록 안, 정의가 `grpcServices.push` 안) | 잡음 |

**확인했으나 문제 없음**
- 단언 값 출처: 연장 3분은 seat-hold §5 값으로 시험 안에 `3 * MINUTE`, 창 2시간·상한 100·사유 글자는 계획 [가정]/계약 글자를 숫자·문자열로 적었고 코드 상수를 가져오지 않았다(`holdExtensionMs: EXTENSION_MS`로 유스케이스에 넣는 것도 시험이 정한 값이다). `ref_id`(회차 ID·주문 ID)·`account_id`(사유가 걸린 계정)가 계약 35~44행과 맞다. 시계는 플랫폼 `fakeClock`, 정본 예와 다른 시각이다.
- 단언 방식: 모든 응답을 목록 전체·순서·칸 셋·`absorbed_orders`까지 `toEqual`로 본다. 빈 목록(경계 0)·T5-③ 101→100(잘린 것이 응답 문자열에 없음까지)·T5-② 100 + 1. 정렬은 무작위 UUID라 삽입 순서와 다르다. T1-⑥은 가장 늦은 만료 행을 가운데 둬 첫·마지막 행만 보는 구현을 막는다.
- 입력: 빈 값·공백만·칸 없음·UUID 아님·뒤 글자 붙음(대표·흡수 각각), 같은 값·대소문자만 다름·공백만 다름이 `INVALID_ARGUMENT`이고 세 포트 호출 0이며, 올바른 입력에서는 호출 수 감싸기가 실제로 센다는 T6-③이 있어 늘 0인 감싸기로 거짓 통과하지 않는다. 대문자·공백 입력이 소문자와 같은 답(T6-④).
- 장애 주입: 여섯 지점 각각 `INTERNAL`·`OK` 아님, 응답에 두 계정 ID가 소문자·대문자 어느 쪽으로도 없음(`toLowerCase` 비교), `onError`는 `CheckAccountMerge`로 한 번에 던진 오류 그대로. T7-③이 후보가 없으면 세션 저장소가 던지게 해도 `OK`라서 불필요한 호출을 막는다. 통합 ⑤⑥은 끊김과 되돌림(이름 복구, 키 삭제 뒤 `OK` 재확인)을 둘 다 단언하고, ⑤는 `finally`로 테이블 이름을 되돌린다.
- 짝 가짜: `MemoryAccountMergeReads`는 T8(메모리)과 T9(PostgreSQL)가 같은 `accountMergeReadsContract`를 돈다(이름의 번호만 다름). 세션 저장소는 inventory의 `MemoryPurchaseSessionStore`(Redis 짝은 `purchase-session-cases.ts` 계약), 읽기 감싸기들은 포트를 `implements`한 얇은 감싸기라 진짜 메모리 짝을 그대로 부른다. 업무 로직(도메인·유스케이스·받는 층)은 진짜, 실제 grpc-js 포트(`// real-time:` 표기, 루프백 빈 포트). 고정 대기·`skip`·`.only`·`as any` 없음, `as Parameters<…>` 한 곳은 계약 JSON 형 맞춤(identity 클라이언트와 같은 꼴).
- 기준 트리 실패 확인(§8.6 7): T1~T9는 모듈 없음이라 실패 증명으로 세지 않고, 실패 증명을 T10 ①~⑦(실제 `start()`가 모든 호출에 `UNIMPLEMENTED`, 심기는 통과)·T11(`indexOf` -1 단언)·T12(`existsSync` 거짓 등)로 했다. 내가 T11·T12를 돌려 4개 모두 단언 실패임을 확인했다. T10 ②·⑥은 구현 전에는 기준 단언(날 응답)에서 먼저 실패해 identity 클라이언트·WRONGTYPE 분기는 구현 뒤에야 처음 돈다 — 시험 담당이 스스로 밝혔고 계획대로라 문제 삼지 않는다.
- 정본 대조: 마이그레이션 이름·journal·Squawk 예외(`expiresAt`)·`schema.ts` `index(...).on(t.accountId, t.heldAt)`가 D-2 (가)와 맞고, 번호가 바뀌면 `STEM`과 파일 이름을 함께 고친다고 밝혔다. 통합 시험이 쓰는 도구(`readMigrationFiles`의 `name`·`statements`·`noTransaction`, `ensureMonthlyPartitions(database, clock, spec)`, `ensureSeatHoldPartitions`·`pgCodesOf` 내보내기)는 모두 실제 시그니처와 맞다. T9는 구현이 없어 아직 한 번도 돌지 않았다(심기 SQL은 T10이 같은 꼴로 실제 DB에서 통과시켰다). 구현 담당이 처음 돌릴 때 시험이 틀렸다고 판단되면 '시험 이의'로 올리고 시험 파일을 고치지 않는다.
- 이름·장부: 52개 시험 줄이 모두 `F-05-11-merge-purchase T<n>-<원문자> I-T31`이고 I-T31 바로 뒤에 원문자가 붙지 않는다(계약 짝은 `id()`로 T8·T9 번호). 같은 원문자를 쓴 같은 판정의 둘째 시험(T1-⑥·T2-⑧·T4-④·T5-③·T7-①)은 이름 문구가 달라 겹치지 않는다. `node tools/ci/ledger.mjs --batch F-05-11 --require` 통과.
- T11은 소스 문자열 검사지만 T10(실제 `start()`)과 짝이고, 도구 확인(`insideDatabaseBlock`을 이미 아는 두 등록으로 검증)과 `err` 칸 정규식이 ticket 묶음 RV-04 교훈을 반영했다.

**판정**: 고칠 것 1(중간 RV-01) + 권장 낮음 RV-02, 기록 몫 RV-03, RV-04는 선택. RV-01(과 권장하면 RV-02)을 시험 담당이 `Fix-By: test`로 고치고, 고친 시험이 기준 트리에서 모듈 없음 말고 쓸모 있는 단언을 하는지(기대 목록이 틀린 구현 — 계정마다 100, `since` 0 — 에서 실패하는지) 리뷰가 확인한 뒤 고정한다. 그 밖의 M1~M19는 모두 잡힌다.

#### 다시 보기(claude-purchase-merge-test-review, 반영 `f843683aa`, 2026-12-05)

고친 곳만 읽었다(`git show f843683aa`: `test/account-merge-check-grpc.test.ts`의 T5-③ 둘·T1-⑨ 둘, 계획 '실패 확인' 한 줄. 제품 코드 변경 없음).

| 지적 | 해결 | 확인한 것 |
| --- | --- | --- |
| RV-01(중간) | 해결 | T5-③ 결제 대기: 대표 60·흡수 60을 번갈아 심고, 응답이 대표 60개(주문 ID 오름차순) 다음 흡수 앞 40개로 정확히 100블록이며 `absorbed_orders`가 60임을 `toEqual`로 단언하고, 흡수 계정의 뒤 20개 ID가 응답에 없음도 본다. 계정마다 100으로 자르는 구현(200블록)은 이 단언에서 실패한다. 값은 계획 §3 6에서 왔고 코드 상수를 가져오지 않았다. T5-③ 좌석 홀드: 대표 회차 100·흡수 1이면 블록이 대표 100개뿐이고 흡수 블록이 잘린다(계정마다 자르면 101블록이라 실패). 대표 먼저 순서·상한이 맞다. |
| RV-02(낮음) | 해결 | T1-⑨ 둘: `held_at = T − 2시간`(원장 만료는 지금 + 4분, 살아 있음) → `{ blocks: [], absorbed_orders: 0 }`, `+ 1ms` → 그 회차 블록 하나. `sinceMs`를 틀리게 넘기는 구현(0·1시간·3시간)이 양쪽 경계 어디선가 실패한다. 값은 계획 §3 1의 [가정] 2시간을 시험 안 `WINDOW_MS`로 적었다. |
| RV-03(낮음, 기록 몫) | 시험 변경 없음 | 감독이 기록 때 CLAUDE.md 줄에 반영한다. 고정을 막지 않는다. |
| RV-04(낮음, 선택) | 시험 변경 없음 | 권장하지 않는다고 적었고 그대로 둔다. 고정을 막지 않는다. |

새 시험도 시험 이름 꼴(`F-05-11-merge-purchase T<n>-<원문자> I-T31 …`)을 지킨다. 새 시험이 기준 트리에서 모듈 없음으로 멈추는 것은 이 묶음의 §8.6 7 처리와 같다(실패 증명은 T10·T11·T12가 맡는다). 틀린 구현에서의 실패는 위처럼 기대 목록을 읽어 확인했다.

**판정: 고정해도 됨. 시험 고정.** 구현 담당은 이 시험 파일(RV-01·RV-02 반영본, 이 파일 77개)을 고치지 않고 구현한다. 틀렸다고 보이면 '시험 이의'로 올린다.

#### 시험 이의 반영 다시 보기(claude-purchase-merge-test-review, 반영 `13227341d`, 2026-12-05)

구현 담당의 시험 이의 1·2(감독 판단: 둘 다 옳다)에 대한 시험 담당의 반영만 읽었다(`git show 13227341d`: `test/purchase-schema.test.ts`, `test-int/purchase-migration.int.test.ts`. 이 묶음의 고정 시험 T1~T12 파일은 바뀌지 않았다). 이의가 옳은 까닭은 확인했다. 옛 두 시험은 `seat_hold` 인덱스 목록을 정확히 맞춰 보는 시험이라, 감독 결정 D-2 (가)와 고정 시험 T12-③이 요구하는 새 인덱스와 반드시 부딪힌다.

| 확인 | 결과 |
| --- | --- |
| 새 인덱스 모양을 올바르게 단언하는가 | 맞다. `purchase-schema.test.ts`는 `hold.indexes`를 `[seat_hold_active_key(유일, event_id·seat_id, WHERE status = HELD), seat_hold_account_held_idx(unique false, [account_id, held_at], where 없음)]` 전체로 `toEqual`로 견주고(목록 전체·순서), 이름 목록 단언도 두 이름으로 늘렸다. 통합 `purchase-migration.int.test.ts`는 `pg_indexes` 이름 목록에 `seat_hold.seat_hold_account_held_idx`를 정렬 위치(`seat_hold_active_key` 앞)에 더하고 `indexdef`가 `CREATE INDEX … ON (ONLY )?public.seat_hold USING btree (account_id, held_at)`로 끝까지(`$`) 맞는지 본다. 유일(`UNIQUE`)도 부분(`WHERE`)도 아니고 칸 차례가 `(account_id, held_at)`임을 정규식이 가른다. 파티션 부모의 `ON ONLY` 표시를 받는 것은 기존 `seat_hold_active_key` 줄과 같은 꼴이다. |
| 기존 단언을 약하게 했는가 | 아니다. 마이그레이션 SQL 대조는 인덱스를 찾는 조건에 `INDEX IF NOT EXISTS "이름"`을 더하고 비교 전에 `if not exists`만 떼는데, 그 뒤에도 `create [unique ]index <이름> on <표> using btree(<열>)`로 시작해야 하므로 이름·표·열·유일 여부 비교는 그대로다. 기존 인덱스는 `where` 값이 있으면 이전과 같은 `endsWith("where …")` 단언을 그대로 한다. 새로 더한 분기는 `where`가 없는 인덱스가 SQL에 `where`를 갖지 않음을 `not.toMatch(/ where /)`로 가르는 더 엄격한 단언이다. 기대 목록은 새 인덱스 하나만 더했고 다른 인덱스 기대는 지우거나 풀지 않았다. `seatStatements`에 0049 문장을 더한 것도 같은 목적(새 인덱스가 SQL에 있다)이다. |
| 고정 시험과의 일관성 | T12-①~③(0049 파일 모양·journal·`schema.ts` `.on(t.accountId, t.heldAt)`·Squawk 예외)과 같은 모양을 말한다. 두 곳의 단언이 서로 어긋나지 않는다. |
| 한계(문제 아님) | 통합 시험은 구현 담당이 다시 돌린다고 적었고(Docker, 나는 돌리지 않았다), 단위 시험은 구현 담당의 작업 트리(0049 있음)에서 99/99라고 적었다. 구현 뒤 게이트에서 확인한다. |

**판정: 고정해도 됨. 시험 고정.** 기대만 넓히고 새 인덱스의 모양(일반·`(account_id, held_at)`·조건 없음)을 정확히 단언하며, 기존 단언(유일성·WHERE·열 차례)은 약해지지 않았다. 두 파일은 구현 담당이 고치지 않는다.

### 구현 리뷰

#### 1회차(claude-purchase-merge-impl-review, 2026-12-05)

기준: 구현 `4b10f76bb`, 정본 `449b5b61b`, 기록 `5ba6c0c22`(작업 가지 끝). 코드·시험은 고치지 않았다. 단위 시험 `test/account-merge-check-grpc.test.ts` 77/77을 직접 돌려 통과를 확인했다(Docker 통합은 돌리지 않았고, 구현 담당 기록 12/12·7/7을 믿는다).

**판정: 합쳐도 됨.** 높음·중간 지적 없음. 낮음 둘(IR-01·IR-02)은 반영 여부를 감독이 정한다(합친 뒤 따로 처리해도 안전하다).

**중점별 확인 결과**

1. 판정 규칙: 정본·감독 결정과 맞다. `SEAT_HOLD`는 창 안 HELD·FAN 행을 (계정, 회차)로 묶어 `최신 만료 + HOLD_EXTENSION_MS(3분, inventory 상수 재사용) > 지금`(`domain/account-merge.ts` mergeBlocksOf). `PURCHASE_SESSION`은 세션이 있고 계정이 같고 `maxStayUntilMs > 지금`(mergeSessionAlive, 유휴는 안 봄). 창 2시간은 최대 체류 45분보다 넉넉하다. `PAYMENT_PENDING_ORDER`는 여섯 상태(APPROVED 뺌). `absorbed_orders`는 `accountIdsOf(흡수)` 묶음의 `historyVisible` 주문 수, 상한 없음. 순서(사유 → 대표 먼저 → ID 오름차순)·사유마다 100 상한·PRIORITY 제외 모두 계획 §3 5·6과 같다. 연장 후 `markOrdered`로 홀드 만료가 더 길어진 경우는 같은 회차의 결제 대기 주문·세션 사유가 막으므로 틈이 아니다.
2. 실패와 누설: 읽기 다섯과 세션 읽기 어느 것이 던져도 유스케이스가 삼키지 않고 받는 층이 INTERNAL로 바꾼다(`inbound/account-merge-check.grpc.ts`). 세션 저장소 `read`는 `SeatStoreUnavailable`을 던지고 빈 값(undefined)은 '세션 없음'일 때만이다(`redis-purchase-sessions.ts` 112행). 입력 검사가 읽기 앞이라 잘못된 입력은 읽기를 부르지 않는다. 응답 details는 고정 문구, 로그는 `errorSummary`라 Drizzle 오류의 `params:`(계정 ID)가 빠진다(`keyed-consumer.ts` 124행에서 직접 확인).
3. 인증: `start.ts`의 `internal.services`에 `AccountMergeCheckService`가 들어갔다. 조립은 `if (database)` 안인데 같은 블록의 `WithdrawalParticipantService`와 같은 조건이고, bundle(`services/bundle/src/bundle.ts`)은 purchase-svc의 같은 `start`를 불러 DB가 있는 데모(`deploy/envs/local/demo/identity-svc.yaml` 50053)에서 빠지지 않는다. DB가 없는 프로세스만 UNIMPLEMENTED이고 identity는 이를 '답 없음'으로 막는 쪽이다.
4. 트랜잭션 나눔: 읽기마다 짧은 읽기 전용 트랜잭션, 유스케이스가 직렬로 불러 한 호출이 잡는 연결은 한 번에 하나다. IR-06(연결 여럿이 풀 대기)의 뜻을 지켰다. 읽기 사이 일관성은 점 시각 하나(`nowMs`)로 판정하고 identity가 확정 직전에 다시 부르므로(ADR-0148 결정 6) 문제없다. 문장 한도 400ms는 탈퇴 참여자와 같은 꼴이다. 총 시간은 IR-02.
5. 마이그레이션 0049: 파티션 부모에 일반 `CREATE INDEX IF NOT EXISTS`는 있는 파티션마다 만들어지고, 새 파티션은 `ensureMonthlyPartitions`(`packages/platform/src/partitions.ts` 106~107행 `create table (like …)` 뒤 `attach partition`)가 붙일 때 부모 인덱스가 따라 만들어져 맞다. 트랜잭션 파일이고 Squawk 예외는 0028·0048과 같은 꼴에 `expiresAt` 2027-06-30이 있다. journal(idx 49, when 단조 증가), 스냅샷(id/prevId 사슬 0048 → 0049), `schema.ts` 선언(`index('seat_hold_account_held_idx').on(accountId, heldAt)`)이 서로 맞다. 쓰기 비용(홀드 Lua 안 건드림, 적재 소비자의 인덱스 항목만 늘어남)과 '인덱스를 아낀다' 예외 구절도 옳다.
6. 정본: identity.md·seat-hold.md·data.md·asvs/auth.md 모두 코드·계약·마이그레이션 자리를 가리키고 계획 파일을 가리키지 않는다(`review/plans` 없음 확인). EXPLAIN 기록은 구현 담당 시험 결과 표와 숫자(0.21/0.14/0.07/0.06ms, 버퍼 12)가 같고, '창 안 행 0이라 rows=0'과 '빈 미래 달만 Seq Scan'을 숨기지 않았다. 남은 틈(빈 구매 세션, 적재 지연·정지, Redis 색인 미도입 까닭)이 정본에 적혔다.
7. 층·경계·보안·성능: domain → application → inbound/adapters 방향이 맞고 포트(`AccountMergeReads`·`MergeSessionReads`)는 domain에 있다. inventory 세션 저장소·상수는 `start.ts`(조립)와 inventory `index.ts`로만 닿는다. 입력은 UUID 정규식·소문자화·동일 계정 거절, 응답에는 회차·주문 ID와 수만 있다. 질의는 모두 매개변수 묶음이고 인덱스를 탄다. N+1은 세션 읽기 후보 수만큼 HMGET 하나씩이고 상한이 없다(IR-01).

**지적**

- IR-01 (낮음) `services/purchase-svc/src/modules/booking/adapters/db/drizzle-account-merge-reads.ts` 51~55행(`sessionCandidates`)·`application/account-merge-check.ts` 62~66행(`aliveOf`): 구매 세션 후보에 행 수 상한이 없고(`select distinct … where held_at > …`에 `limit` 없음), 세션 읽기는 후보 수만큼 `Promise.all`로 한꺼번에 좌석 Redis에 보낸다. 정상 계정은 2시간에 세션이 몇 개뿐이고 흡수 계정은 세션을 못 가지므로 지금은 위험이 작지만, 봇이 된 계정이나 원장 이상이면 한 호출이 Redis 명령을 무제한으로 쏜다. 응답 블록은 100개로 자르면서 읽기 수는 자르지 않는 불균형이다. 고칠 방향: 후보 SQL에 `order by held_at desc limit N`(예: 사유 상한의 두세 배)을 두거나 읽기 수를 상한으로 자르고, 상한을 넘으면 모르는 쪽을 막는 쪽으로 판정해 INTERNAL 대신 알려진 사유로 답하든지 정본에 상한을 적는다. 재현 시험 가능(메모리 읽기 짝에 후보 N+1개를 넣고 `sessions.read` 호출 수가 상한을 넘지 않는지).
- IR-02 (낮음) `inbound/account-merge-check.grpc.ts` 처리기 전체·`application/account-merge-check.ts` 40~55행: 호출 한 번이 직렬 DB 읽기 다섯(각 최대 400ms [가정])과 세션 읽기를 하는데 identity 쪽 기한은 1초다(`grpc-merge-checkers.ts`, `MERGE_CHECK_DEADLINE_MS`). 최악에는 합이 1초를 넘고, 처리기가 gRPC 기한(`call.getDeadline()`)을 보지 않아 identity가 포기한 뒤에도 서버가 끝까지 읽는다. 같은 서비스의 `withdrawal-participant.grpc.ts` 68행은 `getDeadline`을 본다. 평소(합쳐 수 ms)에는 영향이 없다. 고칠 방향: 처리기에서 남은 시간을 읽어 읽기마다 `statementTimeoutMs`를 남은 시간 이하로 줄이거나, 기한이 지나면 다음 읽기를 부르지 않고 INTERNAL로 끝낸다. 재현 시험 가능(기한이 짧은 호출에서 읽기 포트 호출이 중단되는지, 메모리 짝에 지연을 주입).

**확인했으나 문제 없음**: 두 계정을 같은 규칙으로 센다·응답 순서·사유 상한 100(합계 아님)·PRIORITY 제외, 읽기 실패 INTERNAL·빈 목록 없음, 계정 ID 로그·응답 누설 없음, 인증 목록 등재와 데모 경로, 0049 파티션 동작과 Squawk 예외·journal·스냅샷, `held_at` null 행은 끝 사건 먼저 온 비HELD 행이라 HELD 판정에 영향이 없음, 정본이 코드 자리를 가리킴.

## 시험 결과

### 구현 담당(claude-purchase-merge-impl, claude-opus-5-5, 2026-12-05)

기준: origin/develop `4fa904367` 위 `e0baabe64`(F-03-8-src-a의 `AuthorityDataService`가 든 `start.ts` 위)에서 구현하고, 아래 시험 이의 1·2가 시험 담당 `13227341d`·다시 보기 `d533255f0`으로 풀린 뒤 그 위에서 게이트 2·3(`purchase-migration`)을 다시 돌려 커밋했다(PRF-175-FIX 구현 시험 이의 11·12와 같은 차례: 시험 담당 고침 → 구현 커밋).

- 바꾼 파일(§6대로): `booking/domain/account-merge.ts`·`application/account-merge-check.ts`·`inbound/account-merge-check.grpc.ts`·`adapters/memory-account-merge-reads.ts`·`adapters/db/drizzle-account-merge-reads.ts`(새), `booking/index.ts`(내보내기), `inventory/adapters/db/schema.ts`(인덱스 선언), `migrations/0049_seat_hold_account_held_idx.sql`·`meta/0049_snapshot.json`(0048 스냅샷에 인덱스 하나를 더해 손으로 맞춤)·`meta/_journal.json`, `tools/ci/squawk-exceptions.json`(0049 한 줄, `expiresAt` 2027-06-30), `start.ts`(`if (database)` 안 조립·`grpcServices.push`·`internal.services`·`errorSummary`), 정본 넷(`docs/features/identity.md` purchase-svc 줄과 ticket 줄 끝 지움, `docs/data.md` `seat_hold.account_id`·§5.1 네 줄·'인덱스를 아낀다' 예외 한 구절, `docs/features/seat-hold.md` §6 원장 한 줄, `docs/security/asvs/auth.md` 계정 병합 메모 한 줄). `inventory/index.ts`는 이미 `export * from './domain/hold-lifecycle.js'`로 `HOLD_EXTENSION_MS`를 내보내 고치지 않았다.
- 계획과 다르게 한 것: §3 11 '질의 넷을 읽기 전용 트랜잭션 하나에서'는 포트가 메서드 넷(§4, 시험이 고정)이라 **읽기마다 짧은 읽기 전용 트랜잭션 하나**(문장 한도 400ms [가정])로 하고, 유스케이스가 차례로(`Promise.all` 없이) 불러 한 호출이 잡는 연결은 한 번에 하나다(IR-06의 뜻은 지킨다. 결제 대기 주문은 계정마다 한 번이라 트랜잭션 다섯). 세션 읽기만 후보 세션 ID마다 한 번 함께 보낸다.

| 게이트(§8) | 명령 | 결과 |
| --- | --- | --- |
| 1 타입 검사 | `pnpm exec turbo run typecheck --filter=@peaket/purchase-svc --filter=@peaket/bundle --filter=@peaket/identity-svc`(pnpm-native 막히지 않음) | 통과(20개 작업) |
| 2 단위 전체 | `pnpm --filter @peaket/purchase-svc test` | **4,782/4,782 통과**(파일 193, `d533255f0` 위 다시 돌림). 이 묶음 시험 5파일 94개 포함. 첫 실행(이의 해소 전)은 실패 5였다: 셋은 시험 이의 1, 둘(`admission-jwks-http` Q-T69 ④ 5초 시간 초과, `cancellation-detail` SCR060 49초)은 전체 실행의 부하 흔들림이라 따로 돌려 6/6 통과했고, 다시 돌린 전체 실행에서는 나지 않았다 |
| 3 통합(Docker 잠금 `purchase-merge-impl`, 한 번에 하나) | `test:integration test-int/account-merge-reads.int.test.ts` / `account-merge-start.int.test.ts` | **12/12**(T9 ①~⑪, 인덱스 ⑨⑩ 포함) / **7/7**(T10 ①~⑥, identity 실제 `GrpcMergeChecker`·`mapBlocks`까지) |
| 3 회귀 | `purchase-migration` / `seat-hold-ledger` / `seat-rebuild` / `withdrawal-participant` | **88/88**(이의 해소 뒤 잠금 안에서 다시 돌림. 처음은 87/88, 시험 이의 2) / 25/25 / 32/32 / 28/28. 시험이 띄운 컨테이너는 남지 않았다(`docker ps`) |
| 4 lint | `pnpm lint` | 통과 |
| 5 마이그레이션 | `node tools/ci/migration-check.mjs check`, `… n1 --files services/purchase-svc/migrations/0049_seat_hold_account_held_idx.sql` | 둘 다 통과. Squawk는 이 PC에 없어 CI 몫 |
| 6 문서 | `python -I -X utf8 tools/doc-check/check_all.py` | 오류 0(경고 15, 이 묶음과 무관) |
| 7 장부 | `node tools/ci/ledger.mjs --batch F-05-11 --require` | 통과(미검증 0·다른 단계 0) |

- EXPLAIN(로컬 PostgreSQL 18, 원장 20만 행·파티션 넷·계정 2만, 주문 20만 행, 일회용 컨테이너, 잠금 안): 원장 두 질의는 `Append` 아래 파티션마다 `Index Scan using seat_hold_pYYYYMM_account_id_held_at_idx`(`Index Cond: account_id = ANY AND held_at > …`, `Filter: status·kind`) — `ANALYZE, BUFFERS` 실행 0.21ms·0.14ms, 버퍼 12, `GENERIC_PLAN`은 같은 인덱스의 `Bitmap Index Scan`. 빈 미래 달 파티션만 `Seq Scan`. 주문 두 질의는 `purchase_order_account_idx`(`ANALYZE`는 `Bitmap Index Scan`, `GENERIC_PLAN`의 결제 대기는 정렬 없는 `Limit → Index Scan`), 0.07ms·0.06ms. data.md §5.1 네 줄에 적었다. 측정한 두 계정은 창(2시간) 안 원장 행이 0이라 `rows=0`이고, 인덱스의 둘째 칸이 창 밖 행을 건너뛰는 모양이다.

### 시험 이의(구현 담당이 냄, 2026-12-05)

1. **(시험 이의 1) `services/purchase-svc/test/purchase-schema.test.ts`의 seat_hold 인덱스 단정 셋**: 감독 결정 D-2 (가)와 이 묶음의 고정 시험 T12-③(`schema.ts`에 `index('seat_hold_account_held_idx').on(t.accountId, t.heldAt)`)을 따르면, 옛 시험 ① 259행 `hold.indexes`가 `seat_hold_active_key` 하나와 같다, ② 266행 `hold.indexes` 이름이 `['seat_hold_active_key']`뿐이다(ADR0122 '주문 ID만으로 찾는 인덱스를 더 두지 않는다'), ③ 386행 'schema.ts의 인덱스가 같은 이름으로 SQL에 있다'(찾는 문장 `seatStatements`가 0000·0002·0012뿐이라 0049를 보지 않는다)가 함께 통과할 수 없다. 고칠 방향(시험 담당 `Fix-By: test`, PRF-175-FIX 시험 이의 12의 0032·0048 꼴): ①② 기대에 `seat_hold_account_held_idx`(일반 인덱스, 칸 `account_id, held_at`, 조건 없음)를 더하거나 0049 앞 시점으로 단정을 옮기고, ③ `seatStatements`에 0049 문장을 더한다(그 문장은 `CREATE INDEX IF NOT EXISTS … USING btree ("account_id","held_at")`라 `canon` 비교가 `if not exists`를 견딜지 함께 본다). 테스트 이름의 '쓰기가 많은 표는 인덱스를 아낀다'는 data.md §5.1 예외 한 구절(이번에 적음)과 맞춘다.
2. **(시험 이의 2) `services/purchase-svc/test-int/purchase-migration.int.test.ts` 338~350행**: 실제 PostgreSQL의 `pg_indexes` 목록을 좌석 표 넷의 인덱스 일곱과 정확히 견줘, 0049 뒤에는 `seat_hold.seat_hold_account_held_idx`가 더해져 실패한다(87/88). 고칠 방향: 기대 목록에 `'seat_hold.seat_hold_account_held_idx'`를 넣고(정렬 차례상 `seat_hold_active_key` 앞), 원하면 그 `indexdef`가 `USING btree (account_id, held_at)`인지 함께 본다(T9-⑨와 겹치므로 이름만이어도 된다).
- 두 이의 모두 이 묶음의 고정 시험(T1~T12)은 건드리지 않는다. 구현은 두 시험이 고쳐지면 그대로 통과할 것으로 본다(바뀐 것은 기대 목록뿐). 고친 뒤 구현 담당이 게이트 2·3(`purchase-migration`)을 다시 돌리고 커밋 ①②③을 만든다.
- **해소(2026-12-05)**: 시험 담당 반영 `13227341d`, 시험 리뷰 다시 보기·재고정 `d533255f0`. 그 위에서 구현을 바꾸지 않고 단위 전체 4,782/4,782, `purchase-migration` 통합 88/88로 통과했다.
- 시험 담당 반영(claude-purchase-merge-test, 2026-12-05, 감독 판단 '둘 다 옳다'): 이의 1은 `test/purchase-schema.test.ts`의 seat_hold 인덱스 기대 둘에 `seat_hold_account_held_idx`(일반, `account_id, held_at`, 조건 없음)를 더하고 시험 이름을 0049 예외에 맞췄으며, `seatStatements`에 0049 문장을 더하고 인덱스 문장 찾기·`canon` 비교가 `IF NOT EXISTS`를 견디게 했다(조건 없는 인덱스는 `where`가 없음을 본다). 지금 작업 트리에서 `pnpm --filter @peaket/purchase-svc test test/purchase-schema.test.ts` 99/99 통과. 이의 2는 `test-int/purchase-migration.int.test.ts`의 `pg_indexes` 기대 목록에 `'seat_hold.seat_hold_account_held_idx'`(`seat_hold_active_key` 앞)와 그 `indexdef`(`USING btree (account_id, held_at)`) 단언을 더했다(통합은 구현 담당이 다시 돌린다).

## kind 확인과 기록(감독 claude-purchase-merge-supervisor, 2026-12-05)

- 구현 리뷰 낮음 IR-01(세션 후보 상한 없음)·IR-02(gRPC 기한을 보지 않음)는 이 묶음에서 고치지 않고 감독 정리 목록으로 넘긴다(감독 결정: 판정은 '합쳐도 됨'이고 평소 영향이 없으며, 전체 감독의 할당량 지시로 반영 한 바퀴를 아낀다). 시험 리뷰 RV-03(T10이 identity-svc 원본을 상대 경로로 가져옴)은 이 기록 커밋이 CLAUDE.md '의존 선언 밖 상대 경로' 줄에 purchase-svc 통합 시험 → identity-svc를 더해 닫는다.
- kind `lane4-demo`(게이트웨이 19441, Docker 잠금 `purchase-merge-kind`): 이 트리로 `peaket/bundle:demo`를 다시 빌드해 노드에 싣고(`ctr images import`) bundle을 다시 띄운 뒤, 새 파드 안에서 purchase 마이그레이션을 돌려 0049를 적용했다(1개 적용). 재시작으로 사라지는 좌석맵 판 파일 7개(`/tmp/seatmaps`)는 미리 떠 두었다가 같은 크기로 되돌렸다.
- identity 파드 안에서 identity `mergeCheckersFromEnv`의 세 확인기를 무작위 두 계정으로 직접 불렀다: purchase `{"blocks":[],"counts":{"orders":0}}`(앞서는 UNIMPLEMENTED), ticket `{"blocks":[],"counts":{}}`, core 정상.
- `PEAKET_DEMO_GATEWAY_BASE_PORT=19441 node --test --test-concurrency=1 --test-timeout=1800000 tools/local/e2e/notify-f061.e2e.mjs`: **5/5 통과**(I-T34 ①, N-T21 ④, **N-T23 ⑥**, **POL-034 ①**, I-T34 ④, 157초). 덧씌우기는 파일 끝에서 되돌렸다(`PEAKET_NOTIFY_STAGE_KEEP` 없음). F-06-1 kind 병합 막힘은 풀렸다. 다만 F-06-1 행·GAT-250 줄에는 T1 `WALLET_OPEN_REMINDER` 예약 생산자가 남아 닫지 않는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-purchase-merge-plan | claude-opus-5-5 | 2026-12-05T04:55+09:00 | 2026-12-05T05:27+09:00 |
| test | claude-purchase-merge-test | claude-opus-5-5 | 2026-12-05T05:35+09:00 | 2026-12-05T06:10+09:00 |
| impl | claude-purchase-merge-impl | claude-opus-5-5 | 2026-12-05T06:12+09:00 | 2026-12-05T06:50+09:00 |
| review | claude-purchase-merge-test-review | claude-sonnet-5-5 | 2026-12-05T06:03+09:00 | 2026-12-05T06:37+09:00 |
| review | claude-purchase-merge-impl-review | claude-sonnet-5-5 | 2026-12-05T06:42+09:00 | 2026-12-05T06:45+09:00 |
