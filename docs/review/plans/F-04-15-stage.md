# 기능 계획: F-04-15-stage — 포렌식 잔여 단계(사건·소명·운영 그래프·브라우저 확인)

- **무엇**: 기능 F-04-15(분석·포렌식, LCH-310)의 목표 안 남은 몫(T2)이다. 합성 부정 예매 조치(`FRAUD_ACTION`) 승인 업무 시드, 실제 identity-svc·ops-svc·PostgreSQL을 띄운 통합 시험, 관제 콘솔을 그 무대에 붙여 SCR-046을 누르는 화면 시험으로 '첫 열람 기록(`summaryViewedAt`) → KST → 409 다시 불러오기 → 재인증(패스키) → 승인 실행'을 끝까지 본다. 운영 그래프 원천(T4)은 넣지 않는다. 검토 기록이고, 정본과 다르면 정본이 이긴다.
- **왜**: 앞 계획 `docs/review/plans/F-04-15.md`는 SCR-046을 모델·배선 시험과 가짜 재인증으로만 봤다. 실제 무대의 사람별 첫 열람, 진짜 재인증 토큰, 진짜 승인 실행은 아무 시험도 보지 않았다. 단계 줄 꼬리가 이 몫을 남겼다(`docs/BUILD_ORDER.md:783`, 행 비고 `:91`).
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-obs-f0415-stage`(가지 `feature/lane-obs-F-04-15-stage`), 바탕 `origin/develop` `530049684`(R-976, 2026-12-09 확인). 초안은 `D:/ticketpass-laneobs-plan`(`claude/lane-obs-plan`의 `d6db0b72a`·`6592cef89`)에 있고 develop에는 없다.
- **등급**: A. `docs/BUILD_ORDER.md:91`이 A이고, 첫 계획 커밋(2026-12-08)이 ADR-0381 적용 시각(`docs/lanes/coord.md:79` 2026-11-23T16:20+09:00) 뒤인 새 A 기능이다. 이 계획 커밋에 `Batch-Grade: A`를 단다. 차례: 계획 → 시험(구현 전 실패) → 시험 리뷰(새 세션) → 시험 고정 → 구현 → 구현 리뷰(새 세션) → 지적 반영 → 다시 보기 → 게이트(ADR-0372·0381). 구현 담당은 고정 시험을 고치지 못한다.
- **정본(2026-12-09 현재)**: `docs/BUILD_ORDER.md:91`·`:783`, `docs/features/control-tower.md:435~445`·`:558~567`(C-T64·65·66·68·73), `docs/design/d5-screen-blueprint.md:3482~3512`(§7.7, `:3477`·`:3499`·`:3508`·`:3509`), `docs/api/openapi.yaml:916`(`ApprovalRequest`·`summaryViewedAt`·FAILED 다시 실행)·`:6582`·`:6584`, `docs/data.md:2869~2873`, `docs/features/identity.md:624~625`, `docs/security/authz-matrix.md` §3.7·§6, `docs/security/asvs/forensic-replay.md:86·153~155`, ADR-0171·0173·0381·0418·0422. 장부는 `node tools/ci/ledger.mjs --batch F-04-15`로 12항목 모두 자동 시험·빈칸 0을 확인했고, 이 묶음은 항목을 새로 만들지 않는다.
- **용어**: '무대'는 진짜 서버들을 띄운 시험 자리(`tools/web-checks/console-commands/stage.mjs`), '덧붙임'은 켜기 값 하나로 무대에 더하는 부분(`stage-extract.mjs` 꼴), '시드'는 합성 자료를 DB에 넣는 도구, '첫 열람'은 승인 자격자가 상세를 처음 받은 시각이다.

## 감독에게

1. **[확인] 무대에는 ticket-svc가 없다.** 합본은 payment·purchase·admission·queue 넷이고(`stage.mjs:675~676`), purchase의 부정 예매 취소 처리기는 ticket 경로가 있을 때만 열린다(`services/purchase-svc/src/start.ts:592~606·1171~1176`). 그래서 `CANCEL_TICKETS`는 FAILED가 되고, 끝까지 도는 실행은 `RESTRICT`(identity `SetRestrictedCiHold` → queue·purchase, `control-tower.md:442`)다.
2. **[확인] `RESTRICT` 조립에는 `PEAKET_QUEUE_GRPC_URL`과 `PEAKET_PURCHASE_GRPC_ADDR`가 모두 필요하다**(`services/ops-svc/src/main.ts:259~272`). 지금 무대는 둘 다 주지 않는다(`stage.mjs:451~482`). queue 업무 포트는 이미 있고(`:613`), purchase 업무 포트는 추출 덧붙임만 연다(`:615`).
3. **[확인] 재인증 토큰은 패스키 요소가 있어야 한다.** `JwksApprovalVerifier`가 `factors`에 `passkey`가 없으면 거절하고(`services/ops-svc/src/modules/payouts/adapters/jwks-approval-verifier.ts:26~27`), `ReauthDialog`는 비밀번호·TOTP 뒤 패스키 창까지 간다(`apps/console-host/src/features/admin-reauth/ReauthDialog.tsx`·`api.ts:140~191`). 가상 인증기(CDP)는 Chromium만이다.
4. **[확인·고침] 합성 팬 계정에는 identity `account` 행과 본인확인 행이 있어야 `RESTRICT`가 끝난다.** identity는 `identity_verification` 행도 기존 보관 행도 없으면 `NO_VERIFICATION`을 주고(`services/identity-svc/src/modules/verification/application/set-restricted-ci-hold.ts:52`), ops는 그 결과를 성공으로 보지 않는다(`grpc-fraud-restrictions.ts:29~30`). 그리고 `identity_verification.account_id`는 `identity.account.id` 외래키다(`services/identity-svc/migrations/0003_identity_verification.sql:28`). 초안은 이 두 행을 넣지 않아 무대 ⑰이 DONE에 닿지 못한다. 시드가 대상 팬 계정의 `account`(ACTIVE) 행을 먼저 넣고 `identity_verification` 행을 넣는다(§3.1·§3.2·§3.3).
5. **[확인·고침] 표 취소 마지막 쓰기가 실패하면 EXECUTING에 남고, FAILED 다시 승인도 막혀 있다.** `approve()`는 EXECUTING으로 선점한 뒤(`fraud-actions.ts:399~405`) 마지막 `setStatus(…, case)`(`:504~517`)가 예외를 던지면 그대로 올려 보내고, 판이 어긋난 경우만 FAILED로 바꾼다. EXECUTING은 다시 승인할 수 없다(`:369`). 또 `approve()`는 FAILED를 받지만 상세 `canApprove`는 `PENDING_APPROVAL`만 참이고(`:1621`), 화면 모델은 그 밖의 상태를 막는다(`apps/console-host/src/pages/cs-approvals/model/fraud-summary.ts:74`). 정본은 'FAILED는 원인을 고친 뒤 다시 부르면 다시 실행, 승인 ID가 멱등키'다(`openapi.yaml:916·6584`). → S-3.
6. **[확인] SCR-046의 결과 안내 글이 조치와 상관없이 표 취소 글이다.** `RESTRICT`·`LIFT_RESTRICTION`에도 나온다(`apps/console-host/src/pages/cs-approvals/ui/FraudApprovalPage.tsx:345`). d5는 표 취소 글만 정했고(`d5:3499`), 모두 뺌 이유는 d5 '모두 빼려면 반려해 주세요'(`d5:3508`)와 모델 '대상을 모두 빼면 승인할 수 없습니다'(`model/fraud-summary.ts:88`)가 다르다. → S-5.
7. **[정본 고침 대기] d5 §7.7의 '부정 예매 조치 · 이용 제한 걸기·풀기' 행은 develop에 없다.** 초안 가지 `6592cef89`에만 있다. 이 커밋은 계획 파일만 바꾸므로 그 행을 넣지 않았다. 묶음 시작 때 체리픽하거나 별도 `docs(design)` 커밋으로 올린다. 그전에는 S-5 글을 정본으로 인용하지 않고 이 계획의 [가정] 글을 쓴다.
8. **[겹침·의존] `main.ts`는 F-01-11-s4가 이미 develop에 넣었고**(`6fea290f7`), 이 묶음은 main.ts를 고치지 않는다. 통합 시험은 main.ts 조립을 손으로 따라 쓰고, 조립 자체는 무대(실제 `dist/main.js`)가 본다. F-01-11-s5는 아직 develop에 없고 가지 `claude/lane-obs-921825`의 `3475a5d06`이 main.ts·마이그레이션 `0063`·`deploy/platform/observability/**`를 바꾼다. 이 묶음은 그 파일들을 고치지 않고 기능적으로도 기대지 않지만, 합쳐진 뒤 main.ts 줄 번호가 밀 수 있으므로 rebase 뒤 다시 확인한다. `ConnectedPage.tsx`·`router.tsx`도 갈래 1과 겹쳐 고치지 않는다(S-6).
9. **하지 않음**: T4, CANCEL 실제 환급, 계약·생성물·마이그레이션, ops `main.ts`, 접근성·휴대폰 배치, Firefox·WebKit 화면 시험, BUILD_ORDER·PROGRESS·장부 기록. 소유자에게 올릴 방향 결정은 없다.

### 감독 결정 자리(2026-12-08 결정을 이어받는다)

| # | 정할 것 | 계획의 추천 | 결정 |
| --- | --- | --- | --- |
| S-1 | 시드 자리와 막는 장치 | `tools/local/fraud-approval-seed.mjs`. `PEAKET_ENV` local·ci, 두 DB 호스트 루프백, `--apply`일 때만. 어기면 exit 2(§3.1) | 추천대로(2026-12-08) |
| S-2 | 통합 시험의 identity | (나) 같은 프로세스에서 `IdentityAppModule.register`를 `createService`로 조립해 실제 DB·HTTP·gRPC·JWKS를 본다(자식 프로세스 불필요). `dist/main.js`·`seed-demo`·`ci-node.yml`은 쓰지 않는다 | (나)로 확정(시험 리뷰 RV-03, 2026-12-09) |
| S-3 | 표 취소 마지막 쓰기 실패·FAILED 다시 실행 | [가정] 5xx problem, 승인 업무는 FAILED(까닭 `STORE_FAILED` [가정]). 사건 판·기록·감사는 그대로. 마지막 쓰기가 실패해도 승인 행만 바꾸는 별도 쓰기로 FAILED를 남긴다. 상세 `canApprove`와 화면 모델도 FAILED를 승인 가능으로 본다. 시험이 단언하고 구현이 맞춘다 | 추천대로(2026-12-08), 상세·화면 몫을 더한다 |
| S-4 | 무대에서 끝까지 실행할 조치 | `RESTRICT`. 덧붙임이 purchase 업무 포트와 ops의 queue·purchase 주소를 준다. `CANCEL_TICKETS`는 FAILED 표시·다시 실행만 본다 | 추천대로(2026-12-08) |
| S-5 | 결과 안내 글·모두 뺌 이유 | (가) 표 취소 글은 `CANCEL_TICKETS`에만, 이용 제한 걸기·풀기는 `control-tower.md:442` '실행' 행에서 뽑은 글 [가정]을 보인다. 모두 뺌 이유는 d5 글로 맞추고, d5 §7.7에 두 글을 더한다. (나) 글을 고치지 않고 열린 질문으로 둔다 | (가) 추천대로(2026-12-08). d5 행은 `6592cef89`에만 있으니 별도 doc 커밋으로 옮긴다(감독에게 7) |
| S-6 | SCR-046 `?state=` 라우터 | 되살리지 않는다. 퍼블리싱 상태는 `/preview`의 SCR-046 보드(`apps/console-host/src/app/preview/screens.b.ts:21`)로 보고, 운영 경로는 실제 화면만 연다. 라우터·ConnectedPage는 갈래 1 몫이라 손대지 않는다 | 추천대로(2026-12-08) |
| S-7 | 무대 계정 | `investigator`(cs_lead, 요청자)·`commander2`(commander, 다른 사람이 연 요약). FRAUD 켜기는 적용 확인·데모·추출과 함께 쓰지 않는다(포트·계정 겹침) | 추천대로(2026-12-08) |
| S-8 | 장부 | 12항목은 그대로. 새 시험은 C-T64·65·66·73의 무대 증거를 더한다. F-04-15 범위 칸에 그 ID를 더할지는 기록 커밋에서 정한다 | 기록 커밋에서 감독이 정한다(2026-12-08) |

## 1. 남은 몫

| # | 남은 것(출처) | 이번 묶음 | 시험 |
| --- | --- | --- | --- |
| R-1 | 합성 `FRAUD_ACTION` 승인 업무 시드(`BUILD_ORDER.md:783`) | 시드 도구와 무대 끝점 | §4.1, §4.2 ⑨, §4.3 전체 |
| R-2 | 실제 ops·identity·PostgreSQL에서 첫 열람 기록(`:783`) | 통합 시험 + 무대 | §4.2 C-T73 ①·②, LCH-310-S ③, C-T64·C-T65, §4.3 ⑬⑭⑮ |
| R-3 | KST 표시(`F-04-15.md` T2 보완) | 무대(브라우저 시간대 UTC) | §4.3 ⑬ |
| R-4 | 409 뒤 [요약 다시 불러오기] | 무대 | §4.3 ⑯ |
| R-5 | 재인증 대화상자(비밀번호·TOTP·패스키) 승인 실행 | 통합 시험(진짜 토큰) + 무대(가상 인증기) | §4.2 ⑦⑨, §4.3 ⑰ |
| R-6 | `?state=` 라우터 판단(`:783`) | 판단만(S-6) | 없음 |
| R-7 | 운영 그래프 원천(T4) | 넣지 않음 | 없음 |

## 2. 이번 범위

- **넣는다**: ① 합성 시드 도구와 단위 시험(대상 팬 계정의 identity `account`·본인확인 행 포함). ② ops 통합 시험 한 파일: 실제 PostgreSQL 18(ops·identity DB)·Valkey 8.1, `IdentityAppModule`(S-2 (나)), ops 서비스 뼈대(`createService` + `AppModule.register`, 제품 어댑터 `GrpcAdminAuthz`·`GrpcIdentityAdminAccounts`·`AuditFraudApproverIdentity`·`AdminFraudApproverDirectory`·`JwksApprovalVerifier`·Drizzle 저장소), queue·purchase 예매 제한 처리기 원본(`restriction-outbox.int.test.ts:1~28` 꼴). ③ 무대 덧붙임 `PEAKET_CONSOLE_STAGE_FRAUD=1`(§3.3)와 Playwright 화면 시험(Chromium). ④ 시험이 드러내는 제품 고침 S-3·S-5. ⑤ 게이트 뒤 브라우저 확인 `docs/review/browser-check/F-04-15-stage.md`(새, 예정, 감독).
- **넣지 않는다**: '감독에게' 9. 요약을 만들 묶음을 읽지 못할 때 기본값(한도 4·HIGH)을 채우는 고침과 요약 열람의 `admin_data_access` 기록은 열린 질문 1·2다.

## 3. 공개 인터페이스

### 3.1 시드 도구(`tools/local/fraud-approval-seed.mjs`)

```js
export const SEED_ENVS = ['local', 'ci'];
export function seedGuard(i: { env: string | undefined; databaseUrl?: string; identityDatabaseUrl?: string; argv: readonly string[] }):
  { ok: true; mode: '--check' | '--apply'; tag: string; variants: readonly ('restrict' | 'cancel' | 'own')[] } | { ok: false; code: 2; message: string };
export function syntheticFraudApprovals(i: { tag; eventId?; variants; nowMs; requesterId; ownerId? }):
  { snapshot; cluster; cases; approvals; verificationAccounts: readonly string[] };
export async function applyFraudApprovalSeed(i: { investigations: InvestigationStore; approvals: FraudApprovalStore; records; nowMs? }):
  Promise<{ created: number; skipped: number; approvals: readonly { approvalId; caseId; fraudAction; variant }[]; verificationAccounts: readonly string[] }>;
export function identitySeedRowsFor(accounts: readonly string[], tag: string): {
  accounts: readonly { id: string; status: 'ACTIVE'; createdAtMs: number }[];
  verifications: readonly { accountId: string; ciHmac: Buffer; ciHmacKeyVersion: 1; pid: Buffer; pidKeyVersion: 1; sourceRecord: string }[];
};
```

- **CLI**: `node tools/local/fraud-approval-seed.mjs --check|--apply --tag <글> [--variant restrict,cancel,own] --requester <UUID> [--owner <UUID>] [--event <UUID>] [--identity-database-url <DB>]`. 환경 값 `PEAKET_ENV`·`PEAKET_DATABASE_URL`. `--apply`일 때만 ops-svc `dist` 저장소를 늦게 가져오고, identity 주소를 주면 `pg`로 본인확인 행을 넣는다(단위 시험은 dist 없이 돈다). 표준 출력은 한 줄 JSON, 비밀·접속 주소를 싣지 않는다.
- **막는 장치**: ① `PEAKET_ENV`가 `local`·`ci`가 아니면(없음·빈 값·`demo`·`staging`·`prod` 포함) exit 2 ② 두 DB 호스트가 루프백이 아니면 exit 2 ③ 인자·빈 태그·모르는 변형은 exit 2 ④ `--check`는 DB에 닿지 않는다. 모두 저장소를 만들기 전에 판정한다.
- **합성 표시**: 모든 ID는 `sha256('peaket-fraud-seed:' + tag + ':' + 자리)`에서 뽑은 UUID 꼴(판 8 [가정]), 사건 의견은 `[합성 시드]`로 시작한다. 같은 태그를 두 번 넣어도 업무·사건 수가 같다. `verificationAccounts`는 승인 대상 팬 계정 전부다.

### 3.2 시드가 만드는 것(변형)

| 변형 | 조치 | 요청자 | 대상 | 시각 [가정] | 쓰는 시험 |
| --- | --- | --- | --- | --- | --- |
| `restrict` | `RESTRICT`, 제한 끝 = now + 30일 | `--requester` | 계정 둘(소명 REJECTED·EXPIRED), 사건에 ACCEPTED 계정 하나 더 | 승인 기한 = now + 3일 | 첫 열람·KST·범위 줄임·실행 |
| `cancel` | `CANCEL_TICKETS` | `--requester` | 계정 둘, 표 셋(하나는 받은 사람이 가짐) | 취소 마감 = 승인 기한 = now + 2일 | FAILED 표시·다시 실행 |
| `own` | `RESTRICT` | `--owner`(무대 commander) | `restrict`와 같은 꼴 | 같음 | 요청자 본인 |

- **요약 값**: 묶음 `purchaseCount` 7, `limitPerPerson` 2, `scoreBand` `MEDIUM`, `sharedAttributes` 둘, 사유 범주는 `MACRO_BOT` 밖의 enum 값 하나. `snapshot.invHash`는 64자 16진. 서버 기본값(4·HIGH·빈 목록)이 새면 시험이 잡는다.
- **시각**: 요청·기한·마감의 UTC 시각을 15:30으로 맞춘다(KST 다음 날 00:30). 요청 시각이 지금보다 뒤면 하루 앞으로 당기고 기한은 요청에서 더한다.
- **identity 행**: 대상 팬 계정마다 `identity.account`(id, status `ACTIVE`, created_at)를 먼저 넣고(외래키, `0003_identity_verification.sql:28`), 이어 `identity_verification`(account_id, ci_hmac 32바이트, ci_hmac_key_version 1, pid, pid_key_version 1, verified_at, source_record `STAGE_FRAUD_SEED:<tag>`)을 넣는다. 둘 다 `on conflict do nothing`이다. 없으면 `NO_VERIFICATION`이다(감독에게 4).
- **d5 글 [가정]**(S-5, 별도 doc 커밋): `CANCEL_TICKETS`만 표 취소 글(`d5:3499`). `RESTRICT`는 "승인하면 탈퇴 대조값을 남기고 대기열·구매 두 곳에 예매 제한을 겁니다. 세 곳 반영이 끝나야 완료입니다", `LIFT_RESTRICTION`은 "승인하면 대기열·구매 두 곳의 예매 제한을 풀고 탈퇴 대조값을 지웁니다. 세 곳 반영이 끝나야 완료입니다". 모두 뺌 이유는 `d5:3508` "모두 빼려면 반려해 주세요"로 맞춘다.

### 3.3 무대 덧붙임 '부정 예매 승인 무대'

- **켜기**: `PEAKET_CONSOLE_STAGE_FRAUD=1`(정확히 `'1'`). 적용 확인·데모·추출과 함께면 컨테이너를 띄우기 전에 멈춘다. core는 필요 없다.
- **더하는 것**(새 `stage-fraud.mjs`, `stage.mjs`는 켜기 값·얹기·끝점 몇 줄): 합본 purchase 업무 gRPC 포트(추출과 같은 방식), ops 값 `PEAKET_QUEUE_GRPC_URL=127.0.0.1:<queue 업무 포트>`·`PEAKET_PURCHASE_GRPC_ADDR=127.0.0.1:<purchase 업무 포트>`(내부 토큰은 base `opsEnvOf`가 준다), 계정 `investigator`·`commander2`(S-7, `stage.mjs:375` 꼴). `opsEnvOf` 한 곳에서 얹어 `POST /stage/ops/restart`에도 같다.
- **`GET /stage/status`의 `fraud` 칸**(꺼져도 늘 있다): `{ enabled, ready, purchaseGrpc, queueGrpc, accounts: string[] }`. `ready`는 ops `/ready` 200과 두 주소가 들어간 뒤 참. 꺼지면 모두 거짓·빈 목록.
- **`POST /stage/fraud/seed`** 본문 `{ tag, variants?, eventId? }` → 무대가 `node tools/local/fraud-approval-seed.mjs --apply …`를 자식 프로세스로 불러(`PEAKET_ENV=local`, ops·identity DB, 요청자 `investigator`, owner `commander`, event는 무대 `eventId` 또는 본문) JSON을 그대로 돌려준다. 실패면 500과 시드 exit 코드, 꺼진 무대는 404. 비밀은 로그·`/stage/status`에 싣지 않는다.

### 3.4 Playwright 설정과 명령(구현 담당이 만든다 — 시험 커밋은 시험 파일만 바꾼다)

- `tools/web-checks/playwright.console-fraud.config.mjs`: `testDir: './console-commands'`, `testMatch: /fraud-approval-actual\.spec\.mjs$/`, `chromium` 하나, `use.timezoneId: 'UTC'`, `workers: 1`, `webServer`는 `node console-commands/stage.mjs`에 `env: { ...process.env, PEAKET_CONSOLE_STAGE_FRAUD: '1' }`, `url: http://127.0.0.1:4281/health`, `reuseExistingServer: false`, `timeout: 600_000`, 보고 `reports/console-fraud.junit.xml`. `package.json` scripts `"console-fraud": "playwright test -c playwright.console-fraud.config.mjs"`(의존성·잠금 파일은 바꾸지 않는다). 실행: 서비스·운영 콘솔 빌드 뒤 `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<잠금 태그> pnpm run console-fraud`.

### 3.5 시험이 기대는 화면 이름(지금 제품에 있는 것)

- 경로 `/cs/approvals/:approvalId`, 구역 `fa-req`·`fa-sum`·`fa-tg`(목록 `aria-label="대상 계정"`)·`fa-act`, '내 판단 이유' 상자, 단추 `fraudApproveButtonText`·'반려합니다'·'요약 다시 불러오기', 재인증 `section[aria-labelledby="reauth-h"]`. 도우미 `signIn`·`installPasskey`·`freshCode`·`reauthenticate`·`getJson`·`postJson`·`stageStatus`, DB 대조는 `status.postgres.containerId`에 `docker exec … psql`(`ops`·`identity`). `page.route` 가로채기와 서비스 코드의 시험용 분기는 금지.

## 4. 시험 계획

- 이름 앞머리에 ID와 세부 번호를 단다. 정본 판정 그대로면 그 ID(`C-T73 ①`), 이 묶음 기대면 `LCH-310-S <번호>`·`ⓐ`다. 단언 값은 정본·계획·시드 입력에서 가져오고 코드 상수를 가져오지 않는다. 고정 대기 금지, 조건 대기만. 음성 단언은 같은 시험의 양성 대조와 짝짓는다.
- 시각 경계는 ops 가짜 시계로 '한도 − 1ms'와 '한도'를 둘 다 본다. 재인증 토큰은 identity가 실제 시각으로 내므로 ops 가짜 시계는 시험 시작 때의 실제 시각에서 출발한다.

### 4.1 시드 단위 시험(`tools/local/fraud-approval-seed.test.mjs`, node --test, Docker 없음)

| 이름 | 기대 |
| --- | --- |
| `LCH-310-S ⓐ 시드는 PEAKET_ENV local·ci에서만 쓴다` | `undefined`·`''`·`demo`·`staging`·`prod`·`Local`은 code 2이고 글에 지금 값이 있다. `local`·`ci`는 ok. 기록 함수는 거부 때 한 번도 불리지 않는다 |
| `LCH-310-S ⓑ DB 호스트가 루프백이 아니면 쓰지 않는다` | `10.0.0.5`·`db.internal`·`postgres`·`127.0.0.1.example.com`은 code 2, `127.0.0.1`·`localhost`·`[::1]`은 ok. ops·identity 두 주소를 따로 본다 |
| `LCH-310-S ⓒ 인자 검사` | 인자 없음·`--apply` 두 번·모르는 인자·빈 태그·모르는 변형은 code 2. `--check`는 저장소를 만들지 않는다 |
| `LCH-310-S ⓓ 같은 태그는 같은 ID, 다른 태그는 겹치지 않는다` | 두 번 만든 기록이 깊이 같고, 다른 태그의 모든 ID와 교집합이 0. ID는 UUID 꼴 |
| `LCH-310-S ⓔ 요약 값은 서버 기본값과 다르고 합성 표시가 있다` | `limitPerPerson` ≠ 4, `scoreBand` ≠ `HIGH`, `sharedAttributes` 길이 2, 의견이 `[합성 시드]`로 시작, 세 시각 모두 UTC 날짜 ≠ KST 날짜 |
| `LCH-310-S ⓕ 두 번 적용하면 두 번째는 모두 건너뛴다` | 가짜 저장소에서 `created` n·`skipped` 0 → `created` 0·`skipped` n |
| `LCH-310-S ⓖ identity 행은 대상 팬 계정마다 같게 만들어진다` | 같은 태그·계정이면 같은 `ciHmac`·`pid`, 다른 계정·태그면 다르다. `account` 행은 `ACTIVE`, `sourceRecord`는 `STAGE_FRAUD_SEED:<tag>`, 계정 수가 `verificationAccounts`와 같다 |

### 4.2 ops 통합 시험(`services/ops-svc/test-int/fraud-approval-roundtrip.int.test.ts`, Docker)

- 무대: PostgreSQL 18 컨테이너 하나에 ops DB(`migrateOps`)·identity DB(`migrateIdentity`), Valkey 8.1, `IdentityAppModule`(S-2 (나)), ops 서비스 뼈대(§2 ②), queue·purchase `SetBookingRestriction` 원본 처리기(메모리 사본)의 루프백 gRPC 서버. 합성 업무는 §3.1 시드 모듈을 Drizzle 저장소(원본)로 불러 넣는다. 승인 대상 팬 계정 모두에 identity `account`(ACTIVE)와 본인확인 행을 넣는다(감독에게 4).
- 로그인·재인증은 진짜다: identity REST 두 단계 로그인(비밀번호 → TOTP)으로 세션을 만들고, 로그인 쿠키의 액세스 토큰 payload에서 `sub`·`sid`를 읽어 `x-user-id`·`x-session-id`를 ops에 싣는다. 재인증은 `POST /v1/ops/auth/reauthentications`(act `APPROVAL`) 두 단계로 받고 패스키 단언은 시험이 시드한 키로 서명한다(`services/identity-svc/test/soft-authenticator.ts` 또는 `tools/local/demo-auth.mjs` 재료). 관리 계정은 commander E·F, PSEUDONYM_HANDLER 지정이 있는 commander P, cs_lead 요청자 Q다.

| 이름 | 하는 것 | 기대 |
| --- | --- | --- |
| `C-T73 ① 상세를 열지 않은 승인자는 409이고 아무것도 바뀌지 않는다` | E가 GET 없이 재인증 뒤 승인 | 409 `fraud-summary-not-viewed`, 상태·판·기록·감사·`approval_summary_view` 모두 그대로(새 행 0). 대조: GET 뒤 새 토큰이면 200 |
| `C-T73 ② 다른 commander가 연 기록은 내 기록이 아니다` | F만 GET → E 승인 → E GET → E 승인 | 첫 승인 409. 표 F 한 행 → E·F 두 행. E의 `summaryViewedAt`은 E가 연 시각이고 F와 다르다(1분 옮겨 연다) |
| `LCH-310-S ③ 두 번째 열람은 첫 열람 시각을 바꾸지 않는다` | E GET(t1) → 시계 +1시간 → E GET(t2) → 승인 | 두 응답의 `summaryViewedAt`이 t1과 같고 행이 하나. `ACTION_APPROVED.detail.summaryViewedAt`도 t1 |
| `C-T64 요청자는 열람 기록이 남지 않고 승인하지 못한다` | Q(요청자) GET → Q 재인증·승인 | GET 200, `summaryViewedAt` null, 행 0, `canApprove` 거짓. 승인 403 `fraud-approver-ineligible`, 상태 그대로 |
| `C-T65 가명정보 취급자 commander는 상세 404·승인 403` | P GET, P 승인 | GET 404(요약 없음)·행 0, 승인 403 `fraud-approver-ineligible`. 대조: 지정 없는 E는 200 |
| `C-T73 ③ 판단 이유는 1~1,000자` | E가 `''`·`'   '`·한글 1,001자 → 1,000자·1자 | 빈 칸·공백은 422 `approval-reason-required`·상태 그대로, 1,001자는 400 `invalid-body`·상태 그대로, 1,000자·1자는 200 |
| `LCH-310-S ⑦ 재인증 토큰은 그 사람·APPROVAL·한 번` | 토큰 없음 / `OPS_COMMAND` 토큰 / F의 토큰 / 쓴 토큰 | 모두 403 `reauth-required`, 상태 그대로, 실행 0. 대조: E의 새 `APPROVAL` 토큰이면 200 |
| `C-T68 ④ 승인 기한 경계` | `restrict`: 기한 − 1ms / 기한. `cancel`: 마감 − 1ms / 마감 | RESTRICT: 앞은 실행(EXECUTING·DONE), 뒤는 409 `approval-not-pending`·`EXPIRED`·실행 0. CANCEL: 앞은 `cancel-deadline-passed`가 아니고 실행(FAILED), 뒤는 409 `cancel-deadline-passed`·실행 0 |
| `LCH-310-S ⑨ 실제 identity로 왕복: 목록 → 요약 → 재인증 → 범위 줄여 승인 → DONE` | E: 목록 → GET → 재인증 → 계정 하나 빼고 승인 → 두 곳 반영 | 목록 `fraudCaseSummary` null. 상세 값이 시드와 같고(7·2·MEDIUM·공유 둘·소명 수) IP·연락처·그래프 칸 없음. 200 → `DONE`, 남은 계정만 hold·queue·purchase 사본 하나, 뺀 계정 0. `ACTION_APPROVED`에 이유·뺀 계정·첫 열람. 같은 태그 재시드해도 업무 수 같음 |
| `LCH-310-S ⑩ 마지막 쓰기 실패는 FAILED로 남고 다시 승인할 수 있다(S-3)` | `cancel`(취소 주소 닫힘), 그 사건의 `fraud_case_event` 넣기를 PG 트리거로 막고 E 승인 → 트리거 제거 → 새 토큰으로 E 승인 | 첫 승인 5xx problem+json(SQL·스택 없음), `FAILED`, 상세 `canApprove` 참, 판·기록·감사 그대로, 트리거 발동 ≥ 1. 두 번째는 409가 아니고 200·`FAILED`, 기록에 두 번째 시도의 `ACTION_FAILED`·`ACTION_APPROVED` 하나씩만 |
| `LCH-310-S ⑪ identity가 답하지 않으면 닫는다` | JWKS를 받아 둔 뒤 identity를 멈추고 E 승인 → 다시 띄워 새 토큰으로 승인 | 첫 승인 403 `fraud-approver-ineligible`, 상태 그대로, 실행 0. 다시 띄운 뒤 200 |
| `LCH-310-S ⑫ 표 취소 실행 경로가 끊기면 FAILED이고 다시 부를 수 있다` | `cancel`, 취소 주소 닫힘, E 승인 → 새 토큰으로 다시 승인 | 두 번 모두 200·`FAILED`, `ACTION_FAILED` 두 개, 두 번째가 409가 아니다(FAILED → 다시 실행). 라벨·알림 0 |

### 4.3 무대 화면 시험(`tools/web-checks/console-commands/fraud-approval-actual.spec.mjs`, Chromium, 시간대 UTC)

- 전제: `status.fraud`의 `enabled`·`ready`·`purchaseGrpc`·`queueGrpc`가 참(아니면 까닭 'PEAKET_CONSOLE_STAGE_FRAUD=1 무대가 아니다'). 시험마다 `POST /stage/fraud/seed`에 시험 ID 태그로 새 업무를 받는다. 모든 시험은 콘솔 오류 0(일부러 낸 409·403은 그 경로만 허용)이고, 끝에 `localStorage`·`sessionStorage`에 이유 글·재인증 토큰이 없다. KST 기대 글은 시험이 DB 값에서 `Asia/Seoul`로 직접 만든다(d5 꼴 `MM/DD(요일) HH:mm KST`).

| 이름 | 하는 것 | 기대 |
| --- | --- | --- |
| `LCH-310-S ⑬ C-T66 첫 열람과 KST` | commander 로그인 → 목록에서 `restrict` → 상세 → 새로 고침 | 요약 칸이 시드 값이고 기본값(한도 4·높음)이 아니다. '요약을 처음 연 시각'·요청 시각·승인 기한이 DB `first_viewed_at`·시드 시각의 KST 글과 같다(UTC 날짜와 다른 날). 새로 고침 뒤 같은 시각, DB 행 하나. 작업대 링크 없음(지정 없음) |
| `LCH-310-S ⑭ C-T73 ② 다른 commander의 열람` | commander2가 다른 브라우저 맥락에서 먼저 열고, 1분 뒤 commander가 연다 | 두 화면의 첫 열람 시각이 각자의 DB 행과 같고 서로 다르다 |
| `LCH-310-S ⑮ C-T64 요청자 본인` | commander가 `own` 업무를 연다 | 승인 단추 비활성, 이유 '요청한 분은 승인할 수 없습니다'(`d5:3509`), DB 열람 행 0 |
| `LCH-310-S ⑯ 409 다시 불러오기` | 화면이 첫 열람 시각을 보인 뒤 시험이 그 사람의 `approval_summary_view` 행을 지우고(장애 주입) 이유를 적어 승인 → 재인증 | 승인 POST 409 → '요약 다시 불러오기'가 있는 경고 → 누르면 새 첫 열람 시각(지운 시각보다 뒤)이 보이고 이유 글은 남아 있다 → 다시 승인 → 재인증 한 번 더 → 200 |
| `LCH-310-S ⑰ C-T66 재인증 대화상자로 범위 줄여 승인 → 완료` | `restrict`에서 계정 1을 끄고 이유를 적어 승인 → 비밀번호·TOTP → 패스키(가상 인증기) | 단추가 켜져 있고 계정 1을 끈 뒤에도 승인할 수 있다(글은 열린 질문 4). 모두 끄면 비활성 이유 '모두 빼려면 반려해 주세요'(`d5:3508`, S-5). 승인 뒤 조건 대기로 화면이 완료이고 결과 안내 글이 표 취소 글이 아니다(S-5). 서버 `DONE`, `ACTION_APPROVED`의 이유·뺀 계정·첫 열람 시각이 화면과 같고, 남은 계정의 hold·queue·purchase 사본이 하나 |
| `LCH-310-S ⑱ 표 취소 실행 실패 표시와 다시 실행` | `cancel` 업무 승인(재인증) → 다시 승인 | 화면 상태가 실행 실패(`d5:3477`, `approvalStatusLabel('FAILED')`='실행 실패')이고 승인 단추가 다시 켜진다(서버 `canApprove`·모델, S-3). 서버 `FAILED`, `ACTION_FAILED` 두 개 |

### 4.4 틀린 구현 표본(시험 리뷰가 읽어 본다)

| # | 결함 | 잡는 시험 |
| --- | --- | --- |
| M1 | 첫 열람을 다시 열 때마다 덮어쓴다(`on conflict do update`) | §4.2 ③, §4.3 ⑬ |
| M2 | 열람 기록을 승인 업무 단위로 둔다(사람 구분 없음) | §4.2 C-T73 ②, §4.3 ⑭ |
| M3 | 요청자 GET도 열람으로 적는다 | §4.2 C-T64, §4.3 ⑮ |
| M4 | 재인증 확인에서 계정 대조나 act를 뺀다 | §4.2 ⑦ |
| M5 | 409·422·403을 낸 뒤 상태가 EXECUTING에 남는다(선점을 검사 앞으로 옮김) | §4.2 C-T73 ①·③·⑦·⑪ |
| M6 | 표 취소 마지막 쓰기 실패가 EXECUTING에 머문다(지금 코드) | §4.2 ⑩ |
| M7 | 기한 비교를 `>`로 바꾼다(기한 그 시각에 실행) | §4.2 C-T68 ④ |
| M8 | 요약이 묶음 대신 기본값을 싣는다 | §4.2 ⑨, §4.3 ⑬ |
| M9 | 화면이 브라우저 지역 시각으로 그린다 | §4.3 ⑬ |
| M10 | 시드가 운영 값·원격 DB에서도 쓴다 | §4.1 ⓐⓑ |
| M11 | 무대가 상태 칸만 참으로 두고 ops에 queue·purchase 주소를 주지 않는다 | §4.3 ⑰ |
| M12 | 시드가 identity `account`·본인확인 행을 넣지 않아 `NO_VERIFICATION`이나 외래키 오류로 끝난다 | §4.2 ⑨, §4.3 ⑰ |
| M13 | FAILED 상세의 `canApprove`가 거짓이라 다시 실행하지 못한다 | §4.2 ⑩, §4.3 ⑱ |

## 5. 손댈 파일

| 파일 | 역할 | 내용 |
| --- | --- | --- |
| `docs/review/plans/F-04-15-stage.md` | plan | 이 계획(이 커밋은 이 파일 하나만) |
| `tools/local/fraud-approval-seed.test.mjs`(새) | test | §4.1 |
| `services/ops-svc/test-int/fraud-approval-roundtrip.int.test.ts`(새) | test | §4.2 |
| `tools/web-checks/console-commands/fraud-approval-actual.spec.mjs`(새) | test | §4.3 |
| `apps/console-host/src/pages/cs-approvals/model/fraud-summary.test.mjs` | test | S-5 글·S-3 FAILED 모델 단언 |
| `tools/local/fraud-approval-seed.mjs`(새) | impl | §3.1~§3.2 |
| `tools/web-checks/console-commands/stage-fraud.mjs`(새)·`stage.mjs` | impl | §3.3 |
| `tools/web-checks/playwright.console-fraud.config.mjs`(새)·`tools/web-checks/package.json` | impl | §3.4 |
| `services/ops-svc/src/modules/approvals/inbound/approvals.controller.ts` | impl(RV-02) | `DecisionBody.reason`의 `min(1)`을 빼 도메인 `approvalDecisionCheck`로 넘겨 빈 칸·공백 422, 1,001자 400 `invalid-body` |
| `services/ops-svc/src/modules/investigations/application/fraud-actions.ts` | impl(S-3) | 마지막 쓰기 실패를 FAILED로, 상세 `canApprove`가 FAILED를 승인 가능으로 |
| `apps/console-host/src/pages/cs-approvals/model/fraud-summary.ts`·`ui/FraudApprovalPage.tsx` | impl(S-3·S-5) | FAILED 허용, 조치별 결과 안내 글, 모두 뺌 이유 |
| `tools/web-checks/console-commands/README.md`·`tools/local/README.md` | impl | 덧붙임·시드 쓰는 법과 막는 장치 |
| `docs/design/d5-screen-blueprint.md` §7.7 | **별도 doc 커밋(이 커밋 아님)** | S-5 [가정] 두 글 행(초안 `6592cef89`를 체리픽하거나 다시 쓴다) |
| `docs/review/browser-check/F-04-15-stage.md`(새, 예정) | 감독(게이트 뒤) | §7 5 |
| **고치지 않음** | — | ops `main.ts`, `ConnectedPage.tsx`, `router.tsx`, `docs/api/**`·생성물, 마이그레이션, `stage-apply.mjs`·`stage-demo.mjs`·`stage-extract.mjs`, 기존 spec |

- 시험 쪽 커밋은 시험 파일과 문서만 바꾼다. Playwright 설정·scripts는 구현 몫이다(§3.4). 의존 선언 밖 상대 경로 가져오기가 는다: ops 통합 시험 → `tools/local/fraud-approval-seed.mjs`·identity `src/app.module`·`services/identity-svc/test/soft-authenticator.ts`. `CLAUDE.md` '큰 그림' 끝 목록에 더할지 감독이 정한다.
- d5 고침은 계획만 바꾸는 규칙 때문에 이 커밋에 넣지 않는다. 묶음 시작 전에 별도 doc 커밋으로 옮기고, 그전에는 이 계획의 [가정] 글을 쓴다.

## 6. 차례

1. 감독: S-1~S-8을 다시 확인하고 d5 §7.7 행을 별도 doc 커밋으로 옮긴다(S-5). S-3·S-5는 시험 단언을 바꾸므로 시험 전에.
2. 시험 담당: §4.1~§4.3(+S-5·S-3 모델 시험). 기준 트리에서 실패를 본다: 시드 단위 시험은 모듈이 없어 실패, 통합 시험은 커밋하지 않는 임시 시드(작업 폴더 밖)를 붙여 ⑩(S-3)·M12가 실제 값으로 실패하고 나머지는 통과함을 본다(F-03-4 선례), 화면 시험은 커밋하지 않는 임시 설정으로 한 번 돌려 `status.fraud` 없음으로 실패함을 본다(못 하면 '미실행(설정은 구현 몫)').
3. 시험 리뷰(새 세션) → 지적은 `Fix-By: test` → 시험 고정.
4. 구현 담당: 시드 → 덧붙임·설정 → S-3·S-5 제품 고침 → §7 게이트 → '시험 결과'.
5. 구현 리뷰(새 세션, `Review-Of: impl`) → 지적 반영 → 다시 보기. A 등급이라 생략하지 않는다.
6. 감독: 브라우저 확인(§7 5), 기록 커밋(행 비고·단계 줄 꼬리, S-6 판단, S-8 장부, d5 글).

## 7. 게이트(저장소 뿌리 기준)

1. 빌드: `pnpm exec turbo run build --filter=@peaket/ops-svc^...`(통합 시험), 무대용 `--filter=@peaket/ops-svc --filter=@peaket/identity-svc --filter=@peaket/bundle`, 운영 콘솔 빌드(§3.4).
2. 단위: `node --test tools/local/fraud-approval-seed.test.mjs`, `pnpm --filter @peaket/ops-svc test`, `pnpm --filter @peaket/console-host exec node --test src/pages/cs-approvals/model/fraud-summary.test.mjs src/pages/cs-approvals/ui/wiring.test.mjs`, `pnpm exec turbo run typecheck --filter=@peaket/ops-svc --filter=@peaket/console-host`, `pnpm lint`.
3. 통합(Docker 잠금 `lane-obs-F-04-15-stage`, 끝나면 `docker rm -f -v`): `pnpm --filter @peaket/ops-svc test:integration test-int/fraud-approval-roundtrip.int.test.ts`, 그리고 `fraud-action.int.test.ts`·`fraud-action-review.int.test.ts`(S-3 회귀).
4. 무대: `tools/web-checks`에서 `pnpm run console-fraud`(Chromium 6/6), 회귀 `pnpm run console-commands`. 화면을 바꿨으면 `web / budgets`의 관제 첫 JS 예산을 로컬에서 잰다.
5. 브라우저 확인(감독, `peaket-browser-check`): 같은 무대에서 `/stage/login?account=commander&next=/cs/approvals/<업무 ID>`로 들어가 첫 열람·KST·재인증·완료를 눌러 보고 `docs/review/browser-check/F-04-15-stage.md`(새, 예정)에 남긴다. 실패·미확인은 통과로 적지 않는다.
6. 문서·장부: `python -X utf8 tools/doc-check/check_all.py`(오류 0), `node tools/ci/ledger.mjs --batch F-04-15`(12항목 그대로), `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`.

## 8. 열린 질문

1. **묶음을 읽지 못할 때의 요약**: `#approvalView`는 묶음·고정 판을 못 읽으면 한도 4·HIGH·빈 공유 속성으로 채운다(`fraud-actions.ts:1658~1661`). 승인자가 지어낸 '높음'을 보고 승인할 수 있다. 정본은 200에 늘 `fraudCaseSummary`가 있다고 하므로 null로 줄 수도 없다. 추천: 503 `dependency-unavailable`로 상세를 주지 않고 열람도 적지 않는다 [가정]. 다음 정리 몫.
2. **요약 열람의 접속기록**: 정본은 승인자의 요약 열람이 `admin_data_access`·`invAccess APPROVAL_SUMMARY`로 남는다(`control-tower.md:444`)고 한다. 지금은 로그 줄(`LoggingInvestigationAccess`)이다. 이 묶음은 그 구절을 단언하지 않는다.
3. **이용 제한 갈래의 마지막 쓰기 실패**: 걸기·풀기는 두 곳 반영을 기다리며 EXECUTING에 머물고 작업 워커가 마무리하거나 처리 기한 뒤 실행 실패로 바꾼다(ADR-0422 결정 1, `fraud-actions.ts:836~852`). 그 마무리 쓰기(`#markWaiting`)가 실패하면 승인자의 이유가 사건 기록에 남지 않은 채 FAILED가 되는지 확인하지 않았다. 이번 묶음은 표 취소 갈래만 S-3으로 고정하고 이 갈래는 다음 정리 몫으로 둔다.
4. **조치별 승인 단추 글**: `fraudApproveButtonText`는 조치와 상관없이 '표 N장 취소와 환급을 승인합니다'를 쓴다(`model/fraud-summary.ts:242~247`). d5는 표 취소의 단추 글만 정했다(`d5:3498`). S-5는 결과 안내 글만 다루고 단추 글은 고치지 않는다. ⑰은 단추의 켜짐/꺼짐만 본다.

## 실패 확인

- **환경**: 2026-12-09, 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-obs-f0415-stage`(가지 `feature/lane-obs-F-04-15-stage`, 기준 `3b7658b9c`). Docker 29.8.1 사용 가능. Docker 잠금 `lane-obs-F-04-15-stage`를 잡고 돌린 뒤 놓았다. 컨테이너는 남기지 않았다.
- **시드 단위**: `node --test tools/local/fraud-approval-seed.test.mjs` → 7개 중 7개 실패(`tools/local/fraud-approval-seed.mjs` 없음, TS2307/모듈 없음). 커밋하지 않는 임시 시드를 두고 같은 명령을 돌리면 7/7 통과해 시험이 만족 가능함을 확인했다(임시 시드는 커밋 전에 지웠다).
- **모델**: `pnpm --filter @peaket/console-host exec node --test src/pages/cs-approvals/model/fraud-summary.test.mjs` → 10개 중 8개 통과, 2개 실패. `LCH-310-S S-3`은 `approveBlockReason(FAILED)`가 `'지금 승인할 수 있는 요청이 아닙니다'`를 돌려줌(FAILED 허용 전), `LCH-310-S S-5`는 모두 뺌 이유가 `'대상을 모두 빼면 승인할 수 없습니다'`(d5 `'모두 빼려면 반려해 주세요'` 전)이고 `fraudResultGuidance`가 없다.
- **통합**: `pnpm --filter @peaket/ops-svc test:integration test-int/fraud-approval-roundtrip.int.test.ts` → 12개 중 10개 통과, 2개 실패.
  - `C-T73 ③`: `''`·`'   '`·1,001자가 `400 invalid-body`다. 계획 기대는 `422 approval-reason-required`다. 받는 층 `DecisionBody`(reason min 1·max 1,000)를 도메인 검사로 넘기도록 고쳐야 한다. 계획 §5 '손댈 파일'에 `services/ops-svc/src/modules/approvals/inbound/approvals.controller.ts`가 없어 구현 담당이 함께 판단해야 한다.
  - `LCH-310-S ⑩`: 마지막 쓰기가 막히면 `approval_request.status`가 `EXECUTING`에 남는다(S-3 전). 기대는 `FAILED`·`canApprove=true`·기록 그대로다.
  - M12: identity `account`·`identity_verification` 행을 넣지 않는 임시 시드로 ⑨만 돌리면 승인이 `200 FAILED`(NO_VERIFICATION)로 끝나 DONE이 아니다. 시험이 M12를 잡는다(임시 시드는 지웠다).
  - 기준 트리의 `services/ops-svc/migrations/0063_ops_alert_record.sql`(F-01-11-s5)이 PostgreSQL 18에서 `TG_OP`/INSERT의 `OLD`를 `WHEN`에 써 마이그레이션이 실패한다. 기존 `fraud-action.int.test.ts`도 같은 이유로 실패한다. 이 묶음의 시험을 보려고 그 파일만 임시로 INSERT 트리거·UPDATE 트리거 둘로 나눠 돌렸고, 커밋 전에 `git checkout`으로 되돌렸다(커밋에 넣지 않았다). F-01-11-s5 몫의 고침이 필요하다.
- **화면**: 무대를 실제로 띄웠다(콘솔·bundle·identity·ops 빌드, 임시 설정 `playwright.console-fraud.tmp.config.mjs`, Docker 잠금). 6개 중 0개 통과, `beforeAll`에서 `status.fraud`가 `undefined`라 5개는 실행하지 않았다(계획 기대 실패). 무대 컨테이너는 지웠고 임시 설정도 커밋 전에 지웠다. 재인증 대화상자·가상 인증기 경로는 구현이 `PEAKET_CONSOLE_STAGE_FRAUD=1`·`status.fraud`를 붙인 뒤 다시 돌린다.
- **정적 검사**: `node --check`(시드 시험·화면 시험) 통과. `pnpm --filter @peaket/ops-svc typecheck`는 시드 모듈이 아직 없어 `TS2307` 하나만 남는다(구현이 시드를 넣으면 사라진다). 전체 `pnpm lint`는 아직 돌리지 않았다(구현 뒤 게이트에서).
- **미실행**: 같은 Docker를 쓰는 통합 회귀(`fraud-action.int.test.ts`·`fraud-action-review.int.test.ts`)와 `console-commands` 화면 회귀는 기존 0063 고침 전이라 돌리지 못했다(계획 §7 3·4는 구현 담당 몫).


## 리뷰

### 시험 리뷰

- **받은 것**: 이 계획 파일 전체, 시험 커밋 `462928bae`의 `git diff daada704b..462928bae`(새 시험 넷과 이 계획의 `## 실패 확인`·담당 표), 시험 파일 전체(`tools/local/fraud-approval-seed.test.mjs`, `services/ops-svc/test-int/fraud-approval-roundtrip.int.test.ts`, `apps/console-host/src/pages/cs-approvals/model/fraud-summary.test.mjs`, `tools/web-checks/console-commands/fraud-approval-actual.spec.mjs`), 정본 `docs/features/control-tower.md:435~445`·`:558~567`(C-T64·65·66·68·73), `docs/design/d5-screen-blueprint.md:3482~3512`(§7.7), `docs/api/openapi.yaml:916`·`:932`·`:6582`·`:6584`(ApprovalRequest·ApprovalDecisionBody·승인 경로), `docs/api/guidelines.md:294`(400/422의 뜻), `docs/data.md:2869~2873`, `docs/security/asvs/forensic-replay.md:83`, ADR-0173 결정 2, 시험 지침 `.claude/skills/peaket-test-antipatterns/SKILL.md`(TA-C01~C10·TA-V01~V15·TA-P01~P16). 시험 담당의 설명은 받지 않고 바뀐 파일과 실행으로 확인했다.
- **돌린 명령과 결과**(작업 폴더 `D:/ticketpass/.claude/worktrees/lane-obs-f0415-stage`, 2026-12-09 09:55~10:15, Windows·Node v24.18.0):
  - `node --test --test-reporter=tap tools/local/fraud-approval-seed.test.mjs` → **7개 중 0 통과·7 실패·0 건너뜀**. 모두 `tools/local/fraud-approval-seed.mjs`가 없어서 난 실패다(모듈 없음). 계획 `## 실패 확인`과 같다.
  - `corepack pnpm --filter @peaket/console-host exec node --test --test-reporter=tap src/pages/cs-approvals/model/fraud-summary.test.mjs` → **10개 중 8 통과·2 실패·0 건너뜀**. 실패는 `LCH-310-S S-3`(FAILED를 아직 막음)과 `LCH-310-S S-5`(모두 뺌 글·`fraudResultGuidance` 없음)다. 계획과 같다.
  - `node --check tools/local/fraud-approval-seed.test.mjs`·`node --check tools/web-checks/console-commands/fraud-approval-actual.spec.mjs` → 0.
  - `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` → A 시험 먼저의 기대 실패 셋만 나왔다(리뷰 커밋 없음·구현 커밋 없음·`Review-Of: impl` 없음). 다른 실패는 없었다.
  - 통합 시험(`fraud-approval-roundtrip.int.test.ts`)과 화면 시험은 이 자리에서 다시 돌리지 못했다: 기준 트리의 `services/ops-svc/migrations/0063_ops_alert_record.sql`(F-01-11-s5)이 PostgreSQL 18에서 `OLD`를 INSERT 트리거의 `WHEN`에 써 실패하고, 화면 무대는 `status.fraud`가 아직 없다. 시험 담당이 0063만 임시로 나눠 본 10/12와 화면 `beforeAll` 실패 기록을 읽고 정적으로 봤다.
- **지적 표**:

| 번호 | 심각도 | 파일:줄 | 내용 | 고칠 쪽 |
| --- | --- | --- | --- | --- |
| RV-01 | 중간 | `services/ops-svc/test-int/fraud-approval-roundtrip.int.test.ts:586-604`, `docs/review/plans/F-04-15-stage.md:131` | C-T73 ③의 1,001자 기대가 `422 approval-reason-required`인데 정본은 그 값을 400으로 본다. `docs/api/guidelines.md:294`는 "400은 형식이 틀린 경우다(JSON 깨짐, 타입·범위 밖, 모르는 fields)"라 하고, `docs/api/openapi.yaml:932` `ApprovalDecisionBody.reason`은 `maxLength: 1000`이고, 같은 파일 `:6584`의 422 응답 설명은 "reason 없음"만이다. 같은 1~1,000자 사유의 `docs/api/openapi.yaml:6688`(판매 승인 반려)도 "이유 없음·1,000자 초과"를 400 `invalid-body`로 둔다. 빈 칸(`''`)·공백(`'   '`)만 422다(`docs/features/control-tower.md:567` C-T73 ③, `docs/design/d5-screen-blueprint.md:3507`). | test: 1,001자를 `[400, 'invalid-body']`·상태 그대로로 나누고, 계획 §4.2 C-T73 ③ 행의 "앞 셋은 422"를 "빈·공백은 422, 1,001자는 400"으로 고친다. `## 실패 확인`의 "`'   '`도 400"은 코드 경로상 422이므로 다시 돌려 값마다 적는다. 계획 §4.2의 "1자는 다른 업무에서 200"도 시험처럼 FRAUD_ACTION의 1자 경계로 적는다 |
| RV-02 | 중간 | `services/ops-svc/src/modules/approvals/inbound/approvals.controller.ts:14-20`·`:90-93`, `docs/review/plans/F-04-15-stage.md:172-188`(§5) | RV-01의 빈 칸 422는 정본인데, 받는 층 `DecisionBody.reason`의 `z.string().min(1).max(1000)`이 `''`를 도메인 `approvalDecisionCheck` 앞에서 400 `invalid-body`로 막는다(`:90-93`). `'   '`는 길이 3이라 받는 층을 지나 도메인 trim에서 422가 난다. 계획 §5 '손댈 파일'에 이 컨트롤러가 없어 구현 담당이 고정 시험을 만족하려면 계획 밖 파일을 고쳐야 한다. | plan(감독): §5에 `services/ops-svc/src/modules/approvals/inbound/approvals.controller.ts`를 더한다. 구현은 `min(1)`을 도메인으로 넘기고 `max(1000)`은 남긴다(RV-01의 1,001자 400) |
| RV-03 | 중간 | `services/ops-svc/test-int/fraud-approval-roundtrip.int.test.ts:287-313`, `docs/review/plans/F-04-15-stage.md:27`(S-2) | S-2는 (가) "빌드한 `identity-svc/dist/main.js`를 자식 프로세스로 띄우고 `seed-demo.mjs --apply`로 계정을 넣는다"로 정했는데, 시험은 (나) 같은 프로세스에 `IdentityAppModule.register`를 조립한다. 실제 모듈·DB·HTTP·gRPC를 쓰므로 겉은 진짜지만, 실제 `main.ts` 부트스트랩과 `seed-demo.mjs`를 지나지 않고 CI 빌드 줄(`ci-node.yml:177`)도 쓰지 않는다. `## 실패 확인`에도 이 결정 차이가 없다. | test/감독: (가)로 맞추거나, 감독이 S-2를 (나)로 다시 정하고 계획 §2·§5·`ci-node.yml`·`CLAUDE.md` 줄을 맞춘다 |
| RV-04 | 낮음 | `tools/web-checks/console-commands/fraud-approval-actual.spec.mjs:58-69` | `consoleIssues(page)`가 모든 시험에서 409·403 상태의 콘솔 오류를 허용한다. 계획 §4.3은 "일부러 낸 409·403은 그 경로만 허용"이라고 했는데, 409를 일부러 내는 곳은 ⑯ 하나이고 403을 내는 곳은 없다. 다른 요청의 403/409가 숨을 수 있다. | test: ⑯만 approvals POST의 409를 허용하도록 시험별 허용 조건을 넘긴다 |
| RV-05 | 낮음 | `services/ops-svc/test-int/fraud-approval-roundtrip.int.test.ts:661-668` | C-T68 ④의 취소 마감 뒤 칸이 `approval_request.status`가 `PENDING_APPROVAL`이고 `fraud_case_event`가 2개라고 단언한다. 계획의 C-T68 ④ 기대는 "409 `cancel-deadline-passed`·실행 0"뿐이고, 정본 C-T68 ③은 취소 마감에 표 취소 요청이 만료(행위자 SYSTEM)된다고 한다(`docs/features/control-tower.md:562`). 만료 작업을 돌리지 않은 지금 구현의 중간 상태를 고정하면, 승인 경로가 같은 순간에 만료를 반영하거나 작업이 도는 구현이 정본대로 고쳐져도 이 시험이 빨개진다. | test: 상태 단언을 "DONE 아님·실행 0"으로 줄이거나, 만료 작업을 돌려 `EXPIRED`를 보는 시험을 따로 둔다 |

**확인했으나 문제 없음**

- **시험 25개+2개가 다 있다**: 시드 7(`ⓐ`~`ⓖ`), 통합 12(C-T73 ①·②·③, LCH-310-S ③·⑦·⑨~⑫, C-T64·C-T65·C-T68 ④), 화면 6(⑬~⑱), 모델 +2(S-3·S-5). 이름의 ID·세부 번호가 계획 §4.1~§4.3과 같고, 빠지거나 이름이 바뀐 시험이 없다. 모델 `LCH-310-S S-3`·`S-5`는 계획이 S-3·S-5 결정을 가리키는 이름이다.
- **0개 통과·영구 건너뛰기가 없다**: 두 파일 모두 `skip`·`only`·`todo`·`retry`·고정 대기(`waitForTimeout`)·`networkidle`·`page.route`·`force: true`·`page.$`·`as unknown as`가 없다. 화면 ⑭의 `expect.poll(Date.now(), ...)`는 분 경계를 기다리는 조건 대기다.
- **정본 값**: 통합 ⑨가 `purchaseCount 7`·`limitPerPerson 2`·`scoreBand MEDIUM`·공유 속성 2·소명 `accepted 1/rejected 1/expired 1`·`snapshotHash` 64자·IP·연락처·그래프 칸 없음을 단언한다. 시드 시각은 15:30 UTC라 KST가 다음 날 00:30이고, 화면 ⑬이 DB 값에서 `Asia/Seoul` 글을 직접 만들어 대조한다. 409 `fraud-summary-not-viewed`·403 `fraud-approver-ineligible`·409 `approval-not-pending`·409 `cancel-deadline-passed`·422 `approval-scope-invalid`(기존 모델)·422 `approval-reason-required`(빈·공백)의 type을 정확히 본다.
- **M12·S-3·S-5**: ⑨가 승인 전에 `identity.account`(ACTIVE)·`identity_verification` 행을 넣고(임시 시드로 M12를 확인한 기록이 있다), ⑩이 표 취소 마지막 쓰기 실패를 트리거로 주입해 `FAILED`·`canApprove` 참·기록 그대로를 본다. 모델 S-3·S-5는 계획의 [가정] 글을 그대로 쓴다. d5 §7.7의 두 글 행은 아직 develop에 없으므로(S-5의 별도 doc 커밋 전) 이 [가정] 글이 고정 시험의 기준이다.
- **실제 무대**: 통합은 실제 PostgreSQL 18(ops·identity DB)·Valkey 8.1·identity HTTP/JWKS/gRPC·ops `AppModule`·queue/purchase `SetBookingRestriction` 원본 처리기를 쓴다. queue/purchase 저장소는 진짜 `MemoryBookingRestrictions` 어댑터이고, 취소 주소는 닫힌 포트, identity 장애는 gRPC 서버 닫기로 낸다. 화면은 실제 무대(`stage.mjs`)와 `PEAKET_CONSOLE_STAGE_FRAUD=1`을 전제로 하고 `page.route`를 쓰지 않는다. 시드 단위 시험의 가짜 저장소는 시드 도구의 경계이고, 같은 멱등·행 생성은 ⑨가 실제 Drizzle 저장소로 다시 본다.
- **감사·양도 잠금**: 새 ⑨는 사건 기록(`ACTION_APPROVED`)의 이유·뺀 계정·첫 열람을 본다. 승인 감사 기록은 기존 `fraud-action-review.int.test.ts:225`(계획 §7 3 회귀)가 `audit_chain`의 `approvalId` payload로 보고, 양도 잠금 풀림은 기존 `fraud-action-http.test.ts:1132`·`:1147`(계획 §7 2)이 본다. 이 묶음이 그 둘을 다시 쓰지 않은 것은 계획의 §4.2 ⑨ 기대 범위와 같다.
- **기준선**: 내가 돌린 시드 7/0/7과 모델 10/8/2가 계획 `## 실패 확인`과 같다. 통합 10/12·화면 `beforeAll` 실패는 기록대로이고, 0063 마이그레이션 실패는 F-01-11-s5 몫의 외부 차단으로 숨기지 않고 적었다. 시험은 건너뛰기 표시 없이 그대로 두었다(통합은 "미실행(0063 고침 전)"으로 적는 것이 맞다).
- **C-T73 ③의 빈·공백 422**: `docs/features/control-tower.md:567`("③은 422 `approval-reason-required`"), `docs/design/d5-screen-blueprint.md:3507`("빈 칸. 서버는 422 `approval-reason-required`"), `docs/planning/04-ia-flows-screens.md:555`("판단 이유 칸(1~1000자, 필수)")가 정본이다. `''`·`'   '`를 422로 보는 시험의 절반은 맞고, 1,001자만 RV-01로 고친다.
- **계획 크기**: 이 계획은 이 리뷰 전 41.7KB, 지금 52.5KB로 `docs/architecture.md`의 30KB [가정] 목표를 넘는다(ADR-0331 결정 2·8). 이 리뷰가 더한 분량은 시험 리뷰 몫이고, 계획 커밋을 줄이는 일은 감독 기록 때 본다.

- 판정: 지적 반영 뒤 고정(RV-01~RV-05)

#### 리뷰 반영(test, 2026-12-09)

- **RV-01(시험 고침)**: `C-T73 ③`을 값마다 나눴다. `''`·`'   '`는 422 `approval-reason-required`·상태 그대로(빈 칸 규칙은 약화하지 않았다), 한글 1,001자는 400 `invalid-body`·상태 그대로다(받는 층 `ApprovalDecisionBody.reason` `maxLength: 1000`). 1,000자·1자 200 경계는 그대로다. 근거: `control-tower.md:567`, `d5:3507`, `api/guidelines.md:294`, `openapi.yaml:932`·`:6584`. 400의 `type`은 컨트롤러 `ProblemError`가 만드는 `https://peaket.example/problems/invalid-body`라 주소의 마지막 이름을 본다.
- **RV-04(시험 고침)**: `consoleIssues(page, expected = [])`가 `Failed to load resource` 가운데 시험이 넘긴 경로·상태만 뺀다. ⑯만 `APPROVAL_POST_409`(승인 POST 409)를 넘기고, 다른 시험은 4xx 콘솔 오류 하나라도 실패다. 일부러 403을 내는 시험은 없어 허용하지 않는다. 기존 `extract-actual.spec.mjs`·`compliance-actions.spec.mjs`의 `expectNoConsoleErrors` 꼴을 따랐다.
- **RV-05(시험 고침)**: `C-T68 ④`의 취소 마감 뒤 칸에서 `PENDING_APPROVAL`·사건 기록 2개 단언을 뺐다. 409 `cancel-deadline-passed` 뒤 "DONE 아님 + `ACTION_APPROVED` 0 + `ACTION_FAILED` 0"만 본다. 만료 작업(행위자 SYSTEM, `control-tower.md:562` C-T68 ③)을 돌리는 시험은 계획 §4.2에 없어 더하지 않았다.
- **RV-02·RV-03**: 계획 고침 `4a8d7f2e4`가 처리했다(§5에 `approvals.controller.ts`와 `min(1)`/`max(1_000)` 분리, S-2를 같은 프로세스 `IdentityAppModule.register` 조립으로 확정). 시험의 (나) 조립과 `ci-node.yml` 미사용은 그대로다.
- **기준선(2026-12-09 10:14~10:18, 이 자리)**: 시드 `node --test --test-reporter=tap tools/local/fraud-approval-seed.test.mjs` → 7개 중 0 통과·7 실패(모듈 없음). 모델 `pnpm --filter @peaket/console-host exec node --test ... fraud-summary.test.mjs` → 10개 중 8 통과·2 실패(S-3·S-5, 구현 전). `node --check` 둘 다 0. `pnpm --filter @peaket/ops-svc typecheck`는 시드 모듈 없음 `TS2307` 하나만 남는다(내 고침이 더한 오류 없음). 시험 25개(시드 7·통합 12·화면 6)와 모델 2개의 이름·ID·층은 그대로다.
- **미실행(건너뛰기 아님)**: 통합 시험은 시드 모듈(`tools/local/fraud-approval-seed.mjs`)이 아직 없고(구현 전), `0063_ops_alert_record.sql`(F-01-11-s5)이 PostgreSQL 18에서 실패해 돌리지 못했다. 화면 시험은 `status.fraud`가 없어(덧붙임은 구현 몫) 돌리지 못했다. 그래서 `## 실패 확인`의 값별 400/422 기록은 이번에 다시 재지 못했다. 코드 경로로는 `''`만 받는 층 `min(1)`에 막혀 400, `'   '`는 길이 3이라 도메인 trim에서 422, 1,001자는 `max(1_000)`에서 400이고, RV-02 구현이 `min(1)`을 도메인으로 넘기면 `''`도 422가 된다. 두 시험 모두 `skip`·`only`·`retry`·고정 대기 없이 두었고, 구현 뒤 계획 §7 3·4에서 다시 돈다.
- 이 커밋은 시험 파일 둘과 이 리뷰 절·담당 표만 바꾼다. 제품·배포·BUILD_ORDER·PROGRESS는 건드리지 않는다.

#### 다시 보기

리뷰 담당 `ses_da7b9566affefyXZ1DpQlppin4`(같은 세션, 2회차). 받은 것: 시험 고침 `74ac030ef`의 `git diff 9dc40190d..74ac030ef`(통합·화면 시험과 이 리뷰 절·담당 표), 계획 고침 `4a8d7f2e4`(S-2·§2·§4.2·§5·§7), 바뀐 시험 파일의 `C-T73 ③`·`C-T68 ④`·`consoleIssues`, 시험 담당의 `#### 리뷰 반영(test, ...)`. 1회차 내용은 그대로 두고 지적 다섯만 다시 봤다.

- **돌린 명령과 결과**(2026-12-09 10:20~10:35, Windows·Node v24.18.0):
  - `node --test --test-reporter=tap tools/local/fraud-approval-seed.test.mjs` → 7개 중 0 통과·7 실패·0 건너뜀(모듈 없음).
  - `corepack pnpm --filter @peaket/console-host exec node --test --test-reporter=tap src/pages/cs-approvals/model/fraud-summary.test.mjs` → 10개 중 8 통과·2 실패·0 건너뜀(`S-3`·`S-5`, 구현 전).
  - `node --check` 둘 다 0. `corepack pnpm --filter @peaket/ops-svc typecheck` → `fraud-approval-roundtrip.int.test.ts(70,86)`의 `TS2307` 하나(시드 모듈 없음).
  - `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` → 이 커밋 전에는 `[차례]`(`74ac030ef` 뒤 `Review-Of: test` 리뷰 없음)와 기대한 구현 둘, 이 커밋 뒤에는 구현 둘만.
  - 통합·화면은 돌리지 못했다: `tools/local/fraud-approval-seed.mjs` 없음(구현 전), `0063_ops_alert_record.sql`의 `AFTER INSERT OR UPDATE ... WHEN (TG_OP = 'INSERT' OR OLD...)`가 PostgreSQL 18에서 실패(F-01-11-s5 별도 고침 중), `stage-fraud.mjs`/`status.fraud` 없음(덧붙임은 구현 몫). 두 시험에 `skip`·`only`·`retry`·고정 대기가 없다(건너뛰기 아님).

| 번호 | 상태 | 확인 |
| --- | --- | --- |
| RV-01 | 닫힘 | `C-T73 ③`이 `''`·`'   '`는 422 `approval-reason-required`·`PENDING_APPROVAL`·사건 판 2·기록 2, 한글 1,001자는 `[400, String(type).split('/').pop()]` = `[400, 'invalid-body']`·`PENDING_APPROVAL`·판 2·기록 2, 1,000자·1자는 GET 뒤 200 `DONE`이다. 400 type은 전체 URI에서 마지막 이름을 보고 `about:blank`이면 실패한다(약화 없음). |
| RV-02 | 닫힘 | §5에 `services/ops-svc/src/modules/approvals/inbound/approvals.controller.ts`가 들어갔고, `min(1)`을 빼 도메인 `approvalDecisionCheck`로 넘겨 빈 칸·공백 422, 1,001자는 받는 층 `max(1_000)`에서 400 `invalid-body`를 지킨다. `#### 리뷰 반영(test)`도 `min(1)`/`max(1_000)` 분리를 적었다. |
| RV-03 | 닫힘 | S-2가 (나) `IdentityAppModule.register`+`createService` 같은 프로세스 조립으로 확정됐고, §2·§4.2·§5·§7 1이 그에 맞다. `ci-node.yml` 빌드 줄과 `dist/main.js`·`seed-demo`가 빠졌고, 시험의 `../../identity-svc/src/app.module` 가져오기와 맞는다. |
| RV-04 | 닫힘 | `consoleIssues(page, expected = [])`가 `expected`가 없으면 4xx 콘솔 오류 하나도 실패로 두고, ⑯만 `APPROVAL_POST_409`(`/v1/ops/approval-requests/<id>/approvals$`, 409)를 넘긴다. 403을 허용하는 시험은 없다. 기존 `compliance-actions.spec.mjs:74`·`:87`의 `expectNoConsoleErrors` 꼴과 같다. |
| RV-05 | 닫힘 | `PENDING_APPROVAL`·사건 기록 2개 단언이 빠지고, 409 `cancel-deadline-passed` 뒤 `not DONE`·`ACTION_APPROVED 0`·`ACTION_FAILED 0`만 본다. 만료 작업을 돌리지 않는 시험이라 정본 C-T68 ③(만료)과 어긋나지 않고, 실행 0은 사건 기록으로 본다. |

**확인했으나 문제 없음**

- **시험 25개+2개의 이름·ID·층**: 그대로다. 바뀐 곳은 `C-T73 ③`·`C-T68 ④`·`consoleIssues`뿐이고, `skip`·`only`·`todo`·`retry`·고정 대기·`page.route`·`as unknown as`가 없다.
- **RV-01의 400 type**: `String(type).split('/').pop()`이 전체 URI(`https://peaket.example/problems/invalid-body`)와 짧은 이름(`invalid-body`)을 모두 받고, `about:blank`은 받지 않는다. 1,001자의 상태 단언(판 2·기록 2·`PENDING_APPROVAL`)은 400이 아무것도 바꾸지 않았다는 뜻이다.
- **RV-02의 문구**: §5는 "`min(1)`을 빼 … 1,001자 400"이라 `max(1_000)`을 명시하지 않지만, `#### 리뷰 반영(test)`가 `min(1)`/`max(1_000)` 분리를 적었고 §5의 1,001자 400이 max를 남기는 뜻이다. 구현이 max를 빼면 RV-01의 400 시험이 빨개진다.
- **RV-03의 정합**: S-2 (나)가 계획 §2·§4.2·§5·§7 1과 시험의 `IdentityAppModule.register`에 맞고, `ci-node.yml`을 쓰지 않는 것도 계획에 적혔다. `CLAUDE.md` 상대 경로 줄은 계획 §5대로 감독이 정한다.
- **RV-04의 정합**: `m.location()?.url`·`Failed to load resource` 꼴은 기존 `compliance-actions.spec.mjs:74`·`:87`과 같다. ⑯의 409만 허용하고, 다른 시험은 4xx 하나도 실패다.
- **RV-05의 정합**: `ACTION_APPROVED 0`·`ACTION_FAILED 0`은 실행 0의 사건 기록 표현이고, `not DONE`은 승인 업무가 끝나지 않았다는 뜻이다. 만료 작업을 돌리는 시험은 계획 §4.2에 없어 더하지 않았다.
- **기준선**: 시드 7/0/7·모델 10/8/2·`node --check` 0·typecheck `TS2307` 하나가 시험 담당 기록과 같다. 통합·화면 미실행은 0063 PG18·`status.fraud` 없음·시드 모듈 없음 때문이고, 시험에 건너뛰기 표시가 없다. 0063 고침은 별도 CI 묶음 몫이다.
- **보존**: 1회차 내용과 시험 담당의 `#### 리뷰 반영(test, ...)`를 그대로 두었다.

- 판정: 시험 고정

### 구현 리뷰

- **받은 것**: 이 계획 파일 전체, `git diff 89412ca27..d6201b0c8`(12파일: 시드·무대 덧붙임·Playwright 설정·승인 컨트롤러·S-3·S-5·README·이 계획), 고정 시험 넷(바뀌지 않음), 정본 `docs/features/forensic-replay.md`·`control-tower.md` §3·§4, `docs/design/d5-screen-blueprint.md` §7.7, `docs/api/openapi.yaml`(ApprovalRequest·ApprovalDecisionBody·승인 경로 6584), `docs/security/asvs/forensic-replay.md`(8.1.2·8.2.1·8.2.2), ADR-0422·0448·0418. 구현 담당의 설명은 받지 않고 바뀐 파일과 실행으로 확인했다.

- **① 판정 기준 vs 구현**: 고정 시험 25개(시드 7·통합 12·화면 6)와 모델 2개가 모두 통과했고, 시드의 identity `account`·`identity_verification` 행(M12), 무대의 `RESTRICT` 조립, 승인 400/422 경계, FAILED `canApprove`·마지막 쓰기 실패의 별도 `FAILED`, S-5 조치별 글·'모두 빼려면 반려해 주세요'가 계획·정본과 같다. `DecisionBody`는 `max(1_000)`을 남겨 1,001자가 400이고, 빈 칸·공백은 도메인 `approvalDecisionCheck`가 422로 가른다. 고정 시험 넷은 이 커밋에서 바뀌지 않았다.

- **② A 불변식**: 이 묶음의 A 불변식은 ㉠ 한 사건에 열린 `FRAUD_ACTION` 하나, ㉡ 요청자·가명정보 취급자 제외 2인 승인, ㉢ 사람별 첫 열람 1행, ㉣ 마지막 쓰기의 사건 기록·감사 같은 트랜잭션, ㉤ 시드 멱등이다. ㉡은 C-T64·65, ㉢은 C-T73 ①·②·LCH ③, ㉣은 `fraud-action-review`와 ⑩의 트리거 되돌림, ㉤은 ⓕ·⑨ 재시드가 본다. `services/invariant-checker`의 Q/S/P 불변식은 이 시드가 표·주문·결제 행을 만들지 않아 영향이 없고, 새 항목도 필요 없다.

- **③ 동시 실행·되돌림·장애 경로**: 승인 선점은 `PENDING_APPROVAL`·`FAILED`에서 `EXECUTING`으로 한 SQL 문(`from`)이라 두 사람이 겹쳐도 하나만 통과한다(⑦). 마지막 쓰기가 예외면 트랜잭션이 통째로 되돌아가고 승인 행만 `FAILED`(`STORE_FAILED`)로 남기며 원래 오류를 5xx `about:blank`로 올린다(⑩). FAILED 재승인은 다시 `EXECUTING`을 선점해 실행하고, 취소 주소가 닫힌 경로는 `ACTION_FAILED`·`ACTION_APPROVED`를 남긴다(⑫·⑱). 409·422·403·만료 409는 상태를 바꾸지 않고, identity 무응답은 403으로 닫는다(①·C-T73 ③·C-T64·C-T65·C-T68 ④·⑪). Outbox/알림은 성공 커밋 뒤에만 부르고, 실패한 마지막 쓰기에서는 부르지 않는다.

- **④ 멱등**: 시드는 같은 태그를 두 번 넣으면 승인 업무를 건너뛴다(ⓕ, ⑨ `created 0/skipped 1`). 승인 실행은 `approvalId`와 상태 선점으로 두 번 실행되지 않고, 재인증 토큰은 `jti` 한 번·`APPROVAL`·같은 사람만 받는다(⑦). 화면은 `idempotency-key`를 매번 새로 만들지만, 같은 승인을 다시 눌러도 상태 기계가 409/재실행으로 갈라 이중 실행은 없다. 무대의 `POST /stage/fraud/seed`는 같은 태그에 `skipped`를 돌려준다.

- **⑤ 시험이 덮지 않는 곳**: 요약 열람의 `admin_data_access`·`invAccess APPROVAL_SUMMARY` 기록은 이 묶음이 바꾸지 않았고(계획 열린 질문 2), 시드·무대 로그에는 DB 주소·비밀·실제 PII가 없다(화면 시험 `assertNoSecrets`). 쿼리는 상세 한 번에 `approval_request`·`ACTION_REQUESTED`·`approval_vote`·`fraud_cluster`·`fraud_snapshot`을 읽는 고정 횟수이고 N+1·Lua가 없다. JS 예산은 재지 않았다(IR-03). `console-commands` 회귀는 구현 기록(5/5)을 읽었고 이 자리에서 다시 돌리지 않았다. d5 §7.7 두 글 행은 아직 develop에 없어 S-5 [가정] 글을 쓴다(감독 별도 doc 커밋).

- **⑥ 자주 놓친 결함**: 서비스 코드의 시험용 분기·`page.route`·고정 대기·`waitForTimeout`·`skip/only`가 없다(시험은 고정, 화면 시험은 `expect.poll`만). 오류 응답은 ⑩이 SQL·스택을 싣지 않는 것을 본다. S-3의 `catch(() => undefined)`는 승인 행만 FAILED로 남기는 별도 쓰기의 실패를 숨기는 자리이고, 원래 오류는 다시 던진다(그마저 실패하면 EXECUTING이 남는 한계는 계획의 [가정]대로다). 이 자리에서 Docker 잠금 `lane-obs-F-04-15-stage`를 잡고 통합·무대를 돌린 뒤 컨테이너를 지웠다.

| 번호 | 심각도 | 파일:줄 | 내용 | 고칠 쪽 |
| --- | --- | --- | --- | --- |
| IR-01 | 보안(중간) | `tools/local/fraud-approval-seed.mjs:439-443`·`:456` | `seedGuard`는 `--identity-database-url`과 함수 인자만 루프백으로 보고, `main`이 `--identity-database-url`이 없을 때 쓰는 `PEAKET_IDENTITY_DATABASE_URL` 환경 값은 검사 전에 빠져 있다. 이 값이 원격 identity DB면 `--apply`가 `account`·`identity_verification` 행을 원격에 쓴다(계획 §3.1 막는 장치 ②·M10). | impl: `main`에서 `process.env.PEAKET_IDENTITY_DATABASE_URL`도 `seedGuard`의 `identityDatabaseUrl`로 넘긴다(또는 환경 값 길을 없앤다). 고정 시험에 CLI 환경 값 경로가 없어 `IR-01 시험 없음`으로 고친다 |
| IR-02 | 낮음 | `tools/local/fraud-approval-seed.mjs:201-213` | 시드의 `ACTION_REQUESTED.detail`에 `eventId`가 없어, `DrizzleFraudApprovalStore.get`이 `eventId`를 `''`로 읽는다. 지금 시험은 CANCEL을 FAILED로만 보고 RESTRICT는 `eventId`를 쓰지 않아 통과하지만, 실제 표 취소 경로를 붙이면 빈 회차 ID로 실패한다. 같은 줄은 제품 `FraudActions.request`에도 있다. | impl(정리): 시드와 제품 detail에 `eventId`를 넣고, 다음 정리에서 CANCEL 실제 경로를 본다 |
| IR-03 | 낮음 | `docs/review/plans/F-04-15-stage.md` '## 시험 결과' JS 예산 줄 | 계획 §7 4의 관제 첫 JS 예산을 재지 않았다. 화면 변경은 게으른 `scr-046` 청크(첫 JS 밖)이고 예산 기준선 파일은 바뀌지 않았지만, 게이트를 건너뛴 기록이 남았다. | 감독/impl: `budgets`의 `js`를 재거나, 첫 JS 밖이라는 근거로 게이트 면제를 기록한다 |
| IR-04 | 낮음 | `docs/review/plans/F-04-15-stage.md` '## 시험 결과' 환경·전체 시험 줄 | 기록은 바탕 `3b7658b9c`·전체 ops 6실패라고 적었지만, 지금 가지는 `e7a952e9d` 바탕이고 8081 시험 넷은 20/20 통과다. 전체 ops는 3파일 훅 시간 초과(환경)만 남는다. | 감독(기록): 기록 커밋에서 바탕·수를 지금 값으로 고친다 |
| IR-05 | 낮음 | `apps/console-host/src/pages/cs-approvals/ui/FraudApprovalPage.tsx:64` | 목록이 `PENDING_APPROVAL`만 읽어 FAILED 업무가 목록에서 사라진다. 상세를 직접 열면 S-3 재승인은 되지만, 운영자가 목록에서 다시 찾을 길이 없다. | impl(정리): 목록 상태에 `FAILED`를 더하거나 FAILED 안내 링크를 둔다 |
| IR-06 | 낮음 | `tools/web-checks/console-commands/stage.mjs:70`·`stage-fraud.mjs:217` | 꺼진 무대의 `FRAUD_OFF` 모양을 두 파일에 각각 적었고 `stage-fraud.mjs`의 export는 쓰이지 않는다. 한 곳이 바뀌면 `/stage/status` 모양이 어긋난다. | impl(정리): `stage-fraud.mjs`에서 내보낸 것을 `stage.mjs`가 쓰거나, export를 지우고 한 곳에 둔다 |

- **IR-01 시험 없음**: 고정 시험 ⓑ는 `seedGuard` 함수에 `identityDatabaseUrl`을 직접 넘기는 경로만 본다. CLI 환경 값 배선은 고정 시험에 없고, 코드 한 줄(가드 호출에 env 값을 넘김)이라 시험을 새로 만들지 않고 함수 단위 ⓑ와 `--check`·코드 검토로 확인한다.

**확인했으나 문제 없음**

- **고정 시험·금지 파일**: `git diff 89412ca27..d6201b0c8`에 시험 파일이 없고, 0063 마이그레이션·d5 §7.7도 바뀌지 않았다. 시험 25개와 모델 2개의 이름·ID·층은 계획과 같다.
- **S-3·S-5**: 마지막 쓰기 실패의 별도 FAILED 쓰기·5xx·`canApprove`·화면 모델이 ⑩·⑱과 모델 시험에 맞고, 결과 안내 글은 조치별로 갈리며 '모두 빼려면 반려해 주세요'가 d5 글과 같다.
- **시드·무대**: 시드의 ID·시각·요약 값·identity 행·재적용 건너뛰기가 ⓐ~ⓖ·⑨와 같고, 무대의 플래그 조합·계정·queue/purchase gRPC·`status.fraud`·`POST /stage/fraud/seed`가 계획 §3.3과 같다. Playwright 6/6이 실제 무대에서 통과했다.
- **보안·개인정보**: 시드·무대 로그에 DB 주소·비밀·실제 PII가 없고, 화면 시험은 이유 글·재인증 토큰이 `localStorage`·`sessionStorage`에 없는 것을 본다. ASVS 8.1.2·8.2.1·8.2.2의 승인자 분리·요약 열람·필드 제한은 통합 C-T64·C-T65·C-T73이 본다.
- **정적·장부**: typecheck 17, lint 0, doc-check 오류 0·경고 22, ledger 12항목 빈칸 0, release-scope 통과. `roles-check`는 이 커밋 전 `[구성] Review-Of: impl 리뷰 없음` 하나만 났고, 이 커밋 뒤 통과를 확인했다.
- **환경**: 전체 ops 시험 2104개 중 2091 통과·12 건너뜀·1 실패(3파일 훅 10초 초과). `event-report-domain`은 따로 돌리면 7/7 통과했고, `audit-bundle-http`·`cs-inbox-screen-link`는 같은 실행에서 통과해 이 묶음의 변경과 무관한 환경 실패로 본다.

- 판정: 지적 반영 뒤 통과(IR-01은 이번 기능에서 고침, IR-02~IR-06은 갈래 정리 목록)

#### 다시 보기(IR-01)

- **받은 것**: IR-01 고침 `ca53da99f`, `git diff d613bdac..ca53da99f`(시드 `tools/local/fraud-approval-seed.mjs`와 이 계획의 `## 시험 결과` 한 줄). 고정 시험·소스는 고치지 않았다.

- **코드 경계**: `main`이 `PEAKET_IDENTITY_DATABASE_URL`을 `seedGuard`의 `identityDatabaseUrl`로 넘기고(`:444-450`), `seedGuard`가 `--identity-database-url` 인자(`identityFromArg`)와 넘어온 환경 값(`identityFromInput`)을 따로 루프백으로 본다(`:127-135`). `PEAKET_DATABASE_URL` 기존 검사도 그대로다. 셋 중 하나라도 원격이면 `--check`·`--apply` 모두 저장소를 만들기 전에 exit 2다. CLI 인자와 환경 값을 따로 보므로 쓰지 않는 쪽이 원격이어도 멈추는데, 요청한 '둘 중 하나라도 원격이면 exit 2'와 같다.

- **직접 실행(2026-12-09, 이 자리)**: `PEAKET_ENV=local`에서 ① `PEAKET_IDENTITY_DATABASE_URL=…10.0.0.5… --check` → exit 2, `identity DB(PEAKET_IDENTITY_DATABASE_URL)의 호스트가 루프백이 아니다` ② 같은 값 `127.0.0.1`에서 `--check` → exit 0, `{"ok":true,"mode":"--check",…}` ③ `--identity-database-url=…10.0.0.5…`(환경은 루프백) `--check` → exit 2 ④ `PEAKET_DATABASE_URL=…10.0.0.5…` `--check` → exit 2(기존 검사 유지) ⑤ 환경 identity 원격 + ops 루프백 `--apply` → exit 2. 저장소를 만들기 전에 멈추는 것을 확인했다.

- **검사**: 시드 `node --test tools/local/fraud-approval-seed.test.mjs` → 7/7, 모델·배선 26/26, `turbo run typecheck --filter=@peaket/ops-svc --filter=@peaket/console-host` → 17/17, `pnpm lint` → 0, `python -X utf8 tools/doc-check/check_all.py` → 오류 0·경고 22. 고정 시험은 그대로다.

- **남은 것**: IR-02~IR-06은 갈래 정리 목록 그대로다(이번 고침은 IR-01만 닫는다).

- 판정: 통과(IR-02~IR-06은 갈래 정리 목록)

## 시험 결과

- **환경**: 2026-12-09, 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-obs-f0415-stage`(가지 `feature/lane-obs-F-04-15-stage`). **실행 당시 바탕**은 `3b7658b9c`(R-978 기록 커밋, 0063 고침 `947b8a2c6` 전)이고 **현재 가지 바탕**은 `40a6bdbfc`(R-982 기록 뒤, R-979 `e7a952e9d`의 0063 트리거·8081 시험 포트 고침 포함)다. 아래 수치는 원 기록 당시 바탕 `3b7658b9c`에서 나왔고, 8081·전체 ops 줄만 IR-04에서 R-979(`e7a952e9d`) 뒤 값으로 고쳤다. Windows·Node v24, Docker 29.8.1. Docker 잠금 `lane-obs-F-04-15-stage`를 잡고 돌린 뒤 놓았고, 컨테이너는 시작 때와 끝날 때 지웠다(`docker ps -a --filter name=gate-f034` 빈 목록).
- **단위·모델(계획 §7 2)**:
  - `node --test tools/local/fraud-approval-seed.test.mjs` → **7개 중 7 통과**(ⓐ~ⓖ). Docker 없이 돌았다.
  - `pnpm --filter @peaket/console-host exec node --test src/pages/cs-approvals/model/fraud-summary.test.mjs src/pages/cs-approvals/ui/wiring.test.mjs` → **26개 중 26 통과**(모델 10, 배선 16).
  - `pnpm --filter @peaket/ops-svc exec vitest run test/fraud-action-http.test.ts test/fraud-summary.test.ts test/investigation-http.test.ts test/fraud-restriction-outbox.test.ts test/fraud-action-domain.test.ts test/cs-approval-failure-cases.test.ts` → **114개 중 114 통과**.
  - `pnpm --filter @peaket/ops-svc test`(전체): R-979(`e7a952e9d`)의 0063·8081 고침 뒤 8081 시험 넷은 20/20 통과하고, 전체 ops는 3파일의 10초 훅 시간 초과(환경)만 남으며 그 파일도 가리키는 시험을 개별로 다시 돌리면 통과한다(IR-04, `docs/lanes/lane6-cleanup.md` IR-04, 구현 리뷰 `034ae64ac` 본문). 이 묶음의 포렌식·승인 시험은 위 6파일 114개와 아래 통합 12개로 따로 모두 통과했다.
- **통합(계획 §7 3, Docker 잠금)**:
  - `pnpm --filter @peaket/ops-svc test:integration test-int/fraud-approval-roundtrip.int.test.ts` → **12개 중 12 통과**(C-T73 ①·②·③, LCH-310-S ③·⑦·⑨~⑫, C-T64·C-T65·C-T68 ④). 실제 PostgreSQL 18(ops·identity DB)·Valkey 8.1·identity HTTP/JWKS/gRPC·ops `AppModule`·queue/purchase `SetBookingRestriction` 원본 처리기를 썼다.
  - 회귀: `test-int/fraud-action.int.test.ts`·`test-int/fraud-action-review.int.test.ts` → **11개 중 11 통과**.
  - **임시 0063(실행 당시 바탕 `3b7658b9c` 기준)**: 실행 당시 바탕의 `services/ops-svc/migrations/0063_ops_alert_record.sql`(F-01-11-s5)이 PostgreSQL 18에서 INSERT 트리거 `WHEN`의 `OLD`를 못 읽어 마이그레이션이 실패했다. 통합·무대를 돌리려고 이 파일만 **커밋하지 않는 임시 고침**(INSERT·UPDATE 트리거 둘로 나눔)을 두 번 적용했고, 통합·무대를 마친 뒤 `git checkout -- services/ops-svc/migrations/0063_ops_alert_record.sql`로 되돌렸다. 커밋에 넣지 않았다. 이 임시 고침 없이는 그 바탕에서 이 묶음의 통합 시험과 무대가 마이그레이션에서 멈췄고(F-01-11-s5 몫의 고침 필요), R-979(`e7a952e9d`) 뒤인 현재 바탕 `40a6bdbfc`에는 0063 고침 `947b8a2c6`이 들어 있어 임시 고침이 필요 없다.
- **무대(계획 §7 4)**:
  - `pnpm run console-fraud`(tools/web-checks, Chromium, UTC) → **6개 중 6 통과**(⑬~⑱, 8.1분). 실제 무대(`stage.mjs`+`PEAKET_CONSOLE_STAGE_FRAUD=1`)와 시드 자식 프로세스·실제 identity/ops/PostgreSQL을 썼고, `page.route` 가로채기·서비스 시험 분기는 없다. 무대 컨테이너는 끝난 뒤 지웠다.
  - 회귀: `pnpm run console-commands` → **5개 중 5 통과**(5.9분). `stage.mjs`의 덧붙임 추가가 기존 무대를 깨지 않았다.
  - JS 예산(`budgets`의 관제 첫 JS): **실행 1/1 통과**. `tools/web-checks`에서 `node seed-css/build.mjs`(앱 다섯 운영·PoC 빌드) 뒤 `pnpm exec playwright test -c playwright.budgets.config.mjs --project=js -g "관제 콘솔"` → `관제 콘솔` `/` **7.5kB**(gzip, 스크립트 1개), 예산·한도 250kB, 통과. `tools/web-checks/budgets/js-baseline.json`은 바뀌지 않았다(관제 콘솔은 기준선 없는 예산). 화면 변경은 게으른 `scr-046` 청크 안이라 첫 JS 밖이고, 운영 콘솔 빌드(`PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build`)는 통과했다(IR-03).
- **정적 검사**: `pnpm exec turbo run typecheck --filter=@peaket/ops-svc --filter=@peaket/console-host` → 17 작업 통과. `pnpm lint` → 0. `python -X utf8 tools/doc-check/check_all.py` → 오류 0·경고 22(기존 미작성 문서·API 경고). `node tools/ci/ledger.mjs --batch F-04-15` → 12항목, ID 0·빈칸 0·자동 시험 12. `node tools/ci/release-scope.mjs --check` → 통과. `node --check`(시드·덧붙임·설정) → 0.
- **구현에서 정한 것**:
  - 시드는 태그마다 다른 묶음 판(`generation`)을 쓴다. `putClusters`가 (회차, 판)마다 한 번만 넣으므로 같은 회차에 여러 태그를 넣어도 각 사건의 묶음이 빠지지 않는다(첫 구현이 판 1을 고정해 ⑨의 요약이 기본값으로 나왔고, 판을 태그에서 뽑아 고쳤다).
  - 승인 화면은 공용 클라이언트가 요구하는 `If-Match`를 `'"1"'`로 싣는다. 부정 예매 승인 경로는 그 판을 읽지 않으므로(라우터가 `fraud.approve`에 넘기지 않는다) 화면은 기본 판을 쓴다. 이 값이 없으면 클라이언트가 요청을 보내기 전에 `TypeError`로 막아 승인 POST가 아예 나가지 않는다(⑯~⑱이 처음에 이 자리에서 실패했다).
  - 무대 시험은 구역 id(`#fa-req`·`#fa-sum`·`#fa-tg`·`#fa-act`)를 섹션에 둔다. 제목은 `…-h` id로 옮겼다.
  - 시험마다 새 브라우저 맥락이 가상 인증기를 새로 붙이므로 `/stage/fraud/seed`가 무대 관리 계정의 `admin_passkey.sign_count`를 0으로 맞춘다(무대 전용, 인증 절차는 그대로).
  - RV-02: `DecisionBody.reason`의 `min(1)`을 빼 도메인 `approvalDecisionCheck`로 넘겼고 `max(1_000)`은 남겼다. S-3: 마지막 쓰기 실패를 승인 행만 바꾸는 별도 쓰기로 `FAILED`(까닭 `STORE_FAILED`)로 남기고 5xx problem으로 올리며, 상세 `canApprove`·화면 모델이 FAILED를 승인 가능으로 본다. S-5: 조치별 결과 안내 글과 '모두 빼려면 반려해 주세요'를 모델·화면에 넣었다.
- **시험 파일**: 고정 시험 넷(`tools/local/fraud-approval-seed.test.mjs`, `services/ops-svc/test-int/fraud-approval-roundtrip.int.test.ts`, `apps/console-host/src/pages/cs-approvals/model/fraud-summary.test.mjs`, `tools/web-checks/console-commands/fraud-approval-actual.spec.mjs`)을 고치지 않았다. Playwright 설정·scripts는 계획 §3.4대로 구현이 만들었다.
- **roles-check**: 첫 구현 커밋 뒤 `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` → A 묶음의 `[구성] Review-Of: impl 리뷰 커밋이 없다` 한 건만 나왔다(구현 리뷰 전 기대). 구현 리뷰 `d613bdac` 뒤 `[구성]`은 닫혔고, IR-01 고침 커밋 뒤에는 `[차례] … 마지막 코드 고침 커밋 뒤에 Review-Of: impl review 커밋이 없다(고친 뒤 다시 보기)` 한 건만 남는다(다음 구현 리뷰에서 닫힌다). 다른 실패는 없다.
- **IR-01(구현 리뷰, 보안)**: `seedGuard`가 `--identity-database-url` 인자와 함수 인자에 더해 `main`이 넘긴 `PEAKET_IDENTITY_DATABASE_URL` 환경 값도 따로 루프백인지 본다(시드가 실제 쓰는 DB 환경 값은 `PEAKET_DATABASE_URL`·`PEAKET_IDENTITY_DATABASE_URL` 둘이고 둘 다 검사한다). 원격이면 저장소를 만들기 전에 exit 2로 멈춘다. 고정 시험에 CLI 환경 값 경로가 없어 시험은 새로 만들지 않았고(IR-01 시험 없음), 시드 7/7·모델/배선 26/26·ops typecheck·lint·doc-check로 확인했다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_da8049034ffeGRS8jgjwnBqKo0 | deepseek-v4.1-flash | 2026-12-09T08:20+09:00 | 2026-12-09T08:55+09:00 |
| test | ses_da7ea3ed9ffep08ssmi2pEGb2r | deepseek-v4.1-flash | 2026-12-09T09:05+09:00 | 2026-12-09T09:50+09:00 |
| review | ses_da7b9566affefyXZ1DpQlppin4 | deepseek-v4.1-flash | 2026-12-09T09:55+09:00 | 2026-12-09T10:15+09:00 |
| test | ses_da7a4bf61ffe8LWRDMWeZ5uAKc | deepseek-v4.1-flash | 2026-12-09T10:10+09:00 | 2026-12-09T10:19+09:00 |
| impl | ses_da7960ef8ffeZ3XKqwg8lxjiaK | deepseek-v4.1-flash | 2026-12-09T10:35+09:00 | 2026-12-09T12:19+09:00 |
| review | ses_da72bb02cffeFuS6Fxrc7oYP5p | deepseek-v4.1-flash | 2026-12-09T12:20+09:00 | 2026-12-09T13:05+09:00 |

## 기록과 다음

- **기록(R-982, 2026-12-09)**: 기록 담당의 doc 커밋 하나로 PROGRESS R-982(F-04-15-stage, A, LCH-310), BUILD_ORDER F-04-15 행 비고·LCH-310 단계 줄 꼬리, d5 §7.7 '이용 제한 걸기·풀기' [가정] 행(S-5), `docs/lanes/lane6-cleanup.md`의 IR-02~06, 장부 생성물, 이 절을 담았다. 코드·시험·0063과 위 목록 밖 문서는 바꾸지 않았다.
- **장부(S-8)**: `--batch F-04-15` 12항목(자동 시험 12·ID만 0·빈칸 0)을 그대로 둔다. 이 단계의 무대 증거(C-T64·C-T65·C-T66·C-T73)는 BUILD_ORDER·이 계획·d5에 적었고, 장부 범위 칸에 ID를 더하지 않는다.
- **닫힌 것**: 합성 시드와 identity 행(M12), 무대 덧붙임, 실제 ops/identity/PostgreSQL 통합 12/12, SCR-046 화면 시험 6/6(첫 열람·KST·409 다시 불러오기·재인증 승인·FAILED 재실행), S-3·S-5, 구현 리뷰 IR-01. S-6(`?state=` 라우터)은 되살리지 않는다. `## 시험 결과`의 0063 임시 고침은 R-979(develop `e7a952e9d`)가 0063을 고쳐 더 필요 없다(IR-04의 바탕·수 낡음은 정리 목록).
- **남은 것**: IR-02(시드 `eventId`)·IR-03(관제 첫 JS 예산)·IR-04(낡은 시험 결과)·IR-05(FAILED 목록)·IR-06(`FRAUD_OFF` 중복)은 `docs/lanes/lane6-cleanup.md`. 사람 브라우저 확인/T2(`docs/review/browser-check/F-04-15-stage.md`, 예정, 아직 없음)와 T4 운영 그래프 원천은 감독·다음 단계 몫이다. 그래서 LCH-310은 `[ ]`, F-04-15는 `일부 완료`다.
- **게이트**: `python -X utf8 tools/doc-check/check_all.py` 오류 0, `node tools/ci/ledger.mjs --batch F-04-15` 12항목·빈칸 0, `node tools/ci/ledger.mjs --check` 통과, `node tools/ci/release-scope.mjs --check` 통과, `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` 통과.
