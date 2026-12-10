# 브라우저 확인: F-06-9-queue SCR-045 알림 미도달 패널의 CS 건 열기 대기열

- 날짜: 2026-12-08
- 커밋: `8d04734d2`(develop, F-06-9-queue 구현이 든 트리)
- 브라우저: Playwright 1.64.1 번들 Chromium 156.0.8078.4(헤드리스, PowerShell에서 실행). Claude in Chrome은 쓰지 않았다(하위 에이전트 무대에 시험용 프로필 연결 없음)
- 환경: 관제 콘솔 개발 서버(`pnpm --filter @peaket/console-host dev`, `PEAKET_CONSOLE_BUILD=single`, localhost:3002)와 계약 모양 가짜 관제 API. 개발 서버의 로컬 넘김(`apps/console-host/scripts/ops-proxy.mjs`, `PEAKET_ENV=local`·`PEAKET_OPS_PROXY_TARGET`)으로 같은 출처 `/v1/ops/*`를 가짜 API로 보냈다. Docker·실제 ops-svc·core-svc 없음
- 가짜 API: 계획 §6은 'MSW'라 적었으나 이 콘솔 개발 서버에는 브라우저 MSW 작업자가 없어, 일회용 Node 서버(작업 폴더 밖, 저장소에 넣지 않음)가 `docs/api/openapi.yaml`의 `OpsNotificationDelivery`·`createOpsNotificationCsCaseRetry` 모양으로 답했다. 배송 일곱 줄: 대기열 `DEAD` 셋(202·409·404를 낼 배송, 하나는 반송), `RETRYING` 하나, `PENDING` 하나, `DONE` 하나, 행 없음(`null`) 하나. 역할은 `GET /v1/ops/auth/sessions/me`의 `role`로 바꿨다. 202는 그 줄을 `PENDING`으로, 409는 `DONE`으로 바꾼다
- 범위: SCR-045 '알림 미도달 건'(d5 §7.6 '알림 미도달 건' 끝 문장들), N-T30 ⑬-c·⑬-d의 화면 몫, 계획 `docs/review/plans/F-06-9-queue.md` §6 '브라우저 확인(T2)'

| 시나리오(근거 ID) | 결과 | 본 것 | 콘솔·요청 오류 | 캡처 |
| --- | --- | --- | --- | --- |
| 줄마다 대기열 상태 글(SCR-045, N-T30 ⑬-c) | 통과 | 대기열 `DEAD` 세 줄의 상태 칸에 warning 배지 "CS 건을 열지 못했습니다", `RETRYING`·`PENDING` 줄에 보조 글 "CS 건을 여는 중입니다", `DONE`·행 없음 줄에는 아무 글도 없다. 배송 상태(DEAD·FAILED·EXPIRED)와 상관없이 대기열 값만 따른다 | 없음 | `F-06-9-queue/scr045-cs-retry-202-1280.png` |
| [CS 건 다시 열기] 활성 — cs_agent·cs_lead(SCR-045, N-T30 ⑬-c) | 통과 | 두 역할 모두 대기열 `DEAD` 세 줄에만 단추가 있고 활성(`disabled` 아님, `aria-disabled` 없음, 이유 글 없음). 반송(BOUNCED) 배송 줄도 활성이다(같은 줄 [다시 보내기]는 cs_lead에서 반송 이유로 비활성). 처리 중·DONE·없음 줄에는 단추가 없다 | 없음 | 위와 같음 |
| [CS 건 다시 열기] 비활성 — operator·commander(SCR-045, N-T30 ⑬-c) | 통과 | `DEAD` 세 줄의 단추가 `aria-disabled="true"`(그리고 `disabled`)이고 `aria-describedby="cs-case-retry-reason-<배송 ID>"`가 가리키는 글이 "CS 건 다시 열기는 CS 담당자(cs_agent·cs_lead)만 합니다"다. 처리 중 줄엔 단추가 없다 | 없음 | 없음 |
| 202 — 요청함과 목록 다시 읽기(SCR-045, N-T30 ⑬-d) | 통과 | cs_agent가 `****0202` 줄을 누르면 `POST /v1/ops/notification-deliveries/{id}/cs-case-retries`(본문 없음, `X-Requested-With: XMLHttpRequest`) 뒤 `role="status"` 알림 "다시 열기를 요청했습니다. 결과는 목록의 상태로 확인해 주세요"가 뜨고, 곧바로 `GET /v1/ops/notification-deliveries?limit=50`을 다시 불러 그 줄이 "CS 건을 여는 중입니다"로 바뀌고 단추가 사라진다 | 없음 | `F-06-9-queue/scr045-cs-retry-202-1280.png` |
| 409 — 이미 열림(SCR-045, N-T30 ⑬-d) | 통과 | `****0409` 줄 → 409 `notification-cs-case-already-open` → 알림 "이미 CS 건이 열렸습니다. CS 처리함에서 그 건을 확인해 주세요", 목록을 다시 읽어 그 줄의 배지·단추가 사라진다(대기열 DONE) | 브라우저 자원 오류 한 줄(의도한 409 응답) | 없음 |
| 404 — 대기열 기록 없음(SCR-045, N-T30 ⑬-d) | 통과 | `****0404` 줄 → 404 → `role="alert"` 알림 "대기열 기록이 없습니다. 목록을 다시 불러와 주세요". 목록은 다시 부르지 않는다(요청 기록에 GET 없음) | 브라우저 자원 오류 한 줄(의도한 404 응답) | `F-06-9-queue/scr045-cs-retry-404-1280.png` |
| 폭 1280(d5 §3.9 데스크톱) | 통과 | 문서 가로 스크롤 0(`scrollWidth` 1280 = `clientWidth` 1280). 표 상자 1000 = 내용 1000, 잘림 없음 | 없음 | 없음 |
| 폭 768(d5 §3.9 태블릿) | **실패(결함 1)** | 문서 가로 스크롤은 0(768 = 768)이지만 패널 표가 상자보다 넓다(내용 723 > 상자 688). 표 상자가 `overflow:hidden`이라 '동작' 칸 오른쪽 약 24px이 잘리고 스크롤로도 볼 수 없다: [다시 보내기]·[CS 건 다시 열기] 단추 글과 이유 글 끝이 잘려 보인다 | 없음 | `F-06-9-queue/scr045-cs-queue-768-table.png` |
| 폭 360(d5 §3.9 휴대폰) | 통과(넘침), 참고 1 | 문서 가로 스크롤 0(360 = 360). 표 상자가 이 폭에서는 `overflow-x:auto`라 표(723)가 상자(304) 안에서만 가로로 밀린다. 대기열 배지·보조 글은 보인다 | 없음 | `F-06-9-queue/scr045-cs-queue-360.png` |
| 콘솔 오류 | 통과 | 위 모든 흐름에서 `pageerror` 0, 앱이 낸 콘솔 오류 0. 콘솔 오류 두 줄은 Chromium이 4xx 응답마다 남기는 "Failed to load resource"(위 409·404, 의도한 응답)뿐이다 | 위와 같음 | 없음 |

## 실패와 확인 못 함

- **결함 1(768 태블릿에서 '동작' 칸 잘림)**: 원인은 이 묶음이 상태 칸에 더한 warning 배지다. 같은 무대에서 대기열 값을 모두 `null`로 바꿔(배지·단추 없음) 다시 재면 768에서 표가 상자에 딱 맞는다(내용 688 = 상자 688, '상태' 칸 102px). 배지가 있으면 '상태' 칸이 168px로 넓어져 표가 723px이 된다. 표 상자는 `.table-wrap`(`packages/ds/src/styles/kit.css` 396행, `overflow:hidden`)이고 휴대폰 폭 규칙(같은 파일 656행 `.cs .table-wrap{overflow-x:auto}`)만 가로 스크롤을 연다. 900·1024 폭에서는 잘림 0이다.
  - 재현: (1) 위 환경으로 콘솔 개발 서버를 띄운다. (2) 대기열 `DEAD`인 배송이 한 줄 이상 든 `GET /v1/ops/notification-deliveries` 응답을 준다. (3) 창을 768×1024로 두고 `/cs/inbox`의 '알림 미도달 건' 표를 본다. (4) '동작' 칸의 단추 오른쪽 끝이 잘리고 표를 가로로 밀 수 없다. 측정: `section[aria-labelledby="h-deliveries"] .table-wrap`의 `scrollWidth` 723, `clientWidth` 688, `overflow-x` hidden.
  - 고치는 방향은 이 단계 몫이 아니다(보고만). 후보: 패널 표 상자에 `.table-scroll`(kit.css 637행)을 더하거나 배지를 줄바꿈되게 하는 것. 정본 d5 §3.9의 태블릿 배치를 보고 구현 담당이 정한다.
- **참고 1(휴대폰은 보기만)**: d5 §7.6은 "휴대폰에서는 보기만 한다(§3.9)"인데, 360 폭에서도 [CS 건 다시 열기] 단추 셋이 그대로 있다(표를 가로로 밀면 보이고 누를 수 있다). 계획 시험 리뷰 표(`F-06-9-queue.md` '휴대폰은 보기만' 줄)가 정한 대로 콘솔 전체에 휴대폰 보기만 장치가 아직 없고 같은 패널의 기존 [다시 보내기]도 같으므로 결함으로 세지 않고 갈래 정리 목록에 넘긴다.
- 확인 못 함: 없음. 실제 ops-svc·core-svc 왕복(되돌린 행이 다음 바퀴에 DONE이 되는 것)은 이 화면 확인 범위 밖이고 N-T29 ㉓·㉔ 시험이 본다.

## 캡처

- `F-06-9-queue/scr045-cs-retry-202-1280.png` — 202 뒤 알림과 다시 읽은 목록(1280)
- `F-06-9-queue/scr045-cs-retry-404-1280.png` — 404 알림(1280)
- `F-06-9-queue/scr045-cs-queue-768-table.png` — 결함 1: 768에서 잘린 '동작' 칸
- `F-06-9-queue/scr045-cs-queue-360.png` — 360 패널(표는 상자 안에서 가로 스크롤)
