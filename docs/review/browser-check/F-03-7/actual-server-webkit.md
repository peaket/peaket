# 브라우저 확인: F-03-7 T4 WebKit HTTPS 무대(`/audit`·`/compliance`)

- 날짜: 2026-12-03(KST 오전)
- 무대: `tools/web-checks/console-commands`의 실제 프로세스 무대를 **HTTPS**로 띄웠다. PostgreSQL 18·Valkey 8.1(Docker `docker-2`, owner `gate-F-03-4`, 컨테이너 `gate-f034-*`), identity-svc·ops-svc 실제 `dist/main.js`, bundle의 queue·admission·purchase·payment. 콘솔은 `PEAKET_OPS_API_ORIGIN=https://localhost:4280`으로 빌드한 운영 산출물을 HTTPS 미리보기(`https://localhost:4280`)로 낸다. 무대 제어도 HTTPS(`https://localhost:4281`)다.
- 계정: 무대가 만든 `commander`(비밀번호·TOTP·패스키는 시험용, 이 문서에 싣지 않는다).
- 엔진: Playwright WebKit **27.2**(`devices['Desktop Safari']`), `ignoreHTTPSErrors: true`, `workers: 1`.
- 결과: **통과(2/2)**. WebKit이 `/stage/login` 뒤 `/login`으로 돌아가지 않고 `/audit`에 들어갔고, `__Host-`·Secure 쿠키가 HTTPS에서 저장됐다. 실제 명령 원장·체크포인트가 `/audit`에, 실제 통보·자료 요청이 `/compliance?tab=requests`에 그려졌다. 콘솔 오류는 **다른 오류 0건**이고, WebKit 엔진 특유의 CSP `style-src-attr` 보고만 7건(T4-1)·3건(T4-2) 남았다(아래 §3, 스타일은 적용됨).

## 1. HTTPS 무대 방법

### 인증서(PFX)

이 PC에는 openssl이 없어 Windows PowerShell 5.1의 `New-SelfSignedCertificate`와 `Export-PfxCertificate`를 썼다. 도우미는 `tools/web-checks/console-commands/make-local-pfx.ps1`이다.

```powershell
# tools/web-checks/console-commands
powershell -NoProfile -ExecutionPolicy Bypass -File .\make-local-pfx.ps1
# -> D:\ticketpass\.cache\peaket-tools\peaket-localhost.pfx (암호 peaket-local, 로컬 시험용 공개 값)
```

- `-DnsName localhost`로 `Cert:\CurrentUser\My`에 만들고 PFX로 내보낸 뒤 인증서를 저장소에서 지운다(관리자 권한 불필요).
- `.cache/`는 `.gitignore`에 있어 PFX를 커밋하지 않는다. PFX·암호를 저장소·대화에 싣지 않는다.
- Linux/CI는 같은 README에 적은 openssl `req -x509` + `pkcs12 -export`로 같은 PFX를 만든다.

### 무대·빌드

```powershell
# 저장소 뿌리 — 콘솔 빌드에 HTTPS 관제 API 출처를 넣는다
$env:PEAKET_OPS_API_ORIGIN='https://localhost:4280'; corepack pnpm --filter @peaket/console-host build

# tools/web-checks — WebKit HTTPS 무대(새 무대를 띄운다)
$env:PEAKET_CONSOLE_COMMANDS_HTTPS='1'
$env:PEAKET_PREVIEW_TLS_PFX='D:\ticketpass\.cache\peaket-tools\peaket-localhost.pfx'
$env:PEAKET_PREVIEW_TLS_PFX_PASSPHRASE='peaket-local'
corepack pnpm run console-webkit
```

- `apps/console-host/scripts/preview-server.mjs`: `PEAKET_PREVIEW_TLS_PFX`가 있으면 `node:https`로, 없으면 기존처럼 HTTP로 뜬다. 새 `/_t/csp` 자리는 CSP·Trusted Types 보고 POST를 204로 받는다(예전에는 405가 콘솔 오류로 남았다).
- `console-commands/stage.mjs`: `PEAKET_CONSOLE_COMMANDS_HTTPS=1`이면 미리보기(4280)와 제어(4281)를 같은 PFX로 HTTPS로 띄운다. `/stage/status`의 `previewUrl`·`https`, `stageUrl`, `/stage/login`의 302 `Location`과 `Set-Cookie`가 모두 HTTPS 출처를 쓴다. 무대 빌드 검증(`assertBuild`)도 `https://localhost:4280`을 찾는다.
- `tools/web-checks/playwright.console-webkit.config.mjs`: WebKit project, `ignoreHTTPSErrors: true`, `workers: 1`, `webServer`에 HTTPS env와 `ignoreHTTPSErrors: true`(준비 확인은 `use`와 별개 설정).
- 기존 HTTP 시험(`console-commands`·`console-audit`)의 설정·동작은 바꾸지 않았다. HTTP로 돌아갈 때는 환경 변수를 지우고 `PEAKET_OPS_API_ORIGIN=http://localhost:4280`으로 다시 빌드한다.

## 2. 확인한 것

대본 `console-commands/webkit-https.spec.mjs`가 실제 REST로 픽스처를 만든다(서비스에 시험 분기 없음). 명령 원장은 `POST /v1/ops/commands`(commander, `ADMISSION_TARGET`, `Idempotency-Key`)로 접수해 `ACKED`까지 기다렸고, 체크포인트는 `POST /v1/ops/audit-checkpoints`, 통보·자료 요청은 `POST /v1/ops/compliance/notices`·`data-requests`로 만들었다.

| 대본 | 확인 | 결과 |
| --- | --- | --- |
| T4-1 | `https://localhost:4281/stage/login?account=commander&next=/audit` → `https://localhost:4280/audit`. `__Host-peaket_ops_at`·`__Host-peaket_ops_rt`가 저장됨(Secure·Path=/·Domain 없음=localhost·HttpOnly). 실제 명령 원장 행·상세(명령 ID·유형·ACKED·사유), 체크포인트 '검증 대기', 리플레이 사건 5개 | 통과 |
| T4-2 | `/compliance?tab=requests`에서 실제 통보·자료 요청 목록·상세(기관·요약·법적 근거·목적·최소 범위 추출) | 통과 |

- 로그인 쿠키는 저장만 된 것이 아니라 `/audit`의 실제 `/v1/ops` 호출에 실려 쓰였다(인증 화면이 `/login`으로 돌아가지 않았다).
- WebKit의 cookie 조회 API는 `SameSite`를 항상 `None`으로 보고하고 `Set-Cookie` 머리도 감춘다. `SameSite=Strict` 쿠키도 `None`으로 나오는 것을 따로 확인했으므로, 이번 대본은 `__Host-` 규칙(Secure·Path=/·Domain 없음)과 저장·전송 여부만 본다. `SameSite=Strict`는 identity-svc가 보내는 머리(`admin-cookies.ts`)이지만 WebKit 저장소에서 읽어 확인하지는 못했다.

## 3. 콘솔 오류

- **다른 오류 0건.** 최종 실행에서 `console.error`·`pageerror` 가운데 WebKit 고유 CSP 보고를 뺀 나머지는 0이었다.
- **WebKit 고유 CSP `style-src-attr` 보고 7건(T4-1)·3건(T4-2).** 메시지는 `Refused to apply a stylesheet because its hash, its nonce, or 'unsafe-inline' does not appear in the style-src directive of the Content Security Policy.`다. Reporting API 본문의 `effectiveDirective`는 `style-src-attr`, `sourceFile`은 React가 든 청크다.
- 이 보고는 **실제 차단이 아니다**: `/audit`의 `style` 속성 25개 모두 `el.style.length > 0`(막힌 요소 0)이고 계산 스타일도 적용됐다. 같은 무대·같은 화면을 Chromium·Firefox로 열면 이 보고가 0건이다. React가 CSSOM으로 쓴 스타일을 WebKit이 CSP 위반으로 보고하는 엔진 차이다. 대본은 이 메시지만 '알려진 WebKit 보고'로 따로 세고, 막힌 `style` 속성이 0인지 함께 확인한다.
- 첫 실행에서는 `POST /_t/csp`가 405여서 'Failed to load resource' 콘솔 오류도 있었다. 미리보기 서버에 204 보고 자리를 더해 없앴다(운영 CloudFront의 `/_t/csp` 자리와 같은 뜻, preview는 저장하지 않는다).
- 남은 판단: 관제 묶음 C CSP는 `style-src-attr`를 두지 않는다(A·B는 `'unsafe-inline'`). 실제 Safari 사용자도 이 보고를 만들어 CloudFront 보고 수를 늘릴 수 있다. 정본 CSP를 바꿀지, WebKit 보고를 그대로 둘지는 T4/정본 판단 몫이다. 이번 변경 범위 밖이라 손대지 않았다.

## 4. 스크린샷

- `docs/review/browser-check/F-03-7/scr031-audit-webkit-https.png` — WebKit `/audit`: 실제 명령 원장 행·상세(ACKED)·검증 대기·리플레이 5개 사건
- `docs/review/browser-check/F-03-7/scr032-compliance-requests-webkit-https.png` — WebKit `/compliance?tab=requests`: 실제 통보·자료 요청 목록·상세

## 5. 게이트

| 검사 | 결과 |
| --- | --- |
| `corepack pnpm run console-webkit`(새 무대, 최종) | **2/2 통과**(1.5m) |
| `corepack pnpm --filter @peaket/console-host build`(`PEAKET_OPS_API_ORIGIN=https://localhost:4280`) | 통과 |
| `corepack pnpm --filter @peaket/console-host typecheck` | 통과 |
| `corepack pnpm --filter @peaket/console-host test` | 633/633 통과 |
| `corepack pnpm exec eslint <바꾼 mjs 5개>` | 오류 0 |
| `python -I -X utf8 tools/doc-check/check_all.py` | 오류 0, 경고 13(이 변경과 무관) |
| `node tools/ci/ledger.mjs --batch F-03-7 --require` | 통과(자동 시험 3, 빈칸 0) |

- Docker는 `docker-2` 자리만 썼고, 이 무대가 만든 `gate-f034-*` 컨테이너만 지웠다. 다른 Docker/kind 시험과 동시에 돌리지 않았다.
- 커밋·push하지 않았다. `develop`에 올리지 않았다.

## 6. 남은 것

- **실제 AWS/CloudFront HTTPS 운영 확인은 T4다.** 이번 확인은 로컬 자기 서명 PFX 무대이고 AWS를 쓰지 않았다.
- WebKit에서 `SameSite` 속성을 읽는 경로가 없다(Playwright WebKit 한계). 필요하면 교차 사이트 요청을 실제로 보내 쿠키 전송 여부로 확인한다.
- 관제 묶음 C CSP의 `style-src-attr` 보고를 없앨지(정본 CSP 변경) 또는 그대로 둘지 정한다.
- 패스키·CDP 흐름(`/commands` 재인증)은 WebKit 범위가 아니다. Chromium 가상 인증기 대본 그대로다.
- NVDA·VoiceOver 수동 확인은 사람 몫이다.

## 7. 바꾼 파일

- `apps/console-host/scripts/preview-server.mjs` — HTTPS(PFX) 분기, `/_t/csp` 204 보고 자리
- `tools/web-checks/console-commands/stage.mjs` — HTTPS 무대(미리보기·제어·로그인 redirect/cookie), PFX 검증
- `tools/web-checks/console-commands/stage-client.mjs` — HTTPS 무대 제어 호출(자기 서명 검증 끔)
- `tools/web-checks/console-commands/make-local-pfx.ps1`(새) — localhost PFX 도우미
- `tools/web-checks/console-commands/webkit-https.spec.mjs`(새) — WebKit HTTPS 대본
- `tools/web-checks/playwright.console-webkit.config.mjs`(새) — WebKit 설정
- `tools/web-checks/package.json` — `console-webkit` script
- `tools/web-checks/console-commands/README.md` — PFX·HTTPS 실행 절차(Windows·openssl)
- `docs/review/browser-check/F-03-7/actual-server-webkit.md`(이 문서), `docs/review/plans/F-03-7.md`, `docs/BUILD_ORDER.md` F-03-7 행 — 결과 기록
