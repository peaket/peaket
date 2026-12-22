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
| PS-09 | core-svc가 멈췄거나 5xx·시간 초과면 판정은 그대로 성공하고(판정의 답은 알림의 답을 기다리지 않는다. core-svc가 답을 안 주고 있어도 확정·반려가 먼저 끝난다), 1분 [가정]마다 다시 보내 결국 한 줄이 생긴다. 받은 뒤 답을 잃어 다시 보내도 한 줄이다. 401(토큰 어긋남)도 1분마다 다시 보낸다. 나머지 4xx(계약 결함)는 10분 [가정] 뒤로 미루고 새 요청의 자리를 막지 않는다. 파드 둘이 함께 돌아도 두 줄이 되지 않는다 |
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
| core-svc `test/partner-inbox-settle.http.test.ts`(메모리) | 19(공용 사례 18 + 개수 확인 1) | 18 실패, 1 통과 | 정산 사건 처리기가 없고 내부 입구가 404다 | 19 통과 |
| core-svc `test/partner-inbox-settle-source.test.ts`(payment-svc가 만든 사건을 그대로 넣음) | 8 | 8 실패 | 처리기가 없고, 사건에 `noticeReason`이 없다 | 8 통과 |
| core-svc `test/core-consumers.test.ts`·`test/notify-kafka-wiring.test.ts` | 16 | 4 실패, 12 통과 | 소비자가 `trade.settlements`를 읽지 않는다 | 모두 통과 |
| core-svc `test-int/partner-inbox-settle.int.test.ts`(PostgreSQL·Kafka) | 28(공용 사례 18 + DB 8 + 시작 파일 2) | 28 실패 | 위와 같고, 종류 검사가 새 종류를 거절한다(23514) | 28 통과 |
| payment-svc `test/settlement-notice-reason.test.ts` | 8 | 7 실패, 1 통과 | `noticeReason`이 없다 | 8 통과 |
| payment-svc `test/settlement-notify-dispute.test.ts`(고친 시험) | 26 | 1 실패(J-T35 ①), 25 통과 | 위와 같다 | 26 통과 |
| payment-svc `test-int/settlement-flow.int.test.ts`(고친 시험) | 15 | 2 실패(J-T35 ①, J-T36 ⑤), 13 통과 | 위와 같다 | 15 통과 |
| ops-svc `test/event-cancellation-notice.test.ts` | 23 | 23 실패 | 다시 보내는 고리와 지표가 없다 | 23 통과 |
| ops-svc `test/event-cancellation-core-apply-main.test.ts` | 3 | 1 실패(PS-09 ⑰), 2 통과 | 1분 타이머가 새 고리를 부르지 않는다 | 3 통과 |
| ops-svc `test-int/event-cancellation-notice.int.test.ts` | 5 | 5 실패 | 다시 보내는 고리가 없다 | 5 통과 |
| ops-svc `test-int/event-cancellation-notice-flow.int.test.ts`(진짜 core-svc까지) | 4 | 4 실패 | 위와 같다 | 4 통과 |
| apps/partner `src/widgets/partner-shell/inbox.test.mjs` | 51 | 16 실패, 35 통과 | 새 종류가 "새 알림이 있습니다"로 보이고 안내가 옛 글이다 | 51 통과 |
| apps/partner `src/_pages/cancellation-request/ui/round-param.test.mjs` | 9 | 4 실패(PS-17 ①⑦⑧⑨), 5 통과 | 화면이 `?round=`를 읽지 않는다 | 9 통과 |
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

### 6.2 시험이 정한 공개 인터페이스

- **core-svc 내부 입구**: `POST /internal/v1/notify/event-cancellation-decisions`, 머리 `x-peaket-internal-token`.
  - 본문은 `{ requestId, eventId, promoterId, kind, result, reason?, newStartsAt? }`뿐이다. `reason`은 `REJECTED`일 때만, `newStartsAt`(ISO 8601)은 `POSTPONE`의 `CONFIRMED`일 때만 있다. 다른 칸이 있으면 422다.
  - 답은 202 `{ created, duplicate }`다. 401은 `unauthenticated`, 422는 `invalid-notify-event`로 지급 연기 입구와 같다. 없는 회차·없는 판매자도 422다. DB 장애는 5xx다.
  - 사유를 200자로 자르는 것은 core-svc 몫이고, 긴 사유(5,000자)도 받는다. 알림의 만든 시각은 받은 때다. 본문에 판정 시각이 없다.
- **core-svc 처리기**: `modules/notify/index.ts`가 `SettlementNoticeHandler`(`KeyedHandler`)를 내보내고 앱에서 꺼낼 수 있다(`app.get`). `CoreEventsHandler`는 `settlements` 칸으로 받는다. 토픽은 `CORE_TOPICS`의 `trade.seats` 바로 뒤에 둔다.
- **업무 키**: 판매자 ID면 안 된다. 보류는 업무 키 단위라 틀린 사건 하나가 그 판매자의 뒤 사건을 모두 막는다.
- **ops-svc**: `EventCancellations.retryDecisionNotices()`가 고리 한 바퀴다. 보내는 부품은 `eventCancellationDepsFromEnv`가 돌려주는 묶음에 넣는다(칸 이름은 정하지 않았다). 고리는 1분 타이머로 돌고, 있던 타이머에 얹어도 된다. 표시 칸의 이름도 정하지 않았다.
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

- **연기 확정의 `startsAt`(정함, §2.1)**: 확정은 core-svc 회차의 시각을 먼저 새 시각으로 옮기고(`cancellation-status`) 옛 시각은 남지 않는다. 그래서 화면은 새 시작만 보인다. 그 반영이 실패해 늦으면 알림의 `startsAt`에 옛 시각이 실릴 수 있다. 그때도 옛 시각은 보이지 않아야 한다(PS-13 ⑫⑬).
- **회차 취소 화면의 `?round=`(정함, PS-17)**: 화면이 열린 채 다른 회차의 알림을 누르면 주소의 `?round=`만 바뀐다. 이때도 그 회차로 바뀌어야 한다(PS-17 ⑨, 정산 화면과 같다). 같은 `?round=`를 다시 누르는 것은 §4의 한계 그대로다.
- **취소된 회차의 표시(이 묶음 전부터)**: 회차 취소 화면은 회차 상태를 `CANCELED`와 견주는데 계약은 `CANCELLED`다. 그래서 고르기에 '· 취소됨'이 붙지 않는다(`LiveCancellationRequest.tsx`). 이 시험은 보지 않는다.
- **같은 글의 알림이 여럿일 수 있다**: 정산서는 결제사·상점마다 하나라 한 회차에 "정산서가 나왔습니다"가 셋까지 생긴다. 결제사를 싣지 않기로 해 구별되지 않는다(PS-04). 시험은 사건마다 한 줄로 본다(PS-01).
- **로컬 개발 서버(I-09)**: `tools/local/dev-stack.mjs`는 `purchase-relay`만 띄우고 payment-svc의 릴레이(`dist/relay.js`)를 띄우지 않아 정산 사건이 Outbox 표에 머문다. 이 스크립트에는 시험 파일이 없다. 읽어 들이면 바로 도는 스크립트라 따로 시험할 함수도 없어, I-09는 시험 없이 둔다. 감독이 도는 로컬 서버로 확인한다.
- **권한 원천(I-03)**: `deploy/data/peaket-data.yaml`과 생성물 말고 `infra/modules/msk-iam/iam-plan.json`에도 토픽을 더해야 한다(PS-01 ⑦). 이 묶음 전부터 core-svc의 읽기 권한에는 `identity.accounts-merged`·`trade.seats`·`identity.login-methods-changed`와 그룹 `peaket.core-svc-notify.<env>`도 없다. 이 시험은 그것을 보지 않는다.
- **Avro**: `SettlementEvent.avsc`에도 칸을 더했다(README §1 '바꿈'). 토픽의 실제 값은 아직 JSON이라 처리기는 JSON을 읽는다. `streaming.md`나 `settlement.md`에 Avro로 옮길 때 처리기도 바꾼다고 적기를 권한다.
- **계약의 열거와 모르는 값**: 생성된 Zod `SettlementEvent`는 모르는 `type`·`noticeReason`을 거절한다. 그대로 쓰면 PS-02·PS-03과 어긋난다.
- **옛 파드가 끝낸 요청(정함, PS-10)**: 옛 코드의 고치기 문장을 그대로 돌려 본다. 환불 시작의 답이 아직 없는 확정(`refund_job_state` 빔)은 끝난 것이 아니라 보내지 않는다(PS-10 ②).
- **401의 다시 보내기 간격(정함, PS-09)**: 1분이다. 400·403·404·409·422는 10분이다(PS-09 ⑱).
- **CLAUDE.md**: core-svc 단위 시험이 payment-svc `test/support/settlement-notices.ts`(와 그 원본)를 새로 읽고, ops-svc 통합 시험이 core-svc를 또 읽는다. '의존 선언 밖 상대 경로' 문단에 앞의 것을 더해야 한다. 기록 담당이 고친다.
- `partner-inbox-settle.int.test.ts`는 Kafka 컨테이너와 `dist/main.js`를 띄운다. PS-09 ⑥(답이 없음)은 어댑터의 시간 한도를 실제 시계로 기다린다(3초씩 두 번 이상).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | aaba4ad4-9f50-482c-a36c-4319902924c4 | claude-opus-5-6 | 2026-12-22T18:56+09:00 | 2026-12-22T19:06+09:00 |
| test | a8a97fd784799901d | claude-opus-5-6 | 2026-12-22T19:06+09:00 | 2026-12-22T20:30+09:00 |

## 리뷰

### 시험 리뷰

리뷰 담당이 적는다.
