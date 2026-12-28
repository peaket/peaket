# 갈래 5 — 구간 끝 정리 목록

- **2026-12-25 판정(R-1161)**: 2026-12-24 정리 묶음 다섯이 이 목록을 줄마다 판정했다. 근거로 든 파일이나 코드가 저장소에 있는 것만 줄 끝에 적었다(닫힘 3줄, 일부 닫힘 1줄). 결정이 필요한 줄 4개와 고치지 않은 줄 35개의 까닭은 `docs/review/plans/CLEANUP-{gate,money,ops,seat,web}-2026-12-24.md`의 '정리 목록 판정' 절에 있다. 보고가 고쳤다고 했지만 근거 파일을 적지 않은 4줄은 닫지 않았다. 보고의 줄 번호는 이 줄을 넣기 전 것이라 하나 작다.
- **독자와 용도**: 갈래 5가 묶음 중에 찾았지만 그 묶음에서 고치지 않은 중간·낮은 지적과 남은 일을 모은다. 구간 마무리 때 한 번에 고치고, 고친 줄은 지운다(ADR-0190 결정 2, ADR-0283 결정 6). 공용 턴 규칙은 [docs/PROGRESS.md](../PROGRESS.md)다.

## BAT-600(LCH-010·020, 2026-11-19)

리뷰 지적 번호는 `docs/review/plans/BAT-600.md` '리뷰' 절의 것이다.

- RV-03(중간): 같은 계정의 앞 주문이 새 주문을 만드는 도중에 결제 접수되면 계정당 한도를 넘을 수 있다. 결제 접수 때 한도를 다시 보지 않는다.
- RV-05(낮음): 결제 시도 응답에 `holdExpiresAt`을 싣는데 openapi는 싣지 않는다고 적혀 있다. 계약과 응답을 맞춘다.
- RV-06(낮음): 굿즈 결제 시도에서 `VIRTUAL_ACCOUNT`를 400으로 거절하는 것이 openapi 설명에 없다.
- RV-07(낮음): 재고 Redis 장애 때 만료 작업이 한 주문에서 멈춰, 그 바퀴의 남은 주문이 다음 바퀴로 밀린다.
- RV-08(낮음): 결제 상태 롱 폴링이 화면 연결이 끊겨도 25초 동안 DB를 읽는다.
- RV-10(낮음): 미수령 대상을 1,000건으로 자르는 방식 때문에 환급이 다음 영업일로 밀리거나, 한 주문의 환급이 두 건으로 나뉠 수 있다(금액 합은 맞다).
- RV-11(낮음): 같은 `Idempotency-Key`로 거의 같은 때 두 번 보내면 앞 주문을 만료시키고 그 만료된 주문을 201로 돌려준다(과금은 없다).
- RV-12(낮음, 다시 리뷰): 택배 주문 503 `pg-unavailable`에 기본값 `Retry-After: 2`가 붙는다. BAT-605 전까지는 다시 보내도 풀리지 않는 503이라 헛된 다시 보내기를 부른다.
- 검증의 얕은 단언 둘: P-T58 ③ '결제사 취소 1건'은 가짜 결제 포트의 같은 취소 ID로만 보고, P-T58 ① '카운터 그대로'는 e2e만 본다.
- 단계가 없는 일 둘(전체 감독이 묶음을 정할 것): 파트너가 수령 시간대를 만드는 API·화면(계약에 없어 시험은 시험 데이터로 넣었다), 인기 MD 대기열.
- 흔들린 시험(묶음과 무관, 따로 다시 돌리면 통과): core-svc `test/fill-search-guard.test.ts`(5초 시간 초과, 몰릴 때), `test/internal-notify.test.ts`, purchase-svc `grpc-new-payment-pause`·`cancel-ticket-event-cancelled`(전체로 돌릴 때만). `tools/ci/roles-check.test.mjs`는 묶음 실행에서 15분 제한에 걸렸다(따로 23분, 84개 통과).
- ticket-svc에는 (account_id, event_id) 인덱스가 없어 `ListHeldTickets`가 계정 인덱스 안에서 회차를 거른다.
- 다시 올리기: 자기 작업 가지의 `--force-with-lease` 푸시가 세션 권한 판정에 막혀, 다시 올릴 때마다 새 가지·새 초안 PR을 열었다(`feature/lane5-BAT-600-r2`·`-r3`). 시험 담당의 포크 다섯이 Docker 잠금을 따로 잡은 일(2026-11-18 23:20~23:40)은 근거에서 빼고 다시 돌렸다.
- **R-785로 고침(2026-11-23 FIX-invariant-m3 단계 ①: payment 0028이 표를 정본 이름 `receivable_movement`로 바꾸고 옛 이름 뷰를 둠, 검사기가 실제 payment DB에서 M3를 셈)** (2026-11-23 FIX-payment-int 리뷰 RV-02, 중간) 불변식 검사기가 미수금 이동 표를 `receivable_movement`로 찾는다(`services/invariant-checker/src/tables.ts` 35줄, `src/invariants.ts` 45줄 M3). 실제 표는 0016부터 `receivable_move`라 실제 DB에서 M3(미수금 남은 금액 = 금액 − 이동 합)가 건너뜀으로 끝나고, 검사기 시험은 손으로 만든 `receivable_movement` 표를 써 못 본다. 아래 ERD 줄과 함께 고친다.
- (2026-11-23 FIX-payment-int 계획) `docs/data.md` §2 ERD에 payment 0025·0026 표 셋(`payout_batch_audit`·`guarantee_collection`·`settlement_webhook_receipt`)과 `seller_kyc.toss_seller_id`·`toss_seller_status`가 없고, ERD의 `receivable_movement`와 실제 `receivable_move` 이름이 다르다(BAT-625·630이 data.md를 함께 고치지 않음).

## F-07-5(2026-11-23, R-781)

- C-01(중간): `trade.settlements` 소비자(core notify → 파트너 웹훅 `statement.notified`·이메일)가 없어 파트너는 목록으로만 통지를 본다(GAT-270 운영 전 몫).
- C-02(낮음): 운영 Kafka 토픽 `trade.settlements` 준비(인프라). 로컬·CI 객체 목록에만 더했다.
- C-03(낮음): 정산 일꾼 한 tick의 자동 확정 100건 상한 — 큰 회차 수에서 30분씩 밀린다.
- C-04(낮음): 지급일은 아직 주말만 뺀 날짜(은행 영업일 달력 출처 확인 필요, settlement §5.1). 배포 환경 값에 `PEAKET_HOLIDAY_CALENDAR_FILE`이 없어 이의 기한도 주말만 뺀다(리뷰 RV-16).
- C-05(낮음): 조정 근거 메모 원문은 payment에만 있고 ops 승인 업무에는 앞 200자 [가정]만 보인다(SCR-046 때 정함).
- 리뷰 낮음·중간: RV-06(주 첫 영업일 06시 한 시간 안 실패면 그 주 상품 정산서를 다시 계산하지 않음, 중간), RV-10(인가 실패 로그 `accountId`가 가려짐 → 가명 참조), RV-11(파트너 이의 `Idempotency-Key` 받고 안 씀), RV-12(UUID 아닌 정산서 ID 500 가능), RV-13(조정 요청 멱등 대조가 이의 ID 안 봄), RV-14(NOTIFIED 조정 적용 뒤 이의 기한 짧아짐), RV-15(계약 `SettlementStatement`에 조정 합계 칸 없음), RV-17(ops-svc `openapi:emit` 없음 — D-T38 대상 밖), RV-19(옛 DISPUTED 중 이의가 모두 닫힌 행을 풀 길 없음), RV-20(`demo-objects.mjs` 토픽 수 주석), RV-21(상품 항목 환급 ≤ 판매 대금 보장 없음·수수료율 9,091bp 넘으면 계산 지급액 음수), RV-22(EXECUTING 반려 허용이 정본·시험에 없음).
- 시험: E-02 ops-svc 통합 시험이 CI `ci-node.yml` 통합 잡에 없다(TA-V15). 검증 2가 놓친 통합 표본 D-1a·b(조건부 갱신의 묶음 없음·조정 합계 조건, 지금은 다른 조건이 막음 — LCH-110이 묶음을 따로 바꾸면 시험 필요)·D-2d(`resolution_note` 1~2,000자 DB 제약을 보는 통합 시험 없음). — **일부 닫힘(2026-12-24, CLEANUP-web, R-1161)**: ci-node.yml 196행. 놓친 통합 표본은 보지 않음.
- 상품 정산서: core 원천이 지금 항목 상태로 거르므로, 정산 기준일 뒤·그 주 계산 전 전액 환급 항목이 판매·환급 양쪽에서 빠진다(지급액·수수료는 같고 두 칸 합계만 정본 §4.5와 다름).
- 흔들림 후보(2026-11-23 FIX-payment-int 합치기 때): BAT-215·220 뒤 트리의 payment 통합 전체에서 `payment-process` PRF180 설정 시험·`purchase-path-e2e` V4 ③·P-T25 둘이 부하 중 실패, 두 파일만 다시 돌리면 28 통과.
- 남은 폴더: `D:/ticketpass-lane5-F-07-5-pre`(실패 확인용 작업 폴더, worktree 등록은 지웠으나 긴 경로로 폴더가 남음. 지우기 명령이 막혀 소유자 몫).

## FIX-problem-types(2026-11-23, R-784)

- 리뷰 RV-03(정보): ops `settlement-dependency-unavailable`·`payout-dependency-unavailable` 503에 `Retry-After`가 없다(guidelines §2 필수 경우는 아님). FIX-problem-ctor에서 함께 본다.
- 검증: `packages/platform/turbo.json` 입력 표본(S5·S6)은 상시 시험이 없어 `turbo --dry=json` 열쇠를 손으로 견줘야만 잡힌다.
- 남은 폴더: `D:/l5ptpre`(실패 확인용, worktree 등록은 지움, 설치 찌꺼기가 남음 — 지우기 명령이 막혀 소유자 몫).

## FIX-invariant-m3(2026-11-23, R-785)

- **출시 태그 기다림 ②**: payment-svc 저장소를 새 이름 `receivable_movement`로 바꾸고 `receivable-move-compat.ts`를 지우며 시험의 날 SQL을 바꾼다(마이그레이션 없음). 조건: 0028이 든 출시 태그가 나온 뒤, 그다음 출시에 넣는다. 그 출시 때 미수금 표를 만지는 기능이 있으면 그 안에서, 없으면 FIX로(감독 결정 2026-11-23).
- **출시 태그 기다림 ③**: `DROP VIEW "receivable_move"`와 NOT NULL 제약 이름 여섯(`receivable_move_*_not_null`, PostgreSQL 18은 표 이름을 바꿔도 따라 바꾸지 않음) `RENAME CONSTRAINT`, 그때 PRF180 M3 ⑦의 `contype <> 'n'` 조건을 지운다. 조건: ②가 든 출시가 나가고 7일 [가정] 뒤(devops §7.1 N+2).
- 리뷰 RV-03(낮음): 뷰는 `security_invoker`라 앱 역할에 뷰와 표 둘 다의 권한이 필요하다. 표마다 GRANT 목록을 쓰는 단계(BAS-060 등)가 뷰를 빠뜨리지 않게 한다.
- 칸 차이: ERD `receivable_movement`의 `created_at`·`reverses_id`·`statement_id` 널 허용과 0016·0026의 `moved_at`·`reverses_id` 없음·`statement_id NOT NULL`이 다르다. 되돌림(`REVERSAL`)을 처음 쓰는 단계 전에 맞춘다.
- v0 실행 도구(리뷰 RV-02): `loadtest/run.mjs` `runInvariants`는 기대 SKIPPED 목록을 대조하지 않고, `v0_check`에 정산 표가 없어 v0 실행마다 M1~M5 '원본에 표 없음' 경고가 난다. v0 기대 목록을 두고 기대한 표 없음은 경고에서 빼는 일.
- purchase·ticket 원본 표도 서비스 마이그레이션을 적용한 DB로 시험하는 일(지금은 손으로 만든 표).
- CLAUDE.md 상대 경로 가져오기 목록: invariant-checker 통합 시험이 `services/payment-svc/scripts/migrate.mjs`를 읽는다(소유자 몫).
- 흔들림 후보: payment `payment-confirm-runner.int.test.ts` P-T40 리뷰 고침 H1(부하 중 `payment_event` Seq Scan), 단위 `drizzle-payment-store` P-T54 M4(249ms < 250ms 시간 단언), `payment-checkout.int.test.ts` P-T26(전체 실행 때 한 번).

## F-07-6(2026-11-23, R-796)

- 시험 리뷰 TR-18(낮음): 늦게 도착한 옛 셀러 사실(`checkedAt`이 더 이른 것)을 쓰지 않는 차례 규칙이 정본에 없다.
- 시험 리뷰 남은 것 2: 잔액 대사의 수수료 조회가 앞 대사 날짜부터 양끝을 포함해, 그날 날짜의 정산 행을 두 번 셀 수 있다(C-03 [가정]).
- 시험 리뷰 TR-14 일부: 토스 전송 시간 한도 시험 없음.
- E-02 [가정]으로 남은 셋: `iat` 꼴 다른 꼴 허용 여부, 공개 셀러 상태 넷과 PEAKET `PENDING`·`REJECTED`, HMAC 키 인코딩(문서에 없음).
- 흔들림 후보(부하 중 단위·통합 시간 초과, 단독 통과): payment `settlement-business-calendar`·`settlement-notify-dispute`·`settlement-toss-seller`·`tenant-rate-limit-wiring`·`payment-checkout` P-T26·`payment-sub-provider` P-T46 ④·`payment-entry-pause-judge` P-T43·`payment-grpc` P-T53, ops `cs-inbox-screen-link` R-T51 ①·J-T35 ⑦.
- 작업 폴더의 `apps/web/.next/types` 옛 빌드 산출물이 typecheck를 한 번 깨뜨렸다(gitignore된 것, 지우면 통과).

## FIX-ops-adjust-race(2026-11-23)

- 시험 리뷰 낮음: TR-01 `[200,409]` 길(approval-conflict·approval-not-pending)을 차례 고정한 시험이 없다. TR-02 갈고리 안 expect 실패가 5xx로 바뀌어 실패 까닭이 흐려진다. TR-03 `expectSettledOnce`의 approver_id 비교는 같은 행 값이라 늘 참(requester_id만 실제로 봄). TR-04 같은 EXECUTING 겹침을 결정 시험은 J-T36 ④, 단위는 J-T36 ⑨ ②로 부른다 — 정본 §13 J-T36 ⑨에 한 줄 더하고 번호를 맞춘다. TR-05 실패 확인 기록 없음(구현이 이미 RV-04대로).
- 같은 꼴 `[200,409]` 단언이 있는 다른 모듈(ops approval-request·payout-approval·command-lifecycle·event-cancellations)은 까닭이 달라 그대로 두었다.

## F-07-7(2026-11-23, R-803)

- C-08 [가정]: 포트원 이체 원장 `balance`의 뜻·콘솔 출금 `withdrawalType`·포트원 수수료 셈법(잔액 대사 수수료 0 [가정])은 공개 명세를 읽은 [가정] — 시험 환경에서 먼저 확인. U-03 포트원 수기 정산건이 PEAKET이 정한 `id`를 받는지(실행 멱등이 기댐) 계약 전 첫 확인 항목.
- C-11(낮음): 은행 대응표가 `packages/validation`과 `portone-platform-shapes.ts` 두 곳에 있다 — 한 파일로.
- C-12(낮음): core가 사업자 형태를 사업자등록번호 가운데 두 자리로 추정 [가정] — 계약 때 맞춤.
- 시험 리뷰 낮음: TR-13~15·TR-20~22, 거절 지표 이름표 `target` 값 미정, TO-01 반대쪽(앞날) 한 줄, TO-10 보류 끝 정각(10:00:00.000) 경계 한 줄.
- 내부 경로 셋의 모양 틀림 422 `invalid-query`가 문제 목록의 400과 다르다(기존 payment 내부 경로 꼴). 2026-12-28 ADR-0629로 400에 맞췄다.
- 환경 몫: core-svc 환경별 값은 로컬 데모 파일 하나에만 `PEAKET_PAYMENT_HTTP_URL`이 있다(다른 환경 파일 없음).
- ops 통합 `f021-e2e-control`이 `PEAKET_SCHEMA_IDS_FILE` 없음(PlatformConfigError, purchase-svc 시작 조립)으로 떠지 않는다 — F-07-7과 무관, develop에서도 같은지 확인 필요.
- 흔들림 후보: core `fill-search-guard`·`internal-notify(-ticket)`·`tenant-rate-limit`·`shop-expiry`·`registration`·`search-bat166·167`·`seatmap-editor`·`sale-eligibility`·`seatmap-import`(부하 중 준비 시간 초과, 단독 통과), payment P-T46 ④.
- payment 마이그레이션 0031은 갈래 3 몫으로 비어 있다(F-07-7이 0030 다음 0032). 갈래 3이 0031을 쓰지 않으면 번호가 빈 채 남는다.
## F-07-8(2026-11-23, R-804)

- C-01(낮음): 결제사별 토큰 버킷이 프로세스마다 따로라 API 파드와 릴레이 리더가 겹치면 잠깐 두 배까지 나간다. 결제사 한도가 정해지면 Redis 공용 버킷을 볼지 정한다.
- C-03(낮음): 미수금이 생길 때의 사건이 asyncapi에 없다. 파트너 알림·SCR-027 상계 내역과 함께 본다.
- C-04(낮음): 계산 뒤 환급 훑기는 결제 취소의 끝난 시각으로 읽는다. 끝난 시각이 늦게 채워지는 결제사 결과(웹훅 지연)는 다음 tick이 잡지만, `read_through`를 지금 −30분 [가정]으로 둔 겹침 폭이 맞는지 운영에서 본다.
- C-05(낮음): 가짜 송금 어댑터의 결과 규칙(끝 4자리 `0000`)은 시험·데모용이다. 실제 어댑터가 오면 지운다.
- 시험 리뷰 낮음: TR-12(포트원 쪽), TR-16(409 `recalculation-conflict`의 오류 이름), TR-17(나)(계좌 원문 로그 확인).
- 흔들림 후보: purchase 단위 전체 실행에서 `grpc-payment-checkout.test.ts` PT26·PT27이 부하 때 실패하고 단독 56/56 통과(이 기능과 무관).
- 운영 전: 실제 은행 이체 어댑터(계약 단계), 결제사 취소 한도가 승인 한도와 같은지(토큰 버킷 값, ADR-0069 결정 10 끝 줄).

## F-07-2(2026-11-24, 구현 리뷰)

리뷰 지적 번호는 `docs/review/plans/F-07-2.md` '구현 리뷰' 절의 것이다. IR-01(높음)·IR-02·IR-03(통과 기준)은 계획에 남겼고, 아래는 중간·낮음이다.

- IR-04(중간): `issueDelayed`가 주문 생성 시각+60초로 판정해, 오래 전에 만든 주문이 방금 승인되면 곧바로 '티켓 발급 중'으로 보이고 60초 안의 첫 발권 실패는 표시되지 않는다. `PaymentStatus.issueDelayed`(발권 작업 `created_at`·`attempts`)와 같은 규칙으로 맞춘다.
- IR-05(중간): 실제 목록의 `/my/orders/{orderId}` 링크가 아직 목업 상세로 가 404가 된다. 상세 API를 연결하기 전까지 링크를 빼거나 목업 폴백을 둔다.
- IR-06(중간): 승인 목록 처리기가 `kind`를 무시하고 네 종류를 합친 뒤 `limit`로 자른다. 대기 승인이 100건을 넘고 계약 변경이 그 뒤에 있으면 승인 카드가 빠진다. ops-svc가 종류별로 거른 뒤 합치거나 커서를 주어야 한다.
- IR-07(낮음): 입금 대기 주문의 `virtualAccount`가 늘 null이고 화면에 은행·기한이 없다. d5 §5.29의 가상계좌 줄을 그리려면 결제 상태 원천을 읽는다.
- IR-08(낮음): `FAILED`이고 `failureReason`이 있으면 사유 코드와 상관없이 '입금 오류' 배지를 붙인다. 사유 코드를 구분하거나 일반 '주문 취소됨'만 보인다.
- IR-09(낮음): 계약 승인 카드가 목록 초기 읽기 실패를 `null`로 숨긴다. 오류 배너와 [다시 시도]를 둔다.
- IR-10(낮음): 계약 승인 카드가 파트너사 UUID(`targetRef`)를 그대로 보인다. `getOpsPromoter`로 이름을 읽어 보인다.
- IR-11(낮음): `OrderHistoryReads.list` 주석은 같은 시각이면 주문 ID 오름차순이라 하지만 어댑터 SQL은 `id desc`다. 주석과 구현을 같은 방향으로 맞춘다.
- 남는 위험: 이번 기능은 Docker 통합 시험을 돌리지 않아 새 주문 내역 어댑터의 SQL·정렬·키셋·조인을 실제 PostgreSQL에서 확인하지 않았다. 다음 몫에서 통합 시험을 먼저 돌린다.
## F-07-9(2026-11-26, 시험 리뷰)

리뷰 지적 번호는 `docs/review/plans/F-07-9.md` '시험 리뷰' 절의 것이다.

- TR-08(중간): 파트너 20경로 목록이 `partner-pages.test.mjs`·`partner-mobile.spec.mjs`·`rules.mjs` 세 곳에 복사돼 있고, `/login`·`/invite`·`/unlock`(SCR-020)이 빠져 '전 화면'이 아니다. 목록은 라우트나 정본 한 곳에서 만들고, AC-01의 '설정 네 화면'과 목록 다섯 개도 맞춘다.
- TR-09(중간): `REFLOW_PAGES`에 새 19경로를 더해 PR reflow가 3엔진×320/640으로 약 171개를 더 돈다(전체 20경로, 계획 20×2). FE-T31 정본은 PR 주요 흐름·출시 후보 전 화면이라 범위를 나누고, `docs/frontend.md`에 이 범위 변경을 적는다. 767·1279·1280 경계, 터치 목표 44px, 768에서 판매 정책·상품 폼·주문 표가 남는지도 시험하지 않는다.
- TR-10(낮음): `live-product-mobile.test.mjs`는 `ProductFormLive`만 보고 `ProductEditLive`의 로딩·오류·고치기와 768 폼 보임을 보지 않는다. `seller-notice.test.mjs`는 `'0.00%'`·1/100자 상호·줄바꿈/`<`/`&`를 보지 않고, `productSellerNotice`는 이 기능에서 쓰는 화면이 없다.
- TR-11(낮음): 계획 §실패 확인의 '실행 16·11 실패'는 `seller-notice.test.mjs`가 모듈 없음으로 파일째 1건이 된 수다. 구현 뒤 전체는 261개(257 − 파일째 1 + 5)가 되므로 수를 정정한다.
- TR-12(낮음): d5 §6.1 판매자 정보에는 새 '중개자 지위와 정산' 구획이 없다. `settlementDisclosure` ④⑤는 정본 인용이 아니라 요약이고, 빈 상호에서 `performanceSellerNotice`는 '판매자:'를 뺀다. d5/§2.2에 구획을 더하거나 요약임을 표시하고 빈 값은 '확인 필요'로 채운다.

### F-07-9 구현 리뷰(2026-11-26)

구현 리뷰 지적 가운데 중간·낮음이다. 자세한 내용과 정본 근거는 `docs/review/plans/F-07-9.md` '구현 리뷰' 절에 있다.

- IR-01(중간): 소비자 웹 POL-037 고지가 `apps/web/src/_pages/booking-result/ui/ResultLive.tsx:147`·`apps/web/src/_pages/event-detail/model/content.ts:26`·`apps/web/src/_pages/order-detail/ui/DetailParts.tsx:16`에 아직 복사돼 있다. `ResultLive`는 "예매 취소와 환불은 PEAKET이 처리합니다"가 빠졌고, event-detail·order-detail은 빈 상호에서 `판매자: .`가 된다. 공용 함수 하나로 모으고 예매 확인서에 전체 문장을 쓴다. 이번 변경 밖의 기존 결함이라 이 기능의 판정을 막지는 않는다. — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: 실제 화면은 broker-notice.ts 한 원천. 미리보기 BookingResultPreview만 글을 따로 적는다.
- IR-02(중간): `apps/partner/src/_pages/sale-policy/ui/LiveSalePolicy.tsx:190` 모바일 규칙 카드의 규칙 이름이 `pickRule`을 부르는 버튼인데, 편집 구역이 `max-md:hidden`이라 휴대폰에서는 눌러도 보이는 변화가 없다. `link-more`가 19px이라 24px 터치 목표에도 못 미치고, 40자 규칙 이름은 `nowrap`으로 잘린다. 카드에서는 글자로만 두거나 24px 이상으로 만든다.
- IR-03(낮음): `apps/partner/src/shared/lib/seller-notice.ts:17`의 `productSellerNotice`는 화면에서 쓰지 않는 시험 전용 함수다. 상품 화면을 실제 API로 이을 때 쓰거나 지운다(TR-10).
- IR-04(낮음): `apps/partner/src/shared/lib/seller-notice.ts:37` ⑤ "부정판매는 처벌·과징금 대상입니다"는 POL-024 라목 원문이 아닌 요약이다. 요약임을 표시하거나 원문을 쓴다(TR-12).
- IR-05(낮음): 계획 I-07이 정한 `docs/lanes/lane5.md` F-07-9 진행 로그가 없다. 동결 로컬 범위 기록에서 채운다.
- IR-06(중간): 계획·시험·구현·기록 커밋이 `lane5-freeze-F-07-9-opencode` 한 세션을 함께 써 `roles-check --base 1d10d6da3 --head HEAD`가 exit 1이다(세션 겹침 3건). 커밋 꼬리말은 고쳐 쓸 수 없으므로 이 동결 가지는 합치지 않고, 기록 커밋에 예외를 남기거나 다음 묶음부터 역할마다 새 세션을 쓴다. 같은 출력의 '시험 리뷰가 구현보다 먼저'·'verify 없음'은 도구가 ADR-0372·0381을 아직 모르는 탓이다.

## F-07-10(2026-11-26, 시험 리뷰)

리뷰 지적 번호는 `docs/review/plans/F-07-10.md` '시험 리뷰' 절의 것이다. 높음·보안·통과 기준 13건(TR-01~13)은 시험 담당이 고치고, 아래 낮은 지적과 남은 위험은 정리 목록에 둔다.

- TR-14(낮음): 계획 §6의 시험 ID 자리표시(`OPS-05~07`·`WEB-01~04`)가 실제(`OPS-05~09`·`WEB-01~05`)와 다르고, 계획 I-07은 `reviewDetailOf`가 폭·높이를 남긴다고 하지만 `OPS-05`는 버린다. `review-photo-upload.test.mjs`는 `out.imageId`·`e.status`·`photo.id`처럼 생성 변수 이름을 고정하고, `review-images.http.test.ts:337`은 `reviewMaintenanceTasks(..., { images } as never)`로 타입을 지운다. `review-panel.test.mjs:85`는 cs_lead의 후기 조치를 허용하지만 openapi `POST /v1/ops/reviews/{reviewId}/moderation`의 `x-peaket-roles`는 cs_agent뿐이다(d5 §7.6 `:3312`는 cs_agent·cs_lead 처리). 계획 §6의 수치와 실제 시험 수를 맞추고, 변수 이름 대신 행동을, 역할은 계약과 d5 가운데 하나로 맞춘다.
- `review_image`의 실제 SQL(제약·색인·GRANT)과 같은 사진을 두 후기에 동시에 붙이는 경합은 시험 리뷰 때 Docker를 쓰지 않아 `test-int`로 미뤘다. 2026-11-26 구현 리뷰가 Docker `lane5-F-07-10`로 실제 SQL을 확인해 사진 교체·순서 바꾸기의 `23505` 결함(IR-01)을 찾았다. 아래 구현 리뷰와 계획 '구현 리뷰'를 본다. — **닫힘(2026-12-24, CLEANUP-seat, R-1161)**: test-int/review-images.int.test.ts가 있다.
- SCR-016 사진 업로드·관제 후기 패널의 실제 Chromium 누름은 F-08-7(웨이브 끝 브라우저 확인)로 미뤘다. 이 시험은 소스·모델·HTTP 대역까지다.
- `image-worker`가 이 저장소에 없어 실제 디코딩·재인코딩·메타데이터 제거는 대역으로만 본다. 개발·운영 업로드는 `image-worker` 배포가 생겨야 끝까지 돈다(계획 §남은 위험).

### F-07-10 구현 리뷰(2026-11-26)

구현 리뷰 지적 가운데 낮음이다. 자세한 내용과 정본 근거는 `docs/review/plans/F-07-10.md` '구현 리뷰' 절에 있다. 높음·보안·통과 기준(IR-01~09)은 freeze 가지에서 고치고, 아래는 구간 끝 정리로 넘긴다.

- IR-11(낮음): 정리 24시간 경계가 Drizzle `lt`(`drizzle-review-store.ts:276`)와 메모리 `<=`(`memory-review-store.ts:351`)로 다르다. 딱 24시간인 행이 DB에서만 다음 날로 밀린다.
- IR-13(낮음): `review-images.ts:165-166`이 422 확장을 `{ reason, extensions: { reason } }`로 겹쳐 `extensions.extensions.reason`을 함께 내보낸다. 계약에 없는 칸을 지운다.
- IR-15(낮음): `ConnectedPage.tsx:121-142`가 역할과 무관하게 후기 상세를 불러 operator·commander에게 403 오류 문구를 보이고(openapi GET은 cs_agent·cs_lead만, d5 `:3312`는 operator·commander 조회 허용), 건을 바꿔도 이전 후기 상태를 지우지 않는다. 역할별 호출·상태 초기화를 맞춘다.
- IR-16(낮음): 계획의 구현 리뷰 범위 `b19fc1416`·설명 길이 부등호는 이번 리뷰 커밋에서 바로잡았다(계획 `:449`·`:475`). `docs/lanes/lane5.md` 진행 로그와 BUILD_ORDER F-07-10 비고는 기록 커밋 몫으로 남는다.
- **2026-11-26 구현 리뷰가 Docker로 확인한 것**: 잠금 `lane5-F-07-10`로 기존 후기 통합 5파일 20/20을 다시 통과했고, 임시 PostgreSQL에 0052를 적용해 `DrizzleReviewStore`의 사진 교체·순서 바꾸기가 부분 유일 `(review_id, sort)` 때문에 `23505`로 실패하는 것을 재현했다. 아래 계획 §검증 `남은 위험`의 "새 사진 통합 시험 없음"은 이 재현을 `test-int/review-images.int.test.ts`로 남기는 일로 바뀐다(IR-09). — **닫힘(2026-12-24, CLEANUP-seat, R-1161)**: 저장소가 사진을 모두 떼어 낸 뒤 다시 붙인다(drizzle-review-store.ts 251행). 시험은 review-images.int.test.ts다.
- **남은 위험(기록)**: 가린 후기의 사진은 API 응답에서만 빠지고 공개 CDN 객체 주소는 남는다. 불법 촬영물 가림처럼 객체 회수가 필요한 경우 F-07-11 전에 공개 객체 삭제·비공개 이동 가운데 하나를 정한다.
- **2026-12-02 T1 마감에서 닫음**: IR-10(작업자 비정상 폭·높이 503), IR-12(죽은 `cleanupDue`), IR-14(부분 공개 되돌림)는 계획 '남은 T1 마감'에서 고쳤다. `review-image-cleanup`은 이제 `PEAKET_IMAGE_BUCKET`이 있으면 S3, 없고 `PEAKET_IMAGE_STORE_DIR`이 있으면 개발 폴더를 쓴다. 실제 클러스터 relay 환경 값은 T4다.

## F-07-11(2026-11-26, 시험 리뷰)

리뷰 지적 번호는 `docs/review/plans/F-07-11.md` '시험 리뷰' 아래의 것이다. 높음·보안·통과 기준은 시험 담당이 고치고, 여기에는 중간·낮음 가운데 `Fix-By: docs/lanes/lane5-cleanup.md`인 것만 적는다.

- C-01(낮음, 그 밖, TR-15): 계획 §7과 시험 커밋 `98e38b669` 본문이 콘솔 시험을 36개로 세지만 실제 `test(`는 35개다. `notice-panel.test.mjs`의 CMS-03이 `model/notice.ts` 동적 import를 품고 있고, 기준 실패도 import가 아니라 `ConnectedPage` 파일 없음에서 먼저 난다. 구현 뒤 통과 목표는 35개다. 계획 §7의 "35와 그 1건(모두 36개)"과 커밋 본문을 35로 고치고, TR-01~TR-14 반영 뒤 기준 실패 수를 다시 세어 §7에 적는다.
  - **반영(2026-11-26)**: 지적 반영 커밋에서 콘솔 시험 수를 4로, 새 시험 합계를 38개(이전 35 + TR-06 감사 CMP-09 + TR-09 적용·철회 실패 NTC-13·14)로 고쳤다. 계획 §7을 38개·기존 회귀 22개(20 통과·2 실패)로 다시 썼다.

## F-07-12(2026-11-26, 시험 리뷰)

리뷰 지적 번호는 `docs/review/plans/F-07-12.md` '시험 리뷰' 아래의 것이다. 높음·보안·통과 기준은 시험 담당이 고치고, 여기에는 중간·낮음 가운데 `Fix-By: docs/lanes/lane5-cleanup.md`인 것만 적는다.

- C-01(낮음, 그 밖, TR-16): 계획 §7:214의 "console-host typecheck 2건 실패"는 `39e700a03` 체리픽 **전** 기록이다. HEAD `6299111ea`에서 `@peaket/console-host` typecheck는 0이고 F-07-12는 console-host를 건드리지 않는다. 다음 사람이 이 기능의 결함으로 읽지 않게 "체리픽 전 기록, 현재 0"임을 §7에 덧붙인다.
## F-07-13(2026-11-27, 시험 리뷰)

- RV13-15(중간·그 밖): 장부 11항목 가운데 I-T53 ①·④·⑤와 6.4.4의 분실 복구는 F-09-6/BAT-355가 이미 닫은 몫이다. 이 기능의 새 근거는 I-T53 ②③과 6.3.3·7.5.1·7.5.2·8.2.2다. 범위를 `I-T53 ②③`+네 ASVS로 좁히거나, `docs/BUILD_ORDER.md:121`·기록에서 '의존 기능이 이미 닫음'을 구분한다. 지금 11항목은 모두 자동 시험이라 `--require`에는 영향이 없다.
- RV13-16·17·19는 2026-11-27 시험 반영에서 닫았다(7.4.3 태그 추가, DELETE 모양 오류 404 통일, 계획 openapi 자리·문구 주석·`pendingBefore` 동어 반복 수정). RV13-15만 남는다.
- 후속 후보(구현 리뷰 IR13-04·IR13-08, 2026-11-27): 실제 판의 비밀번호·패스키 줄은 d5 §6.1의 네 줄을 맞추려고 자리만 두고 비활성으로 표시했다. 실제 변경은 F-09-6 이후 몫이다. QR 코드는 라이브러리를 넣지 않아 otpauth 주소·비밀 키 글자로만 보인다. 관제 콘솔 SCR-028의 같은 줄은 이 기능에 넣지 않았다. `0040`은 동결 로컬 마이그레이션이라 스냅숏이 없고, 동결을 풀 때 번호·스냅숏을 다시 맞춘다. 실제 TOTP 앱·브라우저 패스키 창·PostgreSQL·Drizzle·0040 적용·Redis는 미실행이다.
## F-07-15(2026-11-27, 리뷰)

계획 `docs/review/plans/F-07-15.md` §9의 높음 9건은 시험 담당이 고친다. 여기에는 중간·낮음만 적는다.

- RV0715-10(중간): 손실(`WRITE_OFF`)의 `receivable_action` 행·금액·`remainingAfter`를 단언하지 않고, 회수·손실의 같은 키 재요청(한 번만)을 보지 않는다. 멱등 재생은 청구만 본다.
- RV0715-11(중간): 계좌 요청 count+1·`next_at`과 Outbox를 한 트랜잭션에 쓰는 실패 경로, 정확한 `eventKey`, `RefundRetryLoop`의 `run()` 실패 삼킴을 시험이 보지 않는다. '계좌번호 원문 0건'은 대역 행에 계좌번호가 없어 공허하다.
- RV0715-12(중간): SCR-043·060 배선 시험은 소스 문자열만 본다. 503·422 문구, 재인증 왕복 뒤 계좌 재입력 차례, 제출 뒤 화면 상태에서 계좌 삭제, `no-store`를 보지 않는다. 브라우저 확인은 미실행이라 AC-08·AC-09의 실행 증거가 아직 없다.
- RV0715-13(중간): 취소 상세의 남의 취소·없는 취소가 같은 `type`·제목인지, `no-store`인지 보지 않는다. '읽기는 아무것도 쓰지 않는다' 시험은 `findCancellation` 호출 횟수를 세는 것이라 쓰기 0을 증명하지 않는다.
- RV0715-14(중간): SCR-047 '사유가 비면' 시험이 기존 판정 사유 검사에 걸려 구현 전에도 통과한다. '재개 뒤에도 자동 정지 기준은 그대로' 모델 시험은 그 문구·기준을 단언하지 않는다. d5의 `<충족 전>` 배지와 '최근 5분 실패율 n%' 표시도 시험이 없다.
- ~~RV0715-15(낮음): 재개 조건 시험 이름은 '499bp'인데 실제 값은 497bp(내림)다. 499bp 경계와 `failureRateBp` 내림 규칙을 정본·시험에 맞춘다.~~ — **닫힘(2026-12-16, lane5-cleanup-2026-12-16)**: 이미 GAT-130-t1(`e266dbbac`, R-929)이 `Math.round((failures * 10_000) / calls)`로 고치고 `transfer-refund.md:270`의 반올림·10,000분의 1 규칙과 `event-cancellation-resume-conditions.test.ts`의 499bp·4,990bp·498bp·500bp 경계를 맞췄다. 이번 묶음은 코드·시험을 바꾸지 않고 확인만 했다
- ~~RV0715-16(낮음): 계획 §5의 시험 수(ops 7·purchase 9·console 10)와 §6의 실행 수(ops 6·purchase 12·console TAP 6)가 맞지 않는다. 시험을 고친 뒤 실제 수로 다시 적는다.~~ — **닫힘(2026-12-16, lane5-cleanup-2026-12-16)**: `F-07-15.md` §5를 ops 재개 8(합계 13=5+8)로 고치고, §6에 2026-11-27 기준 트리 수와 GAT-130-t1 뒤 13건을 함께 적었다(계획 `108be2b1f`)
- ~~RV0715-17(낮음): `CONTENT_CHANGE`의 '공연 내용이 변경되었습니다'는 d5에 없는 새 문구다. `Object.keys(v).some((k) => /account/i.test(k))`는 `refundAccountRequired` 같은 정당한 칸까지 막는다. 회수 1원 경계와 없는 미수금 404를 보지 않는다.~~ — **닫힘(2026-12-16, lane5-cleanup-2026-12-16)**: d5 §5.25에 `CONTENT_CHANGE` 배상 사유 문구를 더했고(계획 `108be2b1f`), 기존 payment 시험에 회수 1원 경계와 없는 미수금 `slug: 'not-found'` 404를 더했다(시험 `71dccd0e5`). `/account/i` 검사는 `45c86323c`에서 이미 `accountNumber`·`holderName` 정확 비교로 고쳐졌다
- RV0715-02 후속(중간): 재개 조건 시험은 `recent` 대역을 쓰므로 실제 `MemoryEventRefundAttemptStore`·Drizzle `recent`의 `attempted_at > 지금 − 5분` 경계를 저장소 어댑터가 아직 보지 않는다. 구현 때 메모리·통합 시험으로 고정한다.

## F-07-16-g1(2026-12-05, 시험 리뷰)

- ~~TR-12(낮음): core 조립 시험이 `kopis-report-unwired` 경고 로그의 `kind`·`missing` 칸을 단언하지 않는다. 지금은 `assembleKopisWiring`의 `undefined`와 일 등록만 본다.~~ — **닫힘(2026-12-16, lane5-cleanup-2026-12-16)**: `coreMaintenanceTasks`의 경고에 빠진 환경 이름 목록 `missing`을 싣고(구현 `67d3e5981`), `kopis-assembly.test.ts`가 `kind`·`missing` 셋을 단언한다(시험 `71dccd0e5`)
- ~~TR-13(낮음): payment/purchase DB 어댑터의 음수·안전 정수 범위 검사(‘숫자가 범위를 벗어났다’)를 직접 주입한 시험이 없다. 잘못된 bigint가 들어왔을 때 `PENDING`/`UNAVAILABLE`로 닫히는지 통합 시험에 더한다.~~ — **닫힘(2026-12-16, lane5-cleanup-2026-12-16)**: 가짜 `Database.pool.query`로 payment·purchase 어댑터의 음수·안전 정수 밖 값을 `RangeError`로 확인하고(새 `reconciled-ledger-numbers.test.ts`·`ticket-stats-numbers.test.ts`), core `GrpcReconciledLedger`가 잘못된 숫자 응답을 `PENDING`·`kopis-ledger-unavailable` 경고로 닫는 단위 시험을 더했다(시험 `71dccd0e5`). 실제 PostgreSQL 통합은 돌리지 않았다
- ~~TR-14(낮음): gRPC 처리기 시험 이름에 `R-T16 ⑬/⑮` 번호가 붙어 있지 않아 장부 대조에서 찾기 어렵다. `R-T16 ⑬ gRPC …`, `R-T16 ⑮ gRPC …`로 바꾼다.~~ — **닫힘(2026-12-16, lane5-cleanup-2026-12-16)**: 두 시험은 이미 `R-T16 ⑬ gRPC …`·`R-T16 ⑮ gRPC …` 번호가 있다. payment 시험의 어긋난 "읽기를 부르지 않는다" 문구를 바로잡고 purchase 처리기에 유스케이스 호출 1회 단언을 더했다(시험 `71dccd0e5`)
- ~~TR-15(낮음): 계획 §6 ‘실패 확인’의 시험 건수(기준 트리 0건·10건)와 최종 시험 건수(10·8·11)가 서로 다른 시점 값이라 문서만 읽으면 헷갈린다. 구현 뒤 ‘시험 결과’와 같은 시점으로 한 번 맞춘다.~~ — **닫힘(2026-12-16, lane5-cleanup-2026-12-16)**: `F-07-16-g1.md` §6에 구현 전 기준 트리 값(0·0·10)과 최종 시험 수(payment 10·purchase 8·core 11=6+4+1)를 함께 적었다(계획 `108be2b1f`)
- TR-16(낮음): 실제 gRPC 클라이언트 생성(`createClients`) 경로는 주입한 `clients`로만 시험해, `hostPort`·`createGrpcClient`·proto 로딩이 실제 주소로 도는지 보지 않는다. 로컬 kind나 초안 PR CI에서 두 서비스를 띄워 한 번 확인한다.

## F-07-15-scr049(2026-12-09, R-984)

계획 `docs/review/plans/F-07-15-scr049.md` `## 감독에게` 1~7과 브라우저 확인/T2 남은 몫이다.

- **닫음(R-990, 2026-12-10)** — authz-matrix §4.1 정산 행에 미수금 보증 충당·청구·회수·손실(commander만, viewer·operator는 읽기)을 더하는 문서 고침이 필요하다. (1) F-07-15-cursor가 `docs/security/authz-matrix.md` §4.1 정산 행에 반영했다.
- **닫음(R-990, 2026-12-10)** — ops `GET /v1/ops/receivables`는 `cursor`를 선언만 하고 늘 `nextCursor: null`이며 payment 내부 목록도 커서가 없다. 서버 키셋 커서·상태 필터(`OPEN`·`BILLED`만)와 100줄 상한을 다음 서버 묶음으로 정한다. (2) F-07-15-cursor가 payment `(createdAt DESC, id DESC)` 키셋(`${ms}:${id}` base64url)·`{items,nextCursor}`와 ops `cursor`·`status` 전달, 콘솔 [더 보기]까지 잇고 `limit` 1~100을 시험으로 닫았다.
- T2: 데모 시드에 미수금 줄이 없어 로컬 데모 전용 시험 픽스처가 필요하고, 브라우저 확인은 패스키 창을 다루지 못한다. 재인증 왕복은 J-T32 ⑥·서버 시험으로 확인하고 T2는 단추·대화상자·오류 문구·320/768 폭까지 본다. (3)
- **닫음(R-993, 2026-12-10)** — `Receivable`에 파트너 이름 칸이 없어 '파트너' 칸은 `promoterId`로 그린다. 이름은 계약 조인 별도 변경이 필요하다. (4) F-07-15-partner가 openapi `Receivable.promoterName`(읽기 전용 nullable)과 payment `partner_receivable` LEFT JOIN `seller_kyc.legal_name`, ops 통과, 콘솔 이름·없으면 ID 대체를 넣어 닫았다.
- **닫힘(2026-12-16, 소유자 결정 D16-6: 유지)** 보증 충당 단추는 ADR-0448 A2 추천 적용이라 소유자 선택지 밖이었다. 빼라고 하면 A2와 J-T32 ⑤의 보증 부분만 빼고 나머지를 둔다. (5)
- **닫음(R-994, 2026-12-10)** — 지급 묶음 승인의 `ReauthDialog`는 `description`을 넘기지 않아 기본 글("회차 취소 확정은…")이 틀리게 보인다. 한 줄 고침이 가능하나 범위 밖이다. (6) F-07-15-reauth가 `description`과 `act="APPROVAL"`을 넘겨 닫았다(F07R ① 9/9).
- `board-d/m/t` 정적 보드는 ⑤ 미수금 옛 줄이라 새 단추를 그리지 않는다. 보드 동기화는 별도 C 묶음으로 둔다. (7)
- 브라우저 확인/T2: SCR-049를 commander·viewer·operator, 320/768/데스크톱 폭에서 확인하고 결과 파일을 `docs/review/browser-check/`에 둔다. GAT-130 T2 목록(SCR-043·060·047)에 SCR-049가 더해져 있다.

## F-07-9-partner-result(2026-12-14, 구현 리뷰)

자세한 내용은 `docs/review/plans/F-07-9-partner-result.md` '구현 리뷰' 절에 있다. 자리는 둘 다 `apps/console-host/src/pages/partners/ui/ConnectedPage.tsx`다.

- IR-04(낮음, **닫힘**, 2026-12-16 R-1075 FIX-partner-result-cleanup): 승인·반려가 끝난 뒤 상세를 다시 읽지 못하면(503) 알림은 맞지만 아래에 '검토 중인 변경 요청'과 [승인]·[반려]가 그대로 남고, [새로 고침]은 목록만 읽어 고치지 못한다. 실패하면 그 요청의 `pendingSellerChange`만 비우고 "바뀐 정보를 다시 읽지 못했습니다" 같은 글을 알림에 붙인다.
- IR-05(낮음, **닫힘**, 2026-12-16 R-1075 FIX-partner-result-cleanup): 다른 파트너를 골라도 앞 파트너의 알림이 남아 그 파트너의 일로 읽힌다. 파트너를 바꿀 때 알림을 비우되, 등록 성공 글은 새 파트너를 고르며 나오므로 남긴다.

## F-06-3-s2b2 판 A(2026-12-14, 구현 리뷰와 시험 리뷰)

자세한 내용은 `docs/review/plans/F-06-3-s2b2.md` '시험 리뷰'·'구현 리뷰' 절에 있다.

- IR-01(낮음): `services/ops-svc/test-int/payout-approval-cutover.int.test.ts` I02·I05·I09가 RV-01·RV-02의 빈 곳을 보지 않는다(구현은 맞다). 같은 ID의 지급 승인을 다시 넣으면 23505로 실패하고 그 행이 그대로인지, 실패 뒤 다른 commander가 다시 승인하면 투표가 두 표인지 한 줄씩 더한다.
- ~~IR-02(낮음): `services/ops-svc/src/modules/payouts/adapters/db/schema.ts` 2줄의 머리말이 아직 '1단계'다. 판 B에서 머리말을 고칠 때 함께 고친다.~~ — **닫힘(2026-12-16, lane5-cleanup-2026-12-16)**: 머리말을 `F-06-3-s2b2 판 A` 기준으로 고쳤다(구현 `67d3e5981`)
- ~~IR-03(낮음): `docs/runbooks/RB-24.md` '지급 승인 옛 표 삭제'에 0069의 새 제약 검증이 멈출 때(23514) 할 일이 없다. 금액이 비었거나 음수이거나 상태가 일곱 밖인 `PAYOUT_BATCH` 행을 찾아 감사 기록과 견주고 두 사람이 고친 뒤 다시 돌린다는 한 줄을 더한다.~~ — **닫힘(2026-12-16, lane5-cleanup-2026-12-16)**: RB-24에 0069 `approval_request_payout_batch_check` 검증 `23514` 때 찾을 `PAYOUT_BATCH` 행과 `audit_chain` 대조·두 사람 확인·재실행 한 줄을 더했다(구현 `67d3e5981`)
- 계획 글 고침(낮음, 계획 담당): 시험 리뷰 '애매한 점의 판단' 1~5대로 계획의 §3.5 셋째 줄과 §5.2 I06(진 쪽은 409, 엇갈린 차례만 40P01), §1.2 셋째 줄과 §5.6 변형 ③(`::text`), §5.6 변형 ②(트리거 조건), §3.4(대조 갈래의 차례), §1.2 둘째 줄(한 묶음에 승인이 둘인 예외)을 고친다.
- 계획 표 고침(낮음, 판 B 전에): §5.2 표에 시험이 더한 I02 ②③·I06 ②·I10 ②·I11 줄이 없다. '실패 확인'의 글을 옮긴다. I11은 옛 표와 함께 지운다.

## F-06-3-ir02-impl(2026-12-14, 구현 리뷰에서 떼어 놓은 돈 결함)

셋 다 앞부터 있던 결함이다. IR-06·07의 자세한 내용은 `docs/review/plans/F-06-3-ir02-impl.md` '구현 리뷰' 절에 있다.

- IR-06(중간, **닫힘**, R-1051 FIX-payout-cancel-race): 포트원에 수기 정산건을 만든 뒤에야 지급 건을 DB에 쓴다(`services/payment-svc/src/modules/settlement/application/settlements.ts` `#submitPortonePlatform`). 그 사이 회차 취소의 다시 계산(`event-recalculation.ts`)이 정산서를 묶음에서 빼면 정산건이 취소되지 않은 채 새 판이 또 생겨 두 번 나갈 수 있다. 지급 건을 먼저 적고 보내며, 답을 모르면 새 판을 만들지 않게 고쳤다(ADR-0466).
- IR-07(중간, **닫힘**, R-1051 FIX-payout-cancel-race): 지급 건을 넣을 때 정산서가 아직 그 묶음에 있는지 보지 않고, 묶음에서 뺄 때도 지급 건이 생겼는지 다시 보지 않는다(같은 파일 `#submitBatch`, `adapters/db/drizzle-settlement-store.ts` `insertPayouts`). 토스로는 지급이 나가고 정산서는 `HELD`로 남을 수 있다. 적기와 빼기가 묶음 → 정산서 차례로 잠그고 서로를 다시 보게 고쳤다.
- 토스 자동 재요청의 멱등키(높을 수 있음, 열림, 별도 묶음 필요, 재현 전): 아래 '지급을 켜기 전 조건'의 토스 항목 1에 합쳤다.

## 지급을 켜기 전 조건과 뒤로 미룬 일(2026-12-15)

- **토스 지급대행을 켜지 않는 조건**: 아래 넷의 코드는 2026-12-25 WAVE2-money가 닫았다(1·2는 ADR-0568, 3·4는 ADR-0567). 켜기 전에 settlement §5.2 '토스 지급대행을 켜기 전'의 확인 셋이 남았고, `PEAKET_PG_TOSS_PAYOUT_ENABLED`가 그때까지 막는다. 아래는 고치기 전의 기록이다. 앞의 둘은 두 번 나가는 길, 뒤의 둘은 정상 지급이 막히는 길이다. 원문은 `docs/review/plans/FIX-payout-cancel-race-2026-12-14.md` '다시 보기' DS-04와 '구현 리뷰'에 있다(자리는 payment-svc `src/modules/settlement/`).
  1. 멱등키가 처음 보낸 요청이 아니라 지금 보낼 것으로 정해진다(DS-04, 높음이 될 수 있음, 전부터 있던 길, 재현 전). 같은 묶음에 다시 보낼 조각이 더해지거나 마감을 넘겨 지급일이 미뤄지면(`settlements.ts` `#postpone`) 답을 모르는 조각이 새 키로 다시 나간다. 키를 처음 보낸 요청으로 고정하거나, 토스가 같은 `refPayoutId`를 거절하는지 [확인 필요] 확인한다(`toss-payout-gateway.ts` `tossIdempotencyKey`).
  2. 1을 고칠 때 함께 볼 자리(DS-04에 더함): 처음 실행이 죽은 토스 묶음도 이제 일꾼이 맡는다. 마감(22시)을 넘겨 사람이 실행하다 요청을 보낸 뒤 죽으면, 5분 뒤 일꾼이 같은 키로 다시 보내지 않고 바로 지급일을 미루므로 그다음 사람의 실행은 새 키다. R-1051 전에는 지급일이 그대로라 같은 키였다.
  3. IR-01(중간, R-1051이 만듦): 조각이 여럿인 정산서가 `CONFIRMED`인 채로 한 조각이 실패하면 그 조각을 보낼 길이 없다(자동·사람 재요청 모두 막힘). 조각의 답이 모두 왔고 실패가 남았으면 `CONFIRMED` → `FAILED`로 옮긴다(`#submitToss`의 답 쓰기와 `#afterPayoutFact` 두 자리). **고칠 때 주의**: `payoutRetryable`에 `CONFIRMED`를 그냥 더하면 안 된다. 묶음 빼기는 지급 건을 정산서보다 먼저 읽어, 겹친 재요청을 놓치고 두 번 나갈 수 있다. 새 전이이므로 정본(`docs/planning/03-policies-glossary.md` §2.12)을 먼저 고친다.
  4. IR-02(중간, 전부터 있던 결함): `SCHEDULED`에서 보류된 정산서가 있는 묶음은 다른 정산서의 재요청이 늘 409 `payout-batch-amount-mismatch`다(`#submitBatch`). 로그만 남아 조용히 나가지 않는다. 이미 승인·접수된 묶음의 재요청은 묶음 합계가 아니라 보낼 조각마다 옛 조각의 금액과 정산서 상태로 견주고, 1시간 막히면 사람에게 알린다.
- **포트원 플랫폼 지급을 켜지 않는 조건**: FIX-payout-cancel-race는 들어왔다(R-1051). 남은 것은 정산건 ID에 순번 붙이기(DS-05, 아래 FIX-payout-cancel-race 절)와, 공개 명세만 읽은 [가정](조회·취소·ID 재사용 금지, 정산 내역의 모양)을 계약 때 확인하는 일이다. 이 고침을 배포하거나 되돌리는 동안에는 지급 묶음을 승인하지 않는다(그 계획 §4).
- **F-06-3-notice(2026-12-16 R-1068 마침)**: 지급이 미뤄지면 판매자에게 이메일을, commander에게 관제 경보를 실제로 보낸다(core 0084·발송 워커·내부 입구·ops 발송기·경보 맞추기, 단위 통과, Docker 통합 시험은 미실행). FIX-payout-cancel-race와 같은 파일을 고쳐 뒤에 맞췄다.

## F-06-3-ir02-impl 구현 리뷰(2026-12-14)

원문은 `docs/review/plans/F-06-3-ir02-impl.md` '구현 리뷰'다. IR-03·IR-06·IR-07은 FIX-payout-cancel-race가 닫았다(R-1051).

- ~~IR-01(낮음): 실행의 끝 쓰기가 `PARTIAL_FAILED`를 `SUBMITTED`로 되돌린다. 기대 상태에서 빼고 0행이면 다시 읽은 묶음을 준다(payment `settlements.ts` `#finishSubmit`).~~ — **닫힘(2026-12-16, lane5-cleanup-2026-12-16)**: `#finishSubmit`의 기대 상태에서 `PARTIAL_FAILED`를 빼고 0행이면 `COMPLETED`·`PARTIAL_FAILED`인 다시 읽은 묶음을 준다(구현 `67d3e5981`). 포트원 플랫폼 실행 중 `PARTIAL_FAILED`가 된 묶음이 `SUBMITTED`로 돌아가지 않는 시험을 더했다(시험 `71dccd0e5`)
- IR-02(낮음, **닫힘**, 2026-12-16 R-1068 F-06-3-notice): 만료 경보에 중복 열쇠와 묶음 ID를 넣었다(ops `payout-expiry.ts`).
- ~~IR-04(낮음): 포트원 실행 기록의 ops 감사가 앞뒤 빈칸이 붙은 ID를 그대로 남긴다(ops `payout-approvals.ts` `recordPortoneExecution`).~~ — **닫힘(2026-12-16, lane5-cleanup-2026-12-16)**: 감사 `bulkPayoutId`를 payment 답의 `portoneBulkPayoutId`(없으면 입력 trim)으로 남기고 `'  bulk-1 '` 입력 시험을 더했다(구현 `67d3e5981`, 시험 `71dccd0e5`)
- ~~IR-05(낮음): 거절 건 본문의 할 일을 단언하는 시험이 없고, `http-ops-alerts.ts` 머리말의 `source` 설명에 `{묶음 ID}:{일괄 지급 ID}`가 없다.~~ — **닫힘(2026-12-16, lane5-cleanup-2026-12-16)**: `settlement-portone-record.test.ts` `caseOf`가 "다음 포트원 묶음을 승인하지 않는다"를 요구하고, `http-ops-alerts.ts` 머리말에 `{묶음 ID}:{일괄 지급 ID}`를 적었다(구현 `67d3e5981`, 시험 `71dccd0e5`)

## FIX-payout-cancel-race-2026-12-14 계획에서 나온 것

- 취소한 포트원 정산건의 정산서를 다시 확정해 새 묶음에 넣으면 같은 ID를 다시 쓸 수 없어 실행이 502로 멈춘다. 돈은 나가지 않는다. 정산건 ID에 순번을 붙이는 일은 대사·취소·동기화가 모두 ID = 정산서 ID로 잇고 있어 따로 설계한다.
- 일부만 등록된 포트원 묶음에서 한 정산서가 빠지면 지급 대상 지문이 달라져 다시 실행할 수 없고, 등록된 지급 건이 있어 반려도 안 된다. 등록된 정산건까지 취소하고 푸는 길이 필요하다.

시험 리뷰가 남긴 조건 둘(`docs/review/plans/FIX-payout-cancel-race-2026-12-14.md` '다시 보기'의 DS-04·DS-05). 지금은 두 결제사의 지급대행이 모두 꺼져 있다.

- **토스 지급대행을 켜기 전에 닫는다**(DS-04): 위 '지급을 켜기 전 조건'의 토스 항목 1·2에 합쳤다.
- **포트원 플랫폼을 켜기 전에 닫는다**(DS-05, 중간): 반려가 정산건을 취소하면 정산서는 `CONFIRMED`로 남아 다음 묶음에 담기지만, 포트원은 같은 정산건 ID를 다시 받지 않아 그 묶음이 실행할 때마다 502다. 앞선 정산서가 이미 등록됐으면 반려도 안 돼 같은 묶음의 정상 지급까지 멈춘다. 위 첫 줄의 '정산건 ID에 순번 붙이기'가 이 조건이다.

구현 리뷰의 지적(2026-12-15). 중간 IR-01·IR-02는 감독 결정으로 위 '지급을 켜기 전 조건'의 토스 항목 3·4에 적었다.

- IR-03(낮음): 10분 넘은 '보내는 중'을 닫는 조회와 취소 사이에 같은 묶음을 다시 실행하면, 이어 쓴 정산건이 취소돼 그 지급이 늦어진다(`application/portone-transfer-closing.ts`). 두 번 나가지 않고 09시 대조가 드러낸다. 닫기 전에 지급 건의 시각을 먼저 잡아 줄을 세운다. 포트원을 켜기 전 조건과 함께 본다.
- ~~IR-04(낮음): 정산건마다 새로 읽는 시계, 빈 마감, `SCHEDULED`의 1시간 알림, 90일 경계, 겹친 포트원 정산건을 취소하지 않는 것, 토스 항목 3의 CS 건에 시험이 없다(앞의 네 가지는 읽어서 맞음을 확인함). 한 줄씩 더한다.~~ — **닫힘(2026-12-16, lane5-cleanup-2026-12-16)**: 정산건마다 새로 읽는 시계·빈 마감·`SCHEDULED` 1시간 −1ms/정각 알림·90일 경계·공유 포트원 정산건 취소 금지·토스 CONFIRMED 실패 CS `PAYOUT_FAILED` 단위 시험을 더했다(시험 `71dccd0e5`, 새 `settlement-payout-overlap.test.ts` 포함)
- ~~IR-05(낮음): 취소하지 못한 `REQUESTED`가 바퀴마다 다시 나와, 200건이 쌓이면 새 겹침이 목록에 들지 못한다(`application/payout-overlap-check.ts`, `listPayoutOverlaps`). 알리지 않은 것을 먼저 준다.~~ — **닫힘(2026-12-16, lane5-cleanup-2026-12-16)**: 메모리·Drizzle `listPayoutOverlaps`가 알리지 않은 겹침을 먼저 정렬하고, 알림한 `REQUESTED` 200건 뒤 새 겹침이 먼저 오는 메모리 단위 시험을 더했다(구현 `67d3e5981`, 시험 `71dccd0e5`). Drizzle 질의는 실제 PostgreSQL에서 돌리지 않았다
