# ADR-0629: 값 하나만 봐도 틀리면 400, 다른 값이나 업무 조건과 맞지 않으면 422로 답한다 (2026-12-28)

- **상태**: 채택(2026-12-28, 소유자 결정)
- **관련**: [docs/api/guidelines.md](../api/guidelines.md) §2·§12, [ADR-0081](0081-rest-api-design-criteria-audit.md), [ADR-0617](0617-empty-list-200-missing-one-404.md)

말 풀이: '400'은 요청의 형식이 틀림, '422'는 형식은 맞지만 업무 규칙에 어긋남, '409'는 지금 상태와 부딪침을 뜻하는 응답 번호다. '오류 이름'은 오류 응답 본문의 `type`이다.

## 맥락

- 한 오류 이름은 한 상태 코드로만 내기로 했다(guidelines §2). 그런데 `invalid-query`·`invalid-body`·`invalid-time`은 목록에서 400인데 43곳이 422로 냈고, `settlement-adjustment-dispute-mismatch`는 422와 409로 갈렸다.
- 43곳에는 날짜 모양이 틀린 것과 결제 상점이 빠진 것이 섞여 있었다. 받는 쪽은 이름만 보고 무엇을 고쳐야 하는지 알 수 없었다.
- 이를 막는 시험은 이름·상태 코드·제목을 한 덩이로 적은 코드만 읽어, 이름과 상태 코드를 차례로 넘기는 코드를 놓쳤다.

## 결정

1. 값 하나만 보고 틀린 줄 알 수 있으면 400이다(모양, 길이, 범위, 정해진 값 밖).
2. 값은 멀쩡한데 다른 값이나 업무 조건과 맞지 않으면 422이고, 무엇이 맞지 않는지 적은 이름을 쓴다. 두 날짜의 앞뒤처럼 값끼리의 관계도 여기에 든다.
3. 지금 상태와 부딪치면 409다.
4. 422에 새로 붙인 이름은 열이다: `payout-store-required`, `payout-balance-required`, `receivable-pg-required`, `settlement-period-invalid`, `settlement-dispute-detail-required`, `settlement-adjustment-note-required`, `export-rows-exceeded`, `contract-change-empty`, `graph-node-not-ip`, `minor-contract-birth-unavailable`.
5. 정산서 수기 조정은 셋으로 나눈다. 이의 ID가 없거나 필요 없는데 붙었거나 사유 코드가 다르면 422 `settlement-adjustment-dispute-mismatch`, 이의가 열려 있지 않으면 409 `settlement-adjustment-dispute-not-open`, 이의 중인 정산서에 이의 없는 조정을 요청하면 409 `settlement-adjustment-dispute-in-progress`다.
6. `packages/platform/test/problem-types.test.ts`가 이름과 상태 코드를 차례로 넘기는 코드도 읽어, 한 이름이 두 상태 코드로 나가면 실패한다.

## 결과

- 좋아지는 점: 받는 쪽은 400이면 입력값을, 422면 이름이 가리키는 조건을, 409면 화면을 새로 읽어 고치면 된다.
- 잃는 점: 이미 422로 받던 요청 일부가 400이나 409로 바뀐다. 아직 출시 전이라 바깥에서 쓰는 곳은 없다.

## 고른 안과 버린 안

- (고름) 원인에 따라 400·422·409로 나누고 422에는 구체적인 이름을 붙인다.
- (버림) 모두 400으로 바꾸기: 결제 상점이 빠진 요청처럼 형식은 맞는 것까지 형식 오류로 알린다.
- (버림) 목록의 상태 코드를 422로 바꾸기: 이미 400으로 내는 170여 곳과 어긋난다.
