# CONTRACT-breaks-2026-12-24: 푸시를 막는 계약 깨짐 정리

푸시하면 CI(원격 저장소의 자동 검사)의 `contract-check`가 '예전 계약을 깨는 변경'을 막는다. 무엇이 걸리는지 실제 도구로 세고, 고칠 것은 고치고, 일부러 깬 것은 소유자가 승인만 하면 되게 적어 둔다. 무시 목록은 아직 고치지 않았다.

## 결론

- 걸린 것은 38건이다. 원격 `develop`과 견주면 18건, 마지막 출시 태그 v1.0.0과 견주면 그 18건에 20건이 더해진다.
- 2건은 호환되게 고쳤다. 남은 36건은 모두 결정 기록(ADR)이 있는 의도한 깨짐이고, 소유자 승인이 필요하다.
- 아래 36줄을 무시 목록에 넣으면 두 기준 모두 통과한다. 실제 도구에 임시 사본으로 넣어 확인했다(깨짐 0건).
- 승인 종류 20건은 이미 올라간 `develop`에 있다. 2026-12-18 CI(실행 50238876597)도 v1.0.0과 견주는 이 검사에서 실패했다.
- 계약만 풀어서는 CI가 초록이 되지 않는다. 다른 빨강은 '푸시하면 막힐 다른 검사'에 있다.

## 확인한 방법

- CI와 같은 이미지(oasdiff 1.34.1, AsyncAPI CLI 6.2.2)가 이 PC에 있어 `node tools/ci/contract-breaking.mjs --target origin/develop`을 그대로 돌렸다. 내려받은 것은 없다.
- 사건 계약(AsyncAPI)은 깨짐이 없다. `DataAccessed`의 `targetKind`에 `SHIPPING_LIST` 등이 더해졌다는 경고만 있고 막지 않는다.
- Avro 스키마를 v1.0.0과 견주는 검사도 통과했다.

## 고친 것: 공연 검색의 공연장 필터(2건)

- `GET /v1/search`의 `placeId`가 글자 하나에서 배열로 바뀌어 걸렸다. 근거가 되는 ADR은 찾지 못했다.
- 계약을 v1.0.0과 같은 글자 형으로 되돌렸다. 여러 곳은 전처럼 쉼표로 이어 보낸다. 50곳 상한은 core-svc가 세어 400으로 답한다.
- 함께 고친 결함: 화면은 여러 곳을 `placeId=a&placeId=b`로 보내고 있었다. 계약은 `placeId=a,b`다. 이제 계약대로 보낸다.
- 개발용 가짜 API도 쉼표 목록을 읽게 했다.

## 승인이 필요한 의도한 깨짐(36건)

추천은 일곱 묶음 모두 승인이다. 줄은 `docs/api/breaking/openapi-ignore.txt` 끝에 그대로 붙이고 `<승인한 날>`만 바꾼다. PR로 올리면 `breaking-approved` 라벨도 있어야 한다. `develop`에 바로 푸시하면 라벨은 보지 않는다.

### 가. 스태프 경로가 팬 쿠키를 받지 않는다(8건, ADR-0490)

팬 계정과 현장 스태프 계정을 나눈 보안 결정이다. 팬 쿠키를 다시 받으면 결정이 무너진다. 지금 부르는 곳은 `apps/web`의 스태프 화면이고 스태프 쿠키를 쓴다. **추천: 승인.**

```text
POST /v1/device-approval-lookups the endpoint scheme security `fanCookie` was removed from the API  # 이유: 현장 스태프 계정·세션을 팬과 나누고 스태프 전용 쿠키로만 부르게 했다(ADR-0490 결정 2·3, FR-046). 부르는 화면(apps/web 스태프 화면)과 identity-svc를 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/device-approvals the endpoint scheme security `fanCookie` was removed from the API  # 이유: 현장 스태프 계정·세션을 팬과 나누고 스태프 전용 쿠키로만 부르게 했다(ADR-0490 결정 2·3, FR-046). 부르는 화면(apps/web 스태프 화면)과 identity-svc를 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
GET /v1/identity/scanner-sessions the endpoint scheme security `fanCookie` was removed from the API  # 이유: 현장 스태프 계정·세션을 팬과 나누고 스태프 전용 쿠키로만 부르게 했다(ADR-0490 결정 2·3, FR-046). 부르는 화면(apps/web 스태프 화면)과 identity-svc를 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
DELETE /v1/identity/scanner-sessions/{sessionId} the endpoint scheme security `fanCookie` was removed from the API  # 이유: 현장 스태프 계정·세션을 팬과 나누고 스태프 전용 쿠키로만 부르게 했다(ADR-0490 결정 2·3, FR-046). 부르는 화면(apps/web 스태프 화면)과 identity-svc를 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
GET /v1/staff-assignments the endpoint scheme security `fanCookie` was removed from the API  # 이유: 현장 스태프 계정·세션을 팬과 나누고 스태프 전용 쿠키로만 부르게 했다(ADR-0490 결정 2·3, FR-046). 부르는 화면(apps/web 스태프 화면)과 identity-svc를 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/staff-invitation-acceptances the endpoint scheme security `fanCookie` was removed from the API  # 이유: 현장 스태프 계정·세션을 팬과 나누고 스태프 전용 쿠키로만 부르게 했다(ADR-0490 결정 2·3, FR-046). 부르는 화면(apps/web 스태프 화면)과 identity-svc를 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/staff-invitation-lookups the endpoint scheme security `fanCookie` was removed from the API  # 이유: 현장 스태프 계정·세션을 팬과 나누고 스태프 전용 쿠키로만 부르게 했다(ADR-0490 결정 2·3, FR-046). 부르는 화면(apps/web 스태프 화면)과 identity-svc를 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/staff-invitation-rejections the endpoint scheme security `fanCookie` was removed from the API  # 이유: 현장 스태프 계정·세션을 팬과 나누고 스태프 전용 쿠키로만 부르게 했다(ADR-0490 결정 2·3, FR-046). 부르는 화면(apps/web 스태프 화면)과 identity-svc를 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
```

### 나. 팬 계정 요약에서 `hasStaffAssignment`를 뺐다(2건, ADR-0490)

v1.0.0의 웹은 이 칸으로 '현장 근무' 메뉴를 보였다. 지금은 `apps`에 읽는 곳이 없다. 칸을 되살리면 팬 화면에 스태프 정보가 다시 실린다. **추천: 승인.**

```text
GET /v1/identity/me removed the required property `hasStaffAssignment` from the response with the `200` status  # 이유: 팬 계정 요약에서 스태프 배정 여부를 뺐다(ADR-0490 결정 3, FR-046). v1.0.0의 웹은 읽었지만 지금 웹은 읽지 않는다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/identity/signup-completions removed the required property `hasStaffAssignment` from the response with the `200` status  # 이유: 팬 계정 요약에서 스태프 배정 여부를 뺐다(ADR-0490 결정 3, FR-046). v1.0.0의 웹은 읽었지만 지금 웹은 읽지 않는다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
```

### 다. 본인확인 목적에 `CONTACT`를 더했다(2건, ADR-0503)

주문서의 휴대폰 인증이다. `CONTACT`로 시작한 화면에만 돌아온다. **추천: 승인.**

```text
GET /v1/identity/verifications/{verificationId}/result added the new `CONTACT` enum value to the `purpose` response property for the response status `200`  # 이유: 주문서 [휴대폰 인증]의 목적 값 CONTACT를 더했다(ADR-0503, FR-002). CONTACT로 시작한 본인확인에만 나오고 이 값을 읽는 apps/web을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/identity/verifications/{verificationId}/result added the new `CONTACT` enum value to the `purpose` response property for the response status `200`  # 이유: 주문서 [휴대폰 인증]의 목적 값 CONTACT를 더했다(ADR-0503, FR-002). CONTACT로 시작한 본인확인에만 나오고 이 값을 읽는 apps/web을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
```

### 라. 승인 업무에 운영 결제 도구 종류 둘을 더했다(20건, ADR-0477)

환불 재전송과 원장 정리다. 읽는 곳은 관제 콘솔의 승인 화면(`apps/console-host/src/pages/cs-approvals`)뿐이고 두 값을 안다. 경로 열 곳이 같은 모양을 써서 20줄이 됐다. **추천: 승인.**

```text
PUT /v1/ops/admin-accounts/{adminAccountId}/role added the new `PAYMENT_LEDGER_CORRECTION` enum value to the `kind` response property for the response status `202`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
PUT /v1/ops/admin-accounts/{adminAccountId}/role added the new `PAYMENT_REFUND_RESEND` enum value to the `kind` response property for the response status `202`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
GET /v1/ops/approval-requests added the new `PAYMENT_LEDGER_CORRECTION` enum value to the `items/items/kind` response property for the response status `200`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
GET /v1/ops/approval-requests added the new `PAYMENT_REFUND_RESEND` enum value to the `items/items/kind` response property for the response status `200`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/ops/approval-requests added the new `PAYMENT_LEDGER_CORRECTION` enum value to the `kind` response property for the response status `201`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/ops/approval-requests added the new `PAYMENT_REFUND_RESEND` enum value to the `kind` response property for the response status `201`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
GET /v1/ops/approval-requests/{approvalId} added the new `PAYMENT_LEDGER_CORRECTION` enum value to the `kind` response property for the response status `200`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
GET /v1/ops/approval-requests/{approvalId} added the new `PAYMENT_REFUND_RESEND` enum value to the `kind` response property for the response status `200`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/ops/approval-requests/{approvalId}/approvals added the new `PAYMENT_LEDGER_CORRECTION` enum value to the `kind` response property for the response status `200`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/ops/approval-requests/{approvalId}/approvals added the new `PAYMENT_REFUND_RESEND` enum value to the `kind` response property for the response status `200`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/ops/approval-requests/{approvalId}/withdrawals added the new `PAYMENT_LEDGER_CORRECTION` enum value to the `kind` response property for the response status `200`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/ops/approval-requests/{approvalId}/withdrawals added the new `PAYMENT_REFUND_RESEND` enum value to the `kind` response property for the response status `200`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/ops/cases/{caseId}/system-refund added the new `PAYMENT_LEDGER_CORRECTION` enum value to the `kind` response property for the response status `201`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/ops/cases/{caseId}/system-refund added the new `PAYMENT_REFUND_RESEND` enum value to the `kind` response property for the response status `201`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/ops/fraud-cases/{caseId}/action-requests added the new `PAYMENT_LEDGER_CORRECTION` enum value to the `kind` response property for the response status `201`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/ops/fraud-cases/{caseId}/action-requests added the new `PAYMENT_REFUND_RESEND` enum value to the `kind` response property for the response status `201`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/ops/promoters/{promoterId}/contract-term-changes added the new `PAYMENT_LEDGER_CORRECTION` enum value to the `kind` response property for the response status `202`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/ops/promoters/{promoterId}/contract-term-changes added the new `PAYMENT_REFUND_RESEND` enum value to the `kind` response property for the response status `202`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/ops/settlements/{statementId}/adjustments added the new `PAYMENT_LEDGER_CORRECTION` enum value to the `kind` response property for the response status `202`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
POST /v1/ops/settlements/{statementId}/adjustments added the new `PAYMENT_REFUND_RESEND` enum value to the `kind` response property for the response status `202`  # 이유: 운영 결제 도구의 승인 종류 둘을 더했다(ADR-0477 결정 1·5, FR-047). 읽는 쪽은 관제 콘솔뿐이고 화면·생성물을 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
```

### 마. 굿즈 배송지를 한 칸으로 줄였다(2건, ADR-0531)

저장된 주소에서 우편번호와 상세 주소를 다시 나눌 수 없다. v1.0.0에는 이 경로의 서버도 부르는 화면도 없었다. **추천: 승인.**

```text
GET /v1/partner/merch-orders/{orderId}/delivery removed the optional property `addressDetail` from the response with the `200` status  # 이유: 배송지를 address 한 칸으로 준다(ADR-0531 결정 3, SCR-023). v1.0.0에는 이 경로의 서버와 부르는 화면이 없었다. 소유자 승인 <승인한 날>(breaking-approved)
GET /v1/partner/merch-orders/{orderId}/delivery removed the required property `postalCode` from the response with the `200` status  # 이유: 배송지를 address 한 칸으로 준다(ADR-0531 결정 3, SCR-023). v1.0.0에는 이 경로의 서버와 부르는 화면이 없었다. 소유자 승인 <승인한 날>(breaking-approved)
```

### 바. 정산 대기 금액이 `null`일 수 있다(1건, ADR-0525)

읽지 못한 금액을 0원으로 보이지 않으려는 결정이다. 읽는 곳은 파트너 콘솔의 정산 화면뿐이고 `null`을 다룬다. 칸을 아예 빼는 방법이면 호환되지만 ADR이 `null`로 정했고 서버 시험도 그 값을 본다. **추천: 승인.**

```text
GET /v1/partner/product-settlements the response property `awaitingSettlementAmount` became nullable for the status `200`  # 이유: 대기 금액을 읽지 못하면 0이 아니라 null을 준다(ADR-0525 결정 3, FR-062). 읽는 쪽은 파트너 콘솔뿐이고 null을 다루게 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
```

### 사. 상품 만들기가 멱등 키를 꼭 받는다(1건, ADR-0525)

멱등 키는 같은 요청을 두 번 보내도 한 번만 처리하게 하는 번호표다. 선택으로 바꾸면 상품이 둘이 되는 길이 다시 열린다. 부르는 곳은 파트너 콘솔뿐이고 키를 보낸다. **추천: 승인.**

```text
POST /v1/partner/products added the new required `header` request parameter `idempotency-key`  # 이유: 상품 만들기를 다시 보내도 상품이 둘이 되지 않게 멱등 키를 꼭 받는다(ADR-0525 결정 5, FR-024). 부르는 쪽은 파트너 콘솔뿐이고 키를 보내게 같이 고쳤다. 운영 배포가 없어 옛 화면이 없다. 소유자 승인 <승인한 날>(breaking-approved)
```

## `x-extensible-enum`으로 바꾸지 않은 까닭

- 다·라 묶음의 열거를 '앞으로 늘 수 있는 값' 표시로 바꿔 도구에 넣어 봤다. 도구는 그 바꿈도 깨짐(`response-property-became-not-enum`)으로 막는다.
- 승인할 줄은 22줄에서 12줄로 줄지만 없어지지 않는다. 대신 생성된 타입이 정해진 값 목록에서 아무 글자로 넓어진다.
- 앞으로도 승인 종류가 자주 늘 것 같으면 그때 한 번 승인하고 바꾸는 편이 낫다. 이번에는 권하지 않는다.

## 푸시하면 막힐 다른 검사

2026-12-24에 이 가지에서 본 것이다. 원격 `develop`의 마지막 CI 두 번(실행 50238876597·50243931799)도 이미 빨갛다.

### 남은 빨강

| 검사 | 무엇이 막히나 | 할 일 |
| --- | --- | --- |
| `contract-check` | 위의 36건 | 소유자 승인 뒤 줄을 붙인다 |
| `security-scan`의 비밀 탐지 | 이미 올라간 커밋 `baa60f2d8`·`eb73233a1` 둘. 그 커밋에서 비밀처럼 보이는 것은 시험용 멱등 키 이름(`cancel-refund-chain-a1` 꼴)이라 오탐으로 보인다. 어느 줄이 걸렸는지는 CI 보고서로 확인하지 못했다 | 줄을 확인한 뒤 `tools/ci/gitleaks.toml`의 시험 가짜 값 목록에 그 값만 더한다. 보안 검사 설정이라 이번에 고치지 않았다 |
| `migration-check`의 `n1` | 새 마이그레이션 넷이 `ADD CONSTRAINT`를 `NOT VALID` 없이 쓴다: core `0086`, identity `0046`·`0047`, ticket `0028` | 아래 '마이그레이션' |
| `migration-check`의 Squawk | 이미 올라간 ops `0070`의 3행(제약 지우기)과 41행(`CONCURRENTLY` 없는 색인). 새 마이그레이션도 더 걸릴 수 있다 | 아래 '마이그레이션' |
| `lint-guard` | `apps/partner/src/_pages/event-wizard/ui/wizard.test.screen.mjs` 62행이 보안 규칙을 주석으로 끈다 | 예외를 늘리지 말고, 흉내 메서드 둘을 공용 시험 실행부에 넣고 주석을 지운다 |
| `tools-check`의 `F0410P ③` | `tools/ci/alert-check.test.mjs` 559행은 경보 규칙 시험 파일을 18개로 기대하는데 지금 19개다. `cf5dba1e1`이 하나를 더했다 | 시험의 수를 19로 고친다 |
| `tools-check`의 `BAS-010 LOCK ⑧ ㉯` | `tools/ci/git-fixture.mjs`의 `git`이 출력 1MB까지만 받는데, 저장소 파일 목록이 1.11MB로 커져 실패한다. 원격 `develop`은 1.04MB라 아직 통과한다 | `spawnSync`에 `maxBuffer`를 넉넉히 준다 |

**마이그레이션.** 이 파일들은 로컬 DB에 이미 적용했다면 내용을 바꿀 수 없다(적용한 파일이 바뀌면 도구가 멈춘다, ADR-0525 '결과'). Squawk에는 파일별 예외 표(`tools/ci/squawk-exceptions.json`)가 있지만 그 표는 '새 마이그레이션은 예외 없이 통과해야 한다'고 적는다. `n1` 검사에는 예외 표가 없다. 그래서 둘 다 소유자가 정해야 한다. 추천은 '운영 DB가 아직 없으니 지금 파일을 예외로 받고 다음 것부터 지킨다'이다. Squawk는 이 PC에 없어 새 마이그레이션 30개를 도구로 확인하지 못했다. 제약이나 색인을 다루는 파일은 core `0086`·`0089`·`0091`·`0093`, identity `0046`·`0047`, ops `0073`·`0077`, payment `0045`·`0050`, ticket `0027`·`0028`이다.

### 역할 확인(`roles-check`)

CI에는 없고, 에이전트가 원격 `develop`에 올릴 때 훅이 돌린다. 실패하면 소유자에게 묻는다. `origin/develop`부터 이 가지까지 228건이 실패한다. 모두 지난 절차의 묶음이다.

| 묶음 | 실패 |
| --- | --- |
| WEB-FIXES-2026-12-21 | 146 |
| CONSOLE-REAL-VALUES-2026-12-22 | 37 |
| WEB-0503-0505-2026-12-22 | 18 |
| PARTNER-INVITE-2026-12-22 | 8 |
| 합치기 커밋 둘(`590f8a28d`·`76813027d`, 꼬리말 없음) | 8 |
| DEVSTACK-2026-12-21 | 4 |
| FIX-devstack-read-restart-2026-12-22 | 3 |
| FIX-hold-false-end-2026-12-22 | 2 |
| RECORD-roles-exception-2026-12-23 | 1 |
| DOCS-return-shipping-fee-2026-12-24 | 1 |

훅은 커밋 `76813027d`까지 쌓인 실패를 따지지 않는다(ADR-0516 결정 4). 그래서 훅이 묻는 수는 228보다 적다.

커밋을 고쳐 쓰지 않으면 없어지지 않는다. 추천은 푸시할 때 이 묶음들을 한 번에 예외로 받아들이는 것이다. 관제 콘솔·파트너 초대 두 묶음은 소유자가 이미 예외로 받아들였다(커밋 `8adf4d536`).

### 통과한 것

- 계약 생성물 대조, `packages/contracts` 시험 69개, `packages/api-client` 시험 159개, Avro 견주기(v1.0.0)
- core-svc 검색 시험 21개, 웹 검색·가짜 API 시험, core-svc·web 타입 검사, 관제 콘솔 `R-T13 ②`(지난 CI의 빨강)
- `pnpm lint`, 문서 점검, 게이트웨이 라우트 대조와 시험, 계약 깨짐 도구 시험
- `tools-check`의 정적 검사(경보·메시·관측 설정·수집기·접근 로그·증거 보존·Kyverno·대시보드·Kafka·Docker 시간·판 하한·워크플로·코드 소유자·출시 범위·작업 공간·신뢰 예외)
- `migration-check`의 `check`·`roles`, 앱 역할 권한, `terraform fmt`

### 확인하지 못한 것

- `kind`(로컬 클러스터), 이미지 빌드, `web`의 브라우저 검사, 서비스 통합 시험 전체, CodeQL, 취약점 검사, `gitops-check`(Helm이 이 PC에 없다)는 돌리지 않았다.
- 지난 CI에서 빨갛던 v0 이미지는 `1aa4ff5a9`가 Dockerfile을 고쳤다. 그 까닭을 보는 시험(CIFIXMQ ①)은 지금 통과한다. 이미지 자체는 빌드하지 않았다.
- 지난 CI의 `payment-grpc` 통합 시험 실패(표 하나가 더 있음)는 그 뒤 `b862e4c01`이 같은 시험을 고쳤다. 다시 돌려 보지는 않았다.
- `tools/ci` 시험은 이름 차례로 `changes.test.mjs` 앞까지 돌았다. 그 파일이 10분 넘게 끝나지 않아 다른 갈래에 자리를 넘기려고 멈췄다. 뒤 파일 가운데 `contract-breaking`·`dockerfile-workspace-deps`만 따로 돌려 통과했다.
- 견준 기준은 `origin/develop`이다. 실제 푸시에서는 CI가 끝까지 돈 마지막 실행의 커밋을 기준으로 고르므로 다를 수 있다.
