# 브라우저 확인: F-03-7 T2 데이터 있는 `/audit`·`/compliance`(실제 ops/identity 무대)

- 날짜: 2026-12-03(KST)
- 무대: `tools/web-checks/console-commands`의 실제 프로세스 무대. PostgreSQL 18·Valkey 8.1(Docker `docker-2`, 컨테이너 이름 `gate-f034-*`), identity-svc·ops-svc 실제 `dist/main.js`, bundle의 queue·admission·purchase·payment. 콘솔은 `PEAKET_OPS_API_ORIGIN=http://localhost:4280`으로 빌드한 운영 산출물을 preview-server로 서빙했다(`http://localhost:4280`, 무대 제어 `http://localhost:4281`).
- Docker 자리: `D:/ticketpass-locks/docker-2/owner.txt` 첫 줄 `gate-F-03-4`. 같은 시각 `docker` 자리는 다른 gate(`merge-freeze-all-F04-10-11`)가 잡고 있었고 건드리지 않았다.
- 계정: 무대가 만든 `commander`·`operator`·`viewer`. 비밀번호·TOTP 시드는 이 문서에 싣지 않는다. viewer는 역할 막힘 확인을 위해 이번에 무대 계정 목록에 더했다.
- 결과: **통과**. `/audit` 목록·상세·체크포인트·리플레이와 `/compliance` 통보·자료 요청·보안 사고·접속기록 점검의 목록·상세를 Chromium·Firefox에서 실제 응답으로 그렸다. 보안 사고 해당 판단과 접속기록 이상 건 종결을 실제로 눌렀다. 콘솔 오류는 두 엔진 모두 0이다.

## 1. 무대 실행

```powershell
# 저장소 뿌리 — 콘솔 운영 빌드(관제 API 주소를 빌드에 넣는다)
$env:PEAKET_OPS_API_ORIGIN='http://localhost:4280'; corepack pnpm --filter @peaket/console-host build

# tools/web-checks — 무대를 띄우고 명령 대본(T13~T16)을 먼저 돌린다
corepack pnpm run console-commands       # 5/5 통과(4.0m)

# 같은 무대를 재사용해 이번 대본을 돌린다
corepack pnpm run console-audit          # 10/10 통과 — Chromium 5/5, Firefox 5/5
```

- `console-commands`는 `reuseExistingServer`가 켜져 있어 손으로 띄운 무대를 그대로 쓴다. 무대는 `node console-commands/stage.mjs`로 띄웠다.
- `console-audit`은 새 Playwright 설정(`tools/web-checks/playwright.console-audit.config.mjs`)과 대본(`console-commands/audit-compliance.spec.mjs`)이다. 두 엔진 모두 `workers: 1`로 차례로 돈다.

## 2. 픽스처 방법

서비스 코드에 시험용 분기를 넣지 않았다. 픽스처는 `console-commands/audit-compliance.spec.mjs`의 `beforeAll`에서만 만들고, 무대 DB는 실행마다 버려진다.

| 화면 | 픽스처 | 방법 |
| --- | --- | --- |
| `/audit` 목록 | 명령 원장 행 | 실제 `POST /v1/ops/commands`(commander, `Idempotency-Key`)로 명령 1(`ADMISSION_TARGET`, 회차 UUID, 목표 3,000)을 접수하고 `ACKED`까지 기다렸다. T13~T16이 만든 명령·감사 행도 같은 원장에 있다. |
| `/audit` 체크포인트 | 수동 체크포인트 | 실제 `POST /v1/ops/audit-checkpoints`(commander)로 사유를 적어 만들었다. 서명·게시 전이므로 화면은 '검증 대기'다. 명령 실행이 만든 `COMMAND_EXECUTION_BEFORE/AFTER` 체크포인트도 함께 보인다. |
| `/compliance?tab=requests` | 통보·자료 요청 | 실제 `POST /v1/ops/compliance/notices`·`POST /v1/ops/compliance/data-requests`(operator, `Idempotency-Key`). 통보는 `reviewIds`에 UUID 하나, 자료 요청은 `REPORT`·점검표 넷 참·법원 허가서 false로 접수했다. |
| `/compliance?tab=incidents` | 보안 사고 | 실제 `POST /v1/ops/compliance/incidents`(operator, `Idempotency-Key`)로 `PERSONAL_DATA_POSSIBLE`·대상 1,200명·외부 불법 접근 참을 등록했다. 앞선 실행의 사고 행은 목록에서 이번 픽스처를 바로 고르기 위해 무대 DB에서만 지운다. |
| `/compliance?tab=access-reviews` | 접속기록 점검·이상 건 | 생성 REST가 없어 무대 PostgreSQL에 `psql`로 넣었다. `access_review`(이번 달 KST, reviewer=commander, window_from=월초 00:00 KST, due_at=월말 23:59:59 KST)와 `access_finding`(rule `REPEAT_DOWNLOAD`, subject_account_id=실행마다 새 UUID, detected_at=지금)을 마이그레이션 스키마 그대로 넣었다. |

- 접속기록 점검은 `access_review.period` 유일 색인을 지키려고 `on conflict (period) do update`로 upsert하고, 이상 건은 `(review_id, rule, subject_account_id)` 유일 색인을 피하려고 실행마다 다른 subject UUID를 쓴다.
- 픽스처 값을 화면에서 찾을 수 있게 사유·기관 이름·이상 건 대상 UUID에 실행별 꼬리표를 붙였다.

## 3. 누른 흐름과 엔진별 결과

| 대본 | 누른 것 | Chromium | Firefox |
| --- | --- | --- | --- |
| T2-1 `/audit` | 명령 원장 행(우리 사유) 클릭 → 기록 상세(명령 ID·유형·상태 ACKED·사유·dry-run 전문), 체인 띠 '검증 대기', 리플레이 사건 목록·재생/일시정지 | 통과 | 통과 |
| T2-2 `/compliance?tab=requests` | 통보 행 클릭 → 기관·요약·대상 게시물·처리 기한, 자료 요청 행 클릭 → 법적 근거·목적·범위·최소 범위 추출 | 통과 | 통과 |
| T2-3 `/compliance?tab=incidents` | 보안 사고 행 클릭 → 의무별 기한, commander가 '해당함' 판단과 사유 기록 → '기록됨', 신고·통지 기록 단추 활성 | 통과 | 통과 |
| T2-4 `/compliance?tab=access-reviews` | 점검 행(2026-12) 클릭 → 이상 건 rule·대상 UUID, 사유 입력·사후조치 '보고' 선택 → '이상 건 종결'(종결·보고 배지), '월 정기 점검 완료' → 완료 배지 | 통과 | 통과 |
| T2-5 역할 | viewer: 통보·자료 요청 0요청·안내 문구, 감사 목록은 보되 상세 요청 0, 보안 사고는 요약만. operator: 접속기록 점검 0요청·안내 문구 | 통과 | 통과 |

- 콘솔 오류(`console.error`·`pageerror`): Chromium 0, Firefox 0.
- 화면 캡처: 아래 '스크린샷'.

### 체크포인트·리플레이 상태 구분

- 체크포인트가 **없는** 상태는 `감사 체크포인트가 아직 없습니다`·`감사 기록 0건`·`이 기간에 재생할 사건이 없습니다`다(2026-12-03 앞선 빈 상태 확인).
- 이번에는 체크포인트가 **있다**. 수동 체크포인트는 서명·게시 전이라 `검증 대기`·`마지막 체크포인트가 아직 서명·게시되지 않았습니다`가 맞고, 자동 EXECUTION 체크포인트도 리플레이에 `체크포인트` 사건으로 그려졌다. '원천 연결 전'과 실제 빈 상태를 섞지 않았다.

## 4. 화면 결함과 최소 수정

실제 응답과 계약을 대조해 **화면이 깨지던** 것만 `apps/console-host/src/pages/audit|compliance` 안에서 고쳤다. 서버 코드는 고치지 않았다.

1. **접속기록 점검 목록 행을 고를 수 없었다**: `ConnectedPage`의 `idOf`·`titleOf`가 `reviewId`·`period`를 읽지 않아 행 ID가 빈 글이었고, 행을 눌러도 상세가 열리지 않았다. `reviewId`를 ID로, `period`를 제목으로 쓰고 상태를 완료/진행 중으로 그린다.
2. **접속기록 상세가 서버 계약과 달랐다**: `AccessReviewPanel`이 `review.state`·`finding.kind/accountRef/state/self`를 읽었지만 서버 `AccessReviewView`·`AccessFindingView`는 `completedAt`·`rule`·`subjectAccountId`·`closedAt`·`action`·`selfReviewDemo`를 준다. 그래서 점검은 늘 '진행 중', 이상 건은 늘 '이상 건 · 계정 가림 · —'로 그려졌다. 서버 칸을 그대로 옮기고, 본인 여부는 세션 `adminAccountId`와 `subjectAccountId`를 견주며, 종결 뒤 사후조치('보고') 배지를 보인다. `F-03-7 T10-2` 시험도 서버 모양으로 고쳤다.
3. **조치 뒤 상세가 낡은 목록을 다시 그렸다**: `run()`이 `loadList()`로 목록을 새로 읽은 뒤 `loadDetail()`에는 갱신 전 `items`를 넘겼다. 접속기록 점검은 상세 REST가 없어 목록 행이 상세 원천이므로, 종결·완료 직후 화면이 바뀌지 않았다. `loadList()`가 읽은 목록을 돌려주고 `loadDetail(id, fresh)`가 그것을 쓰게 했다.
4. **역할을 읽기 전에 금지 경로를 불렀다**: 첫 렌더에서 `role`이 `null`일 때 viewer가 통보·자료 요청을, operator가 접속기록 점검을 각각 한 번 불렀다(403). 역할을 읽기 전에는 목록을 부르지 않게 막았다(ASVS 8.1.2, 계획 T11).
5. **감사 표가 모르는 dry-run을 0으로 지어냈다**: 명령 목록 계약(`CommandBaseView`)은 `dryRun`을 빼는데 표는 `센 값 0 · 예측 0 · 세지 못함 0`을 그렸다(상세에는 '세지 못함' 9건). `AuditRow.dryRun.known`을 더해 목록에 없으면 `dry-run — (목록에는 없음, 상세에서 확인)`으로 그린다. `F-03-7 T2-6` 시험을 더했다.
6. **리플레이 위치가 마지막 사건을 넘어 표시됐다**: 처음 열 때 위치가 지금이라 마지막 사건보다 뒤일 수 있는데, 글은 `00:00:32 / 00:00:30`처럼 그렸다. `ReplayPlayer`가 위치를 첫/마지막 사건 사이로 잘라 글·슬라이더·현재 사건을 같은 값으로 그린다. `F-03-7 T3-1` 시험에 범위 밖 위치를 더했다.

## 5. 남은 것(실패·미확인을 통과로 적지 않는다)

- **통보 노출 차단·철회는 이 무대에서 누르지 못했다**: 무대 ops-svc에 `PEAKET_CORE_HTTP_URL`이 없어 `ComplianceCore`가 닫힌 기본값이고, `POST …/notices/{id}/takedown`은 503이다. 화면의 503 안내는 계약대로지만 성공 흐름은 core-svc가 붙은 T4/실제 무대에서 다시 본다.
- **자료 요청 추출 요청·승인·제출 기록은 누르지 않았다**: `X-Reauth-Token(act AUTHORITY_DATA)` 패스키 재인증이 필요하다. 이번 대본은 보안 사고 판단과 접속기록 이상 건 종결로 '가능한 조치'를 확인했다.
- **검증 묶음 내보내기 성공은 확인하지 않았다**: 수동 체크포인트가 서명·게시 전이라 `POST …/verification-bundles`가 409 `checkpoint-not-ready`일 것으로 본다. 서명·게시 작업은 T4다.
- **공문·요청서 PDF 업로드**는 확인하지 않았다(무대 조립이 DB 저장소일 때 업로드 503).
- **WebKit HTTPS는 T4로 남긴다**. 이번에도 HTTP 무대의 `__Host-` 쿠키 때문에 WebKit 로그인은 확인하지 않았다(2026-12-03 앞선 기록과 같은 무대 한계). → 같은 날 T4에서 localhost HTTPS 무대로 WebKit 27.2 확인 2/2를 마쳤다(`actual-server-webkit.md`).
- **NVDA·VoiceOver 수동 확인**은 사람 몫이다.
- 목록 배지가 보안 사고·자료 요청에서 영문 상태/종류(`PERSONAL_DATA_POSSIBLE`, `OPEN`, `RECEIVED`)를 그대로 보인다. 상세는 한국어다. 계약 값과 어긋나 깨지는 것은 아니어서 이번 최소 수정 범위에서 빼고 남은 다듬기로 적는다.

## 스크린샷

- `docs/review/browser-check/F-03-7/scr031-audit-data-chromium.png`·`…-firefox.png` — 명령 원장 행·상세·검증 대기·리플레이
- `docs/review/browser-check/F-03-7/scr032-compliance-requests-chromium.png`·`…-firefox.png` — 통보·자료 요청 목록·상세
- `docs/review/browser-check/F-03-7/scr032-compliance-incidents-chromium.png`·`…-firefox.png` — 보안 사고 판단 뒤 상세
- `docs/review/browser-check/F-03-7/scr032-compliance-access-reviews-chromium.png`·`…-firefox.png` — 접속기록 점검 완료·이상 건 종결·보고

## 시험·검사

- `corepack pnpm run console-commands`: 5/5 통과.
- `corepack pnpm run console-audit`: 10/10 통과(Chromium 5/5, Firefox 5/5). 같은 무대를 재사용한 실행이다. 이후 **새 무대** 전체 재실행에서 Firefox T2-1이 시험 문구 결함(`not.toContainText('0개 사건')`이 `10개 사건`을 잘못 잡음)으로 한 번 실패했고, 시험을 `getByText('0개 사건', {exact:true})`로 고쳤다. 고친 뒤 전체 재실행은 하지 않았고 Chromium 5/5는 같은 실행에서 통과했다.
- `corepack pnpm --filter @peaket/console-host typecheck`: 통과(리플레이 위치 자르기 전).
- `corepack pnpm --filter @peaket/console-host test`: 633/633 통과(새 시험 `F-03-7 T2-6`·`T2-7` 포함, 위치 자르기 전). 위치 자르기 뒤 `audit-ui.test.mjs` 8/8 통과.
- `corepack pnpm --filter @peaket/console-host build`: 위치 자르기 뒤 통과.
- 커밋하지 않았다.
