# F-03-4 실제 서버 화면 시험(console-commands)

T13~T16: 관제 콘솔이 **실제 ops-svc·identity-svc·받는 쪽 넷**에 붙어 명령 1·3·6을 보내고, 재인증(비밀번호·TOTP·패스키)·2인 승인·ack·되돌리기를 브라우저에서 끝까지 본다.
계획은 `docs/review/plans/F-03-4.md` §8, 정본은 `docs/features/control-tower.md` §3·§4·§6·§12와 `docs/design/d5-screen-blueprint.md` §7.3이다.

## 무대(`stage.mjs`)

한 프로세스에 받는 쪽 넷을 띄운다(`services/bundle`의 `startBundle`: payment-svc·purchase-svc·admission-ctrl·queue-svc). 그 밖은 실제 프로세스다.

- PostgreSQL 18·Valkey 8.1 컨테이너(이름 `gate-f034-*`, 실행마다 `docker rm -f -v`)
- identity-svc(`dist/main.js`)와 관리 계정 둘(commander·operator, 비밀번호·TOTP·패스키). 계정 시드는 `scripts/seed-demo.mjs --apply`
- ops-svc(`dist/main.js`)와 콘솔 미리보기 서버(`apps/console-host/scripts/preview-server.mjs`, 운영 빌드)
- `/v1/ops`는 ops-svc로, `/v1/ops/auth/*`는 identity-svc로 넘긴다(`apps/console-host/scripts/ops-proxy.mjs`의 identity 갈래)
- T16은 `POST /stage/ops/restart`로 ops-svc의 받는 곳 목록에 닿지 않는 주소를 더했다 뺀다

**Docker 자리**: 갈래 공용 잠금으로 잡은 자리를 쓴다. 먼저 `bash D:/ticketpass-locks/lock.sh take docker <태그>`로 잡고, 무대에는 환경 값 둘로 알린다(F-03-5-close §4.5).

| 환경 값 | 기본 | 뜻 |
| --- | --- | --- |
| `PEAKET_STAGE_DOCKER_SLOT` | `docker` | 잡은 자리 이름(`lock.sh`가 `잡음: docker (<태그>) <자리>`로 알린 자리, `docker`·`docker-2`) |
| `PEAKET_STAGE_DOCKER_OWNER` | 없음(필수) | 잡은 잠금 태그. `D:/ticketpass-locks/<자리>/owner.txt` 첫 줄이 이 값으로 시작해야 무대가 선다 |

자리를 잡지 않았거나 주인이 다르면 컨테이너를 띄우기 전에 멈춘다. 시험이 끝나면 무대가 컨테이너·볼륨을 지우고, 잠금은 잡은 사람이 `lock.sh drop docker <태그>`로 놓는다.

## 실행

먼저 운영 빌드를 만든다(콘솔은 관제 API 주소를 빌드에 넣는다).

```bash
# 저장소 뿌리
pnpm build
PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build

# tools/web-checks (잡은 잠금 태그를 알린다)
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<태그> pnpm run console-commands
```

`playwright.console-commands.config.mjs`의 `webServer`가 무대를 띄운다. 로컬에서 무대를 손으로 띄워 두고 반복할 때는 그 무대를 재사용한다(`CI`가 있으면 늘 새로 띄운다).
무대가 서지 않으면 표준 오류에 어느 단계에서 멈췄는지 남는다(비밀번호·TOTP 시드·패스키 개인키는 로그에 싣지 않는다).

## 데이터 있는 `/audit`·`/compliance`(F-03-7 T2)

```bash
# tools/web-checks
pnpm run console-audit
```

`audit-compliance.spec.mjs`가 같은 무대에 실제 REST(commander의 명령 1·체크포인트, operator의 통보·자료 요청·보안 사고)와
무대 PostgreSQL의 `access_review`·`access_finding`(생성 REST 없음, `psql`로 마이그레이션 스키마대로) 픽스처를 넣고,
Chromium·Firefox에서 목록·상세·판단·접속기록 종결을 누른다. 무대 계정에 viewer를 더해 역할 막힘도 본다.
`stage.mjs`의 `/stage/status`가 이 시험 도구에만 postgres 컨테이너 ID를 알려 준다(호스트 DB URL은 싣지 않는다).

## core 켜기와 공지·홈 구성 실제 서버 확인(F-03-5-close T17)

`PEAKET_CONSOLE_STAGE_CORE=1`이면 무대가 core-svc도 띄운다. 켜지 않으면 지금 무대와 같다(`console-commands`·`console-audit`은 그대로).

- 같은 PostgreSQL에 `core` DB를 만들고 core 마이그레이션 뒤 역할 로그인 다섯(`core_app`·`core_partner`·`core_ops`·`core_search`·`core_notify`)을 만든다. core-svc는 슈퍼유저 연결로는 시작하지 않는다(ADR-0241 결정 7).
- core-svc(`services/core-svc/dist/main.js`)는 identity gRPC를 쓰고, 이미지·좌석맵 작업자는 닿지 않는 주소다(이 무대는 배너 올리기·좌석맵을 부르지 않는다).
- ops-svc에 `PEAKET_CORE_GRPC_URL`·`PEAKET_CORE_HTTP_URL`과 무대 내부 토큰(`PEAKET_INTERNAL_TOKEN`, core-svc와 같은 값)을 준다. 홈 구성 저장이 core 게시(`PublishHomeLayout`)까지 간다.
- 미리보기 서버에 `PEAKET_CORE_PROXY_TARGET`을 주어 gw-ops가 core-svc로 보내는 관제 경로(판매 승인 목록 등)를 core-svc로 넘긴다(`apps/console-host/scripts/ops-proxy.mjs`의 `isCoreOpsPath`).
- core-svc의 웹 홈 캐시 무효화(`POST /internal/v1/home-cache`)는 무대 기록기가 받는다. 실제 웹 처리기처럼 토큰이 맞으면 204, 다르면 401이고 요청을 기록한다(토큰 값은 남기지 않는다). 실제 Next 캐시 재검증은 `apps/web`의 HOT-305 시험이 본다.

core를 켰을 때만 여는 무대 끝점(끄면 404):

| 끝점 | 돌려주는 것 |
| --- | --- |
| `GET /stage/status`의 `core` | `{ enabled, ready }`(끄면 `{ enabled: false, ready: false }`) |
| `POST /stage/core/seed` | `{ approvedProductionId, unapprovedProductionId, imageId }`. 판매 승인된 공연(오픈 전 회차·검색 문서 포함)·승인 전 공연·홈 배너 이미지 작업(HOME_BANNER·DONE·ACCEPTED)을 core DB에 SQL로 넣는다. 두 번 불러도 같은 값 |
| `GET /stage/home` | core-svc `GET /v1/home` 그대로 `{ status, cacheControl, body }` |
| `GET /stage/web-cache`, `POST /stage/web-cache/reset` | 기록기가 받은 요청 `{ calls: [{ atMs, method, path, tokenOk }] }`, reset은 기록을 비운다 |

```bash
# 저장소 뿌리
pnpm build
PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build

# tools/web-checks (설정이 PEAKET_CONSOLE_STAGE_CORE=1을 얹는다)
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<태그> pnpm run console-notices-actual
```

- 포트(4280·4281)는 `console-commands`와 같다. core 없는 무대가 떠 있으면 시험이 `status.core`에서 멈추므로 그 무대를 내리고 다시 띄운다.
- Firefox가 뜨지 않는 PC는 `PEAKET_FIREFOX=system`을 더한다(`lib/firefox.mjs`).
- 한계: 공연·이미지 작업 픽스처는 판매 승인·이미지 검사 흐름을 거치지 않고 SQL로 넣는다. 실제 CDN·Next ISR 무효화와 운영 배포는 이 무대 밖이다(미실행 T4).

## 법정 조치 쓰기·명령 7 모의·한 글자 단축키(F-03-7-close)

`playwright.console-close.config.mjs`가 같은 무대를 core 켜기(`PEAKET_CONSOLE_STAGE_CORE=1`)로 띄우고 세 파일을 Chromium·Firefox로 돌린다. 계획은 `docs/review/plans/F-03-7-close.md`, 결과는 `docs/review/browser-check/F-03-7/actual-server-close.md`다.

| 파일 | 보는 것 | 엔진 |
| --- | --- | --- |
| `compliance-actions.spec.mjs` | T2-8·T2-9 통보 노출 차단 → 철회 복원(ops-svc가 core-svc 내부 경로를 부르고, core DB의 후기 `status`·`takedown_action`까지), T2-10·T2-11 자료 추출 요청 → 요청자가 아닌 commander 승인(재인증 act `AUTHORITY_DATA`, 패스키), T2-12 요청자 본인 승인 403 글, T2-13 운영 설정의 본인 이상 건 종결 막힘 | 차단·철회·본인 이상 건은 둘 다, 추출·승인은 Chromium만 |
| `command7.spec.mjs` | T2-14 승인된 공지 템플릿으로 명령 7 dry-run(템플릿 승인에 패스키 재인증) | Chromium만 |
| `keyboard.spec.mjs` | FE-T18 2.1.4 ①~⑦ 한 글자 단축키(`?`)와 감사 리플레이 Space. core를 쓰지 않는다 | 둘 다(WebKit은 아래 HTTPS 무대) |

- 통보 차단·철회는 ops-svc가 core-svc에 `x-peaket-internal-token`을 실어 부른다. 무대는 core를 켜면 ops-svc와 core-svc에 같은 `PEAKET_INTERNAL_TOKEN`을 주고(`POST /stage/ops/restart`로 다시 띄울 때도 같은 값), ops-svc에 `PEAKET_CORE_HTTP_URL`을 준다. core를 끈 무대에서는 차단·철회가 503 `compliance-core-unavailable`이다.
- core 후기와 접속기록 이상 건은 생성 REST가 없어 시험이 무대 PostgreSQL에 `psql`로 넣는다(`/stage/status`의 `postgres.containerId`, DB `core`·`ops`).
- 패스키 가상 인증기(CDP WebAuthn)는 Chromium만 있어 Firefox에서는 추출·승인·명령 7을 까닭과 함께 건너뛴다.
- 자료 추출 원천이 아직 없어 승인 뒤 상태는 '승인됨'에 머문다(T2-11은 제출 기록 단추가 막힌 것까지만 본다).

```bash
# 저장소 뿌리
pnpm build
PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build

# tools/web-checks (설정이 PEAKET_CONSOLE_STAGE_CORE=1을 얹는다)
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<태그> pnpm run console-close
```

- 실행 차례: `console-close`(HTTP, core 켬) → 무대를 내림 → `PEAKET_OPS_API_ORIGIN=https://localhost:4280`으로 다시 빌드 → `console-webkit`(아래 'HTTPS 무대', `webkit-https`와 `keyboard`) → 무대를 내림 → HTTP로 다시 빌드한 뒤 `console-commands`·`console-audit`(core 끔). 앞 무대가 떠 있으면 `reuseExistingServer`로 그 무대를 다시 쓰므로, core 켬·끔이나 HTTP·HTTPS가 바뀔 때마다 무대 프로세스를 내린다.
- Firefox가 뜨지 않는 PC는 `PEAKET_FIREFOX=system`을 더한다.
- 콘솔 데모 빌드(`PEAKET_CONSOLE_DEMO=1`)는 이 무대에서 쓰지 않는다. 무대는 운영 빌드라 T2-13이 '자기 점검(시연)'이 없는 것을 본다.

## HTTPS 무대(WebKit 확인, F-03-7 T4)

HTTP 무대에서는 콘솔 로그인 쿠키(`__Host-peaket_ops_at`·`__Host-peaket_ops_rt`, Secure)를 WebKit이 저장하지 못해 `/stage/login` 뒤 `/login`으로 돌아간다.
`PEAKET_CONSOLE_COMMANDS_HTTPS=1`이면 미리보기(4280)와 무대 제어(4281)를 **같은 localhost PFX**로 HTTPS로 띄우고, `/stage/status`의 `previewUrl`·`/stage/login`의 redirect·cookie도 HTTPS 출처를 쓴다. 기본은 지금처럼 HTTP다.

### 인증서 만들기(Windows, 이 PC에 openssl 없음)

```powershell
# tools/web-checks/console-commands
powershell -NoProfile -ExecutionPolicy Bypass -File .\make-local-pfx.ps1
```

- 안에서 `New-SelfSignedCertificate -DnsName localhost`로 `Cert:\CurrentUser\My`에 만들고 `Export-PfxCertificate`로 `.cache/peaket-tools/peaket-localhost.pfx`에 내보낸 뒤 인증서를 지운다(관리자 권한 불필요).
- PFX 옆에 공개 인증서 `.cache/peaket-tools/peaket-localhost.crt`(PEM, 개인키 없음)도 남긴다. 무대의 node 요청(`stage.mjs`의 준비 확인, `stage-client.mjs`의 제어 요청)은 인증서 검증을 끄지 않고 이 인증서만 믿는다. 다른 자리에 두면 `PEAKET_PREVIEW_TLS_CA`로 알린다. 파일이 없으면 만드는 법을 알리며 멈춘다(검증을 끄는 대체 길은 없다).
- 기본 암호는 `peaket-local`이다. 로컬 시험용 공개 값이라 비밀로 다루지 않는다. 다른 암호를 쓰려면 `-Passphrase`로 넘긴다.
- `.cache/`는 `.gitignore`에 있어 PFX는 커밋되지 않는다. PFX를 저장소나 대화에 싣지 않는다.

Linux/CI(openssl):

```bash
mkdir -p .cache/peaket-tools
openssl req -x509 -newkey rsa:2048 -nodes -days 825 \
  -keyout .cache/peaket-tools/peaket-localhost.key \
  -out .cache/peaket-tools/peaket-localhost.crt \
  -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost"
openssl pkcs12 -export \
  -out .cache/peaket-tools/peaket-localhost.pfx \
  -inkey .cache/peaket-tools/peaket-localhost.key \
  -in .cache/peaket-tools/peaket-localhost.crt \
  -passout pass:peaket-local
```

- `peaket-localhost.crt`(첫 명령의 `-out`)는 지우지 않는다. 무대의 node 요청이 믿는 공개 인증서다. `.key`는 PFX를 만든 뒤 지워도 된다.

### 실행

콘솔 빌드에 넣는 관제 API 주소도 HTTPS 출처여야 한다(무대가 빌드에 박힌 주소를 검증한다).

```powershell
# 저장소 뿌리
$env:PEAKET_OPS_API_ORIGIN='https://localhost:4280'; corepack pnpm --filter @peaket/console-host build

# tools/web-checks
$env:PEAKET_CONSOLE_COMMANDS_HTTPS='1'
$env:PEAKET_PREVIEW_TLS_PFX='D:\ticketpass\.cache\peaket-tools\peaket-localhost.pfx'
$env:PEAKET_PREVIEW_TLS_PFX_PASSPHRASE='peaket-local'
$env:PEAKET_PREVIEW_TLS_CA='D:\ticketpass\.cache\peaket-tools\peaket-localhost.crt'
corepack pnpm run console-webkit      # WebKit, 무대를 HTTPS로 새로 띄운다(1.5~7분). webkit-https 둘과 keyboard(FE-T18 2.1.4) 일곱
```

- `playwright.console-webkit.config.mjs`가 WebKit·`ignoreHTTPSErrors: true`·`workers: 1`로 무대를 띄운다. `webServer`에도 `ignoreHTTPSErrors: true`가 필요하다(준비 확인이 별도 설정이다).
- PFX 경로·암호·공개 인증서 경로를 생략하면 위 기본 경로와 `peaket-local`을 쓴다.
- 시험은 무대 자동 로그인(`/stage/login?account=commander&next=/audit`)으로 들어가 `__Host-` 쿠키의 Secure·Path=/·Domain 없음·HttpOnly를 확인하고, 실제 REST로 만든 명령 원장·체크포인트와 통보·자료 요청이 `/audit`·`/compliance?tab=requests`에 그려지는지 본다. WebKit의 cookie 조회는 SameSite를 늘 `None`으로 보고해 SameSite는 이 대본에서 읽지 않는다(서버는 Strict를 보낸다). 결과는 `docs/review/browser-check/F-03-7/actual-server-webkit.md`.
- HTTP 무대로 돌아갈 때는 네 환경 변수를 지우고 `PEAKET_OPS_API_ORIGIN=http://localhost:4280`으로 다시 빌드한다. 기존 `console-commands`·`console-audit` 설정은 HTTP 그대로다.

## 브라우저 확인(계획 §9, OPS-390)

```bash
# tools/web-checks
pnpm run console-browser-check
```

`browser-check.spec.mjs`가 시스템 Chrome(Playwright, 새 시험 프로필)으로 역할·실제 API·Tab 초점·대화상자 상태·명령 3·6·1·320/768을 본다. 패스키는 CDP 가상 인증기가 답한다. 결과는 `docs/review/browser-check/OPS-390.md`에 적었다.

연결된 Chrome에서 사람이 눌러 보는 확인은 무대의 자동 로그인 길을 쓴다(비밀번호·TOTP를 대화에 옮기지 않는다).
`http://localhost:4281/stage/login?account=commander|operator&next=/commands?event=<회차>`가 identity-svc에 실제 로그인하고 쿠키를 브라우저에 넘긴 뒤 콘솔로 보낸다.
같은 Chrome 프로필에서 계정을 바꾸면 이전 계정의 토큰 갱신과 `admin-login-busy`(30초)가 겹칠 수 있으므로, 두 계정이 동시에 필요한 확인은 Playwright 문맥 둘로 한다.

## 알려진 무대 한계

- identity-svc의 로그인 셈·패스키 챌린지와 ops-svc의 재인증 jti는 이 프로세스 메모리에 둔다(`PEAKET_ENV=local`). 받는 쪽 넷이 쓰는 Valkey의 100ms 마감과 같은 Redis를 나눠 쓰면 로그인·재인증이 503으로 흔들린다(무대 확인 2026-11-24).
- ops-svc의 dry-run 센 값 원천(BAT-365)은 아직 서버에 연결되지 않았다. 명령 1의 dry-run은 `predicted` 없이 `unavailable`만 오고, 화면은 그 응답 그대로 '세지 못함'을 그린다. T15 ②는 화면이 서버 응답과 같은지를 본다.
- Chromium 가상 인증기의 서명 횟수는 identity DB의 `admin_passkey.sign_count`에서 시작한다. 0에서 시작하면 서명 횟수 퇴행으로 422 `passkey-assertion-invalid`가 난다.
