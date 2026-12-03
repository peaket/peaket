# ADR-0412: 재승인 뒤 판매 중지 표시 풀기는 그 회차의 판매 중지가 승인 대기·실행 중이면 409로 거절한다(2026-12-03)

- **상태**: 채택(2026-12-03, 추천 적용). LCH-090 잔여, [ADR-0401](0401-sale-review-seating-ops-check-and-suspension-leftovers.md) '결과와 트레이드오프'의 남는 위험(ops-svc 몫)을 닫는다. 계획 [docs/review/plans/F-07-4.md](../review/plans/F-07-4.md) '잔여 2026-12-03 ② ops 재개 표시 풀기 거절'.
- **관련**: [ADR-0123](0123-sale-review-suspended-takedown-resume-or-cancel.md) 결정 3·5, [ADR-0401](0401-sale-review-seating-ops-check-and-suspension-leftovers.md) 결정 2, [docs/features/control-tower.md](../features/control-tower.md) §4 명령 수명주기(전이 T1~T17), [docs/features/transfer-refund.md](../features/transfer-refund.md) §2.1 '판매 중지와 재개'·§11 R-T23
- **관련 ID**: LCH-090, R-T23, FR-052

## 맥락

- **풀기 경로**: 판매 중지(SUSPENDED) 동안 오픈 시각이 지난 회차는 재개 때 열지 않는다(ADR-0123 결정 5). core-svc는 그 회차를 남은 목록에 두고, 파트너가 오픈 시각을 미래로 바꿔 재승인받으면 재승인과 정비 일(매일)이 ops-svc 내부 경로 `POST /internal/v1/sale-suspensions/reopen`(쉽게 말해 '판매 중지 표시 풀기')으로 보낸다. ops-svc는 회차마다 purchase-svc → queue-svc 내부 RESUME을 부른다(ADR-0401 결정 2).
- **남은 틈**: 정비가 core의 승인 상태(APPROVED)를 읽은 뒤 새 판매 중지가 집행되면(ops-svc가 purchase·queue를 먼저 막고 core를 내리기 전), 정비의 풀기가 그 회차의 새 표시를 풀 수 있다. 판매 중지 명령(`SALE_STOP`)은 2인 승인이라 먼저 승인 대기(`PENDING_APPROVAL`)를 지나고, 승인되면 같은 요청 안에서 승인됨(`APPROVED`) → 보냄(`DISPATCHED`) → 성공(`SUCCEEDED`)·실패(`FAILED`)로 간다. 판매 중지 화면(SCR-048)은 공연의 취소 아닌 회차마다 `SALE_STOP`을 하나씩 만든다(같은 참조 `suspensionRef`).
- 정본은 이 거절의 오류 이름과 막는 상태를 정하지 않았다.

## 결정

1. **막는 상태는 `SALE_STOP`의 승인 대기(`PENDING_APPROVAL`)와 실행 중(`APPROVED`·`DISPATCHED`)이다.** ops-svc는 풀기 요청의 회차 가운데 하나라도 그 상태의 `SALE_STOP`이 있으면 purchase·queue를 하나도 부르지 않고 거절한다. 회차 단위로 보지만 판매 중지는 공연의 모든 회차에 명령을 만들므로 공연 단위의 새 판매 중지를 모두 잡는다. 실패(`FAILED`)는 막지 않는다 `[가정]`: 끝 상태로 가는 전이가 없어(다시 시도 T11만) 버려진 실패 명령이 남은 회차를 끝없이 막고, 다시 시도하면 `DISPATCHED`를 지나 판매를 다시 막기 때문이다. 판매 재개(`SALE_RESUME`) 승인 대기, 끝난(`SUCCEEDED`)·반려(`REJECTED`) 판매 중지, 목록 밖 회차의 명령은 막지 않는다.
2. **거절은 409 `sale-suspension-conflict`('판매 승인 상태와 맞지 않습니다')이고 까닭은 `detail`에 싣는다** `[가정]`. 오류 목록에 이미 있는 이름이라 계약·생성물·게이트웨이 라우트가 늘지 않는다(이 내부 경로는 openapi에 없다). 판정 차례는 본문 400 → 포트 없음 503 → 거절 409 → 풀기다.
3. **core-svc는 바꾸지 않는다.** core의 풀기 어댑터는 2xx가 아니면 던지고, 정비는 경고 `sale_suspension_reopen_failed`만 남긴 채 부른 회차를 남은 목록에 둔다. 다음 정비 일이 다시 보내고, 그 사이 판매 중지가 성공하면 core가 남은 목록을 비운다(ADR-0401 결정 2). 반려되면 다음 정비가 그대로 푼다.

## 검토한 대안

| 대안 | 낫다 | 걸린다 | 판단 |
| --- | --- | --- | --- |
| `FAILED`도 막는다 | 실패 뒤 다시 시도 전까지도 풀지 않는다 | 버려진 실패 명령이 끝없이 막아 남은 회차를 영영 팔 수 없다. 실패를 끝낼 전이가 없다 | 쓰지 않는다 |
| 새 오류 이름(`sale-stop-in-progress` 등) | 뜻이 더 또렷하다 | openapi 오류 목록·두 생성물·게이트웨이 라우트 다섯을 바꿔야 한다. core는 상태 코드만 본다 | 쓰지 않는다 |
| 회차마다 RESUME 직전에 다시 확인한다 | 확인과 RESUME 사이 틈이 회차 하나로 줄어든다 | 포트 모양이 바뀌고, 틈을 쓰려면 새 판매 중지의 요청·다른 commander의 승인·실행이 그 몇 초 안에 끝나야 해 얻는 것이 작다 | 하지 않는다 |
| ops가 DB 잠금으로 판매 중지 집행과 풀기를 줄 세운다 | 틈이 닫힌다 | 집행(실행기·제어 퍼뜨리기)이 트랜잭션 밖에서 돌아 잠금을 길게 쥐어야 한다 | 하지 않는다 |

## 결과와 트레이드오프

- 정비가 승인 상태를 읽은 뒤 판매 중지가 집행 중이면(`DISPATCHED`) 풀기가 거절되어 새 표시를 풀지 않는다. 판매 중지가 승인 대기이기만 해도 풀지 않으므로, 반려되기 전까지 그 공연의 남은 회차는 열리지 않는다(반려 뒤 다음 정비가 연다).
- 남는 위험: 확인한 뒤 RESUME을 보내는 사이(회차마다 purchase·queue 두 번, 한 번 5초 상한)에 새 판매 중지가 요청·승인·실행까지 끝나면 그 회차의 새 표시를 풀 수 있다. 사람 둘의 요청·승인이 그 몇 초 안에 끝나야 해 열어 둔다.

## 되돌릴 조건과 확인

- 확인: ops `test/sale-reopen.test.ts`(R-T23 ④ ⑨⑩), `test-int/sale-stop-control.int.test.ts`(R-T23 ④ ⑨ 실제 DB). core 쪽 남은 목록 유지는 core `sale-reopen` 시험(R-T23 ④ ⑧)이 본다.
- 되돌릴 조건: 판매 중지 명령에 실패를 끝내는 전이(버리기 등)가 생기면 `FAILED`도 막는다. ops 풀기 경로가 남은 회차를 스스로 판정하게 되면(ADR-0401 되돌릴 조건) 이 확인도 그쪽으로 옮긴다.
