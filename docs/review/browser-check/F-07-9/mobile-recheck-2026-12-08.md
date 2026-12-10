# 브라우저 확인: F-07-9 파트너 콘솔 360/768 다시 보기(LCH-130·LCH-170 T2)

- 날짜: 2026-12-08
- 커밋: `8d04734d2`(develop)
- 근거 계획: `docs/review/plans/F-07-9-audit.md` §0.1 'T2 다시 보기 시나리오' 1~5
- 브라우저: Playwright 1.64.1 번들 Chromium 156.0.8078.4(헤드리스, PowerShell에서 실행). Claude in Chrome은 쓰지 않았다(하위 에이전트 무대에 시험용 프로필 연결 없음)
- 무대: 계획은 LCH-080 데모 kind를 적었으나, 이 PC가 다른 갈래로 바빠 kind·Docker를 쓰지 않고 가짜 API로 봤다.
  - 파트너 콘솔: 운영 빌드(`next build`, `PEAKET_NEXT_DIST=.next`)를 `next start -p 4102`로 띄웠다(`tools/web-checks` reflow 설정과 같은 포트·방식). partner-api(`https://partner-api.peaket.example`)는 Playwright 요청 가로채기로 계약 모양 값을 냈다(`reflow/partner-mobile.spec.mjs`의 대역과 같은 값: 판매자 7항목·정산 계좌 끝 네 자리·라이브 공연 한 회차)
  - 소비자 웹(시나리오 4): 개발 서버(`pnpm --filter @peaket/web dev`)와 계약 모양 가짜 API(`apps/web/scripts/mock-api.mjs` 4010), `apps/README.md` '계약 모양 가짜 API로 화면 띄워 보기'의 환경값
- 폭: 휴대폰 360×640, 태블릿 768×1024(d5 §3.9)

| 시나리오(근거 ID) | 결과 | 본 것 | 콘솔·요청 오류 | 캡처 |
| --- | --- | --- | --- | --- |
| 1. SCR-063 라이브 개요 진행 단계(LCH-130, FE-T31) | 통과 | `/events/0190f3a1-…-0401`(실제 UUID 분기). `nav[aria-label="공연 진행 단계"]`의 보이는 단계 7개. 360: 한 열(x 1종, 줄 7), 단계 상자 `scrollWidth` 326 = `clientWidth` 326. 768: 한 줄 7칸(y 1종), 718 = 718. 문서 가로 스크롤 0(360 = 360, 768 = 768). `.stepper` `flex-wrap: wrap` | 없음 | `recheck-scr063-stepper-360.png`, `recheck-scr063-stepper-768.png` |
| 2. SCR-021 등록 위저드 단계 표시(공용 `.stepper`, LCH-130) | 통과 | 768: `/events/new`와 `/events/evt-lumen-2026/edit` 모두 보이는 단계 5개가 한 줄(줄 1), 단계 상자 606 = 606, 문서 가로 스크롤 0. 360: 두 경로 모두 `.stepper`를 그리지 않고(보이는 것 0) 안내 카드 "공연 등록과 수정은 태블릿이나 데스크톱에서 합니다"와 [링크 복사]를 보인다. d5 §3.9 SCR-021 행(입력·임시저장은 휴대폰 범위 밖)과 맞다. 문서 가로 스크롤 0 | 없음 | `recheck-scr021-stepper-768.png`, `recheck-scr021-new-360.png` |
| 3. SCR-020 판매자 정보(LCH-170 T2) | 통과, 참고 1·2 | 관리자·실무자(`?role=member`) 모두: 신원정보 7항목(상호·대표자·주소·전화·전자우편·사업자등록번호·통신판매업 신고번호)과 법정 고지("통신판매중개자로서 이 공연의 당사자가 아닙니다"), '중개자 지위와 정산' 5행(판매자·정산 계좌 예금주·중개수수료율·예매 취소·환불·양도·재판매). 배치: 360은 정보 카드와 정산 주체 카드가 1열(같은 x, 세로로 쌓임), 768은 2열(같은 y). 관리자 768: [변경 요청] 보이고 활성. 관리자 360: [변경 요청] 숨김, 안내 카드 "판매자 정보 변경 요청은 태블릿이나 데스크톱에서 합니다". 실무자 768: [변경 요청]이 `aria-disabled="true"`이고 `aria-describedby` 글 "변경 요청은 파트너 관리자만 할 수 있습니다"(자물쇠 줄로도 보임). 실무자 360: 단추 숨김. 네 경우 모두 문서 가로 스크롤 0 | 없음 | `recheck-scr020-member-768.png`, `recheck-scr020-admin-360.png` |
| 4-가. SCR-002 판매자 줄·[판매자 정보] 모달(LCH-170 T2, transfer-refund §2.2) | 통과 | `/events/0b8f1f2e-…-4e01`(가짜 API 고정 자료 회차). '판매자와 안내' 칸의 법정 고지 띠에 "판매자: (주)피켓공연. PEAKET은 통신판매중개자로서 이 공연의 당사자가 아닙니다 …". [판매자 정보]를 누르면 대화상자 '판매자 정보'에 7항목(상호·대표자·주소·전화·전자우편·사업자등록번호·통신판매업 신고번호, 빠짐 0)과 같은 법정 고지. 360은 바닥 시트(폭 360 = 화면 폭), 768은 가운데 대화상자(폭 520). 대화상자와 문서 가로 스크롤 0 | 개발 서버 환경 경고 둘: CSP `frame-src`에 `'none'`과 다른 출처가 함께 있다는 경고, 대기열 구간 파일(`/v1/queues/…/segment-states/0.json`) 404(가짜 API에 없음). 판매자 표시와 무관 | `recheck-scr002-seller-modal-360.png`, `recheck-scr002-seller-modal-768.png` |
| 4-나. SCR-011 결제 직전 판매자 정보 상자(LCH-170 T2) | **확인 못 함**(결함 1 발견) | 실제 경로(`/booking/evt-lumen-1025/checkout`)는 입장·홀드 탭 저장값이 없어 대기실(`/queue/evt-lumen-1025`, 3004)로 보낸다. 대기실·입장 흐름까지 띄우는 것은 이 시간 안에 못 했다. 대신 개발 서버 미리보기(`?state=입력`·`?state=위젯 준비`)를 열었더니 둘 다 **HTTP 500**이다 | 서버 로그: `Attempted to call thirdPartyRows() from the server but thirdPartyRows is on the client`(`CheckoutForm.tsx:99`) | 없음 |
| 5. 자동 근거 `partner-mobile.spec.mjs` 다시 돌리기(FE-T31) | 통과 | `tools/web-checks`에서 `pnpm install --frozen-lockfile` 뒤 위 파트너 운영 빌드를 띄우고 `PEAKET_WEB_CHECKS_SERVERS=external playwright test -c playwright.reflow.config.mjs reflow/partner-mobile.spec.mjs --project=chromium-320 --project=chromium-640` → **61 passed(1.5분), 실패 0, 다시 시도로 통과한 것 0**. 2026-12-02 기록(`docs/review/plans/F-07-12.md` §10)의 61/61과 같다. 계획 §0.1 5의 `--project=chromium-768`은 이 설정에서 제목 `/ 768: /`을 고르는데 이 파일의 768 시험 제목은 ' 640: ' 표시를 쓰므로(파일 머리 TR-01) 0건이 된다. 그래서 `chromium-640`(뷰포트는 시험이 768로 바꿈)을 썼다 | 없음 | 없음 |

## 실패와 확인 못 함

- 결함: 파트너 콘솔(시나리오 1·2·3·5)에는 없다. 소비자 웹 개발 미리보기에서 하나(결함 1)를 찾았다.
- **결함 1(SCR-011 개발 서버 미리보기 500)**: `apps/web/src/_pages/checkout/ui/CheckoutPreview.tsx`(서버 컴포넌트, `?state=` 미리보기 분기)가 그리는 `CheckoutForm`이 `thirdPartyRows()`를 서버에서 부르는데, 그 함수를 `'use client'` 파일인 `apps/web/src/entities/payment/browser.ts`에서 가져와 Next가 500을 낸다. 실제 화면(`CheckoutLive.tsx`, 클라이언트)은 같은 함수를 브라우저에서 부르므로 이 오류가 나지 않을 것으로 보이나 이번에 그 경로는 열지 못했다. 미리보기는 운영 묶음에 들지 않으므로(ADR-0228) 운영 영향은 없고 `/preview`의 SCR-011 상태 그림만 깨진다. 가져오는 곳이 `browser.ts`로 바뀐 커밋은 `ded709c25`(CIFIX-web-budget-2026-12-06, '결제 문구 이동')로 보인다(추정, 고치지 않음).
  - 재현: (1) `apps/README.md` '계약 모양 가짜 API로 화면 띄워 보기' 1·2대로 가짜 API(4010)와 소비자 웹 개발 서버(3000)를 띄운다. (2) `http://localhost:3000/booking/evt-lumen-1025/checkout?state=입력`을 연다. (3) 500 오류 화면, 개발 서버 로그에 위 오류와 `CheckoutForm.tsx:99:30`.
  - 그래서 SCR-011의 7항목·고지 본문 배치(360/768)는 이번에 확인 못 했다. 실제 경로로 보려면 입장·홀드 저장값을 넣거나(`tools/web-checks/reflow/open.mjs`의 좌석 화면 방법) 결함 1를 고친 뒤 미리보기로 본다.
- 참고 1(SCR-020 '정산 계좌 예금주' 줄): 표의 '정산 계좌 예금주' 값이 늘 "확인 필요 · 판매자 상호나 대표자와 같아야 합니다"이고 '중개수수료율'도 "확인 필요"다. 같은 카드 아래 줄은 "정산 계좌: 우리은행 ****1234 · 예금주 확인 완료"라 한 카드에 '확인 필요'와 '확인 완료'가 함께 보인다. 코드 주석(`apps/partner/src/_pages/partner-settings/ui/seller-live-view.ts` `DisclosureCard`)대로 파트너 API가 예금주 이름·수수료율을 싣지 않아서이고 의도된 빈칸 채움이므로 결함으로 세지 않는다. 읽는 사람이 헷갈릴 수 있어 문구 정리 후보로만 남긴다.
- 참고 2(SCR-020 실무자 판정): 실제 API 판(`?state=` 없음)에서도 실무자 화면은 주소의 `?role=member`로 고른다(`apps/partner/src/shared/lib/preview.ts` `resolveRole`). 서버가 `partner_admin`만 받으므로(403) 권한 문제는 아니지만, 운영에서 실무자가 관리자 화면을 보지 않게 하려면 세션 역할로 판정해야 한다. 이 확인의 범위 밖이라 기록만 한다.
- 확인 못 함: 시나리오 4-나(SCR-011) 하나. 까닭은 결함 1와 위 실제 경로의 입장 조건이다.

## 캡처(같은 폴더, `recheck-` 접두)

- `recheck-scr063-stepper-360.png`·`recheck-scr063-stepper-768.png` — SCR-063 진행 단계 한 열·한 줄
- `recheck-scr021-stepper-768.png` — 위저드 단계 표시 한 줄(768)
- `recheck-scr021-new-360.png` — 위저드 360 안내 카드
- `recheck-scr020-member-768.png` — SCR-020 실무자 768(2열, 이유 글)
- `recheck-scr020-admin-360.png` — SCR-020 관리자 360(1열, 안내 카드)
- `recheck-scr002-seller-modal-360.png`·`recheck-scr002-seller-modal-768.png` — SCR-002 [판매자 정보] 바닥 시트(360)·대화상자(768)
