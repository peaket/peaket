# 브라우저 확인: F-05-8 T2 SCR-037 파트너 현장 운영(게이트 상태)

- 날짜: 2026-12-02 (KST)
- 무대: 데모 kind `lane4-demo`, 게이트웨이 포트 19441~19445. 파트너 콘솔 `https://partner.peaket.example:19443`
- 가지: `merge/freeze-all`(`5d950fbf7`). 확인 중 코드·계약은 고치지 않았다.
- 계정: 파트너 관리자 `stella-admin`(`stella-admin@peaket.test`, 표시 이름 `스텔라 관리자`, 소속 `(주)스텔라엔터테인먼트`)
- 공연·회차: LUMEN 콘서트 2026 서울(`01a235e7-5be5-75ea-9692-a9eb10e28629`), 1회차 `01a235e7-5bea-7add-9abe-714967936e81`(12/3 23:37 KST, 입장 시작 22:07 KST)
- 브라우저: `tools/web-checks`의 Playwright(Chromium) headless, `ignoreHTTPSErrors: true`, `--host-resolver-rules=MAP *.peaket.example 127.0.0.1`. 1280·768·360 폭.
- 결과: **통과(화면·실제 API)**. 파트너 현장 운영 탭이 `GET /v1/partner/events/{eventId}/gate-status`와 `GET …/flags`를 실제로 읽고, 기기·게이트·마지막 동기화 열·이상 표시를 그린다. 데모 원천에 마지막 동기화와 이상 표시가 비어 있어, 렌더링 확인용 임시 값을 데모 DB에만 넣었다가 지웠다(아래 '임시 값').

## 준비와 요청

1. `stella-admin`으로 파트너 로그인(비밀번호→TOTP)을 마치고 쿠키를 브라우저 문맥에 넣었다. 파트너 화면은 `partner.peaket.example:19443`, API는 `partner-api.peaket.example:19443`이다.
2. `https://partner.peaket.example:19443/events/01a235e7-5be5-75ea-9692-a9eb10e28629/staff?round=01a235e7-5bea-7add-9abe-714967936e81`을 열었다. '현장 스태프·현장 운영' 화면의 '현장 운영' 하위 탭이 기본으로 열린다.
3. 실제 요청(브라우저 네트워크):

   | 요청 | 상태 | 응답에서 확인한 것 |
   | --- | --- | --- |
   | `GET /v1/partner/productions/01a235e7-5be5-75ea-9692-a9eb10e28629` | 200 | 제목·`saleReview: APPROVED`·회차 2개. 화면 회차 고르기의 원천 |
   | `GET /v1/partner/events/01a235e7-5bea-7add-9abe-714967936e81/gate-status` | 200 | `devices` 7대(서문·동문), `entriesByZone: {}`, `rejectsByReason: {}`, `openFlags: 0`, `boothCount: 0`, `overrideCount: 0`, `entryClosedAt` 없음 |
   | `GET /v1/partner/events/01a235e7-5bea-7add-9abe-714967936e81/flags?limit=50` | 200 | `items: []`, `nextCursor: null` |

## 단계와 결과

| 단계 | 결과 | 화면·근거 |
| --- | --- | --- |
| 첫 화면(데모 원천 그대로) | 통과 | 기기 7대가 서문·동문과 입장 모드로 보인다. `기기 준비 0/7대 · 7대 미보고`, `입장 0명`, `거부 0건`, `이상 표시 0건`, `이상 표시가 없습니다`, `입장 기록 마감 대기`. 마지막 동기화·로그인·목록 일련번호는 `원천 없음` |
| 실제 API 읽기 | 통과 | 위 `gate-status`·`flags`가 200이고, 화면의 기기 이름·구역·모드·미처리 수가 응답과 같다. 화면은 5초마다 `gate-status`, 30초마다 `flags` 첫 장을 다시 읽는다(`마지막 갱신 … · 0초 전`, `30초마다 갱신 · 마지막 …`) |
| 마지막 동기화 열 | 통과(임시 값) | 데모 `scanner_readiness`가 비어 있어 실제 값은 `원천 없음`이다. 임시 값으로 서문-03 `#41 · 19:26:59 KST · 47초 전 · 2건 · 업로드 대기`, 동문-01 `#40 · 19:24:59 KST · 2분 전 · 0건 · 동기화 지연`을 그렸다. 2분을 넘은 동문-01은 `동기화 경보` 배너와 빨간 `동기화 지연` 배지가 됐다 |
| 기기 준비 요약 | 통과(임시 값) | 임시 값 뒤 `기기 준비 2/7대 · 5대 미보고`, `모든 기기 준비 2/7대`로 바뀌었다. 기기 수·준비 수·미보고 수가 응답과 맞는다 |
| 이상 표시 | 통과(임시 값) | `gate_flag` DUPLICATE/CONCURRENT/OPEN 1건을 넣자 `이상 표시 1건`, 표에 `중복 입장(동시) · 19:25:29 KST · 미처리`, 마감 카드에 `미처리 이상 표시 1건`이 보였다. 원래 데모에는 0건이고 `이상 표시가 없습니다`다 |
| 폭 1280 | 통과 | 기기 배치·기기 준비 표가 카드 안에 들어오고 문서 가로 스크롤이 없다. 스크린샷 `scr037-gate-status-1280.png` |
| 폭 768 | 통과 | `documentElement.scrollWidth = 768`, `body.scrollWidth = 768`. 한 열로 쌓이고 표는 카드 안에서 가로 스크롤 상자에 들어간다. 스크린샷 `scr037-gate-status-768.png` |
| 폭 360(보너스) | 통과(문서 기준) | `scrollWidth = 360`. 기기 표는 세로 카드로 바뀐다. 상단 공연 탭 줄은 가로 스크롤 상자 안에서 오른쪽으로 넘치지만 문서 가로 스크롤은 0이다. 스크린샷 `scr037-gate-status-360.png` |

## 권한

- 이 화면은 **읽기 전용**이다. 기기 배치 표 아래에 `배치 바꾸기는 이 화면에서 아직 연결하지 않았습니다. 지금은 읽기만 합니다.`가 늘 보이고, 배치 바꾸기 단추는 그리지 않는다. 이상 표시 처리도 `스캐너의 현장 관리에서 기록하고, 파트너 콘솔은 읽기만 합니다`라고 밝힌다.
- 파트너 역할에 따른 단추 차이는 이 탭에 없다. 소스에도 역할 분기가 없고, 계약(`docs/api/openapi.yaml`)의 스태프 명단·초대·해제는 `partner_admin`과 `partner_member` 둘 다 허용한다.
- 데모 시드에는 `partner_member` 계정이 없어(파트너 계정은 `stella-admin` 하나) 실무자 세션으로는 열어 보지 못했다. `?role=member`는 미리보기용이고 실제 UUID 경로에서는 쓰이지 않는다. 이 확인은 **막힘(계정 없음)**으로 남긴다. 2026-12-03에 시드에 `stella-member`(`partner_member`)를 더했으므로, 다음 kind 무대에서 실무자 세션으로 관리자 전용 단추 비활성·403 문구를 확인하는 것은 T4다.

## 임시 값과 정리

- 렌더링 확인을 위해 데모 `peaket_demo_ticket` DB에만 다음을 넣었다.
  - `scanner_readiness`: 서문-03(30초 전, `package_seq 41`, `pending_uploads 2`), 동문-01(150초 전, `package_seq 40`, `pending_uploads 0`). `reported_by`는 데모용 고정 UUID.
  - `gate_flag`: `DUPLICATE`/`CONCURRENT`/`OPEN` 1건(2분 전).
- 확인 뒤 두 표에서 해당 행을 지웠다. `scanner_readiness` 0행, `gate_flag` 0행을 DB에서 확인했다. 코드·계약·시드는 바꾸지 않았다.

## 막힌 곳과 남은 T4

1. **마지막 동기화·업로드 대기·이상 표시의 실제 원천이 데모에 없다.** 화면은 값을 지어내지 않고 `원천 없음`/빈 상태로 둔다. 실제 스캐너가 `/v1/scanner` 경로로 준비·업로드를 보고하는 흐름은 이번에 돌리지 않았다. 실기기·관리형 스캐너와 함께 T4다.
2. **파트너 실무자(`partner_member`) 세션을 못 열었다.** 데모 시드에 계정이 없다. 역할 차이는 소스·계약으로만 확인했다.
3. **360px 상단 탭 줄**은 가로 스크롤 상자 안에서 넘친다. 문서 가로 스크롤은 0이라 이 기능의 FE-T31 기준에는 맞지만, 탭이 잘려 보이는 것은 남은 배치 다듬기다.
4. 1280·768·360만 보았다. 실제 CloudFront·Argo CD·실기기 화면은 T4다.

## 스크린샷

- `scr037-gate-status-1280-empty.png` — 데모 원천 그대로(0/7, 이상 표시 없음, 마지막 동기화 `원천 없음`)
- `scr037-gate-status-1280.png` — 임시 값이 들어온 1280 화면(2/7, 업로드 대기, 동기화 지연, 이상 표시 1건)
- `scr037-gate-status-768.png` — 같은 값의 768 화면(한 열, 표는 카드 안 가로 스크롤)
- `scr037-gate-status-768-empty.png` — 원천 그대로의 768 화면
- `scr037-gate-status-360.png` — 360 화면(기기 표가 세로 카드)

개인정보·계좌번호는 넣지 않았다. 화면에 보이는 판매자 정보는 데모 시드의 예시 값이다.
