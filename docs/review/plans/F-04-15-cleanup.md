# 후속 계획: F-04-15-cleanup — 승인 시드 eventId·FAILED 목록·FRAUD_OFF 중복 정리

- **무엇**: F-04-15-stage 구현 리뷰가 갈래 정리 목록에 넘긴 IR-02~IR-06 가운데 이번 묶음에서 닫는 다섯 가지다. ① 시드·제품 `ACTION_REQUESTED.detail`에 `eventId`를 넣고 실제 저장소 왕복으로 고정한다(IR-02). ② 승인 목록이 `FAILED` 업무를 다시 보이게 하고, 운영자가 상세로 되돌아갈 길과 다시 실행 안내를 둔다(IR-05). ③ 꺼진 무대의 `FRAUD_OFF` 모양을 한 곳에만 둔다(IR-06). ④ F-04-15-stage 계획의 낡은 시험 결과(바탕·전체 ops 수)를 지금 값으로 고친다(IR-04). ⑤ 관제 첫 JS 예산 게이트를 실제로 돌려 증거를 남긴다(IR-03). 이 파일은 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-obs-f0415-cleanup`, 가지 `feature/lane-obs-F-04-15-cleanup`, `origin/develop` `40a6bdbfc`(R-982 F-04-15-stage 기록 뒤). 2026-12-09 작성. R-982와 R-979(`e7a952e9d`, 0063·8081 고침)가 이미 `develop`에 있다.
- **등급·차례**: **A**. 이 묶음은 화면·도구·문서만 고치는 정리가 아니라, 표 취소 승인 실행이 읽는 `eventId`(IR-02)와 운영 승인 목록의 동작(IR-05)을 바꾼다. IR-02의 `eventId`는 `FraudActions.approve`가 `cancellations.cancel`에 넘기는 값이라 좌석·표 취소 경로에 닿고, F-04-15의 A 불변식(승인 범위·실행 대상)을 지키는 데이터다. ADR-0381 결정 7에 따라 첫 계획 커밋에 `Batch-Grade: A`를 단다. 차례는 **계획 → 시험(기준 트리에서 실패) → 시험 리뷰(새 세션, `Review-Of: test`) → 지적 반영 → 시험 고정 → 구현 → 구현 리뷰(새 세션, `Review-Of: impl`) → 지적 반영 → 고친 곳 다시 보기 → 게이트 → 기록(R-989)**이다. 구현 담당은 고정된 시험을 고치지 못한다.
- **정본·근거**: `docs/api/openapi.yaml` `ApprovalRequest.status`·`GET /v1/ops/approval-requests`(6549~6559)·`POST .../approvals`(6584), `docs/design/d5-screen-blueprint.md` §7.7(3474~3477·3503~3513), `docs/features/control-tower.md` C-T64·C-T65·C-T73(558~567), `docs/features/forensic-replay.md` §6.7.4~6.7.5, `docs/data.md` `approval_request`·`fraud_case_event`, `docs/architecture.md` §8.6, ADR-0171·ADR-0173·ADR-0381. F-04-15-stage의 구현 리뷰 IR-02~IR-06과 `docs/lanes/lane6-cleanup.md` 137~143줄도 함께 본다.
- **한 줄 요약**: 이미 동작하는 승인 왕복에서 ① 시드·제품 기록의 빈 `eventId`를 채우고, ② 목록에서 사라진 `FAILED` 업무를 다시 찾게 하며, ③ 무대 꺼짐 모양의 중복을 없애고, ④⑤ 낡은 기록과 미실행 예산 증거를 정리한다. 새 계약·새 이벤트·새 예산 기능은 만들지 않는다.

## 1. 목표와 비목표

- **목표**
  - `DrizzleFraudApprovalStore.get`이 `ACTION_REQUESTED.detail.eventId`를 빈 글이 아니라 실제 회차 ID로 읽는다. 시드와 제품 요청 기록 둘 다에 `eventId`를 남긴다.
  - 승인 목록에 `FAILED` 업무가 보이고, 그 줄에서 상세로 갈 수 있으며, 왜 다시 실행할 수 있는지 한 줄로 읽힌다.
  - 꺼진 무대의 `/stage/status` `fraud` 칸 모양이 한 곳에서만 정의된다.
  - F-04-15-stage 계획 `## 시험 결과`의 바탕·전체 ops 수가 지금 가지와 맞고, 관제 첫 JS 예산 게이트를 돌린 증거가 남는다.
  - 모든 새 시험 이름에 `F04C ①…` ID와 세부 번호를 단다.
- **비목표**
  - 승인 목록 API의 기본 필터·정렬·`fraudCaseSummary: null`·`awaitingMyApproval` 동작을 바꾸지 않는다. 서버는 이미 `status=FAILED`를 받는다(openapi 6549~6559). 이번 결함은 화면 질의에 있다.
  - 상세 승인 규칙(첫 열람 409 `fraud-summary-not-viewed`, 이유 422 `approval-reason-required`, 범위 422 `approval-scope-invalid`, FAILED `canApprove` 참)을 바꾸지 않는다.
  - openapi·`packages/contracts`·`packages/api-client`·게이트웨이 라우트를 고치지 않는다. `eventId`는 `fraud_case_event.detail`의 내부 JSON이고, 목록 상태 enum에는 이미 `FAILED`가 있다.
  - 새 예산 기능·새 예산 기준선을 만들지 않는다. 기존 `tools/web-checks/budgets` 게이트만 돌린다.
  - `services/ops-svc/src/modules/investigations/application/fraud-actions.ts`의 취소 실행 로직·상태 기계·트랜잭션 경계를 바꾸지 않는다. IR-02는 요청 기록의 `detail` 한 칸과 그 시험이다.
  - F-07-15 결제 파일과 K5 `tools/local/e2e/*` 파일을 건드리지 않는다. 이 묶음은 열차 2/3이고 diff는 ops·console·tools·docs·tests 안에 둔다.
  - `develop` 밖 원격 가지·태그 푸시, 강제 푸시, 합치기는 하지 않는다.

## 2. 근거와 현재 코드

### 2.1 IR-02 — 시드·제품 `ACTION_REQUESTED.detail`의 `eventId` 누락

- **시드**: `tools/local/fraud-approval-seed.mjs:206~220`의 `actionEvent.detail`에는 `approvalId`·`action`·`accountIds`·`targets`·`restrictionEndsAt`·`dueAt`만 있고 `eventId`가 없다. 같은 함수가 만드는 `approval` 객체에는 `eventId: o.eventId`가 있다(`:224`, `:243`). `LIFT_RESTRICTION` 요청 기록은 이미 `eventId`를 싣는다(`services/ops-svc/src/modules/investigations/application/fraud-actions.ts:1135`).
- **제품**: `FraudActions.request`의 `ACTION_REQUESTED` 기록(`fraud-actions.ts:241~248`)에도 `eventId`가 없다. `approval_request` 행 자체에는 `event_id` 같은 칸이 없고, 읽는 쪽이 사건 기록 detail에서 회차 ID를 찾는다.
- **읽기**: `services/ops-svc/src/modules/investigations/adapters/db/drizzle-fraud-approval-store.ts:99~120`의 `get`은 `fraud_case_event`에서 `detail->>'approvalId'`가 같은 최신 `ACTION_REQUESTED`를 찾아 `detail.eventId ?? ''`를 `FraudApprovalRecord.eventId`로 넣는다(`:112`). 지금은 `''`가 들어간다.
- **결과**: `FraudActions.approve`는 `this.d.approvals.get(approvalId)`로 읽은 `r.eventId`를 표 취소 호출에 넘긴다(`fraud-actions.ts:430~434`). 메모리 저장소 시험은 승인 객체의 `eventId`를 그대로 돌려줘 통과하지만, 실제 Drizzle 저장소·재시작 뒤에는 빈 회차 ID로 취소를 부르게 된다. 지금 고정 시험은 `RESTRICT`만 보거나 CANCEL을 `FAILED`로만 봐 이 빈 값을 잡지 못한다.
- **고칠 것**: 시드의 `actionEvent.detail`에 `eventId: o.eventId`, 제품 `FraudActions.request`의 detail에 `eventId: current.eventId`를 더한다. 읽기 쪽의 `?? ''` 기본값은 남겨 옛 행과 섞여도 던지지 않게 한다(값이 있으면 실제 ID, 없으면 지금처럼 빈 글).

### 2.2 IR-05 — 목록이 `PENDING_APPROVAL`만 읽어 FAILED 업무가 사라진다

- **화면**: `apps/console-host/src/pages/cs-approvals/ui/FraudApprovalPage.tsx:64`가 `listOpsApprovalRequests({ status: ['PENDING_APPROVAL'], limit: 100 })`로 부른다. 그래서 실행 실패로 `FAILED`가 된 업무는 목록에 없고, 상세 주소를 직접 아는 사람만 다시 열 수 있다.
- **서버·계약**: `GET /v1/ops/approval-requests`의 `status`는 쉼표로 여럿을 받고 enum에 `FAILED`가 있다(`docs/api/openapi.yaml:6549~6559`). 목록 설명은 요청자·승인 자격자에게만 `FRAUD_ACTION` 줄을 주고 `fraudCaseSummary`를 null로 두며 `approval_summary_view`를 쓰지 않는다고 적는다(`:6534`). `FraudActions.listApprovals`는 받은 `status`를 그대로 저장소에 넘기고 자격·사건 존재를 다시 본다(`fraud-actions.ts:338~351`). 서버 변경은 필요 없다.
- **FAILED 재승인 정본**: openapi `ApprovalRequest.status` 설명은 "FAILED는 실행을 마친 뒤 승인자가 approve를 다시 불러 다시 실행한다"고 적고(`docs/api/openapi.yaml` `ApprovalRequest`), 승인 경로 설명도 "FAILED 상태에서 원인을 고친 뒤 ... 같은 승인을 다시 실행한다"고 적는다(`:6584`). 상세 `canApprove`는 이미 FAILED를 참으로 주고(`fraud-actions.ts:369`), 화면 모델 `approveBlockReason`도 FAILED를 허용한다(`apps/console-host/src/pages/cs-approvals/model/fraud-summary.ts:74~75`). d5 §7.7은 실패면 "원인을 고친 뒤 같은 대상·금액으로 [다시 실행]"하고 "같은 승인으로 실행하므로 새 승인은 필요 없다"고 보인다(`docs/design/d5-screen-blueprint.md:3477`). C-T73은 승인자가 상세에서 실질적으로 판단하는 흐름을 본다(`docs/features/control-tower.md:567`).
- **고를 것(이 계획의 결정)**: 목록 질의를 `['PENDING_APPROVAL', 'FAILED']`로 바꾼다. `FAILED` 줄에는 상태 라벨 `실행 실패`에 더해 "상세에서 원인을 고친 뒤 같은 승인으로 다시 실행합니다"를 보이고, 승인 ID를 상세(`/cs/approvals/{approvalId}`) 링크로 만든다. 목록은 여전히 `fraudCaseSummary`를 읽지 않고, 상세를 열 때 첫 열람이 남으며, 승인은 지금처럼 요약 열람 뒤에만 된다. 서버·계약·게이트웨이 라우트는 바꾸지 않는다.
- **선택하지 않은 것**: ① 서버 기본값을 `FAILED`까지 넓히기 — 다른 승인 종류와 필터 계약을 건드린다. ② `awaitingMyApproval=true`로 바꾸기 — `FraudActions.listApprovals`가 이 값을 무시하므로 지금은 같은 결과가 아니다(서버를 고치지 않는 이번 범위 밖). ③ FAILED 전용 목록 화면 — 화면 하나를 더 만들 이유가 없다.

### 2.3 IR-06 — 꺼진 무대의 `FRAUD_OFF` 모양 중복

- `tools/web-checks/console-commands/stage.mjs:67~70`이 `/stage/status`의 `fraud` 칸에 쓸 `FRAUD_OFF`를 지역 상수로 정의한다. 같은 모양을 `tools/web-checks/console-commands/stage-fraud.mjs:216~217`이 `export const FRAUD_OFF`로 한 번 더 정의하지만, 이 파일 안에서도 다른 파일에서도 쓰지 않는다(저장소 검색 결과 `stage.mjs`의 지역 상수와 이 export 둘뿐).
- `/stage/status`는 무대가 꺼져도 `fraud: { enabled: false, ready: false, purchaseGrpc: false, queueGrpc: false, accounts: [] }`를 늘 낸다(`stage.mjs:1011`). 두 곳이 갈라지면 꺼진 무대 모양이 어긋난다.
- **고칠 것**: `stage-fraud.mjs`의 쓰이지 않는 export를 지우고 `stage.mjs`의 한 곳만 남긴다. `stage-fraud.mjs`를 `stage.mjs`가 정적으로 가져오게 하면 플래그가 꺼져도 파일이 실리므로(현재는 `PEAKET_CONSOLE_STAGE_FRAUD=1`일 때만 동적 import, `stage.mjs:1171`) 이번에는 지우는 쪽을 고른다. 동작·`/stage/status` 모양은 바꾸지 않는다.

### 2.4 IR-04 — F-04-15-stage 계획 `## 시험 결과`의 낡은 바탕·수

- `docs/review/plans/F-04-15-stage.md:364`는 작업 폴더의 바탕을 `3b7658b9c`로 적고, `:369`는 전체 ops를 "2100개 중 2078 통과·6 실패·16 건너뜀"으로 적는다. 그 6실패 설명은 8081 `EADDRINUSE`(F-01-11-s5)와 훅 시간 초과다.
- 지금 가지는 R-979(`e7a952e9d`) 뒤이고, 구현 리뷰 커밋 `034ae64ac` 본문은 "8081 시험 20/20"을 적는다. `docs/lanes/lane6-cleanup.md:140`(IR-04)은 "8081 시험 넷은 20/20 통과, 전체 ops는 3파일 훅 시간 초과(환경)만 남는다"고 적는다. 0063 고침(R-979) 뒤에는 이 묶음이 임시 고침을 쓰지 않아도 통합·무대가 돈다.
- **고칠 것(문서만)**: `:364`의 바탕 `3b7658b9c`를 `e7a952e9d`로 바꾸고 R-979의 0063·8081 고침 뒤 값임을 한 줄로 밝힌다. `:369`의 6실패·`EADDRINUSE` 문단을 "8081 시험 넷 20/20 통과, 전체 ops는 3파일 훅 시간 초과(환경)만 남고 개별로 다시 돌리면 통과"로 바꾼다. 원래 실행 시각·명령·통합 12/12·무대 6/6 기록은 지우지 않는다. `:377`의 JS 예산 "미실행"은 IR-03 측정값으로 바꾼다(측정 전에는 미실행 사유를 그대로 둔다).

### 2.5 IR-03 — 관제 첫 JS 예산 미실행

- F-04-15-stage 계획은 `## 시험 결과`에서 JS 예산을 "미실행"으로 남겼다(`docs/review/plans/F-04-15-stage.md:377`). 화면 변경은 승인 상세의 글·단추 배선이고, `scr-046` 청크는 게으르게 싣는 조각이라 첫 JS(`/`) 밖이다. 그래도 게이트를 건너뛴 기록이 남았다.
- 기존 게이트는 `tools/web-checks/budgets/js.spec.mjs`가 앱 다섯의 운영 빌드 첫 HTML 스크립트를 gzip으로 재어 `docs/frontend.md` §5.8 첫 JS 예산과 견준다. 관제 콘솔은 `tools/web-checks/seed-css/apps.mjs:41~47`의 `console`(`/`, 행 `관제 콘솔`)이다. 예산 기준선은 `tools/web-checks/budgets/js-baseline.json`이고, 이번 화면 변경으로 기준선을 올릴 이유는 없다(게으른 청크 안).
- **고칠 것**: 새 기능을 만들지 않고 다음 명령으로 관제 콘솔 첫 JS만 잰다. `tools/web-checks` 폴더에서 `pnpm install --frozen-lockfile` → `node seed-css/build.mjs`(앱 다섯 운영 빌드) → `pnpm exec playwright test -c playwright.budgets.config.mjs --project=js -g "관제 콘솔"`. 결과(측정 kB·예산·한도·통과/실패)와 `js-baseline.json`이 바뀌지 않았음을 기록한다. 시간·환경 때문에 끝내 못 돌리면 "미실행"과 함께 `scr-046` 게으른 청크 근거·콘솔 운영 빌드 통과만 적고, 새 예산 도구를 만들지 않는다.

## 3. IR별 고칠 파일

| IR | 파일 | 바꿀 것 | 시험 |
| --- | --- | --- | --- |
| IR-02 | `tools/local/fraud-approval-seed.mjs` | `actionEvent.detail`에 `eventId: o.eventId`를 더한다 | `F04C ①` |
| IR-02 | `services/ops-svc/src/modules/investigations/application/fraud-actions.ts` | `FraudActions.request`의 `ACTION_REQUESTED.detail`에 `eventId: current.eventId`를 더한다(취소·제한 실행 로직은 그대로) | `F04C ②`·`F04C ③` |
| IR-02 | `tools/local/fraud-approval-seed.test.mjs`, `services/ops-svc/test/fraud-action-http.test.ts`, `services/ops-svc/test-int/fraud-approval-roundtrip.int.test.ts` | 시드·제품·Drizzle 왕복 시험을 더한다 | `F04C ①`~`③` |
| IR-05 | `apps/console-host/src/pages/cs-approvals/model/fraud-summary.ts` | `FRAUD_APPROVAL_LIST_STATUSES = ['PENDING_APPROVAL', 'FAILED']`와 `fraudApprovalListNote(status)`를 더한다(FAILED 글은 d5 §7.7 실행 실패 문단의 뜻) | `F04C ⑤` |
| IR-05 | `apps/console-host/src/pages/cs-approvals/ui/FraudApprovalPage.tsx` | 목록 질의에 두 상태를 쓰고, FAILED 줄에 안내 글과 상세 링크를 붙인다 | `F04C ⑥`·`F04C ⑦` |
| IR-05 | `apps/console-host/src/pages/cs-approvals/model/fraud-summary.test.mjs`, `apps/console-host/src/pages/cs-approvals/ui/wiring.test.mjs`, `tools/web-checks/console-commands/fraud-approval-actual.spec.mjs` | 모델·배선·무대 화면 시험을 더한다 | `F04C ⑤`~`⑦` |
| IR-06 | `tools/web-checks/console-commands/stage-fraud.mjs` | 쓰이지 않는 `FRAUD_OFF` export를 지운다. `stage.mjs`의 한 곳만 남긴다 | 새 시험 없음(`node --check`·`console-commands` 회귀) |
| IR-04 | `docs/review/plans/F-04-15-stage.md` | `## 시험 결과`의 바탕·전체 ops 수·JS 예산 줄을 고친다 | 새 시험 없음(doc-check) |
| IR-03 | (코드 없음) | 기존 `budgets` 게이트를 돌려 측정값을 기록한다 | 기존 `budgets/js` 게이트 |

- **IR-05 서버 소스는 고치지 않는다**: `FraudActions.listApprovals`·`ApprovalRouter`·`ApprovalsController`는 이미 `status` 배열을 받는다. 서버 시험 `F04C ④`는 화면이 기대는 계약을 고정하는 회귀이고, 구현 전에도 통과한다(아래 §5).
- **IR-06은 새 시험이 없다**: 중복 정의를 없애는 구조 변경이고, 꺼진 무대의 `/stage/status` 모양은 기존 `console-commands` 5/5와 `node --check`가 지킨다. 소스를 읽어 export 이름을 세는 시험은 만들지 않는다(시험 안티패턴).
- **IR-04·IR-03은 제품 코드 시험이 아니다**: 문서 점검과 기존 예산 게이트가 증거다.

## 4. 시험 계획

시험 담당이 구현 전에 쓰고, 기준 트리에서 새 동작이 실패하는 것을 본다. 이름에 `F04C` ID와 세부 번호를 단다.

| ID | 파일 | 무엇을 단언하나 | 구현 전 기대 |
| --- | --- | --- | --- |
| `F04C ①` | `tools/local/fraud-approval-seed.test.mjs` (node --test, Docker 없음) | `syntheticFraudApprovals({ variants: ['restrict','cancel','own'] })`의 모든 사건에서 `ACTION_REQUESTED.detail.eventId`가 그 사건의 `eventId`와 같다. 시드가 만든 `approval.eventId`와도 같다 | **실패**: `detail.eventId`가 `undefined` |
| `F04C ②` | `services/ops-svc/test/fraud-action-http.test.ts` (Vitest, 메모리 저장소) | `POST /v1/ops/fraud-cases/{caseId}/action-requests`로 만든 사건 상세의 `events`에서 `ACTION_REQUESTED.detail.eventId`가 `case.eventId`와 같다 | **실패**: 제품 detail에 `eventId`가 없어 `undefined` |
| `F04C ③` | `services/ops-svc/test-int/fraud-approval-roundtrip.int.test.ts` (Docker·PostgreSQL 18) | 시드로 넣은 CANCEL 승인을 `DrizzleFraudApprovalStore.get`으로 다시 읽으면 `eventId`가 시드의 회차 ID와 같다(`fraud_case_event.detail->>'eventId'`도 같다). 실제 저장소 왕복 | **실패**: `get`이 `''`를 읽는다 |
| `F04C ④` | `services/ops-svc/test/fraud-action-http.test.ts` (Vitest) | `RESTRICT` 승인을 일부러 `FAILED`로 만든 뒤 ㉠ `GET /v1/ops/approval-requests?status=PENDING_APPROVAL`에는 그 업무가 없고 ㉡ `?status=PENDING_APPROVAL,FAILED`에는 있으며 ㉢ 그 줄의 `fraudCaseSummary`는 null이고 ㉣ 상세 `canApprove`는 참이다. 승인 자격이 없는 `cs_lead`의 같은 질의에는 없다 | **통과(회귀 고정)**: 서버는 이미 지원한다. 이 시험은 화면이 기대는 계약을 고정한다 |
| `F04C ⑤` | `apps/console-host/src/pages/cs-approvals/model/fraud-summary.test.mjs` (node --test) | `FRAUD_APPROVAL_LIST_STATUSES`가 정확히 `['PENDING_APPROVAL','FAILED']`이고, `fraudApprovalListNote('FAILED')`가 "실행 실패 · 상세에서 원인을 고친 뒤 같은 승인으로 다시 실행합니다"이며, `fraudApprovalListNote('PENDING_APPROVAL')`는 undefined다. `approvalStatusLabel('FAILED')`는 여전히 '실행 실패'다 | **실패**: 새 export가 없다 |
| `F04C ⑥` | `apps/console-host/src/pages/cs-approvals/ui/wiring.test.mjs` (node --test) | `FraudApprovalPage.tsx`가 `FRAUD_APPROVAL_LIST_STATUSES`를 목록 질의에 넘기고 `fraudApprovalListNote`를 FAILED 줄에 쓰며, 목록에 하드코딩한 `status: ['PENDING_APPROVAL']`이 다시 생기지 않는다. 상세 링크가 `/cs/approvals/{approvalId}` 꼴이다 | **실패**: 화면이 아직 PENDING만 질의한다 |
| `F04C ⑦` | `tools/web-checks/console-commands/fraud-approval-actual.spec.mjs` (Playwright, 실제 무대) | 새 ⑲: `cancel` 시드를 승인해 `FAILED`로 만든 뒤 `/cs/approvals`를 열면 그 승인 줄과 안내 글이 보이고, 링크를 누르면 `/cs/approvals/{id}` 상세가 열린다. 콘솔 4xx 오류는 기대한 것만 허용한다 | **실패**: 목록 질의가 PENDING만이라 줄이 없다(무대 필요) |

- **실행 명령**
  - `node --test tools/local/fraud-approval-seed.test.mjs`
  - `corepack pnpm --filter @peaket/ops-svc exec vitest run test/fraud-action-http.test.ts`
  - `corepack pnpm exec turbo run build --filter=@peaket/ops-svc^...` → `corepack pnpm --filter @peaket/ops-svc test:integration test-int/fraud-approval-roundtrip.int.test.ts`(Docker)
  - `corepack pnpm --filter @peaket/console-host exec node --test src/pages/cs-approvals/model/fraud-summary.test.mjs src/pages/cs-approvals/ui/wiring.test.mjs`
  - `tools/web-checks`에서 `pnpm run console-fraud`(Chromium·UTC·실제 무대, `PEAKET_CONSOLE_STAGE_FRAUD=1`)
- **기준선(2026-12-09, 이 자리)**: 기존 시드는 7/7, 콘솔 모델·배선은 26/26, `fraud-action-http.test.ts`는 61/61 통과다. 새 `F04C ①`~`③`·`⑤`~`⑦`은 구현 전 실패해야 하고, `F04C ④`는 서버가 이미 지원해 통과한다. 실패 확인 결과는 시험 담당이 `## 실패 확인`에 적는다.
- **금지**: `skip`·`only`·`todo`·`retry`, 고정 대기(`waitForTimeout`), `page.route` 가로채기, 서비스 업무 로직 모킹, `as unknown as`로 단언 약화. `F04C ⑦`은 실제 무대·시드·PostgreSQL을 쓰고, 목록 확인은 조건 대기(`expect.poll`/`toBeVisible`)로 한다.

## 5. 실패 확인

시험 담당이 구현 전 기준 트리(`origin/develop` `40a6bdbfc` + 시험 커밋)에서 채운다. 아래는 예상 실패와 명령이다. 출력 전체를 붙이지 않고 명령·시험 수·실패 수·실패 까닭 한 줄만 적는다.

| ID | 돌릴 명령 | 구현 전 예상 | 적을 것 |
| --- | --- | --- | --- |
| `F04C ①` | `node --test tools/local/fraud-approval-seed.test.mjs` | 새 시험 1 실패, 기존 7 통과 | `detail.eventId`가 `undefined`였다는 한 줄 |
| `F04C ②` | `corepack pnpm --filter @peaket/ops-svc exec vitest run test/fraud-action-http.test.ts` | 새 시험 1 실패, 기존 61 통과 | `ACTION_REQUESTED.detail.eventId`가 없었다는 한 줄 |
| `F04C ③` | 위 build 뒤 `corepack pnpm --filter @peaket/ops-svc test:integration test-int/fraud-approval-roundtrip.int.test.ts` | 새 시험 1 실패(Docker 필요) | `DrizzleFraudApprovalStore.get`이 `''`를 읽었다는 한 줄 |
| `F04C ④` | 위 Vitest | 통과(회귀 고정) | 서버가 이미 지원해 실패가 아님을 밝힌다 |
| `F04C ⑤` | `corepack pnpm --filter @peaket/console-host exec node --test src/pages/cs-approvals/model/fraud-summary.test.mjs` | 새 시험 1 실패, 기존 10 통과 | 새 export가 없다는 한 줄 |
| `F04C ⑥` | `corepack pnpm --filter @peaket/console-host exec node --test src/pages/cs-approvals/ui/wiring.test.mjs` | 새 시험 1 실패, 기존 16 통과 | 화면이 PENDING만 질의한다는 한 줄 |
| `F04C ⑦` | `tools/web-checks`에서 `pnpm run console-fraud` | 새 ⑲ 1 실패(무대 필요) | `/cs/approvals` 목록에 FAILED 줄이 없다는 한 줄. 무대를 못 띄우면 "미실행"과 까닭 |

- **미실행과 건너뛰기는 다르다**: Docker·Chromium·무대를 못 띄워 못 돌리면 `skip` 표시를 넣지 않고 "미실행(까닭)"으로 적는다. `F04C ③`은 Docker가 없으면 실패하는 것이 정상이다(건너뛰지 않는다).
- **IR-06·IR-04·IR-03**: 새 시험 실패 확인이 없다. IR-06은 `node --check tools/web-checks/console-commands/stage.mjs`·`stage-fraud.mjs`(둘 다 0)와 `console-commands` 5/5, IR-04는 `python -X utf8 tools/doc-check/check_all.py` 오류 0, IR-03은 `budgets` 관제 첫 JS 1/1 통과로 확인한다.

### 실행 결과(2026-12-09, 시험 담당 `ses_da4eeeb98ffers8iYXPsYXmxVY`, 바탕 `40a6bdbfc` + 시험 커밋 전 트리)

| ID | 결과 |
| --- | --- |
| `F04C ①` | `node --test tools/local/fraud-approval-seed.test.mjs` — 8개 중 7 통과·1 실패. 새 시험만 실패했고 `requested.detail.eventId`가 `undefined`였다(기대 `<UUID>`) |
| `F04C ②` | `corepack pnpm --filter @peaket/ops-svc exec vitest run test/fraud-action-http.test.ts` — 63개 중 62 통과·1 실패. 새 시험만 실패했고 `ACTION_REQUESTED.detail.eventId`가 `undefined`였다 |
| `F04C ③` | `corepack pnpm exec turbo run build --filter=@peaket/ops-svc^...` 뒤 `corepack pnpm --filter @peaket/ops-svc test:integration test-int/fraud-approval-roundtrip.int.test.ts`(Docker 잠금 `lane-obs-F-04-15-cleanup`, 23:02~23:05) — 13개 중 12 통과·1 실패. `DrizzleFraudApprovalStore.get`이 `eventId`를 `''`로 읽었다. 시험 컨테이너는 남지 않았고 잠금은 놓았다 |
| `F04C ④` | 같은 Vitest — 62 통과 가운데 새 시험은 통과(회귀 고정). `PENDING_APPROVAL`만으로는 그 FAILED 업무가 없고 `PENDING_APPROVAL,FAILED`에는 있다·`fraudCaseSummary`는 null·상세 `canApprove`는 참·승인 자격 없는 `cs_lead`의 같은 질의에는 없다를 모두 확인했다 |
| `F04C ⑤` | `corepack pnpm --filter @peaket/console-host exec node --test src/pages/cs-approvals/model/fraud-summary.test.mjs` — 11개 중 10 통과·1 실패. 새 export(`FRAUD_APPROVAL_LIST_STATUSES`·`fraudApprovalListNote`)가 없어 실패했다 |
| `F04C ⑥` | 같은 명령으로 `ui/wiring.test.mjs` — 17개 중 16 통과·1 실패. 화면이 아직 `status: ['PENDING_APPROVAL']`만 질의하고 두 상태 상수·안내 글·상세 링크가 없었다 |
| `F04C ⑦` | `tools/web-checks`에서 `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=lane-obs-F-04-15-cleanup pnpm run console-fraud`(실제 무대·Chromium, Docker 잠금, 23:08~23:17) — 7개 중 5 통과·2 실패. 새 ⑲가 승인 상세 위 부정 예매 목록에서 실행 실패 줄(`li`)을 찾지 못해 실패했다(구현 전 기대). 기존 ⑯은 첫 실행에서 `viewAt`이 빈 값이어서 한 번 실패했고, 같은 무대에서 단독 재실행(`-g "409"`) 1/1 통과(1.3분) — 무대 Redis 100ms 마감 경합이 원인인 환경 흔들림이다. ⑲만 다시 `-g "F04C"`로 돌려 같은 313행에서 다시 실패함을 확인했다. 무대 컨테이너(`gate-f034-pg-*`·`gate-f034-redis-*`)는 지우고 잠금을 놓았다 |

- **⑦이 보는 목록 위치**: ⑲가 실행 실패 줄을 찾는 곳은 승인 상세 위의 부정 예매 목록(`FraudApprovalPage.tsx`의 `items`)이다. `/cs/approvals` 일반 목록은 FRAUD_ACTION 행을 이미 보여 주고 링크도 있지만 안내 글은 붙지 않는다(계획 §3이 고치는 파일도 `FraudApprovalPage.tsx` 하나다). ⑲는 `/cs/approvals`에서 그 행의 링크를 눌러 상세로 돌아오는 길도 함께 본다.
- **IR-06 확인 명령(새 시험 없음)**: `node --check tools/web-checks/console-commands/stage.mjs`·`stage-fraud.mjs` — 지금 둘 다 0. 구현 뒤 `tools/web-checks`에서 `pnpm run console-commands` 5/5.
- **IR-04 확인 명령(새 시험 없음)**: `python -X utf8 tools/doc-check/check_all.py` — 이 트리에서 오류 0, 경고 26(기존 것만).
- **IR-03 확인 명령(새 시험 없음)**: `tools/web-checks`에서 `node seed-css/build.mjs` → `pnpm exec playwright test -c playwright.budgets.config.mjs --project=js -g "관제 콘솔"` 1/1, `tools/web-checks/budgets/js-baseline.json` 불변.

## 6. 게이트

| 게이트 | 명령 | 통과 기준 |
| --- | --- | --- |
| 대상 ops 단위 | `corepack pnpm --filter @peaket/ops-svc exec vitest run test/fraud-action-http.test.ts` | 새 `F04C ②`·`④` 포함 전부 통과 |
| 대상 ops 통합 | 위 build → `corepack pnpm --filter @peaket/ops-svc test:integration test-int/fraud-approval-roundtrip.int.test.ts` | `F04C ③` 포함 13/13(기존 12 + 새 1), Docker 필요 |
| 대상 콘솔 단위 | `corepack pnpm --filter @peaket/console-host exec node --test src/pages/cs-approvals/model/fraud-summary.test.mjs src/pages/cs-approvals/ui/wiring.test.mjs` | `F04C ⑤`·`⑥` 포함 전부 통과 |
| 무대 화면 | `tools/web-checks`에서 `pnpm run console-fraud` | `F04C ⑦`(⑲) 포함 7/7, 실제 무대 |
| 무대 회귀 | `tools/web-checks`에서 `pnpm run console-commands` | 5/5(IR-06 뒤 `/stage/status` 꺼진 모양 포함) |
| 예산 | `tools/web-checks`에서 `node seed-css/build.mjs` → `pnpm exec playwright test -c playwright.budgets.config.mjs --project=js -g "관제 콘솔"` | 1/1 통과, 측정 kB ≤ 한도, `js-baseline.json` 불변 |
| 정적 | `corepack pnpm exec turbo run typecheck --filter=@peaket/ops-svc --filter=@peaket/console-host` | 전 작업 통과 |
| 린트 | `pnpm lint` | 0 |
| 생성물 | `corepack pnpm --filter @peaket/contracts gen:check`·`corepack pnpm --filter @peaket/api-client test` | 둘 다 통과, 생성물 diff 0 |
| 문서 | `python -X utf8 tools/doc-check/check_all.py` | 오류 0(경고는 기존 것만) |
| 장부 | `node tools/ci/ledger.mjs --batch F-04-15`·`node tools/ci/ledger.mjs --check` | 12항목·빈칸 0·ID만 0, `--check` 통과 |
| 출시 범위 | `node tools/ci/release-scope.mjs --check` | 통과(LCH-310은 `[ ]` 그대로, 상태 변경 없음) |
| 역할 | `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` | A 차례(시험 리뷰·구현 리뷰·`Review-Of`) 통과. 계획 커밋 직후에는 시험·리뷰가 없어 실패가 정상이다 |

- **생성물이 필요 없는 이유**: 목록 `status` enum에 `FAILED`가 이미 있고(`docs/api/openapi.yaml:6559`), `eventId`는 `fraud_case_event.detail`의 내부 JSON이다. openapi·`packages/contracts`·`packages/api-client`·게이트웨이 라우트를 고치지 않는다. 그래도 `gen:check`·`api-client test`로 생성물이 낡지 않았음을 증명한다. 만약 구현 중 계약을 고쳐야 하면 이 묶음에서 `gen`·`gateway-routes --write`를 돌려 생성물을 함께 커밋한다(지금 계획에는 해당 없음).

## 7. 열차·사전 점검

- 이 묶음은 3개 열차의 **2번째**다. 기록은 **R-989**. diff는 `services/ops-svc`·`apps/console-host`·`tools/local`·`tools/web-checks`·`docs`·시험 파일 안에 둔다.
- **건드리지 않는 곳**: F-07-15 결제 파일(`services/payment-svc`, `apps/web` 결제·취소 화면, `docs/features/payment.md` 등), K5 `tools/local/e2e/*`(특히 `telemetry-browser.e2e.mjs`), `deploy/`, `infra/`, `loadtest/`, `docs/api/`, 게이트웨이 라우트.
- **IR-06의 파일 경계**: `tools/web-checks/console-commands/stage.mjs`·`stage-fraud.mjs`만 고친다. `tools/local/e2e`가 아니다.
- **커밋 경계**: 이 계획 커밋은 `docs/review/plans/F-04-15-cleanup.md` 하나만 스테이징한다(`git diff --cached --name-only`로 확인). 남의 미완 변경·낯선 추적 안 된 파일은 건드리지 않는다.
- **사전 점검**: `git status --short` 깨끗함, 바탕 `40a6bdbfc`, `node_modules`는 추적 밖. `pnpm install`은 이미 이 작업 폴더에서 됐고 잠금 파일 변경은 없다.
- **A 꼬리말**: 이 계획 커밋에 `Batch-Grade: A`를 단다(ADR-0381 결정 4·7). 시험 리뷰 커밋은 `Review-Of: test`, 구현 리뷰 커밋은 `Review-Of: impl`을 단다. 리뷰 반영은 `Fix-By: test|impl`·`Finding: …`을 쓴다.
- **합치기 전**: `roles-check`가 A 차례를 통과하고, 구현 리뷰의 높음·보안·통과 기준 지적이 없어야 한다. 이 계획 커밋만으로는 시험·시험 리뷰·구현·구현 리뷰가 없어 `[구성]`·`[차례]` 실패가 나오는 것이 정상이다.

## 리뷰

### 시험 리뷰

- **시각·세션**: 2026-12-09T23:29+09:00~2026-12-09T23:47+09:00, `ses_da4c8fe1effeZsw5asu4tDP5ml`. 시험 담당의 설명은 받지 않고 시험 커밋과 실행으로 확인했다.

**판정: 시험 고정(시험 결함 0).** 시험 커밋 `2dc8f182e`(바탕 `40a6bdbfc`, 계획 `db035eb2f`)는 `F04C ①`~`⑦`을 계획 §4의 파일·이름·층에 두고, 기준 트리에서 ①·②·③·⑤·⑥·⑦이 시험 담당 기록과 같은 까닭으로 실패하며 ④는 서버가 이미 지원하는 계약의 회귀 고정으로 통과한다. `skip`·`only`·`retry`·고정 대기·`as any`/`as unknown as`가 없고, 제품·계약·생성물·배포 파일을 바꾸지 않았다.

**받은 것**

- 시험 커밋 `2dc8f182e`(바탕 `40a6bdbfc`, 계획 `db035eb2f`, 가지 `feature/lane-obs-F-04-15-cleanup`). `git diff --name-status db035eb2f..2dc8f182e`로 시험 파일 여섯과 계획 파일 하나만 바뀐 것을 확인했다: `tools/local/fraud-approval-seed.test.mjs`, `services/ops-svc/test/fraud-action-http.test.ts`, `services/ops-svc/test-int/fraud-approval-roundtrip.int.test.ts`, `apps/console-host/src/pages/cs-approvals/model/fraud-summary.test.mjs`, `apps/console-host/src/pages/cs-approvals/ui/wiring.test.mjs`, `tools/web-checks/console-commands/fraud-approval-actual.spec.mjs`, `docs/review/plans/F-04-15-cleanup.md`. 제품 코드·`docs/api/`·`packages/contracts`·`packages/api-client`·게이트웨이 라우트·배포·생성물은 바뀌지 않았다(diff 0).
- 대조한 정본·코드: 계획 §4·§5·§6, `docs/api/openapi.yaml` 6529~6584(`status` enum의 `FAILED`, 목록 `fraudCaseSummary: null`, 승인 경로 6584의 다시 실행), `docs/design/d5-screen-blueprint.md` §7.7(3474~3513), `services/ops-svc/src/modules/investigations/application/fraud-actions.ts`(`request` 241~248, `listApprovals` 338~351, `#eligible` 1587~1596, `approve` 369), `adapters/db/drizzle-fraud-approval-store.ts` 99~120, `tools/local/fraud-approval-seed.mjs` 206~220·278~298, `FraudApprovalPage.tsx` 64·214~216, `ConnectedPage.tsx` 108~110·429~436, `fraud-summary.ts` 65~77·183~215.

**명령과 결과**(기준 트리 `2dc8f182e`, 저장소 뿌리)

- `node --test tools/local/fraud-approval-seed.test.mjs` → 8개 중 7 통과·1 실패. `F04C ①`만 실패했고 `requested.detail.eventId`가 `undefined`였다(기대 `<UUID>`). 기록과 같다.
- `corepack pnpm --filter @peaket/ops-svc exec vitest run test/fraud-action-http.test.ts` → 63개 중 62 통과·1 실패. `F04C ②`만 `ACTION_REQUESTED.detail.eventId`가 `undefined`였다. `F04C ④`는 62 통과 가운데 들어 있어 구현 전에도 통과함(회귀 고정)을 확인했다.
- `corepack pnpm exec turbo run build --filter=@peaket/ops-svc^...`(7/7, 캐시) → `corepack pnpm --filter @peaket/ops-svc test:integration test-int/fraud-approval-roundtrip.int.test.ts` → 13개 중 12 통과·1 실패. `F04C ③`이 `record.eventId`를 `''`로 읽어 실패했고, 시험 컨테이너는 남기지 않았다.
- `corepack pnpm --filter @peaket/console-host exec node --test src/pages/cs-approvals/model/fraud-summary.test.mjs` → 11개 중 10 통과·1 실패. `FRAUD_APPROVAL_LIST_STATUSES`가 없어 `deepEqual(undefined, ['PENDING_APPROVAL','FAILED'])`로 실패했다.
- 같은 명령으로 `ui/wiring.test.mjs` → 17개 중 16 통과·1 실패. `FraudApprovalPage.tsx`에 `FRAUD_APPROVAL_LIST_STATUSES`가 없어 실패했고, 이는 화면이 아직 `status: ['PENDING_APPROVAL']`만 질의한다는 뜻이다.
- 무대 ⑲: `tools/web-checks`에서 `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=lane-obs-F-04-15-cleanup pnpm exec playwright test -c playwright.console-fraud.config.mjs -g "F04C"`(Chromium·UTC·실제 무대, 1.2분, Docker 잠금 `lane-obs-F-04-15-cleanup` 23:40 잡음). 승인을 `FAILED`로 만든 뒤 승인 상세 위 목록에서 승인 ID를 가진 `li`를 찾지 못해 313행에서 실패했다(`element(s) not found`). 구현 전 기대(FAILED 줄 없음)와 같은 까닭이고 ⑯ 흔들림과 무관하다. 끝에 `gate-f034-pg-*`·`gate-f034-redis-*`를 지우고 잠금을 놓았다. 통합 시험은 23:36에 다른 무대 컨테이너가 없음을 확인한 뒤 돌렸다.
- 정적: `node --check` 시험 파일 여섯(seed·model·wiring·stage spec·`stage.mjs`·`stage-fraud.mjs`) 모두 0, `corepack pnpm exec eslint` 변경 파일 0오류(서비스 시험 TS 둘은 루트 설정 밖이라 경고만), `git diff --check` 0, `corepack pnpm exec turbo run typecheck --filter=@peaket/ops-svc --filter=@peaket/console-host` 19/19.
- 생성물·문서: `corepack pnpm --filter @peaket/contracts gen:check` exit 0, `corepack pnpm --filter @peaket/api-client test` 123/123, `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 26(기존 것만). IR-06 `node --check` 둘 다 0, IR-04 doc-check 0. IR-03 예산 게이트는 이 리뷰에서 돌리지 않았다(계획 §2.5·§6의 명령 그대로, 제품·예산 변경이 없는 시험 커밋이라 시험 검토 대상이 아니다. 구현 뒤 게이트에서 `js-baseline.json` 불변과 1/1을 확인해야 한다).
- `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`(리뷰 커밋 전) → `[차례]` 시험 커밋 뒤 `Review-Of: test` review 없음과 `[구성]` A 묶음의 review·impl 없음, `[구성]` `Review-Of: impl` 없음 셋. 이 리뷰 커밋이 첫째를 채우고, 남는 둘은 구현 전 A 묶음의 정상 상태다(아래 '역할 검사').

**발견**

없음. 시험 결함·계획과 어긋난 단언·약화된 단언을 찾지 못했다(RV-01 없음).

**확인했으나 문제 없음**

- **계획·정본 일치**: ①은 `syntheticFraudApprovals({variants:['restrict','cancel','own']})`의 모든 사건에서 `ACTION_REQUESTED.detail.eventId`가 사건·승인의 `eventId`와 같고 기본·지정 회차 둘 다 본다. ②는 제품 `POST .../action-requests` 뒤 사건 `events`의 `ACTION_REQUESTED.detail.eventId`가 `case.eventId`·`EVENT`와 같다. ③은 시드 CANCEL 승인을 `DrizzleFraudApprovalStore.get`으로 다시 읽어 `record.eventId`와 `fraud_case_event.detail->>'eventId'`를 실제 PostgreSQL에서 본다. ⑤는 `FRAUD_APPROVAL_LIST_STATUSES` 정확 일치, `fraudApprovalListNote('FAILED')`의 "실행 실패 · 상세에서 원인을 고친 뒤 같은 승인으로 다시 실행합니다", `PENDING_APPROVAL`·`DONE`·빈 값의 `undefined`, `approvalStatusLabel('FAILED')`='실행 실패'를 본다. ⑥은 목록 질의가 두 상태 상수를 쓰고 `status: ['PENDING_APPROVAL']` 하드코딩이 돌아오지 않으며 목록 `li` 안에 안내 글·상태 라벨·`/cs/approvals/${...}` 링크가 있음을 본다. ④는 `PENDING_APPROVAL`만으로는 FAILED 업무가 없고 `PENDING_APPROVAL,FAILED`에는 있으며 `fraudCaseSummary`가 null, 상세 `canApprove`가 참, 승인 자격 없는 `cs_lead`에게는 없음을 모두 단언한다. 정본(openapi 6549~6584, d5 §7.7)과 맞고 서버·계약·요약 열람(409)·이유/범위(422)를 바꾸지 않는다.
- **기준 실패가 정직함**: ①·②는 `undefined`, ③은 `''`, ⑤는 새 export 없음, ⑥은 화면에 두 상태 상수 없음, ⑦은 FAILED 줄 없음으로 각각 새 동작만 실패한다. 모듈 없음·import 오류·`TypeError`로 죽는 실패는 없다. 기존 시험(7·61·12·10·16)은 모두 통과해 기준선과 기록이 맞다.
- **④는 진짜 회귀 고정**: 큐 장애를 주입해 RESTRICT를 실제 `FAILED`로 만든 뒤 두 질의·`fraudCaseSummary: null`·`canApprove: true`·자격 없는 `cs_lead`의 부재를 한 번에 본다. 서버 기본값을 넓히지 않고 화면이 기대는 계약만 고정하므로, 구현 전 통과가 정상이고 서버가 계약을 깨면 빨개진다.
- **⑦의 실패 까닭**: ⑲는 승인 상세 위 `FraudApprovalPage` 목록을 본다. `/cs/approvals` 일반 목록은 `ConnectedPage`가 이미 FRAUD_ACTION 행과 `/cs/approvals/{id}` 링크를 보여 주며(108~110·429~436 확인), ⑲는 그 링크로 상세에 돌아오는 길도 함께 본다. 실행 실패 줄이 사라지는 목록이 `FraudApprovalPage`라는 시험 담당의 판단(감독에게 8)은 코드와 맞고, 계획 §3이 고치는 파일 하나(`FraudApprovalPage.tsx`)로 충족된다. ⑲의 기준 실패는 313행 `li` 부재이며 ⑯ 흔들림이 아니다.
- **⑯ 흔들림 기록**: 계획 `## 5. 실패 확인`의 실행 결과에 `viewAt` 빈 값으로 한 번 실패, 같은 무대 단독 재실행(`-g "409"`) 1/1, 무대 Redis 100ms 마감 경합이라는 환경 흔들림이 적혀 있다. 시험 코드에 `retry`·고정 대기로 덮은 곳은 없고, 이 리뷰는 ⑲만 단독 실행해 ⑯을 다시 돌리지 않았다(기록을 그대로 확인).
- **금지 패턴·약화 없음**: 추가된 줄에 `skip`·`only`·`todo`·`retry`·`waitForTimeout`·`page.route`·`as any`·`as unknown as`가 없다(grep). ⑲는 `expect.poll`·`toBeVisible`·`toHaveURL` 조건 대기이고, ④는 `Record<string, any>[]` 기존 파일 양식으로 받은 값을 필드별로 단언한다. `FRAUD_APPROVAL_LIST_STATUSES`를 화면에서 다시 하드코딩하지 않는 음성 단언도 있다.
- **커밋 경계**: 시험 커밋은 시험 파일 여섯과 계획 파일 하나만 바꿨고, 계획 파일에서도 `### 실행 결과`·담당 표·감독에게 8만 더했다. 제품·openapi·생성물·배포·게이트웨이 라우트는 0. 테스트 커밋에 `Batch-Grade`를 달지 않았고(첫 plan 커밋만 A), 시험을 약화시키는 제품 분기·임시 mock도 없다.
- **역할 검사**: 이 리뷰 커밋 뒤 `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`는 `[구성] F-04-15-cleanup - 코드(A) 묶음에 review·impl 커밋이 없다`와 `[구성] ... Review-Of: impl review 커밋이 없다` 둘만 남는다(구현 전 A 묶음의 정상 상태). `[차례]`·`[꼬리말]`·`[시험 파일]` 실패는 없다.

**판정: 시험 고정(시험 결함 0).** ①~⑦은 계획·정본의 값을 정확히 단언하고 기준 트리에서 기록과 같은 까닭으로 실패하며, ④는 서버 계약의 회귀 고정으로 통과한다. ⑦은 `FraudApprovalPage` 목록의 FAILED 줄 부재를 올바르게 잡고, ⑯ 흔들림은 기록되었으며 시험을 skip·재시도로 덮지 않았다. 시험을 고칠 지적은 없다.

### 구현 리뷰

- **받은 것**: 이 계획 파일 전체(IR-02·IR-05·IR-06·IR-04·IR-03, §3~§7, `## 시험 결과`, `### 시험 리뷰`, 감독에게 8), 구현 커밋 `a225591df`와 `git diff aa6f55bbd..a225591df`(7파일: 시드·`fraud-actions.ts`·콘솔 모델·콘솔 화면·`stage-fraud.mjs`·F-04-15-stage 계획·이 계획). 고정 시험 `2dc8f182e`는 이 커밋에서 바뀌지 않았다(시험·`.spec.` 파일 diff 0, `F-07-15`·K5 `tools/local/e2e`·openapi·`packages/contracts`·`packages/api-client`·게이트웨이 라우트 diff 0). 구현 담당의 설명은 받지 않고 바뀐 파일·정본·실행으로 확인했다.
- **시각·세션**: 2026-12-10T00:34+09:00~2026-12-10T01:10+09:00, `ses_da48f50c9ffeIMOl1BiiY2VSHG`(deepseek-v4.1-flash). Docker 잠금 `lane-obs-F-04-15-cleanup`을 잡고 통합·무대·예산을 돌린 뒤 컨테이너를 지우고 잠금을 놓았다.

**IR별 대조**

- **IR-02(시드·제품 eventId)**: 시드 `variantRecords`의 `actionEvent.detail`에 `eventId: o.eventId`가 들어가고(`tools/local/fraud-approval-seed.mjs:211~220`), 같은 함수가 만드는 `approval.eventId`·`caseRecord.eventId`와 같은 값이다. 제품 `FraudActions.request`도 `detail`에 `eventId: current.eventId`를 넣는다(`services/ops-svc/src/modules/investigations/application/fraud-actions.ts:241~249`). `DrizzleFraudApprovalStore.get`은 `fraud_case_event.detail->>'eventId'`를 그대로 읽고(`adapters/db/drizzle-fraud-approval-store.ts:99~120`), 옛 행을 위해 `?? ''` 기본값을 남겼다(계획 §2.1). 새 요청·시드에서는 빈 값이 나오지 않는다. RESTRICT·CANCEL 실행 로직·상태 기계·트랜잭션 경계는 바뀌지 않았고, LIFT_RESTRICTION의 기존 `detail.eventId`(`:1136`)도 그대로다.
- **IR-05(FAILED 목록)**: 모델에 `FRAUD_APPROVAL_LIST_STATUSES = ['PENDING_APPROVAL','FAILED']`와 `fraudApprovalListNote('FAILED')`가 있고, 화면 목록 질의가 그 상수를 쓰며 FAILED 줄에 상태 라벨·안내 글·`/cs/approvals/{approvalId}` 링크를 단다(`apps/console-host/src/pages/cs-approvals/model/fraud-summary.ts:217~230`, `ui/FraudApprovalPage.tsx:64~68·215~231`). `fraudCaseSummary`는 목록에서 읽지 않고, 상세의 409·422·FAILED `canApprove`·승인 자격 규칙은 서버 코드 그대로다(제품 서버 diff 0). openapi·계약·게이트웨이 라우트도 바뀌지 않았다.
- **IR-06(FRAUD_OFF 중복)**: `stage-fraud.mjs`의 쓰이지 않는 export를 지웠고, 저장소에 남은 정의는 `stage.mjs:70`의 지역 상수 하나뿐이다(grep `FRAUD_OFF`). `stage.mjs:1011`의 꺼진 무대 `fraud` 칸 모양과 `node --check` 둘 다 그대로다.
- **IR-04(문서)**: `docs/review/plans/F-04-15-stage.md`의 환경 줄을 R-979(`e7a952e9d`) 뒤 값으로, 전체 ops 문단을 "8081 20/20, 3파일 훅 시간 초과(환경)만"으로 고쳤고, 통합 12/12·무대 6/6·원래 실행 시각은 남겼다. `docs/lanes/lane6-cleanup.md:140`과 구현 리뷰 `034ae64ac` 본문의 8081 20/20과 맞는다. 다만 아래 IR-01의 시점 표기 문제가 있다.
- **IR-03(예산)**: `tools/web-checks`에서 `node seed-css/build.mjs`(앱 다섯 운영·PoC 빌드) → `pnpm exec playwright test -c playwright.budgets.config.mjs --project=js -g "관제 콘솔"` 1/1 통과. 측정 기록 `reports/sizes-js/console_.json`은 `{"key":"console /","kB":7.5,"budget":250,"limit":250,"overBudget":false,"files":1}`이고, `budgets/js-baseline.json`은 diff 0이다. 화면 변경은 `scr-046` 게으른 청크 안이라 첫 JS 밖이다.

**명령과 결과**(이 작업 폴더, Docker 잠금 `lane-obs-F-04-15-cleanup`)

- `node --test tools/local/fraud-approval-seed.test.mjs` → **8/8 통과**(`F04C ①` 포함).
- `corepack pnpm --filter @peaket/ops-svc exec vitest run test/fraud-action-http.test.ts` → **63/63 통과**(`F04C ②`·`④` 포함).
- `corepack pnpm exec turbo run build --filter=@peaket/ops-svc^...`(7/7, 캐시) → `corepack pnpm --filter @peaket/ops-svc test:integration test-int/fraud-approval-roundtrip.int.test.ts` → **13/13 통과**(`F04C ③` 포함).
- `corepack pnpm --filter @peaket/console-host exec node --test src/pages/cs-approvals/model/fraud-summary.test.mjs src/pages/cs-approvals/ui/wiring.test.mjs` → **28/28 통과**(모델 12·배선 16, `F04C ⑤`·`⑥` 포함).
- `PEAKET_OPS_API_ORIGIN=http://localhost:4280 corepack pnpm --filter @peaket/console-host build` → 성공. `tools/web-checks`에서 `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=lane-obs-F-04-15-cleanup pnpm run console-commands` → **5/5 통과**(4.7분). 같은 환경의 `pnpm run console-fraud` → **7/7 통과**(8.5분, `F04C ⑦`(⑲) 포함).
- 예산: `node seed-css/build.mjs` 성공 → `pnpm exec playwright test -c playwright.budgets.config.mjs --project=js -g "관제 콘솔"` → **1/1 통과**, 7.5kB ≤ 250kB, `js-baseline.json` diff 0.
- 정적·게이트: `corepack pnpm exec turbo run typecheck --filter=@peaket/ops-svc --filter=@peaket/console-host` **19/19**, `corepack pnpm lint` **0**, `corepack pnpm --filter @peaket/contracts gen:check` 통과(생성물 같음), `corepack pnpm --filter @peaket/api-client test` **123/123**, `python -X utf8 tools/doc-check/check_all.py` **오류 0·경고 26**(기존 것만), `node tools/ci/ledger.mjs --batch F-04-15` 12항목·ID만 0·빈칸 0·`--check` 통과, `node tools/ci/release-scope.mjs --check` 통과. `node --check` `stage.mjs`·`stage-fraud.mjs` 둘 다 0.
- 끝에 `docker ps -a --filter name=gate-f034`가 빈 목록임을 확인하고 Docker 잠금을 놓았다.

| 번호 | 심각도 | 파일:줄 | 내용 | 고칠 쪽 |
| --- | --- | --- | --- | --- |
| IR-01 | 낮음 | `docs/review/plans/F-04-15-stage.md:364`·`:373` | IR-04에서 환경 줄의 바탕을 `e7a952e9d`(R-979 뒤)로 고쳤지만, 같은 절 `:373`은 "바탕 트리"의 0063 임시 고침 없이는 통합·무대가 마이그레이션에서 멈춘다고 지금형으로 적는다. 이 실행은 바탕 `3b7658b9c`에서 이뤄졌고(`947b8a2c6`의 0063 고침이 `3b7658b9c`의 조상이 아님을 `git merge-base`로 확인), R-979 뒤에는 그 임시 고침이 필요 없다. 기록 독자가 현재도 임시 고침이 필요하다고 오해할 수 있다. | impl(문서): `:373`을 "실행 당시 바탕(3b7658b9c)에는 … 임시 고침이 필요했고, R-979 뒤에는 필요 없다"로 시점을 밝히거나, `:364`에 실행 당시 바탕과 현재 가지 바탕을 나눠 적는다. 수치·통합 12/12·무대 6/6 기록은 지우지 않는다 |

**확인했으나 문제 없음**

- **IR-02 왕복**: 시드는 기본 회차와 지정 회차 모두 `ACTION_REQUESTED.detail.eventId`가 사건·승인의 `eventId`와 같고(`F04C ①`), 제품 요청도 `POST .../action-requests` 뒤 사건 `events`에서 `case.eventId`와 같다(`F04C ②`). 실제 PostgreSQL에서 시드 CANCEL 승인을 `DrizzleFraudApprovalStore.get`으로 다시 읽어 `record.eventId`와 `fraud_case_event.detail->>'eventId'`가 회차 ID임을 확인했다(`F04C ③`, 13/13). 제품 요청의 Drizzle 왕복을 따로 만들지 않았지만, 시드와 제품이 같은 `approvals.request` 저장 경로에 `detail`을 넘기고 `get`이 그 `detail.eventId`를 읽는 것을 코드·통합 시험으로 확인해 계획의 목표를 충족한다.
- **IR-05 동작**: `PENDING_APPROVAL`만으로는 FAILED 업무가 없고 `PENDING_APPROVAL,FAILED`에는 있으며, 그 줄의 `fraudCaseSummary`는 null, 상세 `canApprove`는 참, 승인 자격 없는 `cs_lead`의 같은 질의에는 없다(`F04C ④`). 화면 목록은 두 상태 상수를 쓰고 FAILED 줄에 안내·링크를 단다(`F04C ⑥`). 실제 무대에서 FAILED 승인을 만들고 `/cs/approvals` 일반 목록 링크로 상세에 돌아오는 흐름까지 7/7로 확인했다(`F04C ⑦`). 409·422·승인 범위·요약 열람 규칙은 서버 diff 0으로 유지됐다.
- **IR-06 회귀**: `FRAUD_OFF` export를 지운 뒤에도 `console-commands` 5/5와 `/stage/status` 꺼진 fraud 칸 시험이 통과했고, `stage.mjs`의 지역 상수 하나만 남았다. `stage-fraud.mjs`를 정적으로 가져오지 않아 플래그가 꺼진 무대에 파일이 실리지 않는 기존 경계도 그대로다.
- **커밋 경계·금지 파일**: 구현 커밋은 7파일만 바꿨고 시험 파일·`F-07-15`·K5 e2e·`deploy/`·`infra/`·`loadtest/`·`docs/api/`·생성물·게이트웨이 라우트를 건드리지 않았다. 시험을 약화시키는 `skip`·`only`·`retry`·고정 대기·`page.route`·`as unknown as`도 구현 커밋에 없다.
- **장부·역할**: 장부는 12항목·빈칸 0·ID만 0이고 `--check`가 통과했으며, `release-scope --check`도 통과했다. 이 리뷰 커밋 뒤 `roles-check`의 A 차례(시험 리뷰·구현 리뷰·`Review-Of`)가 통과함을 확인했다.

- 판정: 지적 반영 뒤 통과(IR-01은 F-04-15-stage 기록의 시점 표기 한 곳, 제품·시험·게이트 지적 0)

#### 다시 보기(IR-01)

- **받은 것**: IR-01 고침 `6a4eaae45`, `git diff c4e2a5f31..6a4eaae45`(문서 둘: `docs/review/plans/F-04-15-stage.md`·이 계획). 시험·제품 코드는 바뀌지 않았고(`--name-status`가 문서 둘뿐), 시험 파일·openapi·생성물·게이트웨이 라우트 diff는 0이다. 이 계획의 IR-01 줄과 원래 판정 줄은 그대로 남아 있다.
- **고친 곳**: `F-04-15-stage.md:364`가 실행 당시 바탕 `3b7658b9c`(R-978 기록 커밋, 0063 고침 `947b8a2c6` 전)와 현재 가지 바탕 `40a6bdbfc`(R-982 기록 뒤, R-979 `e7a952e9d`의 0063·8081 고침 포함)를 나눠 적는다. `:373`은 임시 0063 고침을 실행 당시 바탕 기준으로 한정하고, R-979(`e7a952e9d`, 0063 고침 `947b8a2c6` 포함) 뒤인 현재 바탕 `40a6bdbfc`에는 그 고침이 필요 없다고 밝힌다. 통합 12/12·무대 6/6·원래 수치는 그대로다.
- **대조**: `git merge-base --is-ancestor`로 `947b8a2c6`이 `3b7658b9c`의 조상이 아님, `e7a952e9d`와 `40a6bdbfc`의 조상임, `40a6bdbfc`가 `e7a952e9d`를 포함함을 확인했다. `F-04-15-stage.md:373`의 0063 고침 서술과 `git log`의 `947b8a2c6`(0063 트리거 분리)이 맞는다.
- **검사**: `python -X utf8 tools/doc-check/check_all.py` → 오류 0·경고 26(기존 것만), `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` → 통과(A 묶음, 고침 커밋 `6a4eaae45` 기준 plan 1·test 1·impl 2·review 2). 문서만 바꾼 이 구현 커밋은 코드 고침으로 세지 않아 마지막 코드 고침 `a225591df` 뒤 구현 리뷰 `c4e2a5f31`이 차례를 채운다.
- **남은 것**: 없다. IR-01은 닫혔다.

- 판정: 통과

## 시험 결과

2026-12-09T23:48+09:00~2026-12-10T00:33+09:00, 구현 담당 `ses_da4b4fdb2ffeaiUaRSHKPGPnPi`(deepseek-v4.1-flash). 고정 시험은 고치지 않았다(`git diff --stat`에 시험 파일 없음). 바탕 `origin/develop` `40a6bdbfc`, 계획 `db035eb2f`, 고정 시험 `2dc8f182e`, 시험 리뷰 `aa6f55bbd`.

- **F04C ①~⑦(시험 결과)**
  - `node --test tools/local/fraud-approval-seed.test.mjs` → **8/8 통과**(`F04C ①` 포함). 시드 `ACTION_REQUESTED.detail.eventId`가 사건·승인의 회차 ID와 같다.
  - `corepack pnpm --filter @peaket/ops-svc exec vitest run test/fraud-action-http.test.ts` → **63/63 통과**(`F04C ②`·`④` 포함). 제품 요청 기록의 `detail.eventId`가 사건 회차 ID이고, `PENDING_APPROVAL`만으로는 FAILED 업무가 없으며 `PENDING_APPROVAL,FAILED`에 있고 `fraudCaseSummary:null`·상세 `canApprove:true`·자격 없는 `cs_lead`에게 없음을 확인했다.
  - `corepack pnpm exec turbo run build --filter=@peaket/ops-svc^...`(7/7) → `corepack pnpm --filter @peaket/ops-svc test:integration test-int/fraud-approval-roundtrip.int.test.ts` → **13/13 통과**(`F04C ③` 포함, Docker 잠금 `lane-obs-F-04-15-cleanup`, 23:57~23:58). 시드 CANCEL 승인을 `DrizzleFraudApprovalStore.get`으로 다시 읽어 `eventId`가 회차 ID임을 확인했다. 통합·무대가 만든 `gate-f034-*` 컨테이너는 끝에 지웠다(마지막 확인 빈 목록).
  - `corepack pnpm --filter @peaket/console-host exec node --test src/pages/cs-approvals/model/fraud-summary.test.mjs src/pages/cs-approvals/ui/wiring.test.mjs` → **28/28 통과**(모델 12, 배선 16). `F04C ⑤`·`⑥` 포함. 목록 질의가 `FRAUD_APPROVAL_LIST_STATUSES`를 쓰고 FAILED 줄에 안내 글·상세 링크가 있다.
  - `tools/web-checks`에서 `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=lane-obs-F-04-15-cleanup pnpm run console-fraud` → **7/7 통과**(`F04C ⑦`(⑲) 포함, 9.3분, Chromium·UTC·실제 무대). FAILED 승인 줄이 부정 예매 목록에 남고 상태 라벨·다시 실행 안내·`/cs/approvals/{id}` 링크가 보이며, 일반 목록 링크로 상세에 돌아왔다. 무대 컨테이너·잠금은 끝에 지우고 놓았다.
- **IR-05 구현 값**: 목록 질의 `['PENDING_APPROVAL','FAILED']`, 모델 `FRAUD_APPROVAL_LIST_STATUSES`·`fraudApprovalListNote('FAILED')` = "실행 실패 · 상세에서 원인을 고친 뒤 같은 승인으로 다시 실행합니다". 서버·계약·요약 열람(409)·이유/범위(422)·FAILED `canApprove`는 바꾸지 않았다.
- **IR-06(새 시험 없음)**: `tools/web-checks/console-commands/stage-fraud.mjs`의 쓰이지 않는 `FRAUD_OFF` export를 지워 꺼진 무대의 fraud 칸 모양을 `stage.mjs:70` 한 곳에만 두었다. `node --check` 둘 다 0, `console-commands` **5/5 통과**, `/stage/status` 모양은 그대로다.
- **IR-04(문서만)**: `docs/review/plans/F-04-15-stage.md` `## 시험 결과`의 바탕을 `e7a952e9d`(R-979 0063·8081 고침 뒤)로, 전체 ops 6실패·`EADDRINUSE` 문단을 "8081 20/20 통과, 3파일 훅 시간 초과(환경)만"으로 고쳤다. 원래 실행 시각·명령·통합 12/12·무대 6/6 기록은 남겼다.
- **IR-03(예산)**: `tools/web-checks`에서 `node seed-css/build.mjs`(앱 다섯 운영·PoC 빌드) → `pnpm exec playwright test -c playwright.budgets.config.mjs --project=js -g "관제 콘솔"` → **1/1 통과**. `관제 콘솔` `/` **7.5kB**(gzip, 스크립트 1개) ≤ 예산·한도 250kB. `budgets/js-baseline.json`은 바뀌지 않았다(diff 0). 화면 변경은 `scr-046` 게으른 청크 안이라 첫 JS 밖이다.
- **그 밖 게이트**: `turbo run typecheck --filter=@peaket/ops-svc --filter=@peaket/console-host` 19/19, `pnpm lint` 0, `contracts gen:check` 통과(생성물 같음), `api-client test` 123/123, `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 26(기존 것만), `ledger --batch F-04-15` 12항목·ID만 0·빈칸 0, `ledger --check` 통과, `release-scope --check` 통과. openapi·`packages/contracts`·`packages/api-client`·게이트웨이 라우트는 고치지 않았다(diff 0).
- **역할 검사(구현 커밋 뒤)**: `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` → A 묶음에서 남는 것은 `[구성] Review-Of: impl review 커밋이 없다` 하나다(구현 리뷰 전 기대). 다른 `[구성]`·`[차례]`·`[꼬리말]`·`[시험 파일]` 실패는 없다.
- **IR-01(문서 시점 정정, 시험 없음)**: `docs/review/plans/F-04-15-stage.md` `## 시험 결과`의 환경 줄에 실행 당시 바탕 `3b7658b9c`와 현재 가지 바탕 `40a6bdbfc`를 나눠 적고, 임시 0063 고침 줄을 "실행 당시 바탕 기준"으로 밝혀 R-979(`e7a952e9d`, 0063 고침 `947b8a2c6` 포함) 뒤에는 필요 없다고 고쳤다. 기록 수치·통합 12/12·무대 6/6은 그대로다. 문서만 고쳤고(`git diff --cached --name-only`가 계획 파일 둘), `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 26, `git diff --check` 0을 확인했다. `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`는 통과했다(문서만 바꾼 이 구현 커밋은 코드 고침으로 세지 않아, 마지막 코드 고침 `a225591df` 뒤 구현 리뷰 `c4e2a5f31`이 차례를 채운다).

## 기록

- **기록 담당(2026-12-10, `ses_da46088ccffelAzvOUOn1DmkNS`, deepseek-v4.1-flash)**: 이 doc 커밋 하나로 `docs/PROGRESS.md` R-989(F-04-15-cleanup, A, LCH-310), `docs/BUILD_ORDER.md` F-04-15 행 비고·LCH-310 단계 줄 꼬리, `docs/lanes/lane6-cleanup.md`의 IR-02~06 닫힘 표시와 남은 몫, 이 절을 담았다. 가장 오래된 진행 로그 R-984·R-985는 `docs/progress-archive.md`로 옮겨 `docs/PROGRESS.md`를 40,960바이트 아래(39,503바이트)로 지켰다. 코드·시험·계약·생성물·`deploy/`·`infra/`·`loadtest/`는 바꾸지 않았다.
- **닫힌 것**: IR-02(시드·제품 `ACTION_REQUESTED.detail.eventId`, `F04C ①`~`③`), IR-05(목록 `['PENDING_APPROVAL','FAILED']`·FAILED 안내 글·상세 링크, `F04C ④`~`⑦`), IR-06(`FRAUD_OFF` 한 곳), IR-04(F-04-15-stage `## 시험 결과`의 바탕·전체 ops 수), IR-03(관제 첫 JS 7.5kB ≤ 250kB, `js-baseline.json` 불변). 구현 리뷰 IR-01도 닫혔다.
- **남은 것**: 사람 브라우저 확인/T2(예정, 아직 없음)와 T4 운영 그래프 원천뿐이다. 그래서 LCH-310은 `[ ]`, F-04-15는 `일부 완료`이고, `docs/release/v1-scope.md`·`v1-scope.json`의 F-04-15 상태(`일부 완료`·frozen-local)는 바꾸지 않았다.
- **게이트(2026-12-10, 이 작업 폴더)**: `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 26(기존 것만), `node tools/ci/ledger.mjs --batch F-04-15` 12항목·ID만 0·빈칸 0·`--check` 통과, `node tools/ci/release-scope.mjs --check` 통과(기능 118·release 39·frozen-local 79), `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` 통과. `records.mjs --check`는 이 가지에 아직 없는 R-989 행을 요구하므로 정합 표·`00-summary`는 열차 합치기 뒤로 미룬다(R 번호는 계획 §7의 R-989를 그대로 쓴다).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_da5058ec0ffezh0CIbpc9eVg9e | deepseek-v4.1-flash | 2026-12-09T22:33+09:00 | 2026-12-09T23:10+09:00 |
| test | ses_da4eeeb98ffers8iYXPsYXmxVY | deepseek-v4.1-flash | 2026-12-09T22:50+09:00 | 2026-12-09T23:27+09:00 |
| review | ses_da4c8fe1effeZsw5asu4tDP5ml | deepseek-v4.1-flash | 2026-12-09T23:29+09:00 | 2026-12-09T23:47+09:00 |
| impl | ses_da4b4fdb2ffeaiUaRSHKPGPnPi | deepseek-v4.1-flash | 2026-12-09T23:48+09:00 | 2026-12-10T00:33+09:00 |
| review | ses_da48f50c9ffeIMOl1BiiY2VSHG | deepseek-v4.1-flash | 2026-12-10T00:34+09:00 | 2026-12-10T01:10+09:00 |
| impl | ses_da46e7ebbffe0HlEBaWxHs4l4p | deepseek-v4.1-flash | 2026-12-10T01:12+09:00 | 2026-12-10T01:20+09:00 |

## 감독에게

1. **등급 A와 `Batch-Grade: A`**: 지시서는 꼬리말 넷(`Role`·`Agent-Session`·`Agent-Model`·`Batch`)을 주었지만, ADR-0381 결정 4·7이 A 기능의 첫 계획 커밋에 `Batch-Grade: A`를 요구하므로 이 커밋에 한 줄을 더했다. 꼬리말을 넷으로 고정하려면 등급을 B로 내리고 구현 리뷰를 빼야 하는데, 그러면 IR-02의 표 취소 `eventId`와 IR-05의 화면 동작 변경을 A 불변식에서 빼는 셈이라 권하지 않는다. 열차 통합 담당이 A 차례(시험 리뷰·구현 리뷰)를 계정에 넣어야 한다.
2. **IR-05 결정**: 목록 질의를 `['PENDING_APPROVAL','FAILED']`로 넓히고, FAILED 줄에 "실행 실패 · 상세에서 원인을 고친 뒤 같은 승인으로 다시 실행합니다"와 상세 링크를 둔다. 서버·계약·요약 열람(409)·이유/범위(422) 규칙은 그대로다. `awaitingMyApproval`은 서버가 FRAUD_ACTION에서 무시하므로 쓰지 않는다.
3. **IR-04 수치**: 바탕 `e7a952e9d`, 8081 시험 넷 20/20, 전체 ops 3파일 훅 시간 초과(환경)로 적었다. 근거는 `docs/lanes/lane6-cleanup.md:140`과 구현 리뷰 커밋 `034ae64ac` 본문이다. 실제 기록 담당이 다른 수치를 확인하면 그 값으로 고친다.
4. **IR-03 명령**: `tools/web-checks`에서 `node seed-css/build.mjs` 뒤 `pnpm exec playwright test -c playwright.budgets.config.mjs --project=js -g "관제 콘솔"`이다. 앱 다섯 운영 빌드가 필요해 시간이 걸린다. 못 돌리면 "미실행"과 게으른 `scr-046` 청크 근거만 남기고 새 예산 기능은 만들지 않는다.
5. **IR-06 시험 없음**: 쓰이지 않는 export를 지우는 구조 변경이라 새 시험을 만들지 않는다. `node --check`와 `console-commands` 회귀가 증거다. 구현 커밋 본문에 그 까닭을 한 줄로 남긴다.
6. **`F04C ④`는 빨간 시험이 아니다**: 서버가 이미 `status=FAILED`를 지원하므로 구현 전에도 통과한다. 화면이 기대는 계약을 고정하는 회귀이고, `## 실패 확인`에 "통과(회귀 고정)"로 적는다. 이 시험을 억지로 실패시키려고 서버 기본값을 바꾸지 않는다.
7. **열차 경계**: F-07-15 결제 파일과 K5 `tools/local/e2e`는 건드리지 않았다. 이 계획 커밋은 계획 파일 하나만 바꾼다. 합치기·푸시는 하지 않았다.
8. **IR-05 목록 위치(시험 담당 확인)**: 계획 §4 ⑦은 `/cs/approvals`를 적었지만, 실행 실패 줄이 사라지는 목록은 승인 상세 위의 `FraudApprovalPage.tsx` 목록이다. `/cs/approvals` 일반 목록은 FRAUD_ACTION 행과 `/cs/approvals/{id}` 링크를 이미 보여 준다(그래서 ⑬의 `openDetail`도 돈다). ⑲는 `FraudApprovalPage` 목록에서 FAILED 줄·상태 라벨·안내 글·상세 링크를 보고, `/cs/approvals`에서 그 링크를 눌러 상세로 돌아오는 길을 함께 본다. 구현은 계획 §3의 `FraudApprovalPage.tsx` 한 파일만 고치면 된다(일반 목록에 안내를 더하려면 §3 파일 표에 `ConnectedPage.tsx`를 더해야 한다).
