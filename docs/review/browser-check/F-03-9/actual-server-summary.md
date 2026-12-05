# 브라우저 확인: F-03-9 데모 모드 ops-svc 무대의 점검 보고 요약(T2 C-T60 ⑭)

- 날짜: 2026-12-05(KST)
- 계획: `docs/review/plans/F-03-9.md` §4.3·§5.4, 감독 결정 G-5(T1+T2). 시험은 고정된 것(시험 `df76a78c3`, 시험 리뷰 `0c8a98801`)을 그대로 돌렸다.
- 무대: F-03-7-demo와 같은 데모 무대(`tools/web-checks/console-commands/stage.mjs`, core 켜기 + 데모 켜기). ops-svc만 `PEAKET_ENV=demo`이고 실제 `dist/main.js`다. Docker 자리 `docker`, 잠금 태그 `wave-console-F-03-9-impl`(13:54 잡고 14:24 놓음).
- 빌드: 서비스 `pnpm exec turbo run build --filter="./services/*"`(28개), 콘솔 **데모 빌드** `PEAKET_CONSOLE_DEMO=1 PEAKET_OPS_API_ORIGIN=http://localhost:4280`. 끝나고 운영 빌드(`PEAKET_CONSOLE_DEMO` 없이)로 되돌렸다.
- 엔진: Chromium·Firefox(Playwright의 판, `PEAKET_FIREFOX` 없이).
- 계정: 무대가 만든 commander(한 명). 비밀번호·TOTP 시드·패스키 개인키는 싣지 않는다.
- 결과: **⑭ 통과(Chromium·Firefox)**. 같은 실행의 옛 F-03-7 T2-15 ①은 두 엔진 모두 실패했고 ②③은 그 뒤라 돌지 않았다. 까닭은 두 시험 파일의 픽스처가 겹치는 것이다(§3, 시험 이의 TI-01). 옛 spec만 새 무대에서 따로 돌리면 6/6 통과다.

## 1. 실행

```bash
# 저장소 뿌리
pnpm exec turbo run build --filter="./services/*"
PEAKET_CONSOLE_DEMO=1 PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build

# tools/web-checks
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-9-impl pnpm run console-demo
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-9-impl pnpm exec playwright test -c playwright.console-demo.config.mjs console-commands/self-review-demo.spec.mjs

# 운영 빌드로 되돌린 뒤 회귀
PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-9-impl pnpm exec playwright test -c playwright.console-close.config.mjs
```

| 실행 | 결과 |
| --- | --- |
| `console-demo`(마지막 실행, 14:10~14:14) | 8개 가운데 **2 통과(⑭ Chromium·Firefox)**, 2 실패(옛 T2-15 ① 두 엔진), 4 돌지 않음(옛 ②③, 같은 묶음 앞 시험 실패), 4.1분 |
| 옛 `self-review-demo.spec.mjs`만(새 무대) | **6/6 통과**(2.3분) |
| 운영 빌드 회귀 `console-close` | **24 통과·4 건너뜀**(Firefox 4 건너뜀은 패스키 가상 인증기가 Chromium만이라 앞 묶음과 같다), 5.9분 |

- 실행마다 Playwright가 무대를 강제로 끝내 `gate-f034-*` 컨테이너가 남았다. 손으로 `docker rm -f -v`했고 끝에 남은 것은 없다.

## 2. 누른 흐름(⑭)

| 단계 | 본 것 | Chromium | Firefox |
| --- | --- | --- | --- |
| 무대 | `demo = { enabled: true, ready: true, opsEnv: 'demo' }`, core 준비, 무대 PostgreSQL 컨테이너 | 통과 | 통과 |
| 픽스처 | 엔진 몫 지난 달 점검(Chromium 2025-01, Firefox 2025-02)과 이상 건 둘(본인 대상 '수동 검토', 남 대상 '대량 다운로드')을 `psql`로 넣음 | 통과 | 통과 |
| 종결 전 | 점검을 고르면 요약 GET 200(`demo: true`, `completedAt: null`, 수 `{2,0,2,0}`), 요약 칸 '이상 건 2건 · 종결 0건 · 열린 건 2건', 시연 글 없음, 배지 '데모 환경' 하나 | 통과 | 통과 |
| 종결 | 본인 카드 [자기 점검(시연)으로 종결] → POST 200·`selfReviewDemo: true` → 화면이 요약을 다시 읽어 `selfReviewDemo 1` | 통과 | 통과 |
| 다시 열기 | 요약 수 `{2,1,1,1}`이 무대 DB `access_finding`의 셈과 같음, 열린 건 하나('대량 다운로드'), 응답에 commander ID 없음, '자기 점검(시연) 1건 — 다른 사람의 확인이 아니어서 견제로 세지 않습니다.'와 배지 '자기 점검(시연)', 콘솔 오류 0 | 통과 | 통과 |

그림: `scr032-access-summary-demo-chromium.png`, `scr032-access-summary-demo-firefox.png`(요약 칸이 상세 칸 위에 따로 있다).

## 3. 옛 T2-15 ① 실패(시험 이의 TI-01, Fix-By: test)

- 증상: `self-review-demo.spec.mjs` `onReview`가 목록 단추를 `filter({ hasText: '2026-12' })`로 고르는데, 같은 무대에서 먼저 돈 ⑭ 픽스처의 점검(2025-01·2025-02)이 `due_at = now() + 3일`(2026-12-08…)이라 목록 단추 아래 글(기한)에 '2026-12'가 들어 단추가 2~3개 잡힌다(엄격 모드 위반). 화면·서버 동작이 아니라 두 고정 시험의 픽스처가 겹친 것이다. 계획 §9 위험 ③이 말한 '실행 차례에 따른 섞임'이 기한 글로 생겼다.
- 옛 spec만 새 무대에서 돌리면 6/6 통과다(§1 표). 고칠 길(시험 담당 몫): ⑭ 픽스처의 `due_at`을 그 점검 달 안으로 두거나, 옛 spec이 목록 단추를 제목(`2026-12`로 시작하는 굵은 글)으로만 고른다.
- 첫 실행에서는 옛 ①이 한 가지 더 실패했다: 요약 칸을 처음 상세 칸 안(점검 머리 아래)에 두어 상세 칸에 '데모 환경' 배지가 둘이 되었다(옛 시험은 상세 칸에서 그 배지를 정확히 하나로 찾는다). 요약 칸을 상세 칸 밖(같은 오른쪽 열, 상세 칸 위)으로 옮겨 고쳤다. 이 자리 바꿈은 계획 §4.3 '머리 아래'와 다르다.

## 4. 앞 묶음 그림

옛 spec 따로 실행과 `console-close` 회귀가 `docs/review/browser-check/F-03-7/`의 그림 15장을 다시 찍었다(`scr032-access-self-demo*` 넷, `scr032-access-self-*` 둘, `scr032-compliance-*` 여섯, `fe-t18-shortcuts-*` 둘, `scr030-command7-dry-run-chromium`). 접속기록 점검 그림에는 새 요약 칸이 보인다. 고치지 않았고 감독이 커밋에 넣을지(또는 되돌릴지) 정한다.

## 5. 구현 결과 2차(TI-01 고친 시험으로 다시)

- 기준 트리 7d86025d8: 시험 d438ac90c가 ⑭ 픽스처 점검의 마감을 점검 달 안으로 옮겼고, 시험 리뷰 다시 보기가 그 고침을 통과시켰다. 구현은 1차(3f27db033)와 같다.
- 2026-12-05 14:49~14:53, Docker 잠금 `wave-console-F-03-9-impl`(잡고 놓음). 서비스 빌드(`pnpm exec turbo run build --filter="./services/*"`, 28개) → 데모 콘솔 빌드(`PEAKET_CONSOLE_DEMO=1 PEAKET_OPS_API_ORIGIN=http://localhost:4280`) → `pnpm run console-demo`.
- 결과: **8/8 통과**(3.1분). F-03-9 T2 C-T60 ⑭와 옛 F-03-7 T2-15 ①②③가 Chromium·Firefox에서 모두 통과했다. 같은 무대에서 두 시험 파일이 함께 돌아도 서로 섞이지 않는다.
- 뒤처리: 운영 빌드로 되돌렸다(`PEAKET_CONSOLE_DEMO` 없이). Playwright가 무대를 강제로 끝내 남은 `gate-f034-*` 컨테이너 넷(데모 Kafka·데모 Valkey 포함)은 `docker rm -f -v`로 지웠고, 남은 것은 없다.
- 다시 찍힌 그림: F-03-9 `scr032-access-summary-demo-{chromium,firefox}.png`, F-03-7 `scr032-access-self-demo-before-{chromium,firefox}.png`·`scr032-access-self-demo-{chromium,firefox}.png`. 되돌리지 않았다.
