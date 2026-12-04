# 브라우저 확인: F-03-5-close T17 실제 서버 공지·홈 구성(명령 7·C-T29)

- 날짜: 2026-12-04(KST). 1차 10시대, 2차 12시 54분~13시대
- 무대: `tools/web-checks/console-commands`의 실제 프로세스 무대를 **core 켜기**(`PEAKET_CONSOLE_STAGE_CORE=1`)로 띄웠다. PostgreSQL 18·Valkey 8.1(Docker, 컨테이너 이름 `gate-f034-*`), identity-svc·ops-svc·core-svc 실제 `dist/main.js`, bundle의 queue·admission·purchase·payment(받는 쪽 넷), core-svc의 웹 홈 캐시 무효화를 받는 무대 기록기. 콘솔 미리보기 `http://localhost:4280`, 무대 제어 `http://localhost:4281`.
- Docker 자리: 갈래 공용 잠금 `docker`(owner.txt 첫 줄 `wave-console-F-03-5-impl`). 무대에는 `PEAKET_STAGE_DOCKER_SLOT=docker`·`PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-5-impl`로 알렸다.
- 빌드(2차): `ffa89981d` 위 2차 구현 작업 트리(커밋 전). ops-svc·core-svc·contracts는 `pnpm exec turbo run build --filter=@peaket/ops-svc... --filter=@peaket/core-svc...`로 다시 빌드했고, 콘솔은 `PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build`의 운영 산출물이다.
- 엔진: Chromium 156.0.8078.4(Playwright 1.64.1). ⑥은 같은 시험 안에서 이 PC에 설치한 정식 Firefox 160.0도 띄운다(`PEAKET_FIREFOX=system`, WebDriver BiDi) → [phone-tablet.md](phone-tablet.md).
- 계정: 무대가 만든 `commander`·`operator`·`viewer`(비밀번호·TOTP·패스키는 무대가 만든 시험 값이라 싣지 않는다). 패스키 재인증은 Chromium 가상 인증기다.
- 결과(2차): **6/7 통과**(3.8분). ③만 실패했다. ③의 화면 단계(TR-07 고침)는 통과했고, 그 뒤 '대체 텍스트 없음 직접 PUT'이 400을 받았으나 문제 종류가 `about:blank`라 시험이 기대한 `invalid-body`와 다르다(§3, 감독 결정 필요).

## 1. 실행

```bash
# 저장소 뿌리
pnpm exec turbo run build --filter=@peaket/ops-svc... --filter=@peaket/core-svc...
PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build

# tools/web-checks
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-5-impl PEAKET_FIREFOX=system corepack pnpm run console-notices-actual
```

- 무대 준비는 약 1분 반이다. core-svc는 역할 로그인 다섯으로 떴고, `POST /stage/core/seed`가 판매 승인 공연·승인 전 공연·홈 배너 이미지 작업을 넣었다.
- ops-svc의 홈 구성 저장이 core 게시(gRPC `PublishHomeLayout`)까지 간다. 2차부터 배너 제목·부제도 함께 간다(proto `HomeBanner` 7·8).

## 2. 시험별 결과(2차)

| 시험 | 결과 | 본 것 |
| --- | --- | --- |
| T17 ① 템플릿 작성·패스키 승인 | 통과(1.5s) | operator가 화면에서 네 언어 템플릿을 쓰고 commander가 [승인] → 패스키 재인증 → '승인됨'. 서버 목록도 APPROVED·네 언어. If-Match는 따옴표로 감싼 판(TR-01) |
| T17 ② 명령 7 → 대기 공지 칸 → 내리기 | 통과(4.6s) | '그 밖의 명령'에서 대기실 공지·회차·사유·승인 템플릿 → 미리보기 200 → 201, `params`에 승인 ko 문구 → ACKED·'적용 확인' → 무대 `q:{event:E}:notice`의 `banner`·`bannerCmd` 맞음 → 되돌리기 REVERTED·칸 지워짐 |
| T17 ③ C-T29 422·400·412·403 | **실패**(1.3s) | 통과한 단계: 직접 PUT 승인 전 공연 422 `home-layout-production-not-approved`, 홈 피드에 그 공연 없음, 승인 구성 다시 저장, **화면에서 공연 ID를 승인 전 공연으로 고치면 '노출 안 됨'·[홈에 게시하기] `aria-disabled`·초점+Enter에도 PUT 0·판 그대로**(TR-07 고침). 멈춘 곳: 화면이 빈 대체 텍스트로 게시를 막은 뒤 직접 PUT(대체 텍스트 `''`)이 `400 about:blank`(Bad Request). 시험은 `400 invalid-body`를 기대. 뒤 단계(viewer 403·동시 저장 412)는 돌지 않았다 |
| T17 ④ 감사 사유·전후 차이 | 통과(2.2s) | 화면 게시 200·판 +1, ops DB `audit_chain`의 `HOME_LAYOUT_PUBLISHED` 한 건, `reason` 같고 `before`·`after`가 다르다 |
| T17 ⑤ 홈 피드 반영·웹 캐시 무효화 | 통과(0.6s) | 게시 뒤 core `GET /v1/home` 배너에 새 제목(캐시 수명 `max-age=30` 안), 기록기에 `POST /internal/v1/home-cache` 정확히 1건·토큰 맞음. 1차 실패(배너 제목이 core에 가지 않음)는 proto 고침으로 풀렸다 |
| T17 ⑥ 360·768·1024·1440 배치(OPS-420) | 통과(38.6s) | Chromium·Firefox 모두 → [phone-tablet.md](phone-tablet.md) |
| T17 ⑦ 파트너 긴급 공지 | 통과(0.4s) | 대상 전체·[발생]·콘솔 팝업 → 202, 이력 첫 줄 `[발생]`·제목·콘솔 팝업·보낸 시각, 목록 API `sentBy` operator |

## 3. ③의 400 문제 종류(감독 결정 필요)

- 대체 텍스트가 빈 글(`''`)이면 계약 `HomeLayoutInput`의 `alt` 최소 1자를 어겨 플랫폼 요청 검사가 먼저 거절한다. 플랫폼 규칙은 `docs/api/guidelines.md` 60행 '요청 검사 실패는 `about:blank`·`Bad Request`·400'이다. 그래서 응답은 `400 about:blank`다.
- ops-svc 도메인의 `400 invalid-body`(`home-layout` 도메인)는 계약 검사를 지난 값(예: 공백만 있는 대체 텍스트)에만 닿는다. 계획 §2와 감독 결정 3은 빈 대체 텍스트도 도메인이 `invalid-body`를 낸다고 보았는데, 실제로는 계약 검사가 먼저다.
- 이 묶음은 C-T29 문구를 감독 결정 3대로 "대체 텍스트 없음은 400 `invalid-body`"로 고쳤다. 고를 것: (가) 정본 C-T29 문구와 시험을 "400(요청 본문 검사 실패, guidelines 60행)"으로 고친다 (나) 홈 구성 저장만 계약 검사 실패를 `invalid-body`로 내게 서비스를 고친다(guidelines 60행의 예외가 생긴다).

## 4. 회귀: `console-commands`(core 끔, 2차)

```bash
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-5-impl corepack pnpm run console-commands
```

- **5/5 통과**(4.8분): T13 명령 3 ACKED, T14 403·REVERT_PENDING·REVERTED, T15 ① 명령 6, T15 ② 명령 1 dry-run, T16 전파 지연·실패·다시 시도.
- 1차의 T16 실패는 같은 코드에서 2차에 통과했다. 1차 뒤 Docker 엔진이 응답하지 않게 됐던 때와 겹쳐 환경 실패로 본다.

## 5. 1차 실행 기록(요약)

- 1차(10시대, 7개 가운데 ①④⑦ 통과): ② 시험 선택자(`getByLabel('명령', { exact: true })`)가 select를 감싼 라벨을 못 찾음 → 시험 담당이 역할 선택자로 고침. ③ 시험이 화면 PUT을 기다렸으나 불러온 구성 때문에 화면이 먼저 막음 → 시험 담당이 단계를 옮김, 구현이 TR-07(공연 ID를 고칠 때 다시 판정)을 고침. ⑤ 내부 proto `HomeBanner`에 제목·부제 칸이 없어 core 홈 피드 배너에 제목이 없음 → 구현이 proto 7·8·생성물·ops 게시자·core 응답을 고침. ⑥ Chromium 360px 템플릿 탭 문서 너비 413 → 구현이 표 틀을 고침, Firefox 갈무리 때 CSP 1건 → 시험 담당이 갈무리를 위반 센 뒤로 옮김.
- 같은 1차 무대에서 ② 흐름을 역할 선택자 손 대본으로 끝까지 눌러 통과를 확인했다.

## 6. 남은 한계

- 공연·이미지 작업 픽스처는 판매 승인·이미지 검사 흐름을 거치지 않고 무대가 SQL로 넣었다. 실제 CDN·Next ISR 무효화와 운영 배포는 미실행 T4다.
- 웹 홈 캐시 무효화는 무대 기록기가 받았다(실제 Next 재검증 처리기는 `apps/web` HOT-305 시험이 본다).
- Windows에서 Playwright가 무대를 끝낼 때 프로세스를 강제로 끊어 무대 컨테이너(`gate-f034-*`)가 남는다. 실행마다 손으로 `docker rm -f -v`로 지웠다(무대는 다음 시작 때도 같은 이름의 남은 컨테이너를 지운다).
