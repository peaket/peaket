# ADR-0457: 브라우저 오류는 같은 출처 `/_t/err` 터널로 받고, 수집기가 검사·가림해 Sentry로 넘긴다 (2026-12-11)

- **상태**: 채택(2026-12-11, lane-obs 감독. 계획 [F-01-12-sentry](../review/plans/F-01-12-sentry.md) §3, 시험 `F0112S ①`~`③`·`[V-T39 ②]`). [ADR-0439](0439-telemetry-ingest-service.md) 결정 7의 "실제 Sentry 전달은 SDK를 맡을 기능이 생길 때 정한다"를 이 ADR이 대신한다.
- **관련**: [docs/observability.md](../observability.md) §7·§11, [docs/frontend.md](../frontend.md) §5.14.6·§5.16, [docs/api/guidelines.md](../api/guidelines.md) §9, [docs/security/asvs/frontend.md](../security/asvs/frontend.md) 14.2.3, [docs/verification.md](../verification.md) V-T39 ②·V-T56 ③·④, [ADR-0356](0356-dashboards-grafana-access-retention-as-code-and-server-error-sdk.md) 결정 4·7, [ADR-0076](0076-observability-reference-alignment-collector-tiers.md) 결정 5, [ADR-0079](0079-frontend-radio-detailed-design.md) 결정 15.
- **관련 ID**: F-01-12, OPS-070, V-T39 ②, V-T56 ③·④, ASVS v5.0.0-14.2.3.

## 맥락

- 정본은 화면 오류를 같은 출처 터널 `/_t/err`로 모으고(CSP `connect-src`에 Sentry 출처를 넣지 않는다), 대기실 경량 페이지는 SDK 없이 `/_t/rum` 최소 사건만 보낸다고 정했다(docs/observability.md §11, docs/frontend.md §5.16).
- 서버 오류 수집은 `packages/platform`이 `@sentry/core`로 켜고 수집 잠금(`beforeSend` 가림·가명 `accountRef`만·IP/본문/쿠키/쿼리 끔)을 고정했지만, 브라우저 SDK와 `/_t/err` 전달자가 없어 운영에서 화면 사건이 Sentry에 닿지 않는다.
- `services/telemetry-ingest`는 봉투 형식만 검사하고 저장·전달하지 않았다(ADR-0439 결정 1). 공개 익명 입력이므로 검사·가림·한도를 한 곳에서 지켜야 한다.

## 결정

1. **브라우저 SDK는 `packages/telemetry/src/sentry.ts` 하나가 잠근다.** 앱 넷(`web`·`partner`·`console`·`scanner`)은 공개 DSN·환경·배포 ID(`dpl`)·경로 틀만 넘기고 설정을 바꾸지 못한다. 대기실 `apps/web/queue-room`은 싣지 않는다. SDK 판은 서버 `@sentry/core`와 같은 `@sentry/browser` 11.15.0이다.
2. **보내는 곳은 같은 출처 터널 `/_t/err` 하나다.** `tunnel: '/_t/err'`, `tracePropagationTargets: []`, 추적·세션·화면 녹화·로그 통합 없음, 허용 통합은 `GlobalHandlers`·`Dedupe`·`FunctionToString`·`LinkedErrors` 넷이다. CSP·게이트웨이 라우트는 바꾸지 않는다.
3. **수집 잠금과 가림은 코드에 고정한다.** `sendDefaultPii: false`, `dataCollection` 일곱 끄기, `maxBreadcrumbs: 0`, `attachStacktrace: false`, `autoSessionTracking: false`, `sendClientReports: false`, `enableLogs: false`. `beforeSend`는 `request`·`breadcrumbs`·`extra`·`server_name`을 지우고 `user`는 가명 `id`만, 문맥은 `browser`·`os`·`device`·`trace`만 남긴다. 글은 서버와 같은 원천(`packages/platform/src/pii-patterns.json`)으로 이메일·전화번호·카드번호 꼴을 `[REDACTED]`로 바꾼다.
4. **오류 표본은 웹 0.1, 나머지 1.0 [가정]이다.** 무료 등급 월 5천 건을 넘기지 않게 웹에서 먼저 줄이고, 값은 빌드 환경 변수로만 바꾼다.
5. **수집기가 봉투를 검사·가림해 전달한다.** ① 봉투 머리의 `dsn`은 무시하고 설정 `PEAKET_SENTRY_DSN`으로만 보낸다(위조 DSN SSRF 방지) ② `event` 항목만 넘긴다 ③ 이벤트 본문을 서버 `lockEvent`로 다시 가리고, 지운 칸의 값이 글에 다시 나타나면 함께 가린 뒤 `server_name`·`runtime` 문맥을 지운다 ④ 응답은 204를 먼저 돌려주고 전달은 큐(256건 [가정])·동시 4건·초당 50건 [가정]·시한 5초 [가정]으로 비동기 ⑤ 실패·시간 초과·3xx는 재시도 없이 버린다 ⑥ 결과는 `telemetry_ingest_sentry_forward_total{result}`와 전달 시간 히스토그램으로 센다.
6. **서버 DSN과 브라우저 공개 DSN을 나눈다.** 서버는 `PEAKET_SENTRY_DSN`, 브라우저는 공개 키 B(웹·파트너 `NEXT_PUBLIC_PEAKET_SENTRY_DSN`, 관제 `__CONSOLE_SENTRY_DSN__`, 스캐너 `VITE_PEAKET_SENTRY_DSN`)를 쓴다. 브라우저 키만 따로 폐기·교체할 수 있고, 서버 키가 브라우저 묶음으로 새지 않는다.
7. **실제 계정·DSN은 소유자(T4) 몫이다.** DSN이 비면 SDK·전달자 모두 네트워크 호출 없이 꺼지고 `disabled`만 센다. CloudFront `/_t/*`와 WAF는 같은 계획의 다음 열차다.

## 다른 선택지

| 대안 | 고르지 않은 까닭 |
| --- | --- |
| 브라우저가 Sentry로 직접 보낸다 | CSP `connect-src`에 Sentry 출처를 넣어야 하고 같은 출처 터널 정본과 어긋난다. 사내 방화벽·광고 차단에 막힌다 |
| CloudFront `/_t/err`를 Sentry로 바로 보낸다 | 수집기를 건너뛰어 형식 검사·가림·지표를 잃고, 위조 봉투가 그대로 Sentry 쿼터를 태운다 |
| 수집기가 검사·가림해 전달한다(채택) | CSP·게이트웨이·계약을 그대로 두고 공개 입력을 한 곳에서 검사·가림·제한한다. 대신 수집기에 바깥 호출이 하나 생긴다(204 먼저·시한·재시도 없음) |
| 수집기가 attachment·session·replay 항목도 넘긴다 | 화면 녹화·세션은 정본이 금지하고, 공개 입력이 쿼터를 태우는 길이 넓어진다 |
| 봉투 머리의 `dsn`을 목적지로 쓴다 | 공개 입력 한 줄로 다른 호스트에 보내는 SSRF가 된다 |

## 결과

- 화면 넷의 처리되지 않은 예외·거절이 같은 출처 터널로 들어와 서버와 같은 잠금·가림을 지나 Sentry에 닿는다. CSP·게이트웨이·계약은 바뀌지 않는다.
- 수집기 요청 처리는 204로 끝나고 전달은 큐에서 비동기로 돈다. Sentry가 멈추거나 429·월 상한이어도 판매·관제 경로는 기다리지 않는다.
- 남는 한계: 실제 Sentry 계정·DSN이 없어 로컬·CI는 가짜 수신기와 단위·정적 시험까지만 본다. CloudFront `/_t/*`(POST·원본 확인·앱 머리)와 WAF 속도 제한은 다음 열차다.

## 되돌릴 조건

- 전달이 지연·유출·쿼터 문제를 만들면 `PEAKET_SENTRY_DSN`을 비워 전달을 끄고(204·형식 검사·`disabled`만 남김) 브라우저 SDK는 터널만 둔다.
- 개인정보 유출이 발견되면 전달을 즉시 끄고 Sentry 사건을 지운 뒤 `beforeSend`·`lockEvent`·패턴 대조 시험으로 원인을 고친다(`docs/security/secrets-and-keys.md`·`data-classification` 갱신).
- CloudFront가 `/_t/err`에 POST를 받지 못하면 gw-fan 라우트 상수로 되돌리는 안을 새 ADR로 다시 본다.
