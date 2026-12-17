# 작업 계획: FIX-merch-cancel-503-2026-12-17 — 가상계좌 안내가 없는 결제를 읽다 굿즈 취소가 503이 되는 결함

- **묶음**: `FIX-merch-cancel-503-2026-12-17`(FR-014, FR-015, P-T61, P-T63, P-T79). **A등급**(돈). 계획 → 시험 → 시험 리뷰 → 구현 → 구현 리뷰(ADR-0381). 소유자 승인 "바로 다음에 고치기"(2026-12-17).
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/merch-cancel-1217`, 가지 `fix/merch-cancel-503-2026-12-17`, 기준 `9ad2b00fd`.
- **출처**: `docs/lanes/lane2-cleanup.md` 'FIX-va-refund-settle-2026-12-17 뒤에 남은 환불 작업' 1번, [FIX-va-refund-settle-2026-12-17](FIX-va-refund-settle-2026-12-17.md) §9 라.
- **정본**: docs/features/payment.md §6 '가상계좌·환불 계좌'(굿즈 취소·반품, '결제 상태 응답', `GetPayment` 서버)·§11 P-T60·P-T61·P-T63·P-T76·P-T79, docs/features/transfer-refund.md §3.1·§11 R-T43, [ADR-0315](../../adr/0315-merch-cancel-return-state-machine.md)(굿즈 취소), [ADR-0474](../../adr/0474-settle-prior-cancel-by-cancellation-id.md)(앞 취소의 반영을 새 환급의 끝으로 보지 않는다), `docs/api/proto/peaket/payment/v1/payment.proto` `GetPaymentResponse`(`virtual_account`·`virtual_account_paid`).
- **말 풀이**: '가상계좌 안내'는 `GetPayment` 답의 `virtual_account` 칸(은행·입금 계좌번호·입금 기한)이다. '없는 것'은 응답에 그 칸이 아예 없는 것이고, protobuf 로더가 그 칸을 JavaScript의 `null`로 채워 돌려준다. '대역'은 시험에서 진짜 대신 꽂는 가짜 부품이다. '503 `dependency-unavailable`'은 core-svc가 결제 서비스를 읽지 못했을 때 내는 '잠시 쓸 수 없음' 답이다.

## 계획

### 1. 목표와 비목표

- **목표**: 실제 payment-svc와 이은 굿즈 주문 취소가 카드와 가상계좌 모두 끝까지 된다(취소 접수 → 결제사 취소 → 환급 행·금액 일치). 그 첫 고리인 `GrpcMerchPayments.getPayment`가 응답에 가상계좌 안내가 없는 결제(카드, 입금이 끝난 가상계좌)를 읽을 때 `null`을 객체로 잘못 보고 던지지 않게 한다.
- **비목표**
  - 저장소 스키마·gRPC proto·API 계약·화면을 바꾸지 않는다.
  - payment-svc의 `getPaymentResponseOf` 답 모양(입금 대기일 때만 `virtual_account`를 싣는다)과 core-svc의 취소·환급 규칙(`MerchCancel`·`MerchRefundAccount`·`MerchRefundRetry`·`MerchUnclaimed`), `merch-orders-read`의 읽기 규칙은 바꾸지 않는다.
  - `docs/lanes/lane2-cleanup.md` 남은 작업 2번(회차 취소 환불 멈춤)과 `FIX-va-refund-settle-2026-12-17.md` §9의 다른 위험은 건드리지 않는다.

### 2. 재현

`FIX-va-refund-settle-2026-12-17` §9 라의 재현을 그대로 쓴다. core-svc의 실제 `GrpcMerchPayments`와 실제 payment-svc gRPC 서버를 이어 굿즈 주문을 하나씩 취소했다.

- 카드로 산 굿즈 주문 취소 → **503 `dependency-unavailable`**, 환급 행 0, 결제사 취소 0.
- 가상계좌로 산(입금이 끝난) 굿즈 주문 취소 → **503 `dependency-unavailable`**, 환급 행 0, 결제사 취소 0.
- 던져진 오류: `Cannot read properties of null (reading 'bank')`.
- `MerchCancel.run`이 `getPayment`를 감싼 try/catch에서 그 오류를 잡아 결제사 호출·DB 쓰기 전에 503으로 바꾼다(`services/core-svc/src/modules/shop/application/merch-cancel.ts:82-91`).
- 지금 굿즈 이음 시험 `services/payment-svc/test-int/merch-va-refund-settle.int.test.ts`는 `getPayment`만 정해진 답을 주는 대역으로 덮어 이 결함을 가린다(177~189행). 취소 호출은 실제 어댑터를 쓴다. 그래서 78개 시험이 통과해도 실제 payment-svc와 이으면 굿즈 취소가 전부 503이다.
- 기준 트리에서 새 단위 시험과 대역을 뺀 이음 시험이 실패하는 것은 시험 담당이 실행해 '실패 확인' 절에 적는다.

### 3. 원인

- `GrpcMerchPayments`는 설명자를 읽을 때 `defaults: true`를 준다(`grpc-payment.ts:26`). `@grpc/proto-loader`/protobufjs는 이 선택에서 값이 없는 메시지 칸을 `undefined`가 아니라 `null`로 돌려준다.
- payment-svc의 `getPaymentResponseOf`는 `detail.virtualAccount`가 없으면 `virtual_account` 칸을 싣지 않는다(`payment.grpc.ts:156-171`). proto 주석대로 입금 대기일 때만 가상계좌 안내를 싣고, 입금이 끝나거나 카드 결제면 칸이 없다(`payment.proto` `GetPaymentResponse.virtual_account`).
- 클라이언트 `getPayment`는 `const account = v.virtual_account as Record<string, unknown> | undefined;` 뒤에 `account === undefined ? undefined : str(account.bank)`로만 가른다(`grpc-payment.ts:196-199`). 실제 값은 `null`이라 조건이 거짓이 되고 `account.bank`를 읽다 `TypeError: Cannot read properties of null (reading 'bank')`가 난다. 함수가 async라 거절된 약속이 되어 부르는 쪽 catch에서 503이 된다.
- 가상계좌로 입금한 주문인지는 `virtual_account` 칸이 아니라 별도 불 칸 `virtual_account_paid`가 정한다. 그래서 '안내 칸이 없다'를 '가상계좌가 아니다'로 오해하면 안 된다(입금이 끝난 가상계좌도 안내 칸이 없고 `virtual_account_paid`는 참이다).

### 4. 판정

- **단위(어댑터)**: 실제 `paymentV1Payment` 설명자로 띄운 로컬 gRPC 서버가 `GetPaymentResponse`를 돌려줄 때, `virtual_account`가 없는 답(로더가 `null`로 디코드)을 `GrpcMerchPayments.getPayment`가 던지지 않고 `PaymentDetail`로 읽는다. `virtualAccount`는 `undefined`(없음)이고 `virtualAccountPaid`는 응답 값 그대로다(카드 거짓, 입금이 끝난 가상계좌 참). `virtual_account`가 있는 답은 지금처럼 `bank`·`accountNumber`·`dueAtMs`로 옮기고 빈 칸은 뺀다. `NOT_FOUND`는 지금처럼 `undefined`, 다른 gRPC 오류는 던진다.
- **이음(실제 어댑터+실제 payment-svc)**:
  - 카드 굿즈 주문: 계좌 없이 취소하면 202 `REFUNDED`, 환급 행 `REFUNDED`, 결제사 취소 1건이고 금액이 맞으며, 503이 아니다. 카드에 계좌를 보낸 요청은 지금처럼 결제사로 보내지 않는다.
  - 입금이 끝난 가상계좌 굿즈 주문: 계좌 없이 취소하면 422 `refund-account-required`·쓰기 0·결제사 취소 0이고, 계좌와 재인증을 갖춰 취소하면 202 `REFUNDED`·결제사 취소 1건이다. 끝에서 결제사 취소 합 = 결제 원장 누적 취소액 = 끝난 환급 행 합이다.
  - 어느 경우에도 503 `dependency-unavailable`과 그로 인한 환급 행 0·결제사 취소 0이 나오지 않는다.
- **회귀·범위**: 기존 P-T60 ⑤·P-T61·P-T63 시험과 `P-T79` ⑥·⑧·⑨ 전체가 그대로 통과한다. 바뀌는 제품 코드는 `grpc-payment.ts` 하나이고 계약·스키마·화면·정본 고침이 없다.
- **틀린 구현이 걸리는 곳**: `account === undefined`만 보는 지금 코드, `virtual_account`의 `null`을 빈 객체로 바꿔 `virtualAccount`를 싣는 코드, 안내 칸이 없다고 `virtualAccountPaid`를 거짓으로 덮는 코드는 위 단위·이음 시험에서 실패한다.

### 5. 설계

- 한 곳, `services/core-svc/src/modules/shop/adapters/grpc-payment.ts`의 `getPayment` 응답 해석만 고친다.
- `v.virtual_account`를 `typeof === 'object' && !== null && !Array.isArray(...)`일 때만 가상계좌 안내 객체로 본다. 그 밖(`undefined`, `null`, 문자열·수 같은 비객체)은 안내가 없는 것으로 본다.
- 안내가 없을 때는 지금처럼 `virtualAccount` 칸을 결과에 싣지 않는다(`...(account === undefined ? {} : ...)` 자리를 "객체가 아님" 조건으로 가른다). `bank`·`accountNumber`·`dueAtMs`는 지금처럼 `str`·`msOf`로 읽고 빈 값은 뺀다.
- `virtualAccountPaid: v.virtual_account_paid === true`는 그대로 둔다. `virtual_account` 안내 유무와 무관하다.
- `NOT_FOUND` → `undefined`, 그 밖 오류 던지기, 상태 문자열·`pg`·`orderId`·`depositDueAtMs` 해석은 그대로 둔다.
- 서버(`getPaymentResponseOf`)와 proto 주석은 정본(입금 대기일 때만 `virtual_account`)과 맞으므로 고치지 않는다. 다른 어댑터·서비스는 건드리지 않는다.
- 시험은 두 층으로 둔다: (1) 로컬 grpc-js 서버와 실제 payment proto로 어댑터 매핑을 보는 core-svc 단위 시험, (2) `merch-va-refund-settle.int.test.ts`에서 `getPayment` 대역을 걷어 내고 실제 어댑터로 카드·가상계좌 굿즈 취소→환불을 보는 이음 시험. 취소 호출 기록·멈춤 자리(`cancelCalls`·`beforeCancel`)를 위해 `payments` 바깥 대역이 `cancel`을 감싸는 것은 유지하되 `getPayment`는 실제 어댑터로 넘긴다(클래스 메서드를 펼쳐 쓰지 말고 위임한다: 사설 필드 `#client` 때문이다). `virtualAccountOrders` 집합은 시험이 취소 본문에 계좌를 싣는지 정하는 데 그대로 쓴다.

### 6. 손댈 파일

| 파일 | 고침 | 역할 |
| --- | --- | --- |
| `services/core-svc/src/modules/shop/adapters/grpc-payment.ts` | `getPayment`의 `virtual_account` 읽기: 객체(`null`·배열 아님)일 때만 안내로 보고, 아니면 없는 것으로 본다. 나머지 매핑·`virtualAccountPaid`·오류 처리 그대로 | impl |
| `services/payment-svc/test-int/merch-va-refund-settle.int.test.ts` | `getPayment` 대역(177~189행)을 걷어 내고 실제 `GrpcMerchPayments.getPayment`로 넘긴다. 결함 주석을 새 뜻으로 고친다. 기존 P-T79 ⑥·⑧·⑨ 시험이 실제 어댑터로 카드·가상계좌 취소→환불을 본다 | test |
| `services/core-svc/test/grpc-merch-payments.test.ts`(새) | P-T61 ① 세부 1: 실제 payment proto·로컬 grpc-js 서버로 `GrpcMerchPayments.getPayment`의 없는 안내(`virtual_account` 없음 → `null`)·있는 안내·`virtualAccountPaid` 참/거짓 매핑. `member-codes-grpc.test.ts`의 꼴 | test |

정본·계약·스키마·화면 고침은 없다. `docs/lanes/lane2-cleanup.md`와 `FIX-va-refund-settle-2026-12-17.md`도 이 묶음에서 고치지 않는다(기록 단계 몫).

### 7. 시험 목록

| 이름 | 파일 | 단언 | 정본 | 기준 트리(구현 전) |
| --- | --- | --- | --- | --- |
| `P-T61 ① 세부 1` `GrpcMerchPayments.getPayment`는 가상계좌 안내가 없는 답을 503 오류 없이 읽고 `virtualAccountPaid`를 그대로 옮긴다` | `services/core-svc/test/grpc-merch-payments.test.ts`(새) | ① 응답에 `virtual_account` 없음·`virtual_account_paid: false`(카드): 던지지 않고 `virtualAccount` 없음·`virtualAccountPaid: false` ② `virtual_account` 없음·`virtual_account_paid: true`(입금이 끝난 가상계좌): `virtualAccount` 없음·`virtualAccountPaid: true` ③ `virtual_account: { bank: '88', account_number: '110-222-333333', due_at }`: 은행·계좌번호·기한(ms)을 그대로 싣고 빈 칸은 뺀다, `virtualAccountPaid`는 별도 ④ `NOT_FOUND`는 `undefined`, 그 밖 오류는 던진다(회귀) | payment.proto `GetPaymentResponse`, payment §6 '결제 상태 응답'·§11 P-T60 ⑤·P-T61 ① | 실패(`getPayment`가 `Cannot read properties of null (reading 'bank')`로 거절) |
| `P-T79 ⑥ 세부 4`~`세부 10`(가상계좌 이음) | `services/payment-svc/test-int/merch-va-refund-settle.int.test.ts` | 기존 단언 그대로: 가상계좌 굿즈 항목 취소·계좌 다시 받기·환불이 실제 core-svc 어댑터와 payment-svc를 지나 202·환급 완료이고, 결제사 취소 합 = 원장 = 끝난 환급 행 합이다. 503·환급 0·결제사 0이 아니다 | payment §6 '굿즈', ADR-0315, ADR-0474 | 실패(취소 답이 503 `dependency-unavailable`) |
| `P-T79 ⑧ 세부 7 ㉱`·`⑧ 세부 8`·`⑧ 세부 9`·`⑧ 세부 13`(카드 이음) | 같음 | 기존 단언 그대로: 카드 굿즈 취소가 계좌 없이 202로 끝나고 결제사 취소 1건·정상 취소의 조회 0회이며, 업무 거절 뒤 새 취소는 새 ID·시도 0이다. 503이 아니다 | payment §6 '굿즈 취소·반품의 첫 구현', ADR-0315 | 실패(취소 답이 503) |
| `P-T79 ⑨ 세부 11 ㉰`(끝에서 끝까지 나머지) | 같음 | 기존 단언 그대로. `getPayment` 대역이 없어진 실제 어댑터에서도 통과한다 | ADR-0474 | 실패(첫 취소가 503) |
| `P-T61 ①`·`P-T63 ①` 기존 시험(회귀) | `services/core-svc/test/shop-cancel.http.test.ts`, `services/core-svc/test-int/shop-cancel.int.test.ts`, `services/core-svc/test/merch-orders-read.test.ts` | 메모리 대역 경로는 바뀌지 않는다. 가상계좌 계좌 없음 422·카드 계좌 없음 202·계좌 무시, `merch-orders-read`의 `GetPayment` 실패·없음 처리 그대로 | payment §6·§11 P-T61·P-T63·P-T60 ⑤ | 통과(회귀) |

### 8. 명령

```bash
corepack pnpm exec turbo run build --filter=@peaket/core-svc^... --filter=@peaket/payment-svc^... --filter=@peaket/pg-simulator
corepack pnpm --filter @peaket/core-svc test test/grpc-merch-payments.test.ts test/shop-cancel.http.test.ts test/merch-orders-read.test.ts
# Docker 잠금을 잡고(통합 시험은 Docker 엔진이 필요하다. 없으면 건너뛰지 않고 실패한다)
corepack pnpm --filter @peaket/payment-svc test:integration test-int/merch-va-refund-settle.int.test.ts
corepack pnpm --filter @peaket/core-svc test:integration test-int/shop-cancel.int.test.ts
corepack pnpm exec turbo run typecheck --filter=@peaket/core-svc --filter=@peaket/payment-svc
corepack pnpm lint
```

합치기 전에는 core-svc·payment-svc 통합 시험 전체와 이 서비스 원본을 띄우는 ops-svc 통합 시험을 돌린다(CLAUDE.md). 시험 담당은 기준 트리에서 단위 시험과 `merch-va-refund-settle.int.test.ts`를 먼저 돌려 실패를 확인한다.

## 실패 확인

- 구현 전 기준 트리(`9ad2b00fd` + 계획 `0db0e4469`, 제품 코드 고침 없음)에서 의존 패키지를 build한 뒤 새 시험과 `getPayment` 대역을 뺀 이음 시험을 돌렸다.
- 단위: `corepack pnpm --filter @peaket/core-svc exec vitest run test/grpc-merch-payments.test.ts` → 1 파일 1 시험 실패(`P-T61 ① 세부 1`), `TypeError: Cannot read properties of null (reading 'bank')`(`grpc-payment.ts:197`).
- 이음: Docker 잠금을 잡고 `corepack pnpm --filter @peaket/payment-svc test:integration test-int/merch-va-refund-settle.int.test.ts` → 1 파일 78 시험 모두 실패(78 failed, 18 unhandled errors), 굿즈 취소가 `503 dependency-unavailable`로 끝나 첫 시험은 `expected 'dependency-unavailable' to be 'REFUND_PENDING'`, 환급 행 0·결제사 취소 0이다. 기준 트리에서 예상대로 실패함을 확인했다(잠금은 놓았다).

## 시험 결과

- 구현: `services/core-svc/src/modules/shop/adapters/grpc-payment.ts` `getPayment`에서 `v.virtual_account`가 객체(`typeof === 'object' && !== null && !Array.isArray`)일 때만 가상계좌 안내로 보고, 그 밖(`null` 등)은 없는 것으로 본다. `virtualAccountPaid: v.virtual_account_paid === true`·나머지 매핑·오류 처리는 그대로다. 시험 파일은 고치지 않았다.
- 단위(새 시험): `corepack pnpm --filter @peaket/core-svc exec vitest run test/grpc-merch-payments.test.ts` → 1 파일 1 시험 통과(`P-T61 ① 세부 1`).
- 단위(회귀): `corepack pnpm --filter @peaket/core-svc exec vitest run test/merch-orders-read.test.ts` → 1 파일 6 시험 통과. `corepack pnpm --filter @peaket/core-svc exec vitest run test/shop-cancel.http.test.ts` → 1 파일 12 시험 통과(첫 묶음 실행에서 콜드 스타트로 `beforeAll` 훅 10초 시간 초과가 1건 났으나, 단독 재실행·훅 시간 60초 실행에서 12건 모두 통과. 제품 코드와 무관한 기동 지연).
- 의존 패키지 build: `corepack pnpm exec turbo run build --filter=@peaket/core-svc^... --filter=@peaket/payment-svc^... --filter=@peaket/pg-simulator` → 8 작업 성공.
- 이음(payment-svc, Docker 잠금 사용 후 놓음): `corepack pnpm --filter @peaket/payment-svc test:integration test-int/merch-va-refund-settle.int.test.ts` → 1 파일 78 시험 모두 통과(기준 트리 78 실패에서 통과로 바뀜).
- 이음(core-svc, Docker 잠금 사용 후 놓음): `corepack pnpm --filter @peaket/core-svc test:integration test-int/shop-cancel.int.test.ts` → 1 파일 22 시험 모두 통과.
- 타입 검사: `corepack pnpm exec turbo run typecheck --filter=@peaket/core-svc --filter=@peaket/payment-svc` → 14 작업 성공.
- 린트: `corepack pnpm lint` → 오류 없음(종료 코드 0).
- 시험 이의 없음.

## 리뷰

### 시험 리뷰

리뷰 담당 `merch-cancel-1217-review`, 2026-12-17, 대상 `9ad2b00fd..eedd2aef7`(계획 `0db0e4469`, 시험 `eedd2aef7`).

**판정: 통과. 시험을 고정한다(고정 커밋 eedd2aef7).**

- **단위 시험**(`services/core-svc/test/grpc-merch-payments.test.ts`): 실제 `paymentV1Payment` proto와 로컬 grpc-js 서버(기존 `member-codes-grpc.test.ts`와 같은 꼴), 실제 `GrpcMerchPayments.getPayment`를 쓴다. 기준 트리에서 돌려 `P-T61 ① 세부 1` 1건이 `TypeError: Cannot read properties of null (reading 'bank')`(`grpc-payment.ts:197`)로 실패함을 확인했다. `virtual_account` 없음(paid 거짓·참), 있는 답(은행·계좌번호·기한 `1_800_000_000_500`ms, 빈 칸 생략), `NOT_FOUND`→`undefined`, `INTERNAL` 거부, 호출 6건의 차례를 본다. plan이 든 틀린 구현 셋(`undefined`만 가르기, `null`을 `{}`로 바꿔 `virtualAccount` 싣기, 안내 없을 때 `virtualAccountPaid`를 거짓으로 덮기)은 모두 이 시험의 단언(`'virtualAccount' in ...` 거짓, `virtualAccountPaid` 참)과 이음 시험의 가상계좌 차례에 걸린다. proto 로더가 없는 칸을 `null`로, 빈 메시지를 `{}`로 디코드하고 `due_at`이 `1_800_000_000_500`ms가 됨도 실제 로더로 확인했다.
- **이음 시험**(`services/payment-svc/test-int/merch-va-refund-settle.int.test.ts`): 바뀐 곳은 `getPayment` 대역을 걷어 내고 실제 어댑터로 위임한 한 줄과 주석뿐이다. `cancelCalls`·`beforeCancel`을 위한 `cancel` 감싸기와 `virtualAccountOrders` 구동은 그대로다. `paidOrder`는 가상계좌에 `exported=true`인 `AWAITING_DEPOSIT` 사건과 `APPROVED` 상태를 넣고, payment-svc `getDetail`·`virtualAccountPaidOf`가 입금이 끝난 가상계좌에 `virtual_account_paid: true`(상태가 `APPROVED`라 `virtual_account` 없음)를, 카드에 거짓을 준다. `getPaymentResponseOf`도 `virtual_account`를 빼고 보내므로 실제 경계에서 결함을 지나며, 기준 트리에서 78건 모두 503으로 실패함은 기록과 코드로 맞다. 남은 `getPayment` 대역은 없다(`GetPaymentDetail`은 payment-svc 제품 코드다).
- **경로·꼬리말·이름**: 시험 커밋 `eedd2aef7`이 바꾼 파일은 시험 파일 둘과 계획 문서뿐이고, 꼬리말(`Role: test`, `Agent-Session`, `Agent-Model`, `Batch`)이 맞다. 시험 이름은 `P-T61 ① 세부 1`과 기존 `P-T79 ⑥·⑧·⑨ 세부 …` 번호를 달아 계획 §7 표와 맞고, 장부와 겹치는 새 충돌은 없다. `@peaket/core-svc` 타입 검사(`tsc --noEmit`)가 통과했다.
- 참고(고정을 막지 않는다): 단위 시험이 루프백 포트를 여는 것은 `peaket-test-antipatterns` TA-V08의 '주의'에 닿지만, 기존 gRPC 어댑터 단위 시험들이 쓰는 방식이고 계획 §5가 정한 층·꼴 그대로다. 계획 §7 표가 `P-T79 ⑧ 세부 7 ㉱`를 '카드 이음'으로만 적은 것은 실제 시험이 가상계좌·카드를 모두 돌리는 것보다 좁은 설명이지만 시험 내용에는 문제가 없다.

### 구현 리뷰

리뷰 담당 `merch-cancel-1217-implreview`, 2026-12-17, 대상 `f20d959ea`(시험 고정 `dbe207e49`, 계획 `0db0e4469`).

**판정: 통과. 고침 필요 없음.**

- **판정 기준과 구현 대조**: `grpc-payment.ts` `getPayment`가 `v.virtual_account`를 `typeof === 'object' && !== null && !Array.isArray`일 때만 안내 객체로 본다. `null`·비객체·배열은 안내 없음(`undefined`)으로 접어 `virtualAccount` 칸을 싣지 않고(단위 시험 ①·② `'virtualAccount' in ...` 거짓), `{}` 같은 빈 메시지는 객체라 `virtualAccount: {}`로 싣고 빈 칸을 뺀다(③). `virtualAccountPaid: v.virtual_account_paid === true`는 안내 유무와 상관없이 그대로 둔다(② 참 유지). `status`·`pg`·`orderId`·`depositDueAtMs`·`str`·`msOf` 매핑과 `NOT_FOUND`→`undefined`, 다른 오류 던지기(④)는 바뀌지 않았다. `git diff dbe207e49..f20d959ea --stat`의 바뀐 파일은 제품 `grpc-payment.ts` 하나와 계획 문서뿐이고 시험 파일은 0이다.
- **A등급 불변식**: 돈이 새로 두 번·덜 나가는 길은 없다. 이 고침은 결제 상세 읽기의 실패(실제 payment-svc 응답에서 `virtual_account`가 `null`일 때의 `TypeError`)를 없애 굿즈 취소의 정상 경로(카드·입금 끝난 가상계좌)를 연다. `virtual_account` 유무로 가상계좌 여부를 추측하지 않고 서버의 `virtual_account_paid`만 쓰므로 입금 끝난 가상계좌는 계좌 없이 취소하면 422 `refund-account-required`·쓰기 0·결제사 0, 계좌와 재인증을 갖추면 계좌를 결제사로 보내 환급한다. 카드에 온 계좌는 지금처럼 결제사로 보내지 않는다. 취소→환급의 기존 가드(`MerchCancel`·payment-svc 멱등·이중 환불 방지)는 건드리지 않았다.
- **동시 실행·되돌림·장애 경로**: 바뀐 것은 gRPC 응답 해석뿐이고 DB·트랜잭션·Outbox·차단기·데드라인(`min(deadlineMs, 300ms)`)은 그대로다. `NOT_FOUND`는 지금처럼 `undefined`, `UNAVAILABLE`·`DEADLINE_EXCEEDED`·`INTERNAL` 등 다른 오류는 그대로 던져 `MerchCancel`이 503 `dependency-unavailable`로, `MerchOrdersRead.paymentStatus`가 계좌 없는 `ACCEPTED`로 바꾸는 길도 그대로다. 실패를 '계좌 없음'으로 삼키는 새 길은 없다.
- **멱등**: `getPayment`는 읽기 전용이고, `cancel` 요청 칸(사슬 첫 취소 ID·`refundAttempt`·`distinctRefund`·`refundAccount`)과 환급 행·항목 자리 규칙은 바뀌지 않았다. 같은 요청 다시 오기·동시 요청의 동작은 그대로다.
- **시험이 덮지 않는 곳**: 계좌번호는 이전과 같은 `str(account.account_number)`로 읽고 어댑터는 로그를 남기지 않는다(계좌·결제 참조를 로그·오류 글에 싣지 않는 기존 규칙 그대로). `str`·`msOf`는 `null`·비객체에 안전하고 `account.bank`·`account_number`·`due_at` 읽기도 객체로 가른 뒤에만 한다. `getPayment`를 쓰는 곳은 `merch-cancel.ts`·`merch-orders-read.ts` 둘뿐이고, `merch-orders-read`는 `AWAITING_DEPOSIT`인데 답에 안내가 없으면 기존 시험(P-T60 ⑤, `merch-orders-read.test.ts:144`)대로 계좌 칸 없이 `AWAITING_DEPOSIT`을 돌려준다(전에는 던져 `ACCEPTED`로 갔다). 같은 꼴의 다른 payment gRPC 어댑터를 훑었다: purchase-svc 입금 안내(`grpc-payment-deposit.ts:59` `isObject`)·결제 취소(`grpc-payment-cancel.ts`·`grpc-payment-cancellations.ts`, `virtual_account_paid`만 읽음)와 `sources.ts`·`identity-member-codes.ts`는 `null`을 `?.`·`isObject`로 막고 있어 같은 결함이 없다.
- **자주 놓친 결함**: 세 상태(안내 없음 `null`·빈 메시지 `{}`·값 있는 안내)와 `virtual_account_paid` 참/거짓, `NOT_FOUND`/`INTERNAL`을 단위 시험이 모두 단언한다. 계획 §4가 든 틀린 구현 셋(`undefined`만 가르기, `null`을 `{}`로 바꿔 싣기, 안내 없을 때 `virtualAccountPaid`를 거짓으로 덮기)은 시험 ①·②·③에 걸린다. 시험은 실제 proto 설명자·로컬 grpc-js 서버·실제 어댑터를 써서 `null` 디코드 경로를 가짜 답으로 덮지 않는다. 이 리뷰에서 `grpc-merch-payments.test.ts`·`merch-orders-read.test.ts`를 돌려 2파일 7시험 통과를 다시 확인했다(통합 시험·타입 검사·린트는 구현 담당의 '시험 결과' 기록을 읽었다).

**지적 표**

| ID | 등급 | 파일:줄 | 무엇이 언제 잘못되나 | 이 커밋인가 | 재현 | 고칠 방향과 역할 |
| --- | --- | --- | --- | --- | --- | --- |
| 없음 | | | | | | |

**확인했으나 문제 없음**: 여섯 관점(판정 기준 대조, A등급 불변식, 동시 실행·장애 경로, 멱등, 시험이 덮지 않는 곳, 자주 놓친 결함) 모두 지적 없음.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | merch-cancel-1217-plan | deepseek-v4.1-flash | 2026-12-17T19:43+09:00 | 2026-12-17T19:54+09:00 |
| test | merch-cancel-1217-test | deepseek-v4.1-flash | 2026-12-17T19:56+09:00 | 2026-12-17T20:25+09:00 |
| review | merch-cancel-1217-review | deepseek-v4.1-flash | 2026-12-17T20:27+09:00 | 2026-12-17T20:37+09:00 |
| impl | merch-cancel-1217-impl | deepseek-v4.1-flash | 2026-12-17T20:39+09:00 | 2026-12-17T20:52+09:00 |
| review | merch-cancel-1217-implreview | deepseek-v4.1-flash | 2026-12-17T20:53+09:00 | 2026-12-17T20:58+09:00 |
