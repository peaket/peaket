# 기능 계획: FEAT-partner-inbox-settle-2026-12-22(파트너 알림함에 정산·회차 취소 판정을 잇는다, SCR-062)

- **무엇**: 이 기능을 시작할 때 만든 작업 목록이다(docs/architecture.md §8.6). 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: worktree `.claude/worktrees/web-0503`, 가지 `feature/partner-inbox-settle-2026-12-22`, 기준 `develop` = `1b0c443c0`.
- **Batch-Grade: B [가정]**. 정산과 환불의 상태·금액은 바꾸지 않는다. 취소 판정의 트랜잭션에 표시 칸 쓰기가 더해진다.
- **차례**: 계획 → 시험(구현 전 실패 확인) → 시험 리뷰(고정) → 구현 → 기록(ADR-0372).
- **정본**: ADR-0516·ADR-0509, notify.md §4.17, settlement.md §11, transfer-refund.md §5, asyncapi `SettlementEvent`.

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
| PS-05 | 꼴이 틀린 사건, 없는 회차, 회차의 판매자가 사건의 판매자와 다른 사건, 없는 판매자는 넣지 않고 기존 보류·오류 규칙을 따른다. 뒤의 바른 사건을 막지 않는다. 일시 장애(DB 끊김)는 잃지 않고 다시 처리한다 |
| PS-06 | `occurredAt`이 90일보다 오래된 사건은 알림을 만들지 않고 지나간다 |
| PS-07 | payment-svc는 이의 기각 때 `noticeReason: DISPUTE_DISMISSED`, 새 판(조정·다시 계산) 때 `REVISED`, 첫 통지 때 `FIRST`를 적는다. 다른 칸과 사건 키는 바뀌지 않는다 |
| PS-08 | 취소·연기 요청이 확정되고 일괄 환불이 시작되면 그 판매자의 알림 한 줄이 생긴다. 확정이 실패해 돌아간 요청은 알리지 않는다. 판정 전 반려(`REJECTED`)도 한 줄이다. 판정 뒤 반려(`JUDGED`로 돌아감)·판정·미리보기는 알리지 않는다 |
| PS-09 | core-svc가 멈췄거나 5xx·시간 초과면 판정은 그대로 성공하고, 1분 [가정]마다 다시 보내 결국 한 줄이 생긴다. 받은 뒤 답을 잃어 다시 보내도 한 줄이다. 4xx(계약 결함)는 10분 [가정] 뒤로 미루고 새 요청의 자리를 막지 않는다. 파드 둘이 함께 돌아도 두 줄이 되지 않는다 |
| PS-10 | `promoterId`가 없는 옛 요청은 보내지 않고 고리를 막지 않는다. 마이그레이션 때 이미 끝난(확정·반려) 요청은 보내지 않는다 |
| PS-11 | core-svc 내부 입구는 내부 토큰이 없거나 틀리면 401, 꼴이 틀리거나 회차의 판매자가 다르면 422이고 받은 값을 오류 글에 싣지 않는다. 게이트웨이로는 닿지 않는다. 같은 요청·같은 결과를 다시 보내면 새 줄이 없다는 답이다 |
| PS-12 | 반려 알림은 사유(200자에서 자름)를, 연기 확정은 새 시작 시각을 싣는다. 내부 판정 사유·판정자·귀책·금액은 싣지 않는다 |
| PS-13 | 화면은 §2.1의 글과 가는 곳으로 보인다. 날짜는 "12월 24일(목)", 회차는 KST다. 사유는 글자로만 그린다 |
| PS-14 | 알림함 아래 안내는 "긴급 공지는 아직 여기에 모이지 않습니다"로 바뀐다. `?state=` 시안은 그대로다 |
| PS-15 | 지표 `partner_inbox_created_total{kind}`가 새 종류를 새 줄만 센다. ops-svc는 보내지 못한 횟수를 센다 |
| PS-16 | 옛 코드와 새 코드가 함께 돌아도 된다: 옛 화면은 새 종류를 "새 알림이 있습니다"로 보인다. 마이그레이션은 더하기만 하고(종류 검사 넓히기 포함) 옛 core-svc·ops-svc를 막지 않는다 |

### 2.1 종류

| `kind` | 논리 열쇠 | `vars` | `targetId` | 글 | 가는 곳 |
| --- | --- | --- | --- | --- | --- |
| `SETTLEMENT_NOTIFIED` | `settlement:` + 사건 키 | `statementKind`, `reason`, 회차면 `productionTitle`·`eventId`·`startsAt`, 상품이면 `periodStart`·`periodEnd` | 회차면 공연 ID, 상품이면 없음 | 첫 통지 "정산서가 나왔습니다", 정정 "정산서가 정정되었습니다", 기각 "정산 이의가 받아들여지지 않았습니다" | 정산·명단(`?round=`), 상품이면 상품 정산 |
| `PAYOUT_COMPLETED` | `settlement:` + 사건 키 | 위와 같고 `reason` 없음 | 위와 같음 | 정산금이 지급되었습니다 | 위와 같음 |
| `EVENT_CANCELLATION_DECIDED` | `event-cancellation:` + 요청 ID + 결과 | `requestKind`(`CANCEL`·`POSTPONE`), `result`(`CONFIRMED`·`REJECTED`), `productionTitle`, `eventId`, `startsAt`, 반려면 `reason`, 연기 확정이면 `newStartsAt` | 공연 ID | "회차 취소가 확정되었습니다", "회차 연기가 확정되었습니다", "회차 취소 요청이 반려되었습니다", "회차 연기 요청이 반려되었습니다" | 회차 취소 화면 |

## 3. 손댈 자리

| # | 일 | 자리 |
| --- | --- | --- |
| I-01 | 계약(시험 커밋): openapi의 `vars` 칸 설명과 새 칸, asyncapi `noticeReason`, 생성물 | `docs/api/`, `packages/contracts`·`packages/api-client` |
| I-02 | core 마이그레이션: 종류 검사 넓히기 | `services/core-svc/migrations/` |
| I-03 | 정산 사건 처리기와 라우터, 권한 원천 | `services/core-svc/src/consumers/`, `modules/notify`, `deploy/data/peaket-data.yaml`과 생성물 |
| I-04 | 취소 판정 내부 입구 | `modules/notify/inbound/` |
| I-05 | payment-svc의 `noticeReason` | `settlement/domain/settlement.ts`, `application/settlements.ts` |
| I-06 | ops 마이그레이션(표시 칸·부분 색인), 보내기와 고리 | `services/ops-svc/` |
| I-07 | 화면의 글과 가는 곳 | `apps/partner/src/entities/notification/notice-view.ts`, ds 알림함 안내 |
| I-08 | 정본 글 | data.md, notify.md §4.17, settlement.md §11, transfer-refund.md §5, streaming.md §2.6, guidelines.md §8.1, d5 §3.2·§9.1, authz-matrix.md, asvs/notify.md |

### 3.1 운영 확인

| 무엇 | 지표·로그 | 확인 |
| --- | --- | --- |
| 정산 알림 | `partner_inbox_created_total{kind="SETTLEMENT_NOTIFIED"}`, 소비자 지연·보류 수 | 정산서를 통지한 날 0이면 이상 |
| 취소 알림 | 보내지 못한 횟수, 보내지 못한 채 10분 [가정] 넘은 요청의 오류 로그 | 확정 뒤 콘솔의 알림함을 연다 |

### 3.2 보안 항목(정본은 docs/security/asvs/notify.md)

| 항목 | 이 기능에서 |
| --- | --- |
| v5.0.0-8.2.2 | 회차의 판매자를 core-svc가 제 표로 확인한다(PS-05·PS-11). 읽기 경계는 ADR-0509 그대로다 |
| v5.0.0-13.2.1 | 내부 입구는 서비스 사이 토큰과 메시 정책으로 ops-svc만 부른다 |
| v5.0.0-1.2.1 | 운영자가 쓴 반려 사유는 글자로만 그린다 |
| v5.0.0-14.2.6 | 금액·계좌·귀책·판정자를 싣지 않는다 |

## 4. 하지 않는 것

- KYC 필요, 지급 실패·보류 알림(ADR-0516 결과).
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

시험 담당이 적는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | aaba4ad4-9f50-482c-a36c-4319902924c4 | claude-opus-5-6 | 2026-12-22T18:56+09:00 | 2026-12-22T19:06+09:00 |

## 리뷰

### 시험 리뷰

리뷰 담당이 적는다.
