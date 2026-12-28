# ADR-0503: 주문 연락처는 계정에 등록한 휴대폰 번호로 고정하고, 없으면 주문서에서 휴대폰 인증으로 등록한다

- **상태**: 채택(2026-12-21, 소유자 결정). 2026-12-28: 결정 3·4의 '주문서에서 저장'은 [ADR-0631](0631-signup-identity-verification-one-year.md)이 바꾼다(가입 때 저장, 지우기 없음).
- **관련**: POL-023(수집 항목), ADR-0202(계정 요약에 개인정보 싣지 않음), ADR-0203(프로필), [docs/features/identity.md](../features/identity.md) §5·§9.1 '연락처 가명', [docs/features/payment.md](../features/payment.md)(주문 예매자 칸), `services/identity-svc/src/modules/verification/application/confirm-verification.ts`, `services/identity-svc/src/modules/session/inbound/recipient-query.grpc.ts`, `services/purchase-svc/src/modules/booking/application/create-order.ts`, `services/core-svc/src/modules/shop/application/create-merch-order.ts`, `apps/web/src/_pages/checkout/ui/CheckoutLive.tsx`, `apps/web/src/_pages/shop-checkout/ui/ShopCheckoutLive.tsx`, `deploy/platform/mesh/policies.yaml`·`port-allow.yaml`.
- **관련 ID**: FR-008, FR-014, POL-023, SCR-011, SCR-015, SCR-006.

## 맥락

- 티켓 주문서(SCR-011)의 예매자 휴대폰 번호와 굿즈 주문서(SCR-015)의 받는 분 연락처는 팬이 아무 번호나 적을 수 있었다. 발권·배송 알림이 다른 번호로 가거나, 다른 계정 주문과 견주는 연락처 가명(identity §9.1)이 흐려진다.
- 소유자가 "주문 연락처는 계정에 등록한 연락처로 고정하자. 등록한 연락처가 없으면 마이페이지로 보내지 말고 연락처 칸 옆 [휴대폰 인증]으로 그 자리에서 인증하고, 인증된 번호를 계정의 휴대폰 정보로 등록해 쓰자"고 정했다(2026-12-21). 방식은 "서버가 채움"을 골랐다(화면만 막으면 개발자 도구로 바꿀 수 있다).
- 지금 계정 번호(`account.phone`)는 가입 때 휴대폰 번호 수집(선택 동의 `PRIVACY_PHONE`)에 동의한 팬만 있다. 휴대폰 본인확인 결과의 번호는 연락처 가명 계산에만 쓰고 버린다. 브라우저는 계정 번호를 가린 값(`phoneMasked`)으로만 받는다(ADR-0202·0203). 서비스 사이에서 원문 번호를 주는 길은 `RecipientQueryService.BatchGetRecipients(include_phone)` 하나이고 알림 발송기만 부른다.

## 결정

1. **주문을 만드는 서버가 연락처를 채운다.** purchase-svc(`POST /v1/orders`)는 예매자 휴대폰을, core-svc(`POST /v1/shop/orders`)는 택배 받는 분 연락처를 identity-svc의 계정 번호로 넣는다. 요청 본문의 번호(`buyer.phone`·`delivery.recipientPhone`)는 받더라도 쓰지 않는다. 계정 번호가 없거나 탈퇴·병합 계정이면 422 `contact-required`로 주문을 만들지 않는다. identity-svc가 답하지 않으면 503 `contact-unavailable`이다(주문을 다른 번호로 만들지 않는다).
2. **원문 번호 읽기 권한을 넓힌다.** `BatchGetRecipients`의 호출자 목록에 purchase-svc와 core-svc(API)를 더한다(내부 gRPC 토큰의 호출자 확인과 메시 정책 둘 다). 주문 서버는 `include_phone`만 켜고 한 계정씩 묻는다. 번호는 주문 행에만 남기고 로그·지표에 싣지 않는다.
3. **새 본인확인 목적 `CONTACT`.** 주문서의 [휴대폰 인증]은 목적 `CONTACT`로 본인확인을 시작한다. 본인확인한 계정은 같은 사람이어야 하고(REVERIFY와 같은 판정), 아직 안 한 계정은 첫 본인확인과 같이 기록을 만든다. VERIFIED로 끝나고 기관이 번호를 주면, 같은 트랜잭션에서 그 번호를 `account.phone`에 쓰고 휴대폰 번호 수집 동의(`PRIVACY_PHONE`, 지금 고지 판)를 남긴다. 기관이 번호를 주지 않거나 국내 휴대폰 꼴이 아니면 FAILED다. 다른 목적(FIRST·REVERIFY·BOOTH·MINOR_CONTRACT)의 번호는 지금처럼 저장하지 않는다.
4. **동의 고지.** [휴대폰 인증] 바로 아래에 "인증한 휴대폰 번호를 계정 연락처로 저장하고 주문 알림에 씁니다(휴대폰 번호 수집 동의)"를 둔다. 누르는 것이 그 동의다. 계정 설정에서 동의를 철회하면 지금처럼 번호를 지운다(그 뒤 주문은 다시 인증해야 한다).
5. **화면.** 두 주문서의 연락처 칸은 계정 번호의 가린 값을 바꿀 수 없게 보인다(입력 칸이 아니고 초점도 받지 않는다). 번호가 없으면 칸 자리에 [휴대폰 인증]과 고지를 두고, 결제 버튼은 "휴대폰 인증으로 연락처를 등록해 주세요"를 이유로 막는다. 인증이 끝나면 프로필을 다시 읽어 가린 번호로 바꾼다.

## 버린 안

- **화면에서만 고정한다**: 서버가 받은 값을 그대로 쓰면 고정이 아니다.
- **본인확인 번호를 늘 저장한다(FIRST·REVERIFY 포함)**: 수집 동의 없이 번호가 쌓인다. 주문 연락처가 필요한 순간에만 고지하고 저장한다.
- **마이페이지에서 등록하게 보낸다**: 소유자가 주문 흐름을 끊지 않게 하라고 했다. 또 지금 프로필 고치기(`PATCH /v1/identity/profile`)는 계약만 있고 구현이 없다.
- **브라우저에 원문 번호를 준다**: ADR-0202·0203의 가린 값 원칙을 깨고, 서버가 채우면 필요가 없다.

## 결과

- 주문의 예매자·받는 분 번호는 늘 그 계정의 등록 번호다. 선물처럼 다른 사람이 받는 택배도 주문한 사람 번호로 연락한다(소유자 결정).
- 주문 경로에 identity-svc 조회가 하나 는다(purchase-svc는 이미 본인확인 상태·연락처 가명을 같은 서비스에 묻는다). 데드라인은 purchase-svc 150ms·core-svc 300ms [가정]이고, purchase-svc는 따로인 차단기(`identity-svc-account-phone`)로 감싼다. identity-svc가 답하지 않으면 주문을 만들지 않으므로(503), 그동안은 주문도 멈춘다. 받아들인 대가다(다른 번호로 주문을 만들지 않는다).
- identity 주소가 없는 local·ci 조립(purchase-svc)과 메모리 조립(core-svc)은 예전처럼 본문 번호를 쓴다(시험 대역). 운영 쪽 조립은 늘 계정 번호다.
- 메시 원천(`deploy/platform/mesh/port-allow.yaml`)과 생성 정책, `docs/api/proto/README.md` §3, identity.proto 머리 주석에 호출자를 더했다. 같은 때 원천에 빠져 있던 `PurchaseQuotaService`(queue-svc만, ADR-0498)도 더했다.
- 시험: I-T94(identity 단위·통합), P-T81(purchase-svc), P-T82(core-svc), 화면 `entities/me/contact-model.test.mjs`(ADR-0503 ①~③).
- 계약: 주문 두 경로의 번호 칸 설명과 422·503, `VerificationStart`·`VerificationResult`의 목적에 `CONTACT`를 더한다. identity DB는 `verification_attempt.purpose` 검사에 `CONTACT`를 더한다(마이그레이션).
- 정본 갱신: identity §5(본인확인 목적)·§9.1, payment(주문 예매자 칸), data.md(`account.phone` 출처), d5 SCR-011·SCR-015, 보안 추적 표(identity·frontend).
