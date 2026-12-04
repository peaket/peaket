# 브라우저 확인: F-06-5 SCR-066 팬 조회 상태 화면(403·404·410·5xx)

- 날짜: 2026-12-04(KST 09:36~09:55)
- 무대: 데모 kind `lane4-demo`, 관제 콘솔 `https://console.peaket.example:19444`
- 가지 끝 커밋: `claude/wave-cs-14c342` `1c6bf57d9`(ops-svc·console-host), `9a802cb93`(core-svc). 무대 준비는 `docs/review/browser-check/PRF-175/charged-closed-refund.md` '무대 준비'와 같고, 팬 조회를 위해 core-svc도 다시 빌드·0069~0073 마이그레이션을 올렸다(새 ops의 굿즈 주문 원천이 옛 core에 없어 주문 탭이 500이었다). 제품 코드·계약은 고치지 않았다.
- 계정(역할): `daeun`(cs_agent), `sujin`(commander), `seoyeon`(viewer)
- 브라우저: `tools/web-checks`의 Playwright 1.64.1 Chromium headless 1440×1000, `ignoreHTTPSErrors`, `--host-resolver-rules=MAP *.peaket.example 127.0.0.1`, 관제 요청의 CloudFront 흉내 머리는 네트워크 단계에서만 붙였다.
- 정본·범위: d5 §7.14 SCR-066(상태 표 '없음'·'열람 기록'), `docs/review/plans/F-06-5.md` §1(역할·`no-store`·403·404·410 안내·오류·다시 불러오기)·§3, `docs/api/guidelines.md` '오류'(의존 서비스 장애는 503과 `Retry-After`).
- **결과: 실패(2건)**. 403·404는 정본대로다. 410은 서버가 맞게 답하지만 화면이 그 안내에 닿지 않고, 5xx(원천 하나 끊김)는 화면 글·[다시 불러오기]는 있으나 서버가 503이 아니라 500이다.

## 합성 자료(데모 DB에만)

- identity: 보존 끝 계정 `1607c6c1-8d17-4183-82d1-bf4354f93726`(status `DELETED`, `deleted_at` 하루 전, 회원 코드 `WCS-T4XK`, 이름·연락처 없음).
- 5xx는 A(F-06-3 다시 발권) 확인 중 ticket-svc를 replicas 0으로 멈춘 창에서 봤다(따로 끊지 않았다).

## 단계와 결과

| # | 상태 | 실제 응답·화면 | 결과 |
| --- | --- | --- | --- |
| 1 | 404 없는 회원 코드 | `ZZZ-ZZZZ` 찾기 → `POST /v1/ops/fan-lookups` 404 → `찾는 계정이 없습니다` / `주문번호·예매번호·회원 코드를 다시 확인해 주세요. 이름·전화번호로는 찾지 않습니다.`(d5 상태 '없음') | 통과(스크린샷) |
| 2 | 404 없는 주문번호 | `2026120499999` 찾기 → 주문번호·예매번호 두 번 404 → 같은 글 | 통과 |
| 3 | 404 남의 주문·없는 계정(API) | 지민 계정에 남의 주문 ID(`baeb7c04-…`)로 열람 → 404 `그 계정의 주문이 아닙니다`, 없는 계정 열람 → 404 `팬 계정을 찾을 수 없습니다`. 화면에서는 남의 주문 [열람]을 만들 길이 없어 API로만 봤다(화면 글 매핑은 `찾는 계정이 없습니다`) | 통과(API) |
| 4 | 403 viewer | 셸 메뉴에 '팬 조회'가 없다. 깊은 주소 `/customers/{지민}`과 찾기 모두 `GET/POST …` 403 → `팬 조회를 볼 권한이 없습니다` / `CS 담당자와 operator·commander가 씁니다. 셸 메뉴에도 이 화면이 없습니다.`·[대시보드로] | 통과(스크린샷) |
| 5 | 410 보존 끝 | `WCS-T4XK` 찾기 → 요약 `상태 삭제됨`, 이름·휴대폰·이메일 `—`, 로그인 수단 `없음`. [열람]이 **까닭 글 없이 비활성**이라 사유 대화상자·410 글에 닿지 않는다. 같은 열람을 API로 보내면 **410** `retention-ended` `탈퇴·보존 기간이 끝나 값을 지웠습니다` | **실패(가벼움)** |
| 6 | 5xx 원천 하나 끊김 | ticket-svc 0개에서 [티켓] 탭 → `GET …/tickets` **500** → `서버에서 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요`·[다시 불러오기]. 같은 때 [주문] 탭은 200(지민 주문 셋)이라 다른 탭은 살아 있다 | **실패(서버 상태 코드)** |
| 7 | 열람 기록 | commander가 [열람] → 사유 대화상자 → `POST …/unmaskings` 200 → `열람 기록 · 열람 사유: F-06-5 확인용 분쟁 접수 확인(합성) · 09:52 KST`(d5 상태 '열람 기록') | 통과(스크린샷) |
| 8 | 캐시 | 상세 응답 `Cache-Control: no-store` | 통과 |

## 결함

1. **410 안내가 화면에 없다(가벼움).** 재현: 보존 끝 계정을 찾는다 → [열람]이 비활성이고 까닭이 없다. 기대: 계획 F-06-5 §1 '403·404·410 안내', 화면 모델의 410 글 `탈퇴·보존 기간이 끝나 값을 지웠습니다`(`apps/console-host/src/pages/customers/model/fans.ts` `problemText`). 실제: 단추가 `disabled={!hasMasked}`(가린 값이 없으면)라 서버 410에 닿지 않고, 요약에도 보존 끝 안내가 없다(`ConnectedPage.tsx` 계정 요약 머리). d5 §7.14 상태 표에는 410 행이 없어 글은 계획 값이다.
2. **원천 장애가 500이다.** 재현: ticket-svc를 멈추고 [티켓] 탭을 연다. 기대: 의존 서비스를 못 쓰면 503과 `Retry-After`(`docs/api/guidelines.md` '오류' 62행, 계획 F-06-5 §3 '원천이 없으면 503 `fan-lookup-unavailable`'). 실제: 500, ops 로그 `14 UNAVAILABLE: No connection established …`(gRPC 오류를 문제로 바꾸지 않음). 화면 글은 5xx 공통 글이라 사람에게 보이는 차이는 작다.

## 함께 본 것

- 열람 접속기록의 접속지가 게이트웨이 파드 주소로 남는다 — `access-evidence.md` '함께 찾은 결함'.
- 무대 틈: 새 ops-svc는 core-svc 내부 굿즈 주문 경로(`/internal/v1/fans/orders`)를 부르므로 ops만 새로 올리면 [주문] 탭이 500이다. core를 함께 올린 뒤 200을 봤다.

## 남은 것

- 휴대폰·태블릿 배치, 실제 staging 원천(F-06-5 §6 T4).
- 합성 계정 `1607c6c1-…`은 데모 identity DB에 남아 있다.

## 스크린샷

- `scr066-not-found.png` — 없는 회원 코드의 '찾는 계정이 없습니다'
- `scr066-viewer-403.png` — viewer 깊은 주소의 권한 없음
- `scr066-retention-ended.png` — 보존 끝 계정 요약([열람] 비활성)
- `scr066-tickets-5xx.png` — ticket-svc를 멈춘 때의 [티켓] 탭
- `scr066-unmask-reason.png` — commander 열람 뒤 '열람 사유 … KST'
