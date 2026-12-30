# ADR-0544: 리플레이와 연구 파일 받기는 정해 둔 관제 콘솔 출처의 요청도 받는다

- **상태**: 채택(2026-12-24, 소유자 확인) 2026-12-30: [ADR-0666](0666-post-sale-analysis-replaces-seat-replay.md)이 대신한다. 이 규칙을 쓰던 리플레이 파일과 연구 파일을 없앤다. 코드는 F-04-24 전까지 남아 있다.
- **관련**: [docs/features/forensic-replay.md](../features/forensic-replay.md) §6.1, [ADR-0065](0065-web-frontend-security-after-asvs-v3.md)(출처 확인), [ADR-0526](0526-research-export-silver-mapping-and-fraud-summary-producer.md), 기술 검토 낮음-051, ASVS v5.0.0-3.5.3
- **관련 ID**: LCH-330, 시험 FX-T21 ⑧, FX-T10

말 풀이: '출처(Origin)'는 화면 주소의 프로토콜·호스트·포트를 합친 것이다. 브라우저는 화면과 서버의 출처가 같으면 `same-origin`, 호스트는 다르지만 같은 도메인 아래면 `same-site`라고 요청 머리(`Sec-Fetch-Site`)에 적는다. 화면의 스크립트는 이 머리를 바꿀 수 없다.

## 맥락

- 조사 원천 리플레이(`GET /v1/ops/fraud-cases/{caseId}/replay-export`)와 연구 내보내기(`GET /v1/ops/research-exports/{exportId}`)는 주소창으로 열려 파일이 디스크에 남는 일을 막으려고 `same-origin` 요청만 받았다.
- 운영에서는 관제 콘솔이 `console.` 호스트이고 API가 `ops-api.` 호스트다. 브라우저가 늘 `same-site`를 보내므로 두 받기는 운영에서 언제나 403이다. 로컬 무대는 한 출처라 드러나지 않았다.

## 결정

1. 두 경로는 지금의 `same-origin`에 더해, `Sec-Fetch-Mode: cors`이고 `Sec-Fetch-Site: same-site`이며 `Origin`이 정해 둔 콘솔 출처와 글자 그대로 같은 요청을 받는다.
2. 콘솔 출처는 ops-svc의 환경 값 `PEAKET_OPS_CONSOLE_ORIGIN`으로 받는다. identity-svc가 쓰는 이름과 값이 같다. 비면 지금처럼 `same-origin`만 받는다. https 출처 꼴이 아니면 시작하지 않는다(http는 이 PC의 주소만).
3. 주소창·링크로 연 요청(`navigate`), 다른 하위 도메인, 다른 사이트, `Origin`이 없는 `same-site` 요청은 계속 403이다. 지정 확인, 같은 세션 확인, 거절 기록은 바꾸지 않는다.

## 결과

- 운영과 스테이징의 ops-svc 값에 `PEAKET_OPS_CONSOLE_ORIGIN`을 넣어야 두 받기가 열린다. 값 파일은 아직 없고 첫 승격 때 만든다.
- 게이트웨이의 CORS 허용 출처는 이미 콘솔 하나라 바꾸지 않는다.

## 다른 선택지

- **`same-site`를 모두 받는다**: 소비자 웹 같은 다른 하위 도메인이 뚫리면 그 화면에서도 요청을 보낼 수 있다.
- **콘솔 호스트가 API를 대신 넘겨 한 출처로 만든다**: 관제 배포와 게이트웨이의 길을 바꿔야 하고, 두 경로만을 위해서는 크다.
- **`Sec-Fetch-*` 확인을 없앤다**: 주소창으로 열어 가명정보 파일이 디스크에 남는 일을 막지 못한다.
