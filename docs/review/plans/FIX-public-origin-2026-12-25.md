# FIX-public-origin — 자리 표시 주소로 조용히 도는 값(2026-12-25)

값이 없으면 `peaket.example` 같은 문서용 주소나 가짜로 조용히 도는 설정을 훑었다. 이런 값은 서버가 멀쩡히 떠도 고객이 열리지 않는 링크를 받거나 로그인이 막힌다.

## 1. 규칙

`packages/platform/src/public-address.ts`에 한 벌로 두었다.

- **staging·prod**: 값이 없거나, https가 아니거나, 자리 표시 도메인(`.example`·`example.com`·`.test`·`.invalid`·`localhost`·IP)이면 시작하지 않는다.
- **local·ci·demo·시험**: 지금 기본값을 그대로 쓴다. 데모는 진짜 도메인을 쓰더라도 이 검사를 받지 않는다.
- **승격 검사**: `tools/ci/gitops-check.mjs`가 staging·prod 배포 값에 `.example` 도메인이 남으면 막는다. 발급자, 쿠키 도메인, Grafana 주소처럼 코드가 따로 보지 않는 값도 여기서 걸린다.

## 2. 고친 것

| 서비스 | 값 | 조용히 돌면 생기던 일 |
| --- | --- | --- |
| core-svc | `PEAKET_PUBLIC_ORIGIN` | 메일과 알림톡의 화면 링크가 열리지 않는다 |
| core-svc | `PEAKET_PUBLIC_API_ORIGIN` | 메일의 한 번 누름 수신 거부가 되지 않는다 |
| core-svc | `PEAKET_NOTIFY_MAIL_FROM_DOMAIN`, `PEAKET_VAPID_SUBJECT` | 저장소의 자리 표시 발신 도메인·연락처로 보낸다 |
| ops-svc | `PEAKET_PUBLIC_ORIGIN` | 알림톡 템플릿 버튼에 가짜 주소가 들어간다. 승인 뒤에는 고칠 수 없다 |
| identity-svc | `PEAKET_PARTNER_CONSOLE_ORIGIN`, `PEAKET_OPS_CONSOLE_ORIGIN` | 관리자 초대·잠금 해제 링크와 패스키 출처가 가짜다 |
| identity-svc | `PEAKET_STAFF_INVITATION_URL`, `PEAKET_SCANNER_APPROVAL_URL` | 현장 스태프 초대와 기기 승인 QR이 열리지 않는다 |
| identity-svc, trust-svc | `PEAKET_TURNSTILE_HOSTNAME_PARTNER`·`_OPS`·`_WEB` | 사람 확인이 모두 거절돼 로그인이 막힌다 |
| identity-svc, ticket-svc | `PEAKET_SCANNER_PWA_ORIGIN` | 스캐너 요청이 모두 403이다 |
| identity-svc, ticket-svc | `PEAKET_PUBLIC_ORIGIN`(여기서는 스캐너 게이트웨이 출처) | 기기 증명을 요청 머리(Forwarded·Host)로 견준다. 보안을 조이는 쪽이다 |
| queue-svc, realtime-gw | `PEAKET_WEB_ORIGIN` | 브라우저가 대기 순번을 읽지 못하고 좌석 실시간 연결이 끊긴다 |
| payment-svc | `PEAKET_WEB_ORIGIN` | 전에도 없으면 막았다. 자리 표시 도메인도 막는다 |

어느 값을 어디에 넣는지는 `deploy/workloads/start-env.yaml`에 까닭과 함께 적었다. **`PEAKET_PUBLIC_ORIGIN`은 서비스마다 뜻이 다르다.** core-svc와 ops-svc는 팬 웹, identity-svc와 ticket-svc는 스캐너 게이트웨이다. 이름을 나누는 것은 하지 않았다.

## 3. 고치지 않은 것

| 자리 | 값 | 지금 | 까닭과 추천 |
| --- | --- | --- | --- |
| 소비자 웹 | `NEXT_PUBLIC_*_ORIGIN` 일곱, `PEAKET_SITE_ORIGIN`, `PEAKET_STAFF_WEB_ORIGIN` | 없으면 `*.peaket.example` | 앞의 일곱은 빌드할 때 굳는다. 서버 시작 검사로는 막지 못한다. 빌드가 거절하도록 고쳤고, 뒤의 둘은 서버가 시작할 때 본다(ADR-0563) |
| 파트너·관제·스캐너·대기실·포렌식 | 빌드 인자의 API 출처 | 같다 | 위와 같은 검사로 고쳤다(ADR-0563). 포렌식 화면은 아직 이미지가 없어 만들 때 같은 검사를 넣는다 |
| 소비자 웹 | 상태 페이지 `https://status.peaket.example/` | 코드에 박혀 있다 | 상태 페이지가 아직 없다. 생길 때 설정으로 뺀다 |
| 관제 콘솔·위젯 | Grafana·Sentry 링크 | 빌드 값이 없으면 목업 주소, 위젯 둘은 코드에 박혀 있다 | 고객에게 보이지 않는다. 위의 CI 검사에 함께 넣는다 |
| core·ops·payment·purchase·ticket-svc | `PEAKET_IDENTITY_ISSUER` | 없으면 `https://identity.peaket.example` | 여는 주소가 아니라 토큰의 이름표다. 어긋나면 모두 거절해 조용하지 않다. 승격 검사가 본다 |
| inv-forensics(손으로 돌리는 도구) | `PEAKET_CLICKHOUSE_URL` | 없으면 `127.0.0.1` | 바로 연결 실패로 드러난다 |
| core-svc | CDN 무효화 | 늘 로그만 남긴다(`LogCdnInvalidation`) | 실제 어댑터가 없다. 바뀐 공연 이미지가 캐시에 남는다. 배포 단계에서 만든다 |
| identity-svc | 관리자·스태프 메일 | 운영 발송기가 없다 | 스태프 초대는 503으로 드러난다. 관리자 초대·잠금 해제 메일은 보낼 길이 없다. 출시 전에 만들어야 한다 |

## 4. 시험

닿는 단위 시험만 돌렸고 모두 통과했다: platform 55, core-svc 설정 29, identity-svc 사람 확인·패스키·스태프 53, ops-svc 템플릿 37, payment-svc 설정 360, queue-svc 80, realtime-gw 8, ticket-svc 261, trust-svc 17, 승격 검사 23, 시작 값 18. 여덟 서비스의 타입 검사와 바꾼 파일의 lint도 통과했다. 새로 막는 값마다 이름을 밝히고 멈추는지, local·ci에서 기본값이 그대로인지 본다.

운영 꼴 시험의 자료 네 곳은 자리 표시 도메인을 쓰고 있어 `peaket.site`로 바꿨다. 실제로 보내는 시험은 없다. 실제 DB로 띄우는 시험은 돌리지 않았다.
