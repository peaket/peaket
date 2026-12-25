# ADR-0490: 현장 스태프 계정을 팬 계정과 분리하고 스태프 전용 호스트로 옮긴다

- **상태**: 채택(2026-12-19, 수동 검수 피드백).
- **관련**: ADR-0030(현장 역할과 기기 승인), ADR-0051(초대 수락 조건), ADR-0362(스태프 휴대폰 화면), `docs/features/identity.md` §6.1, `docs/api/openapi.yaml`(gw-staff 서버·스태프 쿠키·`staff` 역할), `services/identity-svc/migrations/0046_staff_accounts.sql`.
- **관련 ID**: FR-046, POL-031, SCR-050, SCR-051, SCR-061.

## 맥락

- 현장 스태프 초대 수락·스캐너 승인·내 현장 배정 화면이 팬 웹 안에 있었고, 팬 계정과 같은 세션·쿠키·토큰(`aud=fan`)을 썼다. `GET /v1/identity/me`가 `hasStaffAssignment`를 내려 메뉴 노출을 정했고, 모든 팬에게 '현장 근무' 메뉴가 보였다.
- 스태프 기능은 팬 도메인의 `/staff*` 경로로 열려 있었고, 팬 계정의 권한과 스태프 권한을 API에서 가르는 경계가 없었다.
- 데모 시드도 팬 계정(하늘·도윤)을 그대로 스태프 계정으로 재사용했다.
- 사용자는 현장 근무 메뉴를 팬에게 노출하지 않고, 팬 웹 계정과 현장근무자 계정을 분리하며, 기존 배정은 새 초대로 다시 받게 하고, 팬 도메인의 `/staff*` 링크를 404로 끊고, 시드 스크립트도 고치라고 정했다.

## 결정

1. **계정 행을 종류로 나눈다.** `account.kind`(`fan` 기본값·`staff`)를 더하고 스태프 전용 소셜 로그인 수단은 `staff_login_provider`에 따로 둔다. 같은 제공자 계정이 팬 계정과 스태프 계정을 각각 가질 수 있고 두 계정의 기록·세션·쿠키·권한은 섞이지 않는다. 스태프 계정은 스태프 호스트 로그인에서만 만들어진다.
2. **스태프 세션은 별도 토큰·쿠키를 쓴다.** 스태프 로그인은 `CreateSession`에 `staff=true`를 보내 `account.kind='staff'` 계정과 세션을 만들고, `staff` 키 셋으로 서명한 `aud=staff` 액세스 토큰을 준다(스캐너 토큰은 같은 키 셋의 `aud=scanner`). 스태프 쿠키는 `__Secure-peaket_staff_at`·`__Secure-peaket_staff_rt`이고 Domain을 붙이지 않아 스태프 호스트에만 실린다. 갱신은 `POST /v1/staff/identity/access-tokens`다. 팬 토큰(`aud=fan`)은 `@Roles(['staff'])` 경로에서 401이고, 스태프 토큰은 팬 API의 `@Roles(['fan'])` 경로에서 거절된다.
3. **팬 계정 요약과 팬 메뉴에서 스태프 정보를 뺀다.** `GET /v1/identity/me`에서 `hasStaffAssignment`를 지우고 팬 셸 메뉴에서 '현장 근무'를 뺀다. 팬 계정은 스태프 배정·초대·기기 승인 API를 부를 수 없다.
4. **스태프 전용 호스트와 호스트 경계.** 스태프 호스트는 `staff.peaket.example`(로컬은 `http://staff.localhost:3000`)이고, 팬 호스트의 `/staff`·`/staff/*` 요청은 404다. 팬 호스트 프록시는 어느 환경에서도 스태프 경로를 통과시키지 않는다. 스태프 화면의 `/staff/*`는 스태프 호스트에서만 열리고, 스태프 화면은 같은 호스트의 `/v1/staff*`·`/v1/device-approval*`·`/v1/events/*`·`/v1/identity/verifications*` API를 같은 출처로 부른다. 로컬·CI의 스태프 API 대역은 `apps/web/scripts/staff-gateway.mjs`이고 `dev-stack`이 띄운다. 스태프 화면의 OIDC 콜백(`/staff/auth/callback/{provider}`)과 진행·세션 쿠키도 스태프 호스트에서 따로 돈다.
5. **기존 배정은 새 초대로 다시 받는다.** 마이그레이션 0046은 기존 `staff_assignment`의 `INVITED`·`ASSIGNED` 행을 만료(`EXPIRED`)시키고 계정·초대 이메일·토큰을 비우며 활성 `scanner_session`을 끝낸다. 파트너가 초대를 다시 보내고, 스태프는 스태프 호스트에서 로그인·휴대폰 본인확인 뒤 새 초대를 수락한다(본인확인은 기존 `identity_verification` 표를 스태프 계정 ID로 쓰고, 스태프 호스트의 본인확인 API와 복귀 화면이 같은 출처로 동작한다). 수락 조건(검증 이메일 일치·휴대폰 본인확인·두 동의)은 그대로다.
6. **시드·데모 인증도 스태프 전용 계정을 쓴다.** 데모 시드 `accounts`에 `kind: staff`인 `staff-haneul`·`staff-doyun`을 두고, `staff` 목록은 그 계정을 가리킨다. `demo-seed.mjs`는 스태프 계정을 `CreateSession(staff=true)`로 만들고 본인확인 행을 채운 뒤 새 초대를 수락한 상태로 배정을 넣는다. `demo-auth.mjs`는 `demo-auth staff …`로 스태프 세션과 스태프 쿠키를 돌려준다.

## 결과

- 팬 계정은 스태프 배정·스태프 화면과 무관해지고, 현장 근무 메뉴·`/staff*` 팬 호스트 경로는 사라진다.
- 같은 사람이 팬 계정과 스태프 계정을 각각 가질 수 있지만 세션·쿠키·토큰 대상·API 권한은 완전히 분리된다.
- 기존 스태프는 다시 초대받아야 한다. 파트너 재발송 API가 새 토큰을 만들고 기존 배정은 만료된 상태에서 시작한다.
- 시험은 `services/identity-svc/test/staff-invitation-http.test.ts`(staff 주체·staff 키), `test/partner-staff-invitations.test.ts`, `apps/web/src/features/staff-invitation|staff-approval/flow.test.mjs`(스태프 갱신 경로), `shared/lib/staff-fragment.test.mjs`, `_app/security/page-headers.test.mjs`, `tools/local/demo-seed.test.mjs`, 그리고 로컬 스택에서 팬 호스트 `/staff*` 404·스태프 호스트 로그인 수동 검수로 본다.

## 남은 일

- 스캐너 세션 조회·끝내기와 재인증을 스태프 쪽으로 옮긴 것은 ADR-0541이다(2026-12-24).
- (2026-12-25, [ADR-0573](0573-staff-gateway-one-host.md)) 아래 가운데 정의·라우트 원천·OpenAPI는 끝났고 로컬 대역은 그대로 쓴다. 배포와 CloudFront는 남았다.
- 운영 게이트웨이 정의 `deploy/gateways/gw-staff.yaml`과 라우트 원천·OpenAPI의 `staff.peaket.example` 호스트·`gw-staff` 규칙을 같은 규칙으로 추가하고 로컬 kind의 게이트웨이 목록·포트·데모 클러스터 오버레이를 넓힌다. 그전까지 OpenAPI의 스태프 작업 호스트 매핑은 기존 게이트웨이 표에 남아 있고 라우트 생성 검사도 그 표를 따른다. 서비스 권한 경계(`@Roles(['staff'])`·`aud=staff`)·스태프 호스트 프록시·로컬 스태프 게이트웨이 대역은 이미 동작한다.
