# 브라우저 확인: F-07-9 판매자 정보·중개자 고지 360/768 다시 보기(2026-12-16, LCH-130·LCH-170 T2)

- 날짜: 2026-12-16
- 커밋: `e396b5bfb`(LOCAL-CHECKS-2026-12-16 구현)
- 근거 계획: `docs/review/plans/F-07-9-audit.md` §0.1, `docs/review/plans/LOCAL-CHECKS-2026-12-16.md`
- 브라우저: Playwright 1.64.1 번들 Chromium 156.0.8078.4(헤드리스). Claude in Chrome 시험용 프로필 연결이 없어 Playwright로 대신 확인했다(다음 연결된 턴에 다시 누른다).
- 무대: 운영 빌드(`PEAKET_BUILDS=prod node seed-css/build.mjs web partner console`)와 `tools/web-checks` reflow 설정의 가짜 API. SCR-011 미리보기는 개발 서버(`PEAKET_NEXT_DIST=.next-dev`, 포트 4001)와 가짜 API 없이 정적 `entities` 자료로 확인했다.
- 폭: 휴대폰 360×640, 태블릿 768×1024(d5 §3.9).

| 시나리오(근거 ID) | 결과 | 본 것 | 콘솔·요청 오류 | 캡처 |
| --- | --- | --- | --- | --- |
| 1. SCR-020 판매자 정보(LCH-130·LCH-170 T2, FE-T31, J-T45 ⑦) | 통과 | `tools/web-checks/reflow/partner-mobile.spec.mjs`를 `--project=chromium-320 --project=chromium-640`로 63/63 통과. 신원정보 7항목·법정 고지·'중개자 지위와 정산' 5행, 360 1열·768 2열, 관리자 [변경 요청]/실무자 사유, J-T45 ⑦ 반려 배너(시각·항목·범주)와 768 반려 뒤 다시 요청이 보인다. 문서 가로 넘침 0 | 없음 | 저장소 밖 임시 실행(기존 `docs/review/browser-check/F-07-9/recheck-scr020-*.png`와 같은 시험) |
| 2. SCR-002 판매자 줄·[판매자 정보] 모달(LCH-170 T2, transfer-refund §2.2) | 통과 | `/events/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01`에서 법정 고지 "PEAKET은 통신판매중개자로서 …"가 보이고 [판매자 정보] 대화상자에 같은 고지와 7항목(상호·대표자·주소·전화·전자우편·사업자등록번호·통신판매업 신고번호)이 모두 보인다. 360·768 모두 문서 가로 넘침 0. `SCR-002 판매자 정보 모달 기본 폭` 2/2 통과 | 없음 | `C:/Users/ghwnd/AppData/Local/Temp/opencode/wave4-scr002-modal-360.png`·`-768.png`(저장소 밖) |
| 3. SCR-011 주문·결제 판매자 정보 상자(LCH-170 T2, R-T15) | 통과(고침 뒤) | 개발 서버 `/booking/evt-lumen-1025/checkout?state=입력`이 360·768 모두 **HTTP 200**. 본문에 `판매자:` 이름·법정 고지 "PEAKET은 통신판매중개자로서 이 공연의 당사자가 아닙니다…"와 7항목이 모두 보이고 문서 가로 넘침 0. 고치기 전에는 `thirdPartyRows` 서버 호출 500이었다(`LOCAL-CHECKS-2026-12-16`) | 개발 HMR WebSocket 연결 실패 한 줄(미리보기 개발 서버 도구, 판매자 표시와 무관) | `C:/Users/ghwnd/AppData/Local/Temp/opencode/wave4-scr011-360.png`·`-768.png`(저장소 밖) |
| 4. SCR-065 판매자 정보 변경 검토 반려 흐름(참고, LCH-080 T2 일부) | 통과(데스크톱 대역) | `reflow/console-seller-review.spec.mjs` 9/9 통과. 반려 사유 범주를 고르기 전에는 보내지 않고 고른 범주를 본문에 실어 보낸다. 승인에는 범주 칸이 없고, 422·409 재읽기·저장된 범주 안내가 동작한다. kind 실제 ops 콘솔·파트너 A→B 전환·360/768 폭은 아직 확인하지 않았다 | 없음 | 저장소 밖 임시 실행 |

- 자동 근거 명령: `corepack pnpm exec playwright test -c playwright.reflow.config.mjs reflow/partner-mobile.spec.mjs --project=chromium-320 --project=chromium-640` → **63 passed (3.2m)**, `reflow/console-seller-review.spec.mjs --project=chromium-default` → **9 passed (1.2m)**.
- 실패·확인 못 함: 실제 Claude in Chrome·실기기 없음(LCH-130 소유자 몫). LCH-080 T2의 kind Playwright·SCR-065 360/768·파트너 A→B 전환 초기화는 이 확인 범위 밖이다.

## 2026-12-24 다시 확인(LCH-130·LCH-170)

- 까닭: 2026-12-16 뒤에 파트너 화면과 예매 확인서의 중개자 고지가 바뀌었다.
- 커밋: `eea6a6fa6`(가지 `integrate/2026-12-24-b`). 브라우저와 무대는 위와 같다(Playwright 번들 Chromium 헤드리스, `web`·`partner`·`console` 운영 빌드와 가짜 API).
- `reflow/partner-mobile.spec.mjs --project=chromium-320 --project=chromium-640` → **65 passed(51.3s)**. SCR-020 판매자 정보, SCR-023, SCR-024와 라이브 개요의 360·768 배치를 본다.
- `reflow/console-seller-review.spec.mjs --project=chromium-default` → **9 passed(24.1s)**. SCR-065 기본 폭.
- 확인하지 않은 것: 예매 확인서의 고지 글(단위 시험만), 실기기(소유자 몫), kind 실제 서버(LCH-080).
