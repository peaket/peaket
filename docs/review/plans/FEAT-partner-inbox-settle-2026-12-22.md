# 기능 계획: FEAT-partner-inbox-settle-2026-12-22(파트너 알림함에 정산·회차 취소 판정을 잇는다, SCR-062)

- **무엇**: 이 기능을 시작할 때 만든 작업 목록이다(docs/architecture.md §8.6). 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: worktree `.claude/worktrees/web-0503`, 가지 `feature/partner-inbox-settle-2026-12-22`, 기준 `develop` = `1b0c443c0`.
- **Batch-Grade: B [가정]**. 정산과 환불의 상태·금액은 바꾸지 않는다. 취소 판정의 트랜잭션에 표시 칸 쓰기가 더해진다.
- **차례**: 계획 → 시험(구현 전 실패 확인) → 시험 리뷰(고정) → 구현 → 기록(ADR-0372).
- **정본**: ADR-0517·ADR-0509, notify.md §4.17, settlement.md §11, transfer-refund.md §5, asyncapi `SettlementEvent`.

## 1. 지금 상태

| # | 확인한 것 | 자리 |
| --- | --- | --- |
| P-01 | `trade.settlements` 값은 JSON이고 키는 판매자 ID다. 통지·지급 완료의 전이와 같은 트랜잭션에 Outbox로 적는다 | `drizzle-settlement-store.ts:108`, `settlements.ts` 419·594·923·1036·2287 부근 |
| P-02 | core-svc 소비자는 그룹 하나가 토픽 여럿을 읽고, 실패한 사건은 `held_event`에 보류한다. DB 풀은 `core_app`이다. 알림함 넣기는 `core_notify`·`core_ops`만 할 수 있다 | `services/core-svc/src/consumers/`, 0087 |
| P-03 | core-svc의 토픽 읽기 권한 원천에 `trade.settlements`가 없다 | `deploy/data/peaket-data.yaml` |
| P-04 | 취소 요청에는 `promoterId`가 있다(옛 행은 비었을 수 있다). 확정은 `refund_job_state`가 적힌 뒤이고, 확정이 실패하면 `PENDING_APPROVAL`로 돌아간다. 판정 뒤 반려는 `JUDGED`로 돌아가 끝난 것이 아니다 | `event-cancellations.ts` 368~427·501~517 |
| P-05 | core 반영 다시 하기는 다음 볼 시각 칸과 SKIP LOCKED로 1분마다 돈다 | `drizzle-store.ts` 153~200, `main.ts:548` |
| P-06 | 정산·명단 화면은 `?round={eventId}`로 처음 회차를 받는다(R-1136) | `_pages/settlement` |

## 2. 수용 기준

| ID | 기준 |
| --- | --- |
| PS-01 | `STATEMENT_NOTIFIED`를 받으면 그 판매자의 알림 한 줄이 생긴다. 같은 `eventKey`가 다시 와도 한 줄이다. 만든 시각은 `occurredAt`이다 |
| PS-02 | 까닭은 `noticeReason`을 따르고, 없으면 `revision` 2 이상이 `REVISED`, 아니면 `FIRST`다. 모르는 값은 `FIRST`나 `REVISED`로 같은 규칙을 쓴다 |
| PS-03 | `PAYOUT_COMPLETED`를 받으면 한 줄이 생긴다. 나머지 종류와 모르는 종류는 알림 없이 지나가고 보류하지 않는다 |
| PS-04 | 회차 정산서는 공연 이름·회차 시작 시각·회차 ID를, 상품 정산서는 주 시작·끝을 싣는다. 금액·결제사·계좌·정산서 ID는 싣지 않는다 |
| PS-05 | 꼴이 틀린 사건, 없는 회차, 회차의 판매자가 사건의 판매자와 다른 사건, 없는 판매자는 넣지 않고 기존 보류·오류 규칙을 따른다. 같은 판매자·같은 회차·같은 정산서의 바른 사건을 막지 않는다. 일시 장애(DB 끊김)는 잃지 않고 다시 처리한다 |
| PS-06 | `occurredAt`이 90일보다 오래된 사건은 알림을 만들지 않고 지나간다. 꼴이 맞으면 나이를 먼저 본다(회차가 없어도 보류하지 않는다) |
| PS-07 | payment-svc는 이의 기각 때 `noticeReason: DISPUTE_DISMISSED`, 새 판(조정·다시 계산) 때 `REVISED`, 첫 통지 때 `FIRST`를 적는다. 다른 칸과 사건 키는 바뀌지 않는다 |
| PS-08 | 취소·연기 요청이 확정되고 일괄 환불이 시작되면 그 판매자의 알림 한 줄이 생긴다. 확정이 실패해 돌아간 요청은 알리지 않는다. 판정 전 반려(`REJECTED`)도 한 줄이다. 판정 뒤 반려(`JUDGED`로 돌아감)·판정·미리보기는 알리지 않는다 |
| PS-09 | core-svc가 멈췄거나 5xx·시간 초과면 판정은 그대로 성공하고(판정의 답은 알림의 답을 기다리지 않는다. 알림 입구가 답을 안 주고 있어도 확정·반려가 먼저 끝난다. 확정 안에서 core 회차 상태 반영을 3초까지 기다리는 것은 전부터 있던 동작이고 그대로 둔다), 1분 [가정]마다 다시 보내 결국 한 줄이 생긴다. 받은 뒤 답을 잃어 다시 보내도 한 줄이다. 401(토큰 어긋남)도 1분마다 다시 보낸다. 나머지 4xx(계약 결함)는 10분 [가정] 뒤로 미루고 새 요청의 자리를 막지 않는다. 파드 둘이 함께 돌아도 두 줄이 되지 않는다 |
| PS-10 | `promoterId`가 없는 옛 요청은 보내지 않고 고리를 막지 않는다. 마이그레이션 때 이미 끝난(확정이면 환불 시작까지 적힌 것·반려) 요청은 보내지 않는다. 확정 중이던(환불 시작의 답을 기다리던) 요청은 끝난 뒤 보낸다. 마이그레이션 뒤 옛 파드가 끝낸 요청은 새 파드가 이어 보낸다(보낼 대상을 판정 코드의 표시가 아니라 요청의 상태에서 고른다) |
| PS-11 | core-svc 내부 입구는 내부 토큰이 없거나 틀리면 401, 꼴이 틀리거나 회차의 판매자가 다르면 422이고 받은 값을 오류 글에 싣지 않는다. 게이트웨이로는 닿지 않는다. 같은 요청·같은 결과를 다시 보내면 새 줄이 없다는 답이다 |
| PS-12 | 반려 알림은 사유(200자에서 자름)를, 연기 확정은 새 시작 시각을 싣는다. 내부 판정 사유·판정자·귀책·금액은 싣지 않는다 |
| PS-13 | 화면은 §2.1의 글과 가는 곳으로 보인다. 날짜는 "12월 24일(목)", 회차는 KST다. 사유는 글자로만 그린다 |
| PS-14 | 알림함 아래 안내는 "긴급 공지는 아직 여기에 모이지 않습니다"로 바뀐다. `?state=` 시안은 그대로다 |
| PS-15 | 지표 `partner_inbox_created_total{kind}`가 새 종류를 새 줄만 센다. ops-svc는 보내지 못한 횟수를 세고, 10분 넘게 못 보낸 요청은 5xx든 4xx든 오류 로그를 남긴다 |
| PS-16 | 옛 코드와 새 코드가 함께 돌아도 된다: 옛 화면은 새 종류를 "새 알림이 있습니다"로 보인다. 마이그레이션은 더하기만 하고(종류 검사 넓히기 포함) 옛 core-svc·ops-svc를 막지 않는다 |
| PS-17 | 회차 취소 화면은 `?round={회차 ID}`로 그 회차를 고른 채 열린다. 없거나 이 공연의 회차가 아니면 지금처럼 고른다. 취소 알림은 `?round=`를 붙여 연다 |
| PS-18 | 회차 취소 화면의 회차 고르기는 취소된 회차(계약 값 `CANCELLED`)에 "· 취소됨"을 붙인다. 지금은 `CANCELED`와 견주어 붙지 않는다 |

### 2.1 종류

| `kind` | 논리 열쇠 | `vars` | `targetId` | 글 | 가는 곳 |
| --- | --- | --- | --- | --- | --- |
| `SETTLEMENT_NOTIFIED` | `settlement:` + 사건 키 | `statementKind`, `reason`, 회차면 `productionTitle`·`eventId`·`startsAt`, 상품이면 `periodStart`·`periodEnd` | 회차면 공연 ID, 상품이면 없음 | 첫 통지 "정산서가 나왔습니다", 정정 "정산서가 정정되었습니다", 기각 "정산 이의가 받아들여지지 않았습니다" | 정산·명단(`?round=`), 상품이면 상품 정산 |
| `PAYOUT_COMPLETED` | `settlement:` + 사건 키 | 위와 같고 `reason` 없음 | 위와 같음 | 정산금이 지급되었습니다 | 위와 같음 |
| `EVENT_CANCELLATION_DECIDED` | `event-cancellation:` + 요청 ID + 결과 | `requestKind`(`CANCEL`·`POSTPONE`), `result`(`CONFIRMED`·`REJECTED`), `productionTitle`, `eventId`, `startsAt`, 반려면 `reason`, 연기 확정이면 `newStartsAt`(화면은 새 시작만 보인다. 확정 때 회차 시각이 이미 옮겨져 옛 시각이 남지 않는다) | 공연 ID | "회차 취소가 확정되었습니다", "회차 연기가 확정되었습니다", "회차 취소 요청이 반려되었습니다", "회차 연기 요청이 반려되었습니다" | 회차 취소 화면(`?round=`) |

## 3. 손댈 자리

| # | 일 | 자리 |
| --- | --- | --- |
| I-01 | 계약(시험 커밋): openapi의 `vars` 칸 설명과 새 칸, asyncapi `noticeReason`, 생성물 | `docs/api/`, `packages/contracts`·`packages/api-client` |
| I-02 | core 마이그레이션: 종류 검사 넓히기 | `services/core-svc/migrations/` |
| I-03 | 정산 사건 처리기와 라우터, 권한 원천 | `services/core-svc/src/consumers/`, `modules/notify`, `deploy/data/peaket-data.yaml`과 생성물, `infra/modules/msk-iam/iam-plan.json` |
| I-04 | 취소 판정 내부 입구 | `modules/notify/inbound/` |
| I-05 | payment-svc의 `noticeReason` | `settlement/domain/settlement.ts`, `application/settlements.ts` |
| I-06 | ops 마이그레이션(표시 칸·부분 색인), 보내기와 고리 | `services/ops-svc/` |
| I-07 | 화면의 글과 가는 곳 | `apps/partner/src/entities/notification/notice-view.ts`, ds 알림함 안내, 회차 취소 화면의 `?round=` |
| I-08 | 정본 글 | data.md, notify.md §4.17, settlement.md §11, transfer-refund.md §5, streaming.md §2.6, guidelines.md §8.1, d5 §3.2·§9.1, authz-matrix.md, asvs/notify.md |
| I-09 | 로컬 개발 서버에 payment-svc 릴레이를 더한다. 없으면 정산 사건이 Outbox 표에 머물러 로컬에서 정산 알림을 볼 수 없다 | `tools/local/dev-stack.mjs` |
| I-10 | payment-svc만 바뀐 변경에서도 두 서비스의 꼴을 대조하는 core-svc 시험이 돌게 한다(시험 커밋) | `services/core-svc/turbo.json`(새로), `.github/workflows/ci-node.yml` |

### 3.1 운영 확인

| 무엇 | 지표·로그 | 확인 |
| --- | --- | --- |
| 정산 알림 | `partner_inbox_created_total{kind="SETTLEMENT_NOTIFIED"}`, 소비자 지연·보류 수 | 정산서를 통지한 날 0이면 이상 |
| 취소 알림 | 보내지 못한 횟수, 보내지 못한 채 10분 [가정] 넘은 요청의 오류 로그 | 확정 뒤 콘솔의 알림함을 연다 |
| 배포 차례 | core 마이그레이션 → core-svc → ops-svc | 어긋나면 옛 core-svc가 404를 돌려줘 취소 알림이 최대 10여 분 늦는다. 잃지는 않는다 |

### 3.2 보안 항목(정본은 docs/security/asvs/notify.md)

| 항목 | 이 기능에서 |
| --- | --- |
| v5.0.0-8.2.2 | 회차의 판매자를 core-svc가 제 표로 확인한다(PS-05·PS-11). 읽기 경계는 ADR-0509 그대로다 |
| v5.0.0-13.2.1 | 내부 입구는 서비스 사이 토큰과 메시 정책으로 ops-svc만 부른다 |
| v5.0.0-1.2.1 | 운영자가 쓴 반려 사유는 글자로만 그린다 |
| v5.0.0-14.2.6 | 금액·계좌·귀책·판정자를 싣지 않는다 |

## 4. 하지 않는 것

- KYC 필요, 지급 실패·보류 알림(ADR-0517 결과).
- 긴급 공지와 팝업은 다음 묶음이다.
- 이메일은 새로 보내지 않는다.
- 이미 연 화면에서 같은 `?round=` 알림을 다시 누를 때 회차가 돌아가지 않는 한계는 그대로 둔다(R-1136).

## 5. 시험

| 기준 | 자리 | 종류 |
| --- | --- | --- |
| PS-01~06·11·12·15 | core-svc `test/`, `test-int/`(실제 PostgreSQL·실제 역할. 정산 사건은 payment-svc가 실제로 만드는 값과 같은 꼴) | 단위·통합 |
| PS-07 | payment-svc `test/`와 정산 Outbox 통합 | 단위·통합 |
| PS-08~10·15 | ops-svc `test/`(메모리), `test-int/`(동시 고리·마이그레이션) | 단위·통합 |
| PS-13·14·16 | `apps/partner` 그리기 시험 | 그리기 |
| 끝에서 끝 | 도는 로컬 서버에서 관제가 취소 요청을 반려 → 파트너 알림함. 감독이 구현 뒤 한다 | 화면 확인 |

## 6. 실패 확인

### 6.1 결과

구현이 없는 이 트리에서 돌렸다. '참고 구현'은 저장소 밖 새 폴더에 만든 사본에 버리는 구현을 넣은 것이고 커밋하지 않았다. 맞는 구현이면 통과할 수 있는지만 본다.

| 시험(그 작업 공간 폴더에서) | 개수 | 구현 전 | 실패한 까닭 | 참고 구현 |
| --- | --- | --- | --- | --- |
| core-svc `test/partner-inbox-settle.http.test.ts`(메모리) | 20(공용 사례 19 + 개수 확인 1) | 19 실패, 1 통과 | 정산 사건 처리기가 없고 내부 입구가 404다 | 20 통과 |
| core-svc `test/partner-inbox-settle-source.test.ts`(payment-svc가 만든 사건을 그대로 넣음) | 8 | 8 실패 | 처리기가 없고, 사건에 `noticeReason`이 없다 | 8 통과 |
| core-svc `test/core-consumers.test.ts`·`test/notify-kafka-wiring.test.ts` | 16 | 4 실패, 12 통과 | 소비자가 `trade.settlements`를 읽지 않는다 | 모두 통과 |
| core-svc `test-int/partner-inbox-settle.int.test.ts`(PostgreSQL·Kafka) | 29(공용 사례 19 + DB 8 + 시작 파일 2) | 29 실패 | 위와 같고, 종류 검사가 새 종류를 거절한다(23514) | 29 통과 |
| payment-svc `test/settlement-notice-reason.test.ts` | 8 | 7 실패, 1 통과 | `noticeReason`이 없다 | 8 통과 |
| payment-svc `test/settlement-notify-dispute.test.ts`(고친 시험) | 26 | 1 실패(J-T35 ①), 25 통과 | 위와 같다 | 26 통과 |
| payment-svc `test-int/settlement-flow.int.test.ts`(고친 시험) | 15 | 2 실패(J-T35 ①, J-T36 ⑤), 13 통과 | 위와 같다 | 15 통과 |
| ops-svc `test/event-cancellation-notice.test.ts` | 25 | 25 실패 | 다시 보내는 고리와 지표가 없다 | 25 통과 |
| ops-svc `test/event-cancellation-core-apply-main.test.ts` | 5 | 3 실패(PS-09 ⑰ 셋), 2 통과 | 1분 타이머가 새 고리를 부르지 않는다 | 5 통과 |
| ops-svc `test-int/event-cancellation-notice.int.test.ts` | 7 | 7 실패 | 다시 보내는 고리가 없다 | 7 통과 |
| ops-svc `test-int/event-cancellation-notice-flow.int.test.ts`(진짜 core-svc까지) | 4 | 4 실패 | 위와 같다 | 4 통과 |
| apps/partner `src/widgets/partner-shell/inbox.test.mjs` | 51 | 16 실패, 35 통과 | 새 종류가 "새 알림이 있습니다"로 보이고 안내가 옛 글이다 | 51 통과 |
| apps/partner `src/_pages/cancellation-request/ui/round-param.test.mjs` | 10 | 5 실패(PS-17 ①⑦⑧⑨, PS-18 ①), 5 통과 | 화면이 `?round=`를 읽지 않고 취소된 회차를 `CANCELED`와 견준다 | 10 통과 |
| `deploy/workloads/test/inf020-kafka.test.mjs` | 4 | 1 실패(PS-01 ⑦), 3 통과 | 읽기 권한에 토픽이 없다 | 돌리지 않음 |

- PS-17 ②~⑥은 지금도 통과한다. `?round=`가 없거나 틀릴 때의 지금 동작을 붙드는 시험이다.
- PS-07 ⑧은 지금도 통과한다. 통지가 아닌 사건에 까닭을 싣지 않게 붙드는 시험이다.
- PS-14의 '`?state=` 시안은 그대로다'는 앞 묶음의 `preview-shell.test.mjs`(12개)가 본다. PS-16의 '옛 화면은 새 종류를 "새 알림이 있습니다"로 보인다'는 PI-14 ⑩이 보고, 위 표의 구현 전 결과가 실제로 그랬다.
- PS-11의 '게이트웨이로는 닿지 않는다'는 이미 있는 `deploy/gateways/test/gateways.test.mjs`가 `/internal/` 경로를 모두 막는지 본다. 더하지 않았다.
- 계약 생성물 대조(`gen:check` 둘), contracts 69개, api-client 159개, `tools/ci/avro-schema.test.mjs` 10개, analytics-ingest 19개, 세 서비스의 타입 검사는 통과했다.

- 참고 구현을 넣은 사본에서 세 서비스의 단위 시험 전체와 기존 통합 시험 셋(ops-svc `event-cancellations`·`event-cancellation-rls` 37개, core-svc `partner-inbox` 49개)도 돌렸다. 남은 실패는 사본에 넣지 않은 파일(`docs/`, `.github/`, `apps/console-host` 등)이 없다는 것과 바쁜 PC의 시간 초과다. 시간 초과가 난 파일은 따로 돌려 139개가 모두 통과했다.

틀린 구현을 참고 구현에 하나씩 넣어 보았다. 모두 잡혔다.

| 넣은 구현 | 실패한 시험 |
| --- | --- |
| 업무 키가 판매자(틀린 사건 하나가 그 판매자의 뒤 사건을 모두 보류시킨다) | PS-05 ①② |
| 모르는 종류를 거절 / `revision`만 봄 / 판매자 대조 없음 / 90일 규칙 없음 | PS-03 ② / PS-02 ①~④ / PS-05 ② / PS-06 ① |
| 만든 시각이 받은 때 / 열쇠가 정산서 ID / DB 끊김을 넘김 / 겹친 것도 셈 | PS-01 ① 등 / PS-01 ② / PS-05 ④ / PS-15 ① |
| 값에 금액을 실음 | PS-04 ④(통합). 메모리 사례는 못 잡는다. 응답 계약이 모르는 칸을 지우기 때문이다 |
| 내부 입구: 판매자 대조 없음 / 모르는 칸을 받음 / 사유를 UTF-16으로 자름 | PS-11 ③ / PS-11 ② / PS-12 ③ |
| 조정이 `FIRST` / 이의 결과 입력 길에 까닭 없음 | PS-07 ⑥ / ④ |
| 판매자 없는 요청도 보냄 / 판정만 한 요청도 보냄 / 환불 시작 전에 보냄 / 멈춘 요청을 뺌 | PS-10 ① / PS-08 ⑥ / PS-08 ⑫ / PS-09 ⑩ |
| 401도 10분 뒤로 / 401 말고도 1분마다(422만 미룸) | PS-09 ⑱ / ⑱ |
| 옛 파드가 끝낸 요청을 고르지 않음(새 판정 코드가 적은 표시만 봄) | PS-10 ② |
| 4xx도 1분마다 / 4xx면 그만 보냄 / 답을 보지 않음 / 다시 보내지 않음 | PS-09 ⑨ / ⑨ / ④⑤ 등 / ③~⑩ |
| 알림이 실패하면 판정도 실패 / 새 시각을 빼고 보냄 / 실패를 세지 않음 | PS-08 ④ 등 / PS-08 ② / PS-15 ④ |
| 파드 둘이 같은 요청을 잡음 / 옛 판정에 보냈다는 표시 없음 / 보내며 판(version)을 올림 | PS-09 ⑫ / PS-10 ② / PS-09 ⑭ |
| 화면: 회차 없이 정산으로 / 날짜를 값 그대로 / 기각을 첫 통지로 / 상품을 회차 정산으로 / 연기에 새 시각 없음 | PS-13 ①②③⑤ / ④⑥ / ③ / ④⑥ / ⑧ |
| 알림함: 연기 확정에 옛 시각을 함께 보임 / 취소 알림에 `?round=` 없음 | PS-13 ⑫⑬ / ⑦~⑩ |
| 회차 취소 화면: 틀린 `?round=`를 그대로 고름 / 열린 채 주소만 바뀌면 옛 회차에 머묾 | PS-17 ③④ / ⑨ |

시험 리뷰의 지적을 고친 뒤 넣은 구현이다. RV 번호의 구현은 고치기 전에 통과하던 것이고, 끝의 두 줄은 새로 넣어 본 것이다.

| 지적 | 넣은 구현 | 실패한 시험 |
| --- | --- | --- |
| RV-01 | 취소된 회차를 `CANCELED`와 견줌(지금 코드) | PS-18 ① |
| RV-02 | 업무 키가 `eventId`(없으면 판매자) | PS-05 ② |
| RV-02 | 업무 키가 `statementId` | PS-05 ② |
| RV-03 | 판정이 알림의 답을 기다림 / 3초까지만 기다림 | PS-09 ⑲ |
| RV-04 | 마이그레이션이 `refund_job_state`를 보지 않고 '보냄'으로 적음 | PS-10 ② |
| RV-07 | 4xx에는 늦음 로그가 없음 | PS-15 ⑤(422) |
| RV-08 | 회차를 먼저 찾고 나이를 나중에 봄 | PS-06 ② |
| RV-09 | 알림 고리를 core 반영 고리 뒤에 이음 | PS-09 ⑰ |
| RV-03 | 바탕 보내기의 거절을 받지 않음 | PS-09 ㉑ |
| RV-03 | 보내기 전에 '보냄'으로 적음 | PS-09 ⑫⑬⑭⑳ |
| RV-13 | 바탕 보내기가 잡은 요청을 하루 동안 다른 파드가 못 잡음 | PS-09 ⑫⑬⑭⑳ |

RV-13을 고친 뒤 맞는 구현 둘로 `event-cancellation-notice.int`를 다섯 번씩 돌렸고 모두 통과했다. 하나는 참고 구현이고, 다른 하나는 바탕 보내기를 요청의 남은 시간에서 떼어 내고 보내기 전에 그 요청을 한 번 읽는 구현이다.

### 6.2 시험이 정한 공개 인터페이스

- **core-svc 내부 입구**: `POST /internal/v1/notify/event-cancellation-decisions`, 머리 `x-peaket-internal-token`.
  - 본문은 `{ requestId, eventId, promoterId, kind, result, reason?, newStartsAt? }`뿐이다. `reason`은 `REJECTED`일 때만, `newStartsAt`(ISO 8601)은 `POSTPONE`의 `CONFIRMED`일 때만 있다. 다른 칸이 있으면 422다.
  - 답은 202 `{ created, duplicate }`다. 401은 `unauthenticated`, 422는 `invalid-notify-event`로 지급 연기 입구와 같다. 없는 회차·없는 판매자도 422다. DB 장애는 5xx다.
  - 사유를 200자로 자르는 것은 core-svc 몫이고, 긴 사유(5,000자)도 받는다. 알림의 만든 시각은 받은 때다. 본문에 판정 시각이 없다.
- **core-svc 처리기**: `modules/notify/index.ts`가 `SettlementNoticeHandler`(`KeyedHandler`)를 내보내고 앱에서 꺼낼 수 있다(`app.get`). `CoreEventsHandler`는 `settlements` 칸으로 받는다. 토픽은 `CORE_TOPICS`의 `trade.seats` 바로 뒤에 둔다.
- **업무 키**: 판매자 ID면 안 된다. 보류는 업무 키 단위라 틀린 사건 하나가 그 판매자의 뒤 사건을 모두 막는다.
- **ops-svc**: `EventCancellations.retryDecisionNotices()`가 고리 한 바퀴다. 보내는 부품은 `eventCancellationDepsFromEnv`가 돌려주는 묶음에 넣는다(칸 이름은 정하지 않았다). 고리는 1분 타이머로 돌고, 있던 타이머에 얹어도 된다. 표시 칸의 이름도 정하지 않았다.
  - 보내는 동안 DB 연결이나 트랜잭션을 붙들지 않는다. 붙들면 core-svc가 느릴 때 다른 요청의 DB 연결까지 마르고, 시험의 `idle`도 끝나지 않는다.
- **ops-svc 지표**: `ops_event_cancellation_notice_failures_total`(처음부터 0이 보인다). `PromEventCancellationSignals.noticeFailures`를 `AppModule`의 `eventCancellations.noticeFailures`로 넘긴다.
- **ops-svc 로그**: 10분이 넘도록 보내지 못하면 오류 로그 `event-cancellation-notice-overdue`에 `requestId`를 싣는다. 요청마다 한 번인지는 정하지 않았다.
- **사건**: `noticeReason`은 `STATEMENT_NOTIFIED`에만 있다.
- **화면**: 정산은 `/events/{공연}/settlement?round={회차}`, 상품 정산은 `/products?tab=settle`(지금 있는 주소)이다. 회차 취소는 `/events/{공연}/cancellation?round={회차}`이다(PS-17). 회차 시각은 `2/25(목) 01:00`이나 `2월 25일(목)` 꼴이다.

### 6.3 고친 기존 시험

| 시험 | 고친 것 | 까닭 |
| --- | --- | --- |
| `inbox.test.mjs` PI-13 ①②③ | 알림함 아래 안내를 "긴급 공지는 …"으로 바꾸고 옛 글이 없는지도 본다 | PS-14 |
| `core-consumers.test.ts`(COV2-06 셋), `notify-kafka-wiring.test.ts` N-T19 ⑩ | 토픽 목록에 `trade.settlements`를 더했다 | ADR-0517 결정 1 |
| `settlement-notify-dispute.test.ts` J-T35 ①, `settlement-flow.int.test.ts` J-T35 ①·J-T36 | 사건에 `noticeReason`을 더했다 | ADR-0517 결정 2. 사건을 통째로 견주는 시험이다 |
| `event-cancellation-core-apply-main.test.ts` R-T41 ③ | 60초 타이머가 '하나 더'에서 '하나 이상 더'가 됐다. 가짜 앱이 두 고리의 부름을 적는다 | 새 고리를 따로 걸어도 된다 |

### 6.4 계획·코드와 어긋나거나 정하지 못한 점

- **판정은 알림의 답을 기다리지 않는다(RV-03)**: 바탕에서 보내든 고리에만 맡기든 구현이 고른다. 시험의 무대는 판정 뒤에 보내는 중인 HTTP와 도는 DB 문장이 없어질 때까지 기다린 다음 센다(`idle`). core 회차 상태 반영(`cancellation-status`)은 지금도 확정 안에서 3초까지 기다린다. core-svc가 통째로 답하지 않으면 확정은 그만큼 늦다. 이 묶음은 그것을 바꾸지 않고 시험도 알림 입구만 붙든다.
- **CI(RV-06, I-10)**: `services/core-svc/turbo.json`이 `test`·`typecheck`의 입력에 payment-svc의 `src`·`test`를 더한다. `--affected` 갈래는 core-svc 단위 시험을 늘 부른다(입력이 같으면 캐시다). core-svc가 상대 경로로 읽는 다른 원본(identity-svc·ticket-svc·seatmap)은 넓히지 않았다. `turbo run --dry=json`으로 입력에 두 파일이 드는 것과 원래 입력(`docs/api` 등)이 남는 것을 보았다. 그 줄이 빠지면 `tools/ci/ci-split.test.mjs`가 실패한다. CI에서 돌려 보지는 않았다.
- **연기 확정의 `startsAt`(정함, §2.1)**: 확정은 core-svc 회차의 시각을 먼저 새 시각으로 옮기고(`cancellation-status`) 옛 시각은 남지 않는다. 그래서 화면은 새 시작만 보인다. 그 반영이 실패해 늦으면 알림의 `startsAt`에 옛 시각이 실릴 수 있다. 그때도 옛 시각은 보이지 않아야 한다(PS-13 ⑫⑬).
- **회차 취소 화면의 `?round=`(정함, PS-17)**: 화면이 열린 채 다른 회차의 알림을 누르면 주소의 `?round=`만 바뀐다. 이때도 그 회차로 바뀌어야 한다(PS-17 ⑨, 정산 화면과 같다). 같은 `?round=`를 다시 누르는 것은 §4의 한계 그대로다.
- **취소된 회차의 표시(정함, PS-18)**: 회차 취소 화면이 회차 상태를 `CANCELED`와 견주어 고르기에 '· 취소됨'이 붙지 않았다. 계약 값은 `CANCELLED`다. PS-18 ①이 본다.
- **같은 글의 알림이 여럿일 수 있다**: 정산서는 결제사·상점마다 하나라 한 회차에 "정산서가 나왔습니다"가 셋까지 생긴다. 결제사를 싣지 않기로 해 구별되지 않는다(PS-04). 시험은 사건마다 한 줄로 본다(PS-01).
- **로컬 개발 서버(I-09)**: `tools/local/dev-stack.mjs`는 `purchase-relay`만 띄우고 payment-svc의 릴레이(`dist/relay.js`)를 띄우지 않아 정산 사건이 Outbox 표에 머문다. 이 스크립트에는 시험 파일이 없다. 읽어 들이면 바로 도는 스크립트라 따로 시험할 함수도 없어, I-09는 시험 없이 둔다. 감독이 도는 로컬 서버로 확인한다.
- **권한 원천(I-03)**: `deploy/data/peaket-data.yaml`과 생성물 말고 `infra/modules/msk-iam/iam-plan.json`에도 토픽을 더해야 한다(PS-01 ⑦). 이 묶음 전부터 core-svc의 읽기 권한에는 `identity.accounts-merged`·`trade.seats`·`identity.login-methods-changed`와 그룹 `peaket.core-svc-notify.<env>`도 없다. 이 시험은 그것을 보지 않는다.
- **Avro**: `SettlementEvent.avsc`에도 칸을 더했다(README §1 '바꿈'). 토픽의 실제 값은 아직 JSON이라 처리기는 JSON을 읽는다. `streaming.md`나 `settlement.md`에 Avro로 옮길 때 처리기도 바꾼다고 적기를 권한다.
- **계약의 열거와 모르는 값**: 생성된 Zod `SettlementEvent`는 모르는 `type`·`noticeReason`을 거절한다. 그대로 쓰면 PS-02·PS-03과 어긋난다.
- **옛 파드가 끝낸 요청(정함, PS-10)**: 옛 코드의 고치기 문장을 그대로 돌려 본다. 환불 시작의 답이 아직 없는 확정(`refund_job_state` 빔)은 끝난 것이 아니라 보내지 않는다(PS-10 ②).
- **401의 다시 보내기 간격(정함, PS-09)**: 1분이다. 400·403·404·409·422는 10분이다(PS-09 ⑱).
- **CLAUDE.md**: core-svc 단위 시험이 payment-svc `test/support/settlement-notices.ts`(와 그 원본)를 새로 읽고, ops-svc 통합 시험이 core-svc를 또 읽는다. '의존 선언 밖 상대 경로' 문단에 앞의 것을 더했다(기록 커밋, R-1138). 뒤의 것은 이미 적혀 있다.
- `partner-inbox-settle.int.test.ts`는 Kafka 컨테이너와 `dist/main.js`를 띄운다. PS-09 ⑥(답이 없음)은 어댑터의 시간 한도를 실제 시계로 기다린다(3초씩 두 번 이상).

## 7. 구현 결과

I-02~I-09를 모두 넣었다. 시험·계약·`turbo.json`·`ci-node.yml`은 고치지 않았다.

### 7.1 구현이 고른 것

- **취소 판정은 1분 고리만으로 보낸다.** 판정 코드는 알림을 부르지 않는다. 대신 알림이 판정 뒤 최대 1분 [가정] 늦다. 한 바퀴의 20건은 함께 보낸다. 차례로 보내면 core-svc가 답하지 않을 때 잡아 둔 1분을 넘겨 다른 파드가 또 잡는다.
- **늦음 로그는 실패할 때마다 남는다.** 판정 뒤 10분이 지난 요청은 5xx면 1분, 4xx면 10분 간격으로 `event-cancellation-notice-overdue`가 나온다. 한 번만 남기려면 표시 칸이 하나 더 든다.
- **core 마이그레이션은 둘이다.** 0089가 종류 검사를 `NOT VALID`로 넓히고 0090이 따로 검증한다. 한 트랜잭션에서 하면 훑는 동안 알림 넣기가 막힌다. ops도 둘이다. 0071이 칸을 더하면서 같은 트랜잭션에서 이미 끝난 요청을 '보냄'으로 적고, 0072가 부분 인덱스를 동시 생성한다.
- **알림의 회차 앞에 '회차'를 붙였다.** 뒤에 오는 알림 시각과 헷갈리지 않게 "회차 2/25(목) 01:00 KST"로 보인다. §2.1의 제목은 그대로다.
- **payment-svc `relay.ts`도 고쳤다(I-09).** 이 릴레이는 쿠버네티스 Lease만 써서 호스트에서 뜨지 못한다. purchase-svc 릴레이처럼 local·ci의 파드 밖에서는 프로세스 안 Lease를 쓴다. 운영 동작은 같다.
- **`CancellationRequestPage.tsx`의 갈래가 둘이다.** 앞 묶음의 `wiring.test.mjs`가 `?round=` 없는 줄을 글자 그대로 보므로, 그 줄을 두고 `?round=`가 있을 때의 줄을 앞에 더했다.

### 7.2 시험

| 시험 | 결과 |
| --- | --- |
| core-svc 단위 전체 | 1,936 통과, 마이그레이션 시험 24 통과 |
| ops-svc 단위 전체 | 2,456 가운데 12 실패·209 건너뜀(파일 21개). 까닭은 바쁜 PC의 시간 초과와 그 여파다. 그 21개 파일만 다시 돌려 331 모두 통과 |
| payment-svc 단위 전체 | 3,994 가운데 10 실패·19 건너뜀(파일 10개). 까닭은 위와 같다. 그 10개 파일만 다시 돌려 182 모두 통과 |
| apps/partner 전체, ds 전체 | 726 통과, 88 통과 |
| core-svc 통합 | `partner-inbox-settle` 29, `partner-inbox` 49, `notify-partner` 13, `notify-role` 8, `review-withdrawn-consumer` 2, `webhook-lease` 1 통과 |
| ops-svc 통합 | `event-cancellation-notice`와 `-flow` 11, `event-cancellations` 27, `event-cancellation-rls` 10, `event-refund-grpc` 11, `payout-notice-flow` 2, `migrate-hooks` 7 통과 |
| payment-svc 통합 | `settlement-flow` 15, `settlement-recalculation` 11, `settlement-toss-payout` 10, `payment-relay` 4 통과 |
| 타입 검사(세 서비스·partner·ds), `pnpm lint`, 계약 `gen:check` 둘 | 통과 |
| `deploy/gateways`, 관련 `tools/ci` | 138 통과, 133 통과 |
| `deploy/workloads` | 77 통과, 1 실패. `notify-sender.test.mjs`의 GAT-250 F-06-6 ⑳은 메시 원천에서 부르는 쪽이 하나이길 바라는데 이미 셋이다. 이 묶음이 고친 줄을 되돌려도 실패한다 |
| `check_all.py` | 오류 13건. 모두 전부터 있던 `staff` 계열이다 |

### 7.3 돌리지 못한 것

- `tools/local/dev-stack.mjs`는 문법 검사만 했다. 도는 개발 서버로 보는 끝에서 끝 확인은 감독 몫이다(§5).
- 판정 알림을 고르는 질의의 실행 계획은 재지 않았다. docs/data.md §5.1에 기대 계획을 [추정]으로 적었다.

### 7.4 로컬에 넣는 차례

1. core 마이그레이션 0089·0090, ops 마이그레이션 0071·0072
2. core-svc → ops-svc → payment-svc 빌드와 다시 시작. 릴레이가 `dist/relay.js`를 읽으므로 payment-svc 빌드가 먼저 있어야 한다
3. 개발 서버를 새 `dev-stack.mjs`로 다시 띄운다. 처음 켜면 payment-svc Outbox에 쌓여 있던 `trade.payments`·`trade.settlements` 사건이 한꺼번에 나간다

## 8. 화면 확인

감독이 2026-12-22 23:10~23:30(KST)에 도는 로컬 개발 서버와 로컬 DB에서 보았다. core 마이그레이션 0089·0090과 ops 0071·0072를 적용했고 core-svc·ops-svc·payment-svc를 다시 띄웠다.

| 본 것 | 결과 |
| --- | --- |
| 회차 연기 요청의 반려 | 파트너 관리자가 '소극장 뮤지컬' 셋째 회차에 연기를 요청했다(202). 관제 operator의 판정 전 반려는 403 `rejection-not-allowed`였다(정본대로). 그때 총괄(commander) 계정의 로그인이 503이라, 그 요청 한 건을 로컬 DB에서 `REJECTED`로 바꿨다. 26초 뒤 알림이 왔다 |
| 총괄의 실제 반려(23:46 KST에 더 봄) | 총괄이 API로 연기 요청을 반려했다(200). 60초 만에 파트너 알림함에 도착했고, 누르면 그 회차가 골라졌다 |
| 반려 알림의 모습 | 파트너 관리자와 실무자의 배지가 따로 늘었다. 사유에 넣은 HTML 꼴 글자는 글자로만 보였다. 누르면 그 회차가 골라진 채 회차 취소 화면이 열렸다 |
| 정산 알림의 길 | payment-svc의 새 릴레이(Outbox 표의 사건을 Kafka로 옮기는 프로그램)를 `dev-stack.mjs`와 같은 환경 값으로 따로 띄웠다. 시험용 `STATEMENT_NOTIFIED` 한 건이 Outbox → Kafka → core-svc → 알림함으로 갔다. 누르면 `?round=`가 붙은 정산·명단 화면이 열렸다 |
| 함께 나간 사건 | 밀려 있던 `trade.payments` 2건도 나갔다. 좌석 주문은 이미 확정된 것이었고 굿즈는 건너뛰었다 |

시험용 정산 알림은 지웠고 연기 반려 알림은 로컬 DB에 남겼다.

**바로잡음(2026-12-23, R-1139)**: 처음에는 총괄 계정이 로컬에서 로그인할 수 없다고 적었으나 틀렸다. 그 503은 한때의 오류였고 원인은 확정하지 못했다. 총괄 계정은 로그인이 된다.

보지 못한 것:

- 총괄이 관제 화면에서 눌러 반려하기(API로는 위처럼 확인)
- 확정 알림
- 정정·이의 기각·지급 완료 알림(시험으로만 봄)
- `dev-stack.mjs`가 릴레이를 스스로 띄우는 것(다음에 개발 서버를 다시 켤 때 본다)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | aaba4ad4-9f50-482c-a36c-4319902924c4 | claude-opus-5-6 | 2026-12-22T18:56+09:00 | 2026-12-22T19:06+09:00 |
| test | a8a97fd784799901d | claude-opus-5-6 | 2026-12-22T19:06+09:00 | 2026-12-22T22:10+09:00 |
| review | a42856e369f812ab0 | claude-opus-5-6 | 2026-12-22T20:30+09:00 | 2026-12-22T20:50+09:00 |
| review | a42856e369f812ab0 | claude-opus-5-6 | 2026-12-22T21:30+09:00 | 2026-12-22T21:59+09:00 |
| review | a42856e369f812ab0 | claude-opus-5-6 | 2026-12-22T22:11+09:00 | 2026-12-22T22:19+09:00 |
| impl | ad2389f911bab5c6b | claude-opus-5-6 | 2026-12-22T22:19+09:00 | 2026-12-22T23:04+09:00 |

## 리뷰

리뷰에 적힌 해시는 develop 위에 다시 쌓기 전의 것이다. 커밋은 제목으로 찾는다.

### 시험 리뷰

#### 시험 리뷰 첫 번째

**고정 안 함.**

막음 2건(RV-01·RV-02), 중간 4건, 낮음 6건이다. PS-01~PS-17에는 모두 시험이 있고, 돌려 본 새 시험은 기능이 없어서 실패한다. 아래에서 '통과함'은 시험 담당의 참고 구현을 새 폴더에 복사하고 틀린 구현을 하나씩 넣어 직접 돌린 결과다.

##### 지적

**RV-01 (막음) PS-18의 시험이 없다**
- 자리: `apps/partner/src/_pages/cancellation-request/ui/round-param.test.mjs:99`(PS-17 ⑦), 원본 `LiveCancellationRequest.tsx:198`
- 문제: 기준은 f32ddf9ca에서 더했지만 시험이 없다. PS-17 ⑦은 `CANCELLED` 회차를 쓰면서 고른 값만 본다.
- 통과하는 틀린 구현: `CANCELED`와 견주는 지금 코드 그대로.
- 고칠 방법: `CANCELLED` 회차의 선택지에만 "· 취소됨"이 붙고 `SCHEDULED` 회차에는 붙지 않는지 본다. §5·§6 표에도 넣는다.

**RV-02 (막음) 틀린 정산 사건 하나가 다른 판매자의 바른 사건을 막아도 통과한다**
- 자리: `services/core-svc/test/partner-inbox-settle-contract.ts` PS-05 ②
- 문제: 보류는 업무 키 단위다. 시험은 '내 판매자 + 남의 회차' 사건을 보류시킨 뒤 내 바른 사건만 넣고, 그 회차 주인의 바른 사건은 넣지 않는다.
- 통과하는 틀린 구현: 업무 키를 `eventId ?? promoterId`로 둔 처리기. 메모리·원천 시험 27개가 모두 통과함. 이 구현에서는 주인의 정산 알림이 보류된다. 업무 키가 `statementId`인 구현도 같은 정산서의 뒤 사건을 막는다. 사례마다 정산서 ID가 새것이라 이것도 통과할 것으로 보이나 돌리지 않았다.
- 고칠 방법: ②의 끝에 `theirs`의 바른 통지와 지급 완료를 넣어 두 줄이 생기고 보류가 늘지 않는지 본다. 틀린 사건과 같은 `statementId`, 다른 `eventKey`인 바른 사건도 넣는다.

**RV-03 (중간) 취소 확정·반려가 알림 때문에 오래 막혀도 통과한다**
- 자리: `services/ops-svc/test/event-cancellation-notice.test.ts` PS-09 ⑥
- 문제: '답이 없음'에서 결과만 보고 걸린 시간은 보지 않는다. 한도는 시험 전체 60초뿐이다. ADR-0517 결정 3은 "판정은 알림의 성공을 기다리지 않는다"이다.
- 통과하는 틀린 구현: 판정 요청 안에서 최대 12초를 기다리는 구현. 23개 모두 통과함. 참고 구현도 판정 안에서 최대 3초를 기다린다.
- 고칠 방법: 계획에 먼저 정한다. 추천은 '판정은 알림의 답을 기다리지 않는다'이다. 시험은 `core.gate`를 닫아 둔 채 확정·반려가 200으로 끝나는지 보면 벽시계 없이 볼 수 있다. 짧게 기다리는 것을 허락한다면 상한 값을 기준에 적고 그 값을 본다.

**RV-04 (중간) 마이그레이션 순간 확정 중이던 요청의 알림을 잃어도 통과한다**
- 자리: `services/ops-svc/test-int/event-cancellation-notice.int.test.ts` PS-10 ②
- 문제: 마이그레이션 때 `RUNNING`이고 `refund_job_state`가 빈 행(일괄 환불 시작의 답을 기다리는 중)이 없다. 시험에 있는 그런 행은 마이그레이션 뒤에 만든 것이다.
- 통과하는 틀린 구현: 마이그레이션이 `refund_job_state`를 보지 않고 확정 뒤 상태를 모두 '보냄'으로 적는 것. 5개 모두 통과함. 옛 파드가 곧 확정을 끝내도 알림이 영영 가지 않는다.
- 고칠 방법: 마이그레이션 전에 그 행을 넣고, 뒤에 옛 코드의 고치기 문장으로 `refund_job_state`를 채운 다음 한 번 보내는지 본다.

**RV-05 (중간) 계획·ADR: 소비자를 처음 켤 때 최대 7일 치 정산 알림이 한꺼번에 생긴다**
- 자리: ADR-0517 결정 6, PS-06, `docs/streaming.md` 97·121행, `packages/platform/src/stream-worker.ts:330`·`847`
- 문제: 커밋된 위치가 없는 토픽은 가장 이른 곳부터 읽고, Kafka 보관은 7일이다. 90일 규칙은 첫 켜기의 옛 사건을 하나도 거르지 못한다. 결정 6의 까닭("남은 옛 사건이 새 알림으로 뜨지 않게")과 어긋난다. 취소 판정은 옛것을 보내지 않는데 정산은 7일 치를 읽지 않은 알림으로 띄우는 차이도 있다. 사건 키 덕분에 두 줄이 되지는 않는다.
- 고칠 방법: 둘 중 하나를 ADR에 정한다. (가) 최대 7일 치가 뜨는 것을 받아들이고 결정 6의 까닭을 '오래된 사건을 다시 넣을 때의 막이'로 고친다. (나) 켜는 시각보다 앞선 사건은 넣지 않는다. (나)라면 경계 시험을 더한다. 추천은 (가)다. 정산서를 놓치는 것보다 낫다.

**RV-06 (중간) payment-svc만 바뀌면 두 서비스의 꼴을 대조하는 시험이 CI에서 돌지 않을 수 있다**
- 자리: `services/core-svc/test/partner-inbox-settle-source.test.ts`, 뿌리 `turbo.json`의 `test.inputs`, `.github/workflows/ci-node.yml` 60~77행
- 문제: 이 시험은 payment-svc 원본을 상대 경로로 읽는데, core-svc에는 그 원본을 입력으로 적은 `turbo.json`이 없다. `--affected` 실행은 payment-svc만 바뀐 변경에서 core-svc 시험을 고르지 않는다. 전체 실행도 캐시 결과를 다시 쓸 수 있다. 설정을 읽고 내린 판단이고 CI에서 재현하지는 않았다.
- 통과하는 틀린 구현: payment-svc가 칸 이름을 바꾼 변경.
- 고칠 방법: core-svc에 `turbo.json`을 두고 `test`와 `typecheck`의 입력에 `services/payment-svc/src/**`와 이 시험이 읽는 `services/payment-svc/test/**`를 넣는다. `--affected` 갈래에는 core-svc `test`를 늘 도는 줄을 더한다. CLAUDE.md의 상대 경로 문단도 고친다(계획 §6.4에 이미 적힘).

**RV-07 (낮음) 4xx로 막힌 판정은 10분이 넘어도 오류 로그가 없어도 통과한다**
- 자리: `event-cancellation-notice.test.ts` PS-15 ⑤
- 문제: 503만 본다. 4xx는 사람이 고쳐야 풀리므로 로그가 더 필요하다.
- 통과하는 틀린 구현: 4xx에는 `event-cancellation-notice-overdue`를 남기지 않는 것. 23개 모두 통과함.
- 고칠 방법: ⑤를 503과 422 두 경우로 돌린다. 422는 10분 간격이므로 로그를 기다리는 시간을 그에 맞춘다.

**RV-08 (낮음) 90일이 지난 사건이 회차까지 틀리면 보류돼도 통과한다**
- 자리: `partner-inbox-settle-contract.ts` PS-06 ①
- 문제: 오래된 사건은 바른 회차로만 본다. PS-05(보류)와 PS-06(지나감)이 겹칠 때의 차례가 계획에 없다.
- 통과하는 구현: 회차를 먼저 찾고 나이를 나중에 보는 것. 27개 모두 통과함. 옛 사건을 다시 넣으면 보류 표와 경보가 는다.
- 고칠 방법: '꼴이 맞으면 나이를 먼저 본다'를 PS-06에 적고, 없는 회차를 가리키는 91일 전 사건이 보류 없이 지나가는지 본다.

**RV-09 (낮음) 알림 고리가 core 반영 고리 뒤에 줄을 서도 통과한다**
- 자리: `services/ops-svc/test/event-cancellation-core-apply-main.test.ts` PS-09 ⑰
- 통과하는 구현: `retryCoreApply().then(() => retryDecisionNotices())`. 3개 모두 통과함. 앞 고리가 거부되면 알림 고리가 그 바퀴에 돌지 않는다. core가 답하지 않으면 앞 고리의 기다림만큼 늦어진다.
- 고칠 방법: 가짜 앱의 `retryCoreApply`가 거부하거나 끝나지 않을 때도 `notices`가 불리는지 본다.

**RV-10 (낮음) 새 ops-svc가 옛 core-svc를 만나는 배포 차례가 계획에 없다**
- 자리: 계획 PS-09·PS-16, §3.1
- 문제: 옛 core-svc에는 입구가 없어 404이고, PS-09대로면 10분 뒤로 밀린다. 잃지는 않지만 늦고 실패 지표가 오른다.
- 고칠 방법: 'core 마이그레이션 → core-svc → ops-svc' 차례와, 어긋나면 최대 10여 분 늦는다는 점을 §3.1에 적는다.

**RV-11 (낮음) 계약 문서의 소비자 설명이 결정과 다르다**
- 자리: `docs/api/asyncapi.yaml:209`, `docs/api/avro/README.md:89`
- 문제: asyncapi는 core-svc notify가 이 토픽을 파트너 웹훅에 쓴다고만 적고, Avro README의 소비자 칸에는 core-svc가 없다.
- 고칠 방법: 두 곳에 파트너 알림함(ADR-0517)을 더하고, 웹훅은 아직이라고 적는다.

**RV-12 (낮음) 같은 회차에서 "정산서가 나왔습니다"가 구별 없이 여러 줄 뜬다**
- 자리: 계획 §6.4, PS-04
- 문제: 결제사·상점마다 정산서가 하나라 같은 글이 셋까지 뜬다. 시험은 계획대로라 잘못이 없지만, 파트너에게는 중복 오류로 보인다.
- 고칠 방법: 받아들인다면 ADR-0517 '결과'에 한계로 적는다. 아니면 결제사 이름을 싣는 것을 다시 정한다.

##### 그 밖의 판단

- **계약**: 하위 호환이다. openapi는 선택 칸과 설명만, asyncapi는 선택 칸만 늘었다. Avro는 끝에 null 기본값 칸을 더했다. 계획 §2.1과 맞는다.
- **고친 기존 시험**: 약해진 것은 하나이고 받아들일 만하다. R-T41 ③의 타이머 개수가 '정확히 하나 더'에서 '하나 이상 더'가 됐지만, PS-09 ⑰이 두 고리가 한 번씩 불리는지 본다. 나머지는 같거나 더 엄격하다.
- **잘 막힌 구멍**: 다른 판매자의 알림함(PS-05 ②, PS-11 ③), 같은 사건 두 줄(PS-01 ②⑤, PS-09 ①⑮), 되돌림 뒤 보냄(PS-08 ⑦⑧⑨⑫), 파드 둘(PS-09 ⑫), 늘 거절되는 요청의 자리 막기(PS-09 ⑨).
- **지나친 못 박기**: 고정을 막을 만한 것은 없다. `SettlementNoticeHandler`, `retryDecisionNotices`, 지표·로그 이름은 시험이 정한 이름이고 §6.2에 적혀 있다.

##### 돌린 것

작업 트리(구현 없음)

| 시험 | 결과 |
| --- | --- |
| core-svc 단위 4파일(`http`, `source`, `core-consumers`, `notify-kafka-wiring`) | 30 실패. 까닭은 처리기 없음, 내부 입구 404, 토픽 없음, `noticeReason` 없음 |
| ops-svc 단위 2파일 | 24 실패, 2 통과. 고리·지표 없음 |
| payment-svc 단위 2파일 | 8 실패, 26 통과 |
| apps/partner 2파일 | 20 실패, 40 통과 |
| `inf020-kafka.test.mjs` | 1 실패, 3 통과 |
| ops-svc 통합 `event-cancellation-notice` | 5 실패. 고리 없음 |
| payment-svc 통합 `settlement-flow` | 2 실패, 13 통과 |
| contracts `gen:check`, `avro-schema.test.mjs` | 통과, 10 통과 |

개수는 계획 §6.1과 맞는다.

참고 구현 사본(`임시 폴더/tr-JdWB2U`)
- 틀린 구현을 넣기 전: ops-svc 단위 26개, core-svc 단위 27개 통과. ops-svc 통합은 틀린 구현을 넣은 채로만 돌렸다.
- 틀린 구현 여섯(RV-02·03·04·07·08·09)은 모두 시험을 통과했다.
- 연결(junction)이 든 폴더라 지우지 않았다.

돌리지 못한 것
- core-svc 통합 `partner-inbox-settle`(Kafka 포함)과 ops-svc 통합 `event-cancellation-notice-flow`는 코드로만 읽었다.
- api-client 생성물 대조, 타입 검사, 린트, 세 서비스의 시험 전체.
- 메시 정책이 ops-svc의 core-svc 부르기를 허락한다는 것은 `port-allow.yaml`의 설명 글로만 확인했다.

저장소 파일은 고치지 않았고 `git status`는 깨끗하다. 기준 커밋은 f32ddf9ca다.

시작 2026-12-22T20:30:52+09:00, 끝 2026-12-22T20:50:06+09:00

#### 시험 리뷰 두 번째(재리뷰)

**고정 안 함.**

앞의 지적 RV-01~RV-12는 모두 닫혔다. 고치면서 더한 PS-09 ⑳이 맞는 구현을 가끔 떨어뜨려서(RV-13, 중간) 고정하지 않는다. 나머지 새 지적은 낮음이다. RV-13만 고치면 고정할 수 있다.

##### 앞 지적의 상태

'잡힘'은 시험 담당의 새 참고 구현을 새 폴더에 복사하고, 전에 통과했던 틀린 구현을 넣어 직접 돌린 결과다.

| 지적 | 상태 | 확인 |
| --- | --- | --- |
| RV-01 | 닫힘 | PS-18 ①이 지금 코드(`CANCELED`)에서 실패하고 참고 구현에서 통과한다 |
| RV-02 | 닫힘 | 업무 키가 `eventId`인 구현을 PS-05 ②가 잡힘. 같은 `statementId`의 바른 사건도 이제 넣는다. 업무 키가 `statementId`인 구현은 직접 돌리지 않았다 |
| RV-03 | 닫힘 | 알림의 답을 3초·12초까지 기다리는 구현을 PS-09 ⑲가 둘 다 잡힘 |
| RV-04 | 닫힘 | `refund_job_state`를 보지 않는 마이그레이션을 PS-10 ②가 잡힘 |
| RV-05 | 닫힘 | ADR-0517 결정 6이 첫 켜기의 7일 치를 받아들인다고 적었다 |
| RV-06 | 닫힘 | 아래 'CI' 참고 |
| RV-07 | 닫힘 | 4xx에 늦음 로그가 없는 구현을 PS-15 ⑤(422)가 잡힘 |
| RV-08 | 닫힘 | 회차를 먼저 찾는 구현을 PS-06 ②가 잡힘 |
| RV-09 | 닫힘 | 알림 고리를 뒤에 이은 구현을 PS-09 ⑰의 '거절할 때'와 '끝나지 않을 때'가 잡힘 |
| RV-10 | 닫힘 | §3.1에 배포 차례가 있다 |
| RV-11 | 닫힘 | asyncapi와 Avro README의 소비자 설명을 고쳤다 |
| RV-12 | 닫힘 | ADR-0517 '결과'에 한계로 적었다 |

확정 안에서 core 회차 상태 반영을 3초까지 기다리는 것은 정한 대로 지적하지 않는다.

##### 새 지적

**RV-13 (중간) PS-09 ⑳이 맞는 구현을 가끔 떨어뜨리고, 반려 쪽은 '보내던 중'을 만들지 못한다**
- 자리: `services/ops-svc/test-int/event-cancellation-notice.int.test.ts:107`~`122`
- 문제: `rejectOnly`의 답이 오면 바로 `core.gate`를 풀어 준다. 그때 바탕에서 보내는 반려 알림은 아직 DB에서 자리를 잡는 중이다. 풀기 직전을 재 보니 다섯 번 모두 core에 닿은 것은 확정 하나뿐이었다(`drops` 1개).
- 겹침이 생기는 까닭: 죽는 파드의 반려 알림은 시계가 1분 넘어간 뒤에 열린 문으로 나간다. 같은 때 다른 파드의 고리도 그 요청을 다시 잡아 보낸다. 끝의 단언은 받아들인 요청이 정확히 둘이기를 바란다. 같은 요청을 두 번 보내도 core의 논리 열쇠가 한 줄로 막으므로 PS-09에는 맞는 동작이다.
- 떨어지는 맞는 구현: 바탕 보내기를 요청의 남은 시간에서 떼어 내고, 보내기 전에 그 요청을 한 번 읽는 구현. 파일 전체를 세 번 돌려 한 번 실패했다(받아들인 것이 2건이 아니라 3건). 단위 시험 25개는 통과했다.
- 지금 참고 구현이 늘 통과하는 까닭: 바탕 보내기가 요청의 남은 시간을 물려받는다. 가짜 시계가 1분 가면 시간이 다한 것이 되어 늦은 보내기가 나가지 않는 것으로 보인다. HTTP 클라이언트 코드를 읽고 내린 판단이다.
- 고칠 방법:
  - 죽는 파드에 따로 만든 `FakeCore`를 주고 그 문은 끝까지 닫아 둔다. 새 파드는 다른 `FakeCore`로 받는다. 클라이언트는 만들 때의 `fetch`를 쓰므로 무대를 만들기 전에 `fetch`만 바꾸면 된다.
  - 그러면 죽는 파드의 늦은 보내기가 `accepted`에 섞이지 않고, 확정과 반려 둘 다 '보내던 중'이 된다. 고리만 보내는 구현도 그대로 통과한다.

**RV-14 (낮음) `idle`이 DB 트랜잭션을 연 채 보내는 구현에서 끝나지 않는다**
- 자리: `services/ops-svc/test/event-cancellation-notice-support.ts`의 `idle`, PS-09 ⑫
- 문제: 두 파드가 DB 풀 하나를 나눠 쓴다. 한 파드가 트랜잭션을 연 채 core의 답을 기다리면 다른 파드의 `idle`이 끝나지 않는다. 그러면 ⑫의 문이 열리지 않아 까닭을 알기 어려운 시간 초과로 실패한다. 코드로 읽은 것이고 돌려 보지 않았다.
- 판단: 외부 호출 동안 트랜잭션을 여는 것은 피할 구현이라 고정을 막지 않는다.
- 고칠 방법: 계획 §6.2에 '보내는 동안 DB 연결을 붙들지 않는다'를 한 줄 적는다.

**RV-15 (낮음) PS-09 ㉑의 거절 듣개가 실패할 때 남는다**
- 자리: 같은 통합 시험 파일의 ㉑, `process.off('unhandledRejection', …)`
- 문제: 그 앞의 단언이 실패하면 듣개를 떼지 않는다. 뒤 시험의 처리 안 된 거절이 이 배열로 들어간다.
- 고칠 방법: `finally`로 옮긴다.

**RV-16 (낮음) 계획 §6.4의 한 줄이 낡았다**
- 자리: 계획 §6.4 '취소된 회차의 표시'
- 문제: "이 시험은 보지 않는다"고 적혀 있지만 이제 PS-18 ①이 본다.
- 고칠 방법: 그 줄을 PS-18로 정했다고 고친다.

##### 특히 봐 달라고 한 것

- **PS-09 ⑲(`setTimeout` 멈춤)**: 문제없다. 기다리는 구현은 15초 한도로 실패하고, `afterEach`가 시계와 붙든 답을 되돌려 뒤 시험은 모두 통과했다.
- **PS-09 ㉑(처리 안 된 거절)**: 바탕 보내기의 거절을 받지 않는 구현을 잡는다. 맞는 구현에서는 돌린 만큼 흔들리지 않았다.
- **`idle`(알림이 끝나기)**: 참고 구현과, 요청의 남은 시간에서 떼어 낸 구현 둘 다에서 단위 시험이 통과했다. RV-14만 남는다.
- **고친 기존 시험**: 약해진 것은 없다.

##### CI

- `services/core-svc/turbo.json`: `turbo --dry=json`으로 보니 `test`의 입력에 payment-svc `src` 204개와 `test` 138개가 들고, `docs/api` 59개와 core-svc 제 시험 파일이 남는다. 앞서 할 일(의존 빌드)과 환경 변수도 그대로다.
- `ci-node.yml`: `--affected` 갈래에 core-svc 단위 시험이 더해졌다.
- 이 시험이 읽는 payment-svc 파일에는 `@peaket/pg-simulator` 가져오기가 없다. core-svc만 골라 돌려도 빌드가 모자라지 않는다.
- `ci-split.test.mjs`: 22개 통과. 실제 CI에서 돌려 보지는 않았다.

##### 돌린 것

사본(`임시 폴더/tr-bJc1aN`, 세 서비스의 시험 파일은 HEAD와 같음)

| 시험 | 결과 |
| --- | --- |
| ops-svc 단위 2파일 | 30 통과 |
| core-svc 단위 2파일(`http`, `source`) | 28 통과 |
| ops-svc 통합 `event-cancellation-notice` | 7 통과(두 번) |
| ops-svc 통합 `event-cancellation-notice-flow` | 4 통과. 전에 못 돌린 것 |
| core-svc 통합 `partner-inbox-settle`(Kafka 포함) | 29 통과. 전에 못 돌린 것 |
| 틀린 구현 여덟 | 모두 잡힘 |
| RV-13의 맞는 구현 | 통합 세 번 가운데 한 번 실패 |

작업 트리와 그 밖
- `round-param.test.mjs`: 작업 트리에서 5 실패·5 통과(PS-17 ①⑦⑧⑨, PS-18 ①), 시험 담당의 참고 구현에서 10 통과.
- `check_all.py`: 오류 13건. 모두 `staff` 역할과 `/v1/staff` 경로의 것이고 이 묶음이 고친 자리가 아니다.

돌리지 못한 것
- 새로 고친 ops-svc·core-svc 시험을 구현 없는 작업 트리에서 다시 돌리지 않았다. §6.1의 새 개수는 확인하지 않았다.
- 타입 검사, 린트, 계약 생성물 대조(이번에 바뀐 계약은 asyncapi 설명 글뿐이다).

저장소 파일은 고치지 않았고 `git status`는 깨끗하다. 기준 커밋은 a30baca26이다. 연결(junction)이 든 사본 폴더 둘(`tr-JdWB2U`, `tr-bJc1aN`)은 지우지 않았다.

시작 2026-12-22T21:30:26+09:00, 끝 2026-12-22T21:58:52+09:00

#### 시험 리뷰 세 번째(고정)

**고정함.**

RV-13~RV-16은 9595ef6ba에서 모두 닫혔고 새 지적은 없다. 남은 낮음도 없다. 고정 기준 커밋은 9595ef6ba다.

##### 지적의 상태

| 지적 | 상태 | 확인 |
| --- | --- | --- |
| RV-13 | 닫힘 | 전에 세 번 중 한 번 떨어지던 맞는 구현이 다섯 번 모두 통과했다. 죽는 파드가 따로 만든 core를 써서 늦은 보내기가 섞이지 않는다. '보냄'을 먼저 적는 틀린 구현에서는 확정과 반려가 둘 다 빠져 실패한다. 이제 반려 쪽도 '보내던 중'을 본다 |
| RV-14 | 닫힘 | 보내는 동안 DB 연결·트랜잭션을 붙들지 않는다고 계획 §6.2에 적었다 |
| RV-15 | 닫힘 | 듣개를 `finally`에서 뗀다. 거절을 받지 않는 틀린 구현은 여전히 실패한다 |
| RV-16 | 닫힘 | 계획 §6.4의 줄을 PS-18로 고쳤다 |

`idle({ held: true })`는 DB 문장만 보고 기다린다. 이번에 돌린 구현들에서는 흔들리지 않았다.

##### 돌린 것

사본(`임시 폴더/tr-bJc1aN`)에 이번 시험 파일 둘을 넣고 돌렸다.

| 구현 | 시험 | 결과 |
| --- | --- | --- |
| 바탕 보내기를 요청의 남은 시간에서 떼고, 보내기 전에 요청을 한 번 읽음(맞음) | `event-cancellation-notice.int` | 7 통과, 다섯 번 모두 |
| 고리만으로 보냄, 바탕 보내기 없음(맞음) | `event-cancellation-notice.int` | 7 통과 |
| 〃 | `event-cancellation-notice.test` | 25 통과 |
| 〃 | `event-cancellation-notice-flow.int` | 4 통과 |
| 바탕 보내기의 거절을 받지 않음(틀림) | `event-cancellation-notice.int` | 1 실패, 6 통과 |
| 보내기 전에 '보냄'으로 적음(틀림) | PS-09 ⑳만 | 실패 |

core-svc·payment-svc·apps/partner의 시험은 이번 커밋이 건드리지 않아 다시 돌리지 않았다. 타입 검사와 린트는 돌리지 않았다.

저장소 파일은 고치지 않았고 `git status`는 깨끗하다.

##### 구현 담당이 알아야 할 것

1. **바탕 보내기와 요청의 남은 시간**: `createExternalHttpClient`는 요청 맥락의 남은 시간을 물려받는다. 판정의 답 뒤에 이어서 보내면 남은 시간이 모자라 보내지 못할 수 있다. 바탕에서 보내려면 요청 맥락에서 떼어 낸다. 고리만으로 보내는 구현은 이 문제가 없고 시험도 모두 통과한다. 대신 알림이 최대 1분 늦다.
2. **거절 받기**: 바탕 보내기는 자리 잡기와 표시 쓰기의 DB 오류까지 받아야 한다. 받지 않으면 PS-09 ㉑이 실패한다.
3. **확정 함수의 `catch`**: `approve`의 환불 시작 구간에서 던지면 요청이 `PENDING_APPROVAL`로 돌아간다. 알림 코드가 그 안에서 던지지 않게 한다.
4. **차례**: 자리를 잡고(다음 볼 시각 쓰기) → DB 연결을 놓고 → 보내고 → 답을 받은 뒤 '보냄'을 적는다. 요청의 `version`과 `updated_at`은 바꾸지 않는다.
5. **마이그레이션**: 이미 끝난 것으로 표시할 때 `refund_job_state`가 빈 확정은 빼야 한다.
6. **정산 처리기**: 업무 키는 사건 키(`eventKey`)로 둔다. 판매자·회차·정산서 ID로 두면 틀린 사건 하나가 바른 사건을 막는다. 꼴을 본 다음 나이를, 그다음 회차를 본다.
7. **생성된 Zod `SettlementEvent`**: 모르는 종류와 까닭을 거절하므로 그대로 쓰면 PS-02·PS-03과 어긋난다.

시작 2026-12-22T22:12:02+09:00, 끝 2026-12-22T22:19:05+09:00
