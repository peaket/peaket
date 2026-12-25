# ADR-0573: 현장 스태프 전용 게이트웨이 gw-staff를 화면과 같은 호스트에 둔다(2026-12-25)

- **상태**: 채택(2026-12-25, 소유자 결정 D25-9 U-13). [ADR-0490](0490-separate-staff-accounts-and-host.md)의 '남은 일'을 푼다. 배포는 하지 않았다.
- **관련**: docs/infra.md §4.1, docs/security/authz-matrix.md §5.1, [ADR-0541](0541-staff-reauth-for-scanner-logout.md)
- **관련 ID**: FR-046, POL-031, I-T89, I-T36

## 맥락

- 스태프 계정·세션·쿠키는 팬과 나뉘었지만 운영 게이트웨이가 없었다. 스태프 API 작업은 팬 게이트웨이 `gw-fan`의 라우트 표에 남아 있었고, 거기서는 스태프 토큰이 늘 거절된다.
- 스태프 쿠키에는 Domain이 없다. 화면이 있는 호스트로만 실리므로 API를 다른 호스트에 두면 로그인이 되지 않는다.

## 결정

1. **호스트 하나.** `gw-staff`는 `staff.peaket.example` 하나만 듣는다. `/v1` 아래의 계약 작업은 서비스로, 그 밖의 `/v1`은 404로, 나머지는 소비자 웹과 같은 앱 서버로 보낸다.
2. **받는 작업.** 스태프 토큰 갱신, 초대 조회·수락·거절, 내 배정, 스캐너 로그인 승인, 내 스캐너 세션, 본인확인, 회차 공개 요약이다. 본인확인과 회차 공개 요약은 팬 화면도 쓰므로 두 게이트웨이가 함께 받는다. 스태프만 쓰는 여덟 경로는 `gw-fan`에서 뺐다.
3. **토큰.** 스태프 키 묶음의 `aud=staff` 토큰을 쿠키 `__Secure-peaket_staff_at`에서만 읽는다. 스캐너 토큰은 키 묶음이 같아도 대상이 달라 401이다. 쓰기에는 출처 확인을 건다.
4. **한도.** 계정마다 분당 60회로 팬 일반 API와 같다. 차단 상한도 다른 게이트웨이의 값을 쓴다 [가정]. 재지 않았다.
5. **로컬 클러스터에는 올리지 않는다.** 로컬 kind와 데모는 게이트웨이마다 PC 포트를 클러스터를 만들 때 정한다. 지금 도는 클러스터를 다시 만들어야 해서, 로컬 도구는 `gw-staff` 정의를 건너뛰고 `apps/web/scripts/staff-gateway.mjs`를 계속 쓴다.
6. **앱 서버의 개발용 넘기기**는 `PEAKET_DEV_STAFF_GATEWAY_ORIGIN`이 있거나 개발 서버일 때만 한다. 운영에서는 게이트웨이가 먼저 받으므로 앱까지 온 `/v1` 요청은 404다.

## 배포할 때 할 일

- CloudFront www 배포에 `staff.peaket.example`을 대체 도메인으로 더하고, 그 호스트는 `gw-staff` 원본으로 보낸다. 원본 확인 머리도 같이 붙인다. 이 결정에서는 `infra/`를 고치지 않았다.
- 인증서 Secret `gw-staff-staff-tls`, DNS 이름, 웹 배포의 `PEAKET_STAFF_WEB_ORIGIN`, identity-svc의 `PEAKET_STAFF_INVITATION_URL`·`PEAKET_SCANNER_APPROVAL_URL`을 스태프 호스트로 맞춘다.
- 소셜 제공자 셋에 스태프 콜백 주소를 등록한다.
- 실제 Envoy에서의 확인(I-T36의 스태프 줄)은 kind에 이 게이트웨이를 올릴 때 한다. 지금은 정의 파일의 정적 시험만 했다.
