# ADR-0428: payment-svc는 라벨 키 pay를 공용 라벨 키 링으로, 가상계좌 번호 필드 키를 KMS 데이터 키로 받는다

- **상태**: 채택(2026-12-04, 추천 적용, F-09-9 계획 [docs/review/plans/F-09-9.md](../review/plans/F-09-9.md), BUILD_ORDER HOT-146). [ADR-0195](0195-admin-totp-seed-envelope-direct-kms.md)의 봉투(KMS 데이터 키를 바로 쓴다)를 가상계좌 번호에도 쓴다. 그래서 secrets-and-keys '가상계좌 번호 필드 암호화 키' 행과 docs/security/asvs/payment.md 11.2.1·11.3.1의 'AWS Encryption SDK로 한다'는 이 ADR의 수단으로 바뀐다. 목적(암호문을 그 결제 건에 묶어 다른 행으로 옮기면 풀리지 않게 한다, ADR-0073)은 그대로다.
- **관련**: [ADR-0171](0171-post-sale-forensics-in-launch-scope.md) 결정 4(조사용 가명 키 셋), [ADR-0251](0251-device-share-any-human-check-result-shared-label-key-ring.md)(공용 라벨 키 링), [ADR-0073](0073-third-consistency-audit-delegated-decisions.md)(가상계좌 번호 필드 암호화), ADR-0195, [ADR-0239](0239-seed-kms-sealing-drand-bls-verification-and-rb35-cli.md)(KMS 흉내 서버 moto), [docs/features/payment.md](../features/payment.md) §2.1 '라벨 키'·§6 '필드 암호화', [docs/security/secrets-and-keys.md](../security/secrets-and-keys.md) '가상계좌 번호 필드 암호화 키'·'조사용 가명 키 셋'
- **관련 ID**: HOT-146, P-T78, ASVS v5.0.0-11.2.2, v5.0.0-11.3.1, v5.0.0-13.3.2

## 맥락

- HOT-145·HOT-151의 첫 구현은 라벨 키 pay와 가상계좌 번호 필드 키를 `local`·`ci`·`demo`의 환경 값으로만 받았다. payment-svc에는 KMS 클라이언트가 없어 운영·스테이징은 두 키가 늘 없고(연결값은 비고, 계좌번호는 저장하지 않는다) 경보만 운다. HOT-146이 그 KMS 받기를 붙인다.
- identity-svc·trust-svc는 공용 라벨 키 링(`packages/platform`의 `InvRefKeyRing`, ADR-0251)으로 라벨 키를 KMS `GenerateMac`에서 받는다. 같은 코드가 이미 시험되어 있다.
- 정본 셋이 가상계좌 봉투의 수단을 다르게 적었다. payment.md §6은 'identity-svc TOTP 시드와 같은 꼴'(KMS 데이터 키를 바로 쓰는 ADR-0195의 봉투)이고, secrets-and-keys와 ASVS 11.2.1·11.3.1은 'AWS Encryption SDK'다. Encryption SDK(`@aws-crypto/client-node`)는 잠금 파일에 없는 새 외부 패키지다. ADR-0195는 '다른 서비스가 같은 봉투를 쓰게 되면 Encryption SDK를 다시 본다'고 적었다.
- KMS 키 계획(`infra/modules/kms/key-plan.json`, F-09-4)은 가상계좌 키의 암호화 컨텍스트 `purpose`를 `peaket-virtual-account-v1`로 적었다. payment.md와 코드는 `peaket-payment-va-v1`이다. 또 키 정책은 `encrypt` 주체에 `kms:Encrypt`만 주는데, 봉투 암호화는 `kms:GenerateDataKey`를 부른다.

## 결정

1. **라벨 키 pay는 공용 라벨 키 링을 쓴다**: `PayRefKeyRing`이 `InvRefKeyRing<'pay'>`를 감싼다. 받는 법·수명·다시 받기(뜰 때와 5분 [가정]마다, 수명 10분 [가정], 받지 못한 판만 15·30·60초 [가정])와 지문(`inv_ref_key_info`)은 secrets-and-keys '조사용 가명 키 셋'과 ADR-0251 그대로다. 설정은 `PEAKET_INV_REF_PAY_KMS_KEY`(KMS HMAC_256 키 ID나 ARN, 별칭은 받지 않는다)가 먼저이고, 없으면 `PEAKET_INV_REF_PAY_KEY`(`local`·`ci`·`demo`에서만)다. 둘 다 있으면 KMS를 쓴다(identity-svc·trust-svc와 같다). 옛 판 이음 설정(`…_PREVIOUS_*`)은 이번에 읽지 않는다.
2. **받지 못한 까닭을 센다**: 결제 수단 연결값 포트(`PaymentMethodRefs`)에 '비운 까닭'(`NO_KEY`·`KMS_ERROR`·`THROTTLED`)을 더해, `inv_ref_missing_total{service="payment-svc", label="pay", reason}`이 KMS 실패를 `NO_KEY`와 따로 센다. 결제는 막지 않는다(HOT-145 그대로).
3. **가상계좌 번호는 KMS 데이터 키를 바로 쓴다**(ADR-0195와 같은 봉투): KMS `GenerateDataKey`(AES_256)를 암호화 컨텍스트 `{paymentId, purpose: "peaket-payment-va-v1"}`로 불러 받은 데이터 키로 AES-256-GCM 암호화하고, 추가 인증 데이터는 같은 컨텍스트를 키 순서로 정렬한 JSON이다. 풀 때는 `Decrypt`에 같은 컨텍스트를 넘긴다. 저장 꼴은 지금(판 1바이트(1) ‖ 감싼 데이터 키 길이 2바이트 ‖ 감싼 데이터 키 ‖ IV 12바이트 ‖ 태그 16바이트 ‖ 암호문)이고 감싼 데이터 키 자리에 KMS 암호문이 든다. 데이터 키 평문은 쓴 뒤 0으로 지운다. AWS Encryption SDK는 들이지 않는다(새 외부 패키지이고, ADR-0195가 든 까닭이 이 쓰임에도 같다).
4. **가상계좌 키 설정**: `PEAKET_PAYMENT_VA_FIELD_KMS_KEY`(KMS 대칭 키 ID나 ARN, 별칭은 시작 실패)가 먼저이고, 없으면 `PEAKET_PAYMENT_VA_FIELD_KEY`(`local`·`ci`·`demo`에서만)다. KMS가 실패하면 봉하기·열기가 실패로 끝나고 기존 규칙대로 계좌번호를 저장·응답하지 않으며 `payment_virtual_account_field_failures_total{op, reason="ERROR"}`와 SEV2 로그다(결제는 막지 않는다, HOT-151).
5. **KMS 호출 값**: 연결 1초·요청 2초 [가정]·두 번까지이고 `throwOnRequestTimeout`을 켠다(docs/api/guidelines.md §8.1의 다른 KMS 행과 같다). 흉내 서버 주소 `PEAKET_KMS_ENDPOINT`는 `local`·`ci`에서만 받는다. 리전은 `AWS_REGION`(없으면 `ap-northeast-2`)이다.
6. **SDK**: `@aws-sdk/client-kms`를 다른 서비스와 같은 판 3.1159.0으로 payment-svc에 선언한다(잠금 파일에 이미 있는 판, docs/devops.md §4.4).
7. **KMS 키 계획(T3)**: 가상계좌 키의 `purpose`는 payment.md 값(`peaket-payment-va-v1`)으로 맞추고, 키 정책은 payment-svc에 `kms:GenerateDataKey`·`kms:Decrypt`만 준다(`kms:Encrypt` 없음). 라벨 키 pay는 지금처럼 payment-svc만 `kms:GenerateMac`이다. 실제 키 생성·정책 적용은 클라우드 계정 뒤(T4, ADR-0410)다.

## 검토한 다른 안

| 안 | 고르지 않은 까닭 |
| --- | --- |
| AWS Encryption SDK(`@aws-crypto/client-node`) | 새 외부 패키지라 이 기능의 범위(잠금 파일에 있는 것만)를 넘는다. 이 쓰임(결제 건마다 짧은 계좌번호 하나)에는 SDK의 메시지 꼴·여러 키 공급자가 필요 없다(ADR-0195와 같은 까닭) |
| 라벨 키 pay를 payment-svc 안 코드로 따로 받기(지금 `PayRefKeyRing`에 KMS를 붙이기) | 받기·수명·다시 받기·지문 규칙이 identity-svc·trust-svc와 갈라진다(ADR-0251이 막으려던 것) |
| 키 계획의 `peaket-virtual-account-v1`에 코드를 맞추기 | 정본(payment.md §6)과 이미 저장된 local·ci·demo 암호문이 `peaket-payment-va-v1`이다. 정본이 이긴다 |

## 결과

- 좋은 점: 운영·스테이징이 두 키를 KMS에서 받는다. 새 외부 패키지가 없다. 라벨 키 규칙이 세 서비스에서 같다.
- 비용: 봉투 꼴과 직렬화를 payment-svc에서도 유지한다(identity-svc의 같은 꼴과 따로). 계좌번호를 봉할 때마다 KMS 왕복 하나가 승인 실행기의 트랜잭션 앞에 더해진다(트랜잭션 안에서는 부르지 않는다, payment.md §6).
- 남는 한계: 서울 KMS가 답하지 않을 때 복구 리전 복제 키로 넘기기(identity-svc TOTP의 ADR-0102 넘기기)는 두 키 모두 이번에 하지 않는다. 그동안 가상계좌 번호를 저장하지 못한 건은 SEV2로 드러나고 화면은 번호 없이 안내한다. 실제 KMS 키·키 정책·IAM 적용은 T4 미실행이다.
- 다시 볼 조건: 결제 원장 밖의 다른 데이터가 같은 봉투를 쓰게 되거나 복구 리전 넘기기가 필요해지면 Encryption SDK와 넘기기를 함께 다시 본다.
- 보강(2026-12-06, F-09-9-kms): admin-totp 키는 결제 가상계좌 키와 별개의 전용 키이고 identity-svc에 `kms:GenerateDataKey`·`kms:Decrypt`만 준다(`kms:Encrypt` 없음). 결제 키와 payment-svc 권한은 바꾸지 않는다. 실제 키·키 정책·IAM 적용은 T4 미실행이다.
