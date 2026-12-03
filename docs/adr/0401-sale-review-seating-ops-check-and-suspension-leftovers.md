# ADR-0401: 판매 승인의 운영자 휠체어석 확인을 jsonb에 합치고, 재개 뒤 남은 판매 중지 회차를 공연 행에 남긴다

- **상태**: 채택(2026-12-03, 추천 적용). LCH-090(wbs 7.2.2 ②) 잔여 셋(휠체어석 승인 쓰기, 재개 뒤 오픈 시각을 바꾼 회차의 판매 중지 표시 풀기, 수요 예측 원천)을 닫거나 남은 결정을 적는다.
- **관련**: [ADR-0062](0062-open-items-delegated-decisions.md) 결정 8, [ADR-0078](0078-aiops-review-demand-forecast-action-exits-correlation.md) 결정 1, [ADR-0123](0123-sale-review-suspended-takedown-resume-or-cancel.md) 결정 3·5, [docs/data.md](../data.md) `production.accessible_seating_check`·`suspension_open_event_ids`·`notification_subscription`·`demand_forecast`, [docs/design/d5-screen-blueprint.md](../design/d5-screen-blueprint.md) §7.9 '표시 사항', [docs/features/transfer-refund.md](../features/transfer-refund.md) §2.1·§11 R-T23, [docs/features/analytics.md](../features/analytics.md) §6.3 `mtr_demand_ratio`, 계획 [docs/review/plans/F-07-4.md](../review/plans/F-07-4.md) '잔여 2026-12-03'
- **관련 ID**: LCH-090, FR-023, R-T23, POL-030

## 맥락

- **휠체어석 칸**: core 0051이 `production.accessible_seating_check`를 boolean에서 jsonb(객체 CHECK)로 바꾸고, 판매 승인 요청이 서버가 좌석맵으로 다시 센 수와 파트너 확인을 그 칸에 쓴다. 그런데 관제 승인 본문의 `accessibleSeatingCheck`(boolean, openapi `createOpsSaleReviewApproval`)는 그대로 그 칸에 들어가 DB 승인이 CHECK 위반(23514)으로 실패한다. 메모리 저장소는 그 값을 버려 단위 시험이 잡지 못했다. 정본 d5 §7.9는 운영자가 '표시 사항' 안의 휠체어석 줄(서버가 다시 센 값과 파트너 확인)을 보고 확인한다고만 적고, 그 확인을 어디에 남기는지는 적지 않는다.
- **재개 뒤 남은 표시**: ADR-0123 결정 5는 판매 중지 동안 오픈 시각이 지난 회차를 재개 때 열지 않고, 파트너가 오픈 시각을 바꿔 재승인받게 한다. F-07-4 T3(9557f8e50)은 재승인과 정비 일(`sale-config-publish`, 매일)마다 승인된 공연의 아직 오픈 전인 회차 **모두**를 ops 재개 표시 풀기로 보냈다. 그래서 판매 중지를 겪지 않은 공연도 매일 회차마다 ops·purchase·queue를 부르고, 정비가 승인 상태를 읽은 직후 ops의 판매 중지 집행(판매를 먼저 막고 core를 내림)이 끼면 막은 표시를 다시 풀 수 있는 틈이 넓다. `suspension_open_event_ids`는 중지 중에만 값을 갖고(0045 CHECK) 재개 때 통째로 지워져, 어느 회차가 표시가 남았는지 core가 알지 못한다.
- **수요 예측 원천**: ADR-0078 결정 1은 '구독 수는 core-svc가 회차별 수만 넘긴다(계정 없음)'와 '비율은 지난 회차(골드, 최근 2년)의 실제 진입 ÷ 오픈 30분 전 구독 수'를 정한다. 비율 원천은 analytics §6.3의 골드 뷰 `mtr_demand_ratio`를 ops-svc(`an_ops_reader`)가 읽는 것이다. 그 뷰는 OPS-230에서 '원천 대기'로 남았고, 코드는 예측 계산을 core-svc에 두었다(정본은 ops-svc). 구독 신청 표 `notification_subscription`은 core에 이미 있다.

## 결정

1. **승인 본문의 휠체어석 확인은 운영자 확인 `opsChecked`로 jsonb에 합친다.** 승인 트랜잭션이 `accessible_seating_check || {"opsChecked": 값}`으로 쓰고, 파트너 확인·부족 이유·서버가 다시 센 수는 덮지 않는다. 본문에 없으면 칸을 그대로 둔다. 판매 승인 요청이 새로 오면 칸 전체를 다시 쓰므로 운영자 확인도 지워진다(다시 확인한다). 관제 상세 `accessibleSeating.opsChecked`(boolean·null)로 보이고, 호환 값 `accessibleSeatingCheck`는 그대로 파트너 확인이다. SCR-048은 승인 대기·반려 공연에서 '휠체어석 줄을 봤다' 체크를 두고 체크했을 때만 본문에 `true`를 싣는다. 키 이름 `opsChecked`는 [가정]이다. 승인을 막는 필수 조건으로 만들지는 않는다(정본이 확인 항목의 필수 여부를 화면 규칙으로만 적는다).
2. **재개 때 다시 열지 않은 회차를 `production.suspension_leftover_event_ids`(core 0071, jsonb 배열·비면 null)에 남긴다.** 재개 판정(`decideSaleSuspension`)이 비취소·판매 종료 전 회차 가운데 다시 열지 않은 회차를 고르고, 판매 중지는 그 목록을 비운다(다음 재개가 다시 센다). 재승인과 정비 일은 그 목록 가운데 오픈 시각이 지금보다 뒤로 바뀐 회차만 ops `POST /internal/v1/sale-suspensions/reopen`으로 보내고, 성공한 회차와 취소·판매 종료·없는 회차를 목록에서 뺀다(공연 행 잠금 안에서 `jsonb - text[]`). 실패하면 부른 회차를 남겨 정비가 다시 보낸다. 목록이 비면 ops를 부르지 않는다. 칸 UPDATE 권한은 core_ops(재개·재승인)와 core_partner(승인 직후 사본 쓰기 연결)에만 준다. 판매 중지 동안에는 회차 고치기·승인이 409라(`production-suspended`) 중지 중에 오픈 시각이 바뀌는 길은 없다.
3. **수요 예측 구독 수는 core 오픈 알림 신청을 센다.** DB 조립의 원천이 `notification_subscription`에서 그 회차의 `kind = 'OPEN'`·`status = 'ACTIVE'` 행 수를 core_ops 연결로 센다. core_ops에는 `event_id`·`kind`·`status` 칸 SELECT만 준다(계정 칸 없음, 0071). 지난 회차 이력은 **바꾸지 않는다**: 정본이 정한 원천(골드 뷰 `mtr_demand_ratio`)이 없고, 계산 자리(정본 ops-svc, 코드 core-svc)가 어긋나 있어 이 묶음이 정할 일이 아니다. 그때까지 빈 이력이라 기본 비율(중앙 2.0·상단 3.0 [가정])을 쓰고 화면은 '기본 비율'을 보인다.

## 검토한 대안

| 대안 | 낫다 | 걸린다 | 판단 |
| --- | --- | --- | --- |
| 승인 본문 `accessibleSeatingCheck`를 계약에서 뺀다 | 칸 하나의 뜻이 하나다 | 계약 호환이 깨지고(이미 쓰는 시험·클라이언트), 운영자 확인을 남길 곳이 없다 | 쓰지 않는다 |
| 승인 값으로 `confirmed`를 덮는다 | 칸이 늘지 않는다 | 파트너 확인과 운영자 확인이 섞인다. 운영자가 false를 보내면 파트너 확인이 사라진다 | 쓰지 않는다 |
| 승인 때 좌석맵을 다시 센다 | 요청 뒤 배치가 바뀌어도 맞는 수를 본다 | 정본은 '판매 승인 요청 때' 다시 센다고 적는다. 승인 경로(core_ops)에서 테넌트 배치본을 읽는 연결이 더 필요하다 | 이번에 하지 않는다 |
| 재승인 때 오픈 전 회차를 모두 보낸다(T3 그대로) | 칸이 없다 | 판매 중지를 겪지 않은 공연도 매일 ops·purchase·queue를 부르고, 판매 중지 집행과 겹치는 틈이 모든 승인 공연에 열린다 | 바꾼다 |
| `suspension_open_event_ids`를 재개 뒤에도 남긴다 | 새 칸이 없다 | 0045 CHECK가 중지 아닌 상태에서 값을 막고, 뜻(중지 때 판매 중이던 회차)이 바뀐다 | 쓰지 않는다 |
| 지난 회차 이력을 core의 다른 표로 대신 만든다 | 기본 비율에서 벗어난다 | 실제 진입 인원(대기열 기록)·오픈 30분 전 구독 수 보관이 core에 없고, 정본 원천(골드 뷰)과 다른 길을 새로 만든다 | 쓰지 않는다 |

## 결과와 트레이드오프

- 승인 본문에 휠체어석 확인을 실어도 DB 승인이 실패하지 않는다. 운영자 확인이 파트너 확인·다시 센 수와 나란히 남는다.
- 판매 중지를 겪지 않은 공연은 재승인·정비가 ops를 부르지 않는다. 남은 회차가 있는 공연만 그 회차를 부른다.
- 남는 위험: 남은 회차가 있는 공연에서 정비가 승인 상태를 읽은 뒤 새 판매 중지가 집행되면(ops가 purchase·queue를 막은 뒤 core를 내리기 전), 정비의 재개 표시 풀기가 그 회차의 새 표시를 풀 수 있다. 풀 대상이 남은 회차로 좁아져 틈은 줄었지만 닫히지 않았다. ops 재개 경로가 그 회차에 실행 중·승인 대기인 `SALE_STOP`이 있으면 거절하는 것이 닫는 길이다(ops-svc 몫, 이 묶음 밖).
- (2026-12-03 뒤) 아래 정할 것 ①~③은 [ADR-0416](0416-demand-forecast-in-ops-and-ratio-source.md)이 정했다: 계산은 ops-svc, 오픈 30분 전 구독 수는 ops `demand_forecast` T_MINUS_30 줄, 실제 진입 인원은 대기 기록으로 만든 골드 뷰다. 결정 3의 구독 수 셈은 core 내부 `demand-inputs`가 그대로 쓴다.
- 수요 예측 비율은 여전히 기본 비율이다. 정할 것: ① 예측 계산 자리(정본대로 ops-svc로 옮길지, 정본을 core-svc로 고칠지) ② 오픈 30분 전 구독 수를 누가 언제 남길지(ops `demand_forecast` T_MINUS_30 줄이 그 값을 담는지, 오픈 알림 신청이 오픈 뒤 지워지므로 그 전에 남겨야 한다) ③ `mtr_demand_ratio`의 실제 진입 인원 원천(대기열 진입 기록 OPS-190 사람별 기록 또는 분석 실버 `queue_entries`)과 적재 주기.

## 되돌릴 조건과 확인

- 확인: `sale-review-ops-check.http`(LCH-090 ㉤ ①~③), `sale-approval.int`(㉤ ①), `sale-suspension`·`sale-reopen`·`sale-reopen-approval.http`·`sale-suspension.int`(R-T23 ④ ⑤~⑧), `demand-subscribers.int`(㉥ ①②), 화면 `sale-review-scale`(㉤ ④).
- 되돌릴 조건: 정본이 승인 확인 항목을 따로 저장하는 표(승인 판본 `production_revision` 등)를 정하면 `opsChecked`를 그쪽으로 옮긴다. ops 재개 경로가 남은 회차를 스스로 판정하게 되면 core의 남은 목록을 지운다.
