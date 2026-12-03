# 브라우저 확인: F-03-7 T2 실제 ops/identity 무대 `/commands`·`/audit`·`/compliance`

- 날짜: 2026-12-03(KST 새벽)
- 무대: `tools/web-checks/console-commands`의 실제 프로세스 무대(PostgreSQL 18·Valkey 8.1 Docker, identity-svc·ops-svc 실제, bundle의 queue·admission·purchase·payment). 콘솔 미리보기 `http://localhost:4280`, 무대 제어 `http://localhost:4281`, Docker 자리 `docker-2`(owner `gate-F-03-4`).
- 계정: 무대가 만든 `commander`·`operator`(비밀번호·TOTP·패스키는 무대가 만든 시험 계정, 문서에 싣지 않는다)
- 엔진: Chromium·Firefox는 실제 확인, WebKit은 무대 로그인 단계에서 막힘(아래).
- 결과: **부분 통과**. `/commands`의 실제 명령 1·3·6 흐름(T13~T16) 5/5 통과. `/audit`·`/compliance`는 Chromium·Firefox에서 실제 ops/identity 응답으로 빈 상태를 그렸다. 데이터가 있는 목록·상세는 무대에 기록이 없어 보지 못했고, WebKit은 무대 로그인 쿠키가 HTTP에서 거절돼 확인하지 못했다.

## 1. 실제로 돌린 무대

```powershell
# tools/web-checks
pnpm run console-commands
```

- `postgres:18-alpine`·`valkey/valkey:8.1-alpine` 컨테이너를 `docker-2` 자리에 띄우고, identity-svc·ops-svc는 `dist/main.js`, bundle은 `dist/bundle.js`를 실제 프로세스로 띄웠다.
- 콘솔은 `PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build`로 빌드한 운영 산출물을 preview-server로 서빙했다.
- 결과: `commands.spec.mjs` **5/5 통과**(T13 명령 3 ACKED, T14 명령 3 승인·반려·REVERTED, T15 명령 6 승인·집행, T15 명령 1 dry-run, T16 실패·다시 시도). 실제 `/v1/ops/commands` 호출이 있었고 mock/MSW는 없었다.

## 2. `/audit`·`/compliance` 빈 상태

| 화면 | 실제 글 | 엔진 |
| --- | --- | --- |
| `/audit` | `감사 로그·인시던트 리플레이`, `명령 원장과 감사 체크포인트를 읽습니다…`, `감사 체크포인트가 아직 없습니다`, `감사 기록 0건`, 기간·행위자·종류 거르기, `이 기간에 기록이 없습니다`, `검증 묶음 내보내기`, `인시던트 리플레이 0개 사건` | Chromium·Firefox 통과 |
| `/compliance?tab=requests` | `법정 조치`, `통보·자료 요청`·`보안 사고`·`접속기록 점검` 탭, `목록 0건`, `통보·자료 요청 등록`, `조건에 맞는 건이 없습니다`, `왼쪽 목록에서 건을 고르세요.` | Chromium·Firefox 통과 |
| 콘솔 오류 | Chromium·Firefox 모두 `consoleErrors: []` | 통과 |

- 두 화면 모두 실제 ops/identity를 부른다(무대의 `/v1/ops` 프록시). 가짜 API가 아니다.
- 무대는 새로 만든 DB라 감사·통보 기록이 0건이다. 그래서 **데이터가 있는 목록·상세·조치**는 이번에 보지 못했다. 이는 F-03-7 T4/후속이다.

## 3. WebKit 막힘

- WebKit은 `/stage/login?account=commander&next=/audit` 뒤에 `/login`으로 돌아갔다. 콘솔 오류는 CSP `style-src` 해시 거절과 `405 Method Not Allowed`였다.
- 원인은 무대가 HTTP(`localhost`)인데 콘솔 로그인 쿠키가 `__Host-` 접두사(HTTPS 전용)라 WebKit이 쿠키를 저장하지 않는 것으로 보인다. Chromium·Firefox는 무대용 예외로 통과했다.
- 제품 결함이 아니라 **무대 로그인 방식의 한계**다. 실제 HTTPS 운영에서는 `__Host-` 쿠키가 정상이며, T4에서 CloudFront/HTTPS로 WebKit을 다시 본다.
- 같은 날 T4에서 무대를 localhost HTTPS(PFX)로 띄워 WebKit 27.2로 다시 봤고 `/audit`·`/compliance?tab=requests`가 2/2로 통과했다. 위 HTTP 막힘은 HTTPS 무대에서 해소됐다 → `actual-server-webkit.md`.

## 4. 무대 도구 고침

- `console-commands/stage.mjs`의 마이그레이션이 identity-svc의 새 `PEAKET_MIGRATION_DATABASE_URL` 요구를 받지 못해 무대가 서지 않던 것을 고쳤다(같은 URL을 `PEAKET_DATABASE_URL`과 함께 넘긴다).
- 공식 PostgreSQL 이미지의 init 중 임시 서버 종료와 `CREATE DATABASE`가 겹쳐 `the database system is shutting down`/`No such file`로 죽던 것을, 그 오류에 한해 500ms씩 30번 다시 시도하게 고쳤다. 무대 준비가 안정됐다.

## 5. 남은 것

- 데이터가 있는 `/audit`(명령 원장·체크포인트·리플레이)·`/compliance`(통보·자료 요청·보안 사고 판단·접속기록 종결)는 2026-12-03 같은 무대에서 확인했다 → `actual-server-data.md`. 통보 차단·철회, 자료 추출·승인 성공 흐름은 무대 한계로 남았다.
- WebKit은 HTTPS 무대에서 다시 본다.
- NVDA·VoiceOver 수동 확인은 사람 몫이다.
- `pnpm run console-commands`는 `docker-2` 자리를 쓰므로 다른 gate와 동시에 돌리지 않는다.

## 스크린샷

- `docs/review/browser-check/F-03-7/scr031-audit-empty.png` — Chromium `/audit` 빈 상태
- `docs/review/browser-check/F-03-7/scr032-compliance-empty.png` — Chromium `/compliance?tab=requests` 빈 상태
