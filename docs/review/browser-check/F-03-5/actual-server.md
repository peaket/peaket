# 브라우저 확인: F-03-5-close T17 실제 서버 공지·홈 구성(명령 7·C-T29)

- 날짜: 2026-12-04(KST 오전)
- 무대: `tools/web-checks/console-commands`의 실제 프로세스 무대를 **core 켜기**(`PEAKET_CONSOLE_STAGE_CORE=1`)로 띄웠다. PostgreSQL 18·Valkey 8.1(Docker, 컨테이너 이름 `gate-f034-*`), identity-svc·ops-svc·core-svc 실제 `dist/main.js`, bundle의 queue·admission·purchase·payment(받는 쪽 넷), core-svc의 웹 홈 캐시 무효화를 받는 무대 기록기. 콘솔 미리보기 `http://localhost:4280`, 무대 제어 `http://localhost:4281`.
- Docker 자리: 갈래 공용 잠금 `docker`(owner.txt 첫 줄 `wave-console-F-03-5-impl`). 무대에는 `PEAKET_STAGE_DOCKER_SLOT=docker`·`PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-5-impl`로 알렸다.
- 빌드: 기준 커밋 `0bd33b1fe` 위 이 묶음 구현 작업 트리(커밋 전). ops-svc는 `pnpm exec turbo run build --filter=@peaket/ops-svc...`로 다시 빌드했고, 콘솔은 `PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build`의 운영 산출물이다.
- 엔진: Chromium 156.0.8078.4(Playwright 1.64.1). Firefox는 ⑥에서만 쓰고 이 PC 설정대로 설치한 정식 Firefox(`PEAKET_FIREFOX=system`, WebDriver BiDi)를 띄운다 → [phone-tablet.md](phone-tablet.md).
- 계정: 무대가 만든 `commander`·`operator`·`viewer`(비밀번호·TOTP·패스키는 무대가 만든 시험 값이라 싣지 않는다). 패스키 재인증은 Chromium 가상 인증기다.
- 결과: **부분 통과**. 첫 실행 `corepack pnpm run console-notices-actual` 7개 가운데 ①④⑦ 통과, ②③⑤⑥ 실패(14.2분). 실패 넷의 까닭은 시험 선택자 하나(②), 시험 기대와 화면의 미리 막기 차이 하나(③ 화면 단계), 제품 계약 결함 하나(⑤), 화면 결함 하나(⑥, 고침) 이다. 명령 7 흐름 자체는 같은 무대에서 손 대본으로 끝까지 통과했다(§3).

## 1. 실행

```bash
# 저장소 뿌리
pnpm exec turbo run build --filter=@peaket/ops-svc...
PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build

# tools/web-checks
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-5-impl PEAKET_FIREFOX=system corepack pnpm run console-notices-actual
```

- 무대 준비는 약 4분이다. core-svc는 역할 로그인 다섯으로 떴고(`core-svc 준비(app …, gRPC …, 웹 캐시 기록기 …)`), `POST /stage/core/seed`가 판매 승인 공연·승인 전 공연·홈 배너 이미지 작업을 넣었다.
- ops-svc의 홈 구성 저장이 core 게시(gRPC `PublishHomeLayout`)까지 갔다. 승인된 공연 구성은 200, 승인 전 공연은 core가 거절해 422 `home-layout-production-not-approved`였다.

## 2. 시험별 결과(첫 실행)

| 시험 | 결과 | 본 것·까닭 |
| --- | --- | --- |
| T17 ① 템플릿 작성·패스키 승인 | 통과(29.9s) | operator가 화면에서 네 언어 템플릿을 쓰고, commander가 [승인] → 패스키 재인증 → '승인됨'. 서버 목록도 APPROVED·네 언어 그대로. If-Match는 따옴표로 감싼 판이다(TR-01 고침) |
| T17 ② 명령 7 → 대기 공지 칸 → 내리기 | 실패(5.0m, 시간 초과) | 첫 줄 `more.getByLabel('명령', { exact: true })`가 요소를 찾지 못했다. 화면의 `<label><span>명령</span><select>…</select></label>`에서 Playwright `getByLabel`은 라벨 글 전체(선택지 글 포함)로 견주어 정확히 '명령'과 맞지 않는다. Chromium의 접근성 이름은 정확히 '명령'이다(`getByRole('combobox', { name: '명령', exact: true })`는 찾는다). 시험 이의 → 아래 §3에서 같은 흐름을 역할 선택자로 확인했다 |
| T17 ③ C-T29 422·400·412·403 | 실패(1.0m) | 앞 단계 통과: 직접 PUT의 승인 전 공연 422 `home-layout-production-not-approved`, 원본 홈 피드에 그 공연 없음. 멈춘 곳: 화면에서 승인 전 공연 ID를 넣고 [홈에 게시하기]를 누르면 PUT이 나가야 하는데, 화면이 판매 승인 목록(core `GET /v1/ops/sale-reviews?status=APPROVED`)으로 먼저 막아 '판매 승인된 공연이 아님'·[홈에 게시하기] 막힘을 보인다(요청 0). 시험 기대와 기존 화면 동작(보내기 전 막기)이 다르다. 시험 이의. 뒤 단계(400·403·412)는 돌지 않았다 |
| T17 ④ 감사 사유·전후 차이 | 통과(2.0s) | 화면에서 배너 제목·부제를 바꿔 게시 → 200, 판 +1. ops DB `audit_chain`의 `HOME_LAYOUT_PUBLISHED` 한 건, `reason` 같고 `before`·`after`가 다르다 |
| T17 ⑤ 홈 피드 반영·웹 캐시 무효화 | 실패(29.9s) | 기록기에 `POST /internal/v1/home-cache`가 닿았고(첫 구성), 캐시 수명 `max-age=30`이다. 그러나 core `GET /v1/home`의 배너에 `title`이 없다(`[undefined]`). 무대 core DB `home_banner.title`·`subtitle`이 비어 있고 ops `home_layout`에는 제목이 있다. 까닭: 내부 계약 `docs/api/proto/peaket/core/v1` `HomeBanner`(PublishHomeLayout)에 `title`·`subtitle` 칸이 없어 ops-svc가 보내지 못한다(openapi `HomeLayoutInput`·`getHome`에는 있다). 제품 결함, 계약 고침이 필요해 이 묶음 범위 밖 |
| T17 ⑥ 360·768·1024·1440 배치(OPS-420) | 실패(1.4s) → 고침 | Chromium 360px 템플릿 탭 문서 너비 413 > 360. → [phone-tablet.md](phone-tablet.md) |
| T17 ⑦ 파트너 긴급 공지 | 통과(1.0s) | 대상 전체·[발생]·콘솔 팝업 → 202, 이력 첫 줄 `[발생]`·제목·콘솔 팝업·보낸 시각, 목록 API `sentBy` operator |

## 3. 명령 7 흐름 손 확인(② 대체)

같은 무대(core 켜기)를 손으로 다시 띄워, T17 ②와 같은 차례를 명령 선택만 역할 이름(`getByRole('combobox', { name: '명령', exact: true })`)으로 바꾼 일회용 대본으로 눌렀다(Chromium, operator·commander 문맥).

| 단계 | 결과 |
| --- | --- |
| operator 템플릿 만들기(REST) → commander 화면 [승인]·패스키 | 201 → 200 |
| `/commands` '그 밖의 명령'에서 '대기실 공지'·회차·사유·승인 템플릿 고르기 → 미리보기 | `POST /v1/ops/command-dry-runs` 200 |
| [대기실 공지 보내기] | 201, 응답 `params` = `{ eventId, templateId, banner: <승인 ko 문구> }` |
| 받는 쪽 ack | ACKED |
| 무대 `/stage/stores`의 `q:{event:E}:notice` | `banner` = 승인 ko 문구, `bannerCmd` = 명령 ID |
| 카드 [되돌리기] → 사유 → 확인 | 200 → REVERTED, 공지 칸 `banner` 없어짐 |

명령 7의 실제 받는 쪽 반영은 ops-svc 통합 시험 T20(실제 queue-svc·Valkey, 2/2 통과)도 본다.

## 4. 회귀: `console-commands`(core 끔)

```bash
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-5-impl corepack pnpm run console-commands
```

- 4/5 통과(6.1분): T13 명령 3 ACKED, T14 403·REVERT_PENDING·REVERTED, T15 ① 명령 6, T15 ② 명령 1 dry-run.
- T16(명령 1 전파 지연 표시) 실패: 닿지 않는 받는 곳을 더한 뒤 카드가 '전파 중 · ack 0/2'에서 8초 안에 '전파가 늦어지고 있습니다'를 보이지 않고 10초 뒤 '전파에 실패했습니다'로 갔다. 명령 1 전파·카드 경로는 이 묶음이 바꾸지 않았고(core를 끈 무대의 ops-svc 환경 값은 그대로) 흔들림인지 기존 실패인지는 다시 돌려 보지 못했다.

## 5. 남은 한계

- 공연·이미지 작업 픽스처는 판매 승인·이미지 검사 흐름을 거치지 않고 무대가 SQL로 넣었다. 실제 CDN·Next ISR 무효화와 운영 배포는 미실행 T4다.
- 웹 홈 캐시 무효화는 무대 기록기가 받았다(실제 Next 재검증 처리기는 `apps/web` HOT-305 시험이 본다).
- Windows에서 Playwright가 무대를 끝낼 때 프로세스를 강제로 끊어 무대 컨테이너(`gate-f034-*`)가 남았다. 실행마다 손으로 `docker rm -f -v`로 지웠다(무대는 다음 시작 때도 같은 이름의 남은 컨테이너를 지운다).
- 홈 배너 제목·부제가 core에 가지 않는 결함(⑤)과 시험 이의 둘(②·③)은 감독 결정 대기다.
