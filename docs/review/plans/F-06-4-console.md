# F-06-4-console 계획 — 남용 표시 관제 콘솔 화면

- **무엇**: 기능 F-06-4(고객·CS·법정, A등급, GAT-310)의 남은 콘솔 화면 몫이다. `docs/BUILD_ORDER.md` F-06-4 줄이 남긴 "남용 표시 콘솔 화면, Q-T59 ⑦ 부하" 가운데 **화면만** 한다. Q-T59 ⑦ 로컬 k6 부하는 이 묶음 밖이다.
- **바탕**: `D:\ticketpass-opencode-F-06-4`, 가지 `feature/lane2-F-06-4-console`, 기준 `origin/develop` `34f83b34c`. 백엔드는 F-06-4 T1(R-869, ADR-0422)까지 `develop`에 있다.
- **정본**: `docs/design/d5-screen-blueprint.md` §7.6(SCR-045 CS 처리함, 특히 '남용 표시'·'소명' 행)·§7.7(SCR-046 승인 업무), `docs/planning/04-ia-flows-screens.md` SCR-045·SCR-046, `docs/features/transfer-refund.md` §3.2·§7.1·§7.4·§11 R-T13, `docs/api/openapi.yaml` `ApprovalRequest`·`CsCase`·`CsCaseDetail`, `docs/api/asyncapi.yaml` `CaseRequested.kind`, ADR-0422 결정 3·4. 값은 이 파일에 옮기지 않고 위치를 가리킨다.
- **금지**: `docs/BUILD_ORDER.md`·`docs/PROGRESS.md`·장부·기록 커밋은 감독이 한다. 이 계획 커밋은 `docs/review/plans/F-06-4-console.md`만 바꾼다. 코드·시험·계약 생성물은 이 역할에서 만들지 않는다. Docker·kind·k6·브라우저를 쓰지 않는다.

## 1. 지금 있는 것과 남은 몫

### 1.1 이미 있는 것

| 층 | 있는 것 | 화면에 미치는 것 |
| --- | --- | --- |
| ops-svc | `ABUSE_FLAG` CS 건 수용, `BOOKING_RESTRICTION` 승인 업무 생성·확인·반려·재실행·소명 풀기, 두 곳 반영 대기·`EXECUTION_DEADLINE` 실패, 건 시스템 해결 (ADR-0422, `services/ops-svc/src/modules/investigations/application/abuse-restrictions.ts`) | 화면은 새 API 없이 기존 승인·CS 건 경로만 읽고 쓴다 |
| 승인 화면 모델 | `ApprovalKind`에 `BOOKING_RESTRICTION`, `KIND_LABELS`에 '예매 제한', `approvalViewOf`가 이 종류를 받는다 (`apps/console-host/src/pages/cs-approvals/model/live.ts`) | 종류 이름과 값 해석은 이미 된다 |
| 승인 화면 카드 | `ApprovalCard`의 `default`가 `ApprovalSummary`를 그린다 (`apps/console-host/src/pages/cs-approvals/ui/cards.tsx`) | **임시 카드**다. `금액 0원`, `승인 없음`(requiredApprovals 1), 대상 UUID만 보이고 갈래·기간·소명·연결·전용 행동이 없다 |
| 승인 화면 상세 | 일반 승인·반려·철회, 수동 '재인증 토큰' 입력 (`apps/console-host/src/pages/cs-approvals/ui/ConnectedPage.tsx`) | 기능은 되지만 d5 §7.7의 재인증 대화상자·역할 안내·전용 문구가 아니다 |
| CS 처리함 모델 | `KIND_LABELS`에 `ABUSE_FLAG`, 종류 필터 `FILTER_KINDS`, `canActOn` (`apps/console-host/src/pages/cs-inbox/model/live.ts`) | 이름표는 있으나 **필터에 `ABUSE_FLAG`가 없고**, 상세는 일반 건과 같아 수동 '해결로 닫기'가 보인다 |
| CS 처리함 화면 | 목록·상세·배정·진행·해결, 추가 검증 이의·후기·시스템 잘못 환불 패널 (`apps/console-host/src/pages/cs-inbox/ui/ConnectedPage.tsx`) | `ABUSE_FLAG`·남용 소명 전용 패널과 승인 연결이 없다 |
| 시험 | `cs-approvals/model/live.test.mjs`는 `BOOKING_RESTRICTION` 이름표를 아직 단언하지 않고, `cs-inbox/model/live.test.mjs`의 `R-T51 ①`은 `FILTER_KINDS`를 받는 종류 18개와 같다고 단언한다(그 18개에 `ABUSE_FLAG`가 없다) | 화면을 바꾸면 이 두 시험의 기대값을 함께 고쳐야 한다 |

### 1.2 판정: 새 화면이 아니라 전용 카드·패널·행동이다

- SCR-046은 generic 카드가 이미 그리지만 업무에 쓸 수 없다. `BOOKING_RESTRICTION`의 `requiredApprovals`는 서버가 1로 주므로 generic `quorumLabel(1)`이 '승인 없음'이 되고, `amount`는 0이다. `targetRef`는 남용 표시 건 ID 또는 소명 ID라 화면에 그대로 두면 무슨 업무인지 알 수 없다.
- SCR-045는 `ABUSE_FLAG` 건이 목록에 나올 수는 있으나 필터에 없고, 상세는 `category` 원값(`CANCEL_COUNT`)과 일반 해결 단추를 보인다. 이 건은 시스템이 확인 결과로 닫으므로 사람이 직접 닫는 단추를 두면 안 된다.
- 그래서 이 묶음은 **전용 카드 + 전용 판단 판 + CS 처리함 전용 패널 + 필터/연결**만 더한다. 새 라우트·새 API·새 계약 필드·백엔드 변경은 없다. `BUILD_ORDER`의 한 줄이 말하는 것보다 실제 남은 양은 작다.

## 2. 화면 계약

### 2.1 SCR-046 `/cs/approvals/:approvalId` — `BOOKING_RESTRICTION`

`GET /v1/ops/approval-requests/{approvalId}`의 `ApprovalRequest`만 쓴다. 두 갈래는 `reasonCode`로 가른다.

| 갈래 | `reasonCode` | `targetRef`의 뜻 |
| --- | --- | --- |
| 남용 표시 확인(걸기) | `ABUSE_FLAG` | `ABUSE_FLAG` CS 건 ID |
| 예매 제한 소명 확인(풀기) | `APPEAL` | `APPEAL` CS 건의 `targetRef`인 소명 ID |

| 자리 | 보이는 값 | 출처·규칙 |
| --- | --- | --- |
| 종류 | 배지 '예매 제한' + 갈래 이름 '남용 표시 확인' / '예매 제한 소명 확인' | `kind`, `reasonCode` |
| 상태 | `statusOf`의 한국어 + 상태별 결과 문장 | `status`, `closeReason` |
| 대상 | `남용 표시 건 열기` 링크(`/cs/inbox/{targetRef}`) 또는 `소명 건 목록 열기` 링크(`/cs/inbox?kind=APPEAL`)와 ID(mono) | `targetRef`; 승인 화면에는 팬 계정 ID가 실리지 않는다(서버 `AbuseRestrictions.view`) |
| 사유 범주 | '고객 취소 수' / '소명 인정' | `reasonCode` |
| 요청 사유 | 서버가 준 `reasonText` 한 줄(남용 표시는 '지난 30일 고객 취소 50장' 기준 문구) | `reasonText` |
| 요청 | '시스템 · {KST}' | `requestedBy.role === 'system'`이면 계정 ID를 그리지 않는다 |
| 확인 | 'CS 책임자 1명' + 확인 뒤에는 '확인자 {adminAccountId}' | `requiredApprovals`(1)·`approvals`; generic '승인 없음' 배지는 쓰지 않는다 |
| 승인 기한 | `dueAt` KST | `dueAt` |
| 제한 기간·소명 기한 | 승인 전에는 실제 값을 그리지 않는다. 안내 문장에만 '승인하면 30일 제한·소명 기한 3일[가정]'과 '실제 값은 승인 뒤 팬 화면의 제한 상태에서 확인'을 둔다 | ADR-0422 결정 4. `ApprovalRequest`에 실행 결과 기간·소명 기한 칸이 없다(§6 열린 질문) |
| 금액 | **보이지 않는다** | `amount`는 이 종류에서 의미가 없다 |
| 개인정보 | 팬 이름·전화·계좌·CI/DI·결제수단·증빙 파일은 **보이지 않는다** | 서버 `ApprovalRequest`에 없고, 화면도 읽지 않는다 |

**상태별 결과 문장(화면이 정하는 글)**

| 상태 | 남용 표시 확인 | 소명 확인 |
| --- | --- | --- |
| `PENDING_APPROVAL` | '확인을 기다립니다. 확인 전에는 예매할 수 있습니다.' | '소명을 기다립니다. 받아들이면 제한이 풀리고, 반려하면 유지됩니다.' |
| `EXECUTING` | '두 곳(queue·purchase)에 반영을 기다리는 중입니다. 반영되면 시스템이 완료로 바꿉니다.' | 같다 |
| `DONE` | '예매 제한을 걸었습니다. 기간·소명 기한은 팬 화면의 제한 상태에 보입니다.' | '예매 제한을 풀었습니다.' |
| `FAILED`(`closeReason` `EXECUTION_DEADLINE`) | '처리 기한이 지나 실행하지 못했습니다. 원인을 고친 뒤 승인 기한 안에 다시 확인할 수 있습니다.' | 같다 |
| `FAILED`(그 밖) | '실행하지 못했습니다. 원인을 고친 뒤 승인 기한 안에 다시 확인할 수 있습니다.' | 같다 |
| `REJECTED` | '확인을 반려했습니다. 예매 제한은 바뀌지 않았습니다.' | '소명을 반려했습니다. 예매 제한은 유지됩니다.' |
| `EXPIRED` | '승인 기한이 지나 만료되었습니다. 남용 표시 건은 열린 채 남습니다.' | '승인 기한이 지나 만료되었습니다. 소명 건은 열린 채 남습니다.' |

**행동과 역할**

- 승인(확인)과 반려는 **`cs_lead`만** 한다. 서버 `canApprove`가 참이고 `status`가 `PENDING_APPROVAL`·`FAILED`일 때만 단추를 그린다. `cs_agent`·operator·commander에게는 '예매 제한 확인은 CS 책임자(cs_lead)만 합니다.' 안내만 둔다.
- 승인은 `ReauthDialog`(`act="APPROVAL"`)로 재인증한 뒤 `X-Reauth-Token`과 `If-Match`를 실어 기존 `POST /v1/ops/approval-requests/{approvalId}/approvals`를 부른다. 본문 `reason`은 선택이다(1~1,000자).
- 반려는 사유가 필수다. 빈 사유면 보내지 않고 오류 요약으로 초점을 옮긴다. 기존 `POST …/rejections`에 `If-Match`를 싣는다. 반려에는 재인증을 요구하지 않는다(서버 경로 그대로).
- 철회 단추는 두지 않는다. 요청자가 시스템이라 철회할 사람이 없다(서버도 403).
- 승인 성공 문구: '확인했습니다. 두 곳에 반영되면 완료됩니다.' / '소명을 받아들였습니다. 두 곳에 반영되면 완료됩니다.'
- 반려 성공 문구: '반려했습니다. 예매 제한은 바뀌지 않았습니다.'

### 2.2 SCR-045 `/cs/inbox` — `ABUSE_FLAG` 건

`GET /v1/ops/cases`·`GET /v1/ops/cases/{caseId}`의 `CsCase`만 쓴다.

| 자리 | 보이는 값 | 규칙 |
| --- | --- | --- |
| 종류 필터 | '남용 표시' | `FILTER_KINDS`에 `ABUSE_FLAG`를 더한다. 서버가 받는 종류와 같아야 한다 |
| 목록 행 | 종류·대상(계정 ID)·기한 배지·상태 | 기존 행 그대로. 대상은 내부 계정 UUID이며 이름·전화가 아니다 |
| 상세 제목 | '남용 표시 확인' | `kind === 'ABUSE_FLAG'` |
| 사유 범주 | '고객 취소 수' | `category === 'CANCEL_COUNT'`; 모르는 값은 원값을 그대로 두지 않고 '—' |
| 안내 | '지난 30일 고객 취소 50장 이상으로 표시된 계정입니다. 시스템은 표시만 하고, CS 책임자가 확인해야 예매 제한이 걸립니다. 확인 전에는 예매할 수 있습니다.' | d5 §7.6 '남용 표시' 행, ADR-0422 결정 4 |
| 대상 | 계정 UUID(mono) + `팬 조회` 링크(`/customers/{targetRef}`) | CS 담당자·operator·commander만 쓰는 기존 팬 조회 경로. 이름·전화는 팬 조회에서 사유를 적어야 열린다 |
| 기한 | 기존 `dueText`(결과 1영업일) | `resultDueAt`·`dueState` |
| 확인 승인 | `확인 승인 업무 열기` 링크(찾으면 `/cs/approvals/{approvalId}`, 못 찾으면 `/cs/approvals`) | `listOpsApprovalRequests`에서 `kind === 'BOOKING_RESTRICTION' && targetRef === caseId`인 열린 승인을 찾는다(§3.2) |
| 결과 | `resultNote`가 있으면 그대로 보인다(기존 상세의 '결과 메모') | '이미 예매 제한 중이라 확인 요청을 만들지 않음'·'남용 기준을 확인해…'·'…반려해…'는 서버가 쓴 글이다 |
| 행동 | **일반 배정·진행·해결 단추를 두지 않는다.** '이 건은 확인 결과에 따라 시스템이 닫습니다.' | 이 건은 시스템 해결이다. `canActOn`에서 `ABUSE_FLAG`를 시스템 관리 종류로 뺀다 |
| 역할 안내 | `cs_agent`: '확인과 제한 걸기는 CS 책임자(cs_lead)가 승인 업무에서 합니다.' / operator·commander: 'CS 책임자가 확인합니다.' / `cs_lead`: 확인 링크 | d5 §7.6, ADR-0422 결정 4 |

### 2.3 SCR-045 `/cs/inbox` — 남용 제한 소명(`APPEAL`)

- `kind === 'APPEAL'`이고 `category === 'RESTRICTION'`이고 `assignee === null`인 건을 남용 제한 소명으로 본다. `FRAUD_CASE` 소명은 `category`가 다르고 조사관 `assignee`가 있으므로 이 패널을 그리지 않는다.
- 상세 제목 '예매 제한 소명'. 안내: '기한 안에 들어온 소명입니다. 인정·반려는 CS 책임자가 승인 업무에서 합니다. 이 건은 결정 뒤 시스템이 닫습니다.'
- 보이는 값: 소명 ID(`targetRef`), 접수 시각(`createdAt`), 결과 기한(`resultDueAt`), 상태. 소명 본문은 ops `CsCase`에 없으므로 이 화면에서 읽지 않는다(계약에 없다).
- `소명 확인 승인 업무 열기` 링크: `listOpsApprovalRequests`에서 `kind === 'BOOKING_RESTRICTION' && targetRef === appealId`인 열린 승인을 찾는다. 없으면 `/cs/approvals`.
- 일반 '해결로 닫기'·배정·진행 단추를 두지 않는다. 결정은 승인 업무에서만 한다.
- `?kind=APPEAL` 링크로 들어오면 종류 필터를 '소명'으로 연다. `ConnectedPage`가 첫 `kind` 질의 값을 `FILTER_KINDS` 안에서만 받는다.

### 2.4 숨김·노출 경계

- 승인 화면에는 팬 계정 ID가 실리지 않는다(서버 `AbuseRestrictions.view`가 `targetAccountId`를 빼고 `targetRef`만 준다). 화면은 `targetRef`만 쓴다.
- CS 화면에는 내부 계정 UUID가 보인다. 이것은 팬 이름·전화가 아닌 내부 식별자이고, 기존 CS 처리함의 다른 대상 ID와 같은 방식이다. 이름·전화·계좌·CI/DI·결제수단·증빙 파일은 어느 새 화면에도 싣지 않는다.
- 서버 글(`reasonText`·`resultNote`)은 글자 노드로만 그린다. `dangerouslySetInnerHTML`·`localStorage`·`sessionStorage`·`indexedDB`를 쓰지 않는다(기존 규칙 그대로).

## 3. 데이터·호출·구현 경계

### 3.1 쓰는 계약

- `ApprovalRequest`: `approvalId`·`kind`·`targetRef`·`reasonCode`·`reasonText`·`status`·`requestedBy.role`·`requestedAt`·`dueAt`·`canApprove`·`approvals`·`closeReason`·`version`.
- `CsCase`/`CsCaseDetail`: `caseId`·`kind`·`targetRef`·`category`·`status`·`assignee`·`resultDueAt`·`dueState`·`createdAt`·`resolvedAt`·`resultNote`·`version`.
- `GET /v1/ops/approval-requests`(목록, `status` 배열·`limit`)와 `GET /v1/ops/approval-requests/{id}`, 기존 승인·반려 경로.
- `GET /v1/ops/cases`·`GET /v1/ops/cases/{caseId}`. 새 호출은 없다. cs-inbox가 이어진 승인을 찾기 위해 승인 목록을 한 번 더 읽는 것만 더한다.

### 3.2 이어진 승인 찾기(서버 변경 없이)

- CS 상세가 `ABUSE_FLAG`이거나 남용 소명일 때 `listOpsApprovalRequests({ status: ['PENDING_APPROVAL', 'EXECUTING', 'FAILED'], limit: 100 })`를 한 번 부른다.
- 응답 `items`에서 `kind === 'BOOKING_RESTRICTION'`이고 `targetRef === approvalTargetOf(c)`인 첫 줄을 고른다. `approvalTargetOf(c)`는 `ABUSE_FLAG`이면 `c.caseId`(승인 업무의 `targetRef`가 남용 표시 건 ID다), 남용 소명이면 `c.targetRef`(소명 ID)이고 그 밖의 건은 `null`이다. 없거나 호출이 실패하면 `null`로 두고 `/cs/approvals` 링크를 보인다.
- 한계: 목록 API는 `kind` 질의를 받지만 서버 `approvals.controller.ts`가 그 값을 라우터에 넘기지 않아 실제로는 종류를 거르지 않는다(§6 열린 질문). 그래서 화면이 직접 거른다. 열린 승인이 100건을 넘으면 못 찾을 수 있고, 그때는 fallback 링크를 쓴다. 이 한계 때문에 화면이 승인 ID를 해시로 계산하지 않는다(서버 ID 규칙을 화면에 복제하지 않는다).

## 4. 손댈 파일

- **승인 화면(SCR-046)**
  - `apps/console-host/src/pages/cs-approvals/model/booking-restriction.ts`(새): `restrictionSummaryOf`, `restrictionDecisionOf`, `restrictionErrorOf`, `restrictionApprovalOf`(목록에서 대상으로 찾기), `restrictionApproveBody`·`restrictionRejectIssue`(사유 검사). `ApprovalView`·`Actor` 타입은 같은 페이지 `model/live.ts`에서 가져온다.
  - `apps/console-host/src/pages/cs-approvals/ui/BookingRestrictionCard.tsx`(새): 전용 카드. `ApprovalSummary`를 쓰지 않는다. `view`(`ApprovalView`)를 받아 `restrictionSummaryOf` 값으로 그리고 `Link`로 대상에 잇는다.
  - `apps/console-host/src/pages/cs-approvals/ui/BookingRestrictionActions.tsx`(새): 판단 사유·승인·반려 단추와 역할/상태 안내. `summary`·`decision`·`role`·`busy`·`reason`·`rejectReason`과 `onReason`·`onRejectReason`·`onApprove`·`onReject` 소품을 받는다. API를 직접 부르지 않는다.
  - `apps/console-host/src/pages/cs-approvals/ui/cards.tsx`: `ApprovalCard`의 `switch`에 `BOOKING_RESTRICTION`을 더한다. 카드가 `null`을 돌려주면 기존 `ApprovalSummary`로 되돌린다.
  - `apps/console-host/src/pages/cs-approvals/ui/ConnectedPage.tsx`: `restrictionSummaryOf` 결과를 `restriction`에 둔다. generic `quorumLabel`·`evidenceOf`·수동 재인증 토큰·철회·일반 승인/반려 단추는 `!restriction`일 때만 그린다. `restriction` 분기에서 전용 카드·판을 그리고 `ReauthDialog`를 이 종류에도 연다. `approve`·`reject`에 `restriction` 갈래를 더한다.
- **CS 처리함(SCR-045)**
  - `apps/console-host/src/pages/cs-inbox/model/abuse-flag.ts`(새): `abuseFlagPanelOf`, `abuseAppealPanelOf`, `needsApprovalLink`, `approvalTargetOf`(`ABUSE_FLAG`이면 `c.caseId`, 남용 소명이면 `c.targetRef`, 그 밖은 `null`), `relatedApprovalOf`, `abuseCategoryLabel`.
  - `apps/console-host/src/pages/cs-inbox/ui/AbuseFlagPanel.tsx`(새): 남용 표시·남용 소명 패널. `panel`(모델 결과) 소품을 받고 링크·안내·역할 문구만 그린다.
  - `apps/console-host/src/pages/cs-inbox/model/live.ts`: `FILTER_KINDS`에 `ABUSE_FLAG`, `canActOn`에서 `ABUSE_FLAG`를 시스템 관리 종류로 제외(작은 `SYSTEM_MANAGED_KINDS` 집합). `kindFilterOf(values)`는 첫 값만 `FILTER_KINDS` 안이면 돌려주고 아니면 `''`를 돌려준다(`?kind` 해석).
  - `apps/console-host/src/pages/cs-inbox/ui/ConnectedPage.tsx`: `kindFilterOf`로 `?kind=` 첫 필터, 상세의 이어진 승인 조회, `abuseFlagPanelOf`/`abuseAppealPanelOf` 결과를 `abusePanel` 하나로 두고 `AbuseFlagPanel` 렌더, 패널이 있는 건은 generic 배정·진행·해결 영역을 `!abusePanel`일 때만 그린다.
- **시험**: 아래 §5. 기존 `cs-inbox/model/live.test.mjs`, `cs-approvals/model/live.test.mjs`, `cs-inbox/ui/wiring.test.mjs`의 기대값을 함께 고친다.
- **문서**: 이 계획만. `docs/BUILD_ORDER.md`·`docs/PROGRESS.md`·장부·기록은 건드리지 않는다.

## 5. 시험 계획(로컬 전용)

브라우저·Docker·kind·k6를 쓰지 않는다. 순수 모델 시험은 `node --test`가 `.ts`를 타입 지우기로 읽고, 화면 시험은 기존 `board.test.resolve.mjs` 같은 esbuild 가져오기 갈고리로 `react-dom/server`에서 그린다. 새 모델·컴포넌트 파일이 아직 없을 때 '모듈을 못 읽음'으로 끝나지 않게, 시험은 `await import(...).catch(() => ({}))` 뒤 `need(name)`으로 그 이름의 부재를 단언한다(기존 F-06-7 시험의 `need` 꼴과 같다).

| 파일 | 시험 이름(초안) | 단언 | 기준 트리 실패 까닭 |
| --- | --- | --- | --- |
| `cs-approvals/model/booking-restriction.test.mjs`(새) | `R-T13 ② 남용 표시 확인 카드는 대상·사유 범주·요청 시스템·CS 책임자 1명·기한을 보이고 금액·팬 개인정보는 없다` | `restrictionSummaryOf`의 제목·대상 링크·`reasonText`·'시스템'·'CS 책임자 1명'·KST 기한. `0원`·`승인 없음`·계정 ID가 없다 | `restrictionSummaryOf`가 없다 |
| 같음 | `R-T13 ② 소명 확인 카드는 소명 ID와 소명 건 목록 링크를 보이고 실제 기간·기한 값을 만들지 않는다` | `targetHref`가 `/cs/inbox?kind=APPEAL`, 안내에 30일·3일[가정]과 '실제 값은 승인 뒤'가 있다. `endsAt` 같은 없는 값을 그리지 않는다 | 같음 |
| 같음 | `R-T13 ② 상태별 결과 글은 PENDING·EXECUTING·DONE·FAILED(EXECUTION_DEADLINE)·REJECTED·EXPIRED를 가른다` | 상태마다 서로 다른 문장, `closeReason` `EXECUTION_DEADLINE`만 '처리 기한' 문장 | 같음 |
| 같음 | `R-T13 ④ 확인·반려는 cs_lead이면서 서버 canApprove가 참이고 열린 상태일 때만이다` | `cs_lead` 참, `cs_agent`·operator·commander·viewer 거짓, `DONE`·`EXPIRED` 거짓, `FAILED` 참 | `restrictionDecisionOf`가 없다 |
| 같음 | `R-T13 ③ 반려는 사유가 비면 보내지 않고 승인 사유는 선택이다` | `restrictionRejectIssue('')`·공백은 오류, 승인 본문은 빈 사유 허용 | `restrictionRejectIssue`/`restrictionApproveBody`가 없다 |
| 같음 | `R-T13 ② 목록에서 targetRef가 같은 BOOKING_RESTRICTION 하나를 찾고 모르는 줄은 버린다` | 섞인 목록에서 정확한 승인 ID, 다른 종류·다른 대상·깨진 줄 무시 | `restrictionApprovalOf`가 없다 |
| 같음 | `R-T13 ④ 오류는 403 역할·재인증, 409 이미 처리·만료, 412 먼저 고침으로 읽는다` | `approval-role-required`·`reauth-required`·`approval-not-pending`·`approval-expired`·412 | `restrictionErrorOf`가 없다 |
| `cs-approvals/ui/booking-restriction-wiring.test.mjs`(새) | `R-T13 ② ConnectedPage는 BOOKING_RESTRICTION에 전용 카드·판을 쓰고 금액·일반 승인 입력을 쓰지 않는다` | 카드·판을 `renderToString`으로 그려 제목·대상 링크·사유·시스템·CS 책임자 1명·기한·역할 안내를 보고, `0원`·`승인 없음`·`재인증 토큰`·철회 단추가 없다. 소스는 `!restriction`일 때만 generic `quorumLabel`·`evidenceOf`·수동 토큰·철회를 그리는 조건을 본다 | 전용 분기·컴포넌트가 없다 |
| 같음 | `R-T13 ④ 승인은 ReauthDialog(act APPROVAL)·X-Reauth-Token·If-Match를 쓰고 반려는 사유를 요구한다` | `<ReauthDialog act="APPROVAL">`, `'X-Reauth-Token'`, `ifMatchOf`, 승인 생성 앞 `restrictionApproveBody`, 반려 생성 앞 `restrictionRejectIssue`와 `return`, 반려 사유 칸 | 같음 |
| 같음 | `R-T13 ② 서버가 그린 전용 카드·판은 글자 노드이고 브라우저 저장소·innerHTML이 없다` | `renderToString` 결과 텍스트에 제목·링크·안내, 사유 글의 `<img>` 이스케이프, HTML에 `<script>` 없음, 소스에 저장소·`dangerouslySetInnerHTML` 없음 | 컴포넌트가 없다 |
| `cs-inbox/model/abuse-flag.test.mjs`(새) | `R-T13 ① 남용 표시 패널은 고객 취소 수·계정 참조·확인 승인 링크를 보이고 팬 이름·전화·결제 정보는 없다` | `abuseFlagPanelOf`의 제목·사유 범주·안내·`cs_lead` 링크, 숨김 값 부재 | `abuseFlagPanelOf`가 없다 |
| 같음 | `R-T13 ① cs_agent에게는 확인은 cs_lead가 한다는 안내만 있고 확인 단추가 없다` | 역할별 안내, `canManualAct === false` | 같음 |
| 같음 | `R-T13 ⑤ 남용 소명(APPEAL·RESTRICTION·담당 없음)은 승인 업무로 넘기고 일반 해결 단추를 두지 않는다` | `abuseAppealPanelOf` 참, `FRAUD_CASE`·담당 있음은 거짓 | `abuseAppealPanelOf`가 없다 |
| 같음 | `R-T13 ① 이어진 승인 찾기: targetRef가 같은 BOOKING_RESTRICTION만 고르고 없으면 null이다` | 섞인 승인 목록, 깨진 줄, 닫힌 상태 | `relatedApprovalOf`가 없다 |
| 같음 | `IR-01 이어진 승인 찾기 대상은 ABUSE_FLAG이면 건 ID(caseId), 남용 소명이면 소명 ID(targetRef)다` | `approvalTargetOf(CASE) === CASE.caseId`, `approvalTargetOf(APPEAL) === APPEAL.targetRef`, `FRAUD_CASE`·담당 있음·그 밖 종류·`null`은 `null` | `approvalTargetOf`가 없다 |
| `cs-inbox/ui/abuse-flag-wiring.test.mjs`(새) | `R-T13 ① ConnectedPage는 남용 표시·소명 패널이 있는 건의 일반 해결·배정 단추를 숨기고 승인 업무 링크를 둔다` | 패널을 `renderToString`으로 그려 제목·사유 범주·안내·팬 조회·승인 링크를 보고 일반 배정·진행·해결 단추가 없음을 본다. `relatedApprovalOf`에 `approvalTargetOf(c)`를 넘기고 `c.targetRef`를 직접 넘기지 않는다. 패널 글에 '이 건은 확인 결과에 따라 시스템이 닫습니다.'가 있다. generic 행동 영역은 `!abusePanel` 가드, 패널은 ops 갱신 호출 없음 | 패널·분기·`approvalTargetOf` 사용·시스템 종료 안내가 없다 |
| 같음 | `R-T51 ① ?kind=APPEAL 링크가 첫 kind 값을 FILTER_KINDS 안에서만 받아 종류 거르기를 소명으로 연다` | `kindFilterOf(['APPEAL','DISPUTE'])==='APPEAL'`, `['DISPUTE','APPEAL']==='DISPUTE'`, `['BAD','APPEAL']===''`, 빈 배열·모르는 값은 `''`. `ConnectedPage`가 `kindFilterOf`로 질의를 읽는다 | 질의 읽기·해석 함수가 없다 |
| 같음 | `R-T51 ⑥ 남용 표시 화면도 서버 글을 글자 노드로만 그리고 저장소를 쓰지 않는다` | 안내 글의 `<img>`가 요소가 아니라 글자로 남고, `dangerouslySetInnerHTML`·`localStorage`·`sessionStorage`·`indexedDB` 없음 | 새 파일이 없다 |
| 기존 `cs-inbox/model/live.test.mjs` | `R-T51 ① 종류 거르기는 받는 종류 열과 같은 집합이고 ABUSE_FLAG가 있다` | 기대 목록에 `ABUSE_FLAG` 추가, `canActOn('cs_agent','ABUSE_FLAG') === false` | `FILTER_KINDS`에 없고 `canActOn`이 참이다 |
| 같음 | `R-T51 ① ?kind 첫 값만 FILTER_KINDS 안에서 받는다` | `kindFilterOf`가 첫 값만 받고 마지막 값·모르는 값·빈 값은 `''` | `kindFilterOf`가 없다 |
| 기존 `cs-approvals/model/live.test.mjs` | `R-T13 ② 종류 이름에 BOOKING_RESTRICTION이 있다` | `kindLabel('BOOKING_RESTRICTION') === '예매 제한'`(이미 통과하는 지킴 시험) | 없음(기존 동작) |
| 기존 `cs-inbox/ui/wiring.test.mjs` | `R-T51 ① 남용 표시 화면은 승인 목록 호출을 더한다` | 생성 호출 목록에 `listOpsApprovalRequests` 추가, `fetch` 없음 | 호출이 없다 |

- **ID 근거**: `R-T13`(남용 표시·확인·반려·역할·소명)은 `docs/features/transfer-refund.md` §11, `R-T51`(CS 처리함 화면)은 같은 문서 §11이다. 새 ID를 만들지 않는다. `R-T34`·`R-T48`·`Q-T59`는 이 화면 묶음에 새로 닿지 않는다.
- **값**: 30일·3일[가정]·50장·30일 창은 ADR-0422 결정 4와 d5 §7.6의 값이고, 시험은 코드 상수가 아니라 그 문장을 근거로 적는다. 정확한 취소 장수는 계약에 없으므로 시험은 '50장 기준' 문구만 본다.
- **실행**:
  ```bash
  pnpm --filter @peaket/console-host exec node --test src/pages/cs-approvals/model/booking-restriction.test.mjs src/pages/cs-approvals/ui/booking-restriction-wiring.test.mjs src/pages/cs-inbox/model/abuse-flag.test.mjs src/pages/cs-inbox/ui/abuse-flag-wiring.test.mjs src/pages/cs-inbox/model/live.test.mjs src/pages/cs-approvals/model/live.test.mjs
  pnpm --filter @peaket/console-host test
  pnpm --filter @peaket/console-host typecheck
  pnpm lint
  python tools/doc-check/check_all.py
  ```
- 화면 시험은 기존 `apps/console-host/src/pages/dashboard/ui/board.test.resolve.mjs`를 `register`해 `.tsx`를 esbuild로 읽는다. 새 리졸버를 만들지 않는다.
- 브라우저 확인은 이 묶음에서 하지 않는다. d5의 시각 기준은 기존 카드·`kv`·`badge` 부품을 그대로 쓰는 선에서 지킨다.

## 6. 열린 질문·막는 것

1. **정확한 취소 장수와 산정 창**: `CsCase`는 `category: CANCEL_COUNT`만 주고, `ApprovalRequest`는 정적 `reasonText`만 준다. 화면은 '지난 30일 고객 취소 50장 이상' 기준 문구만 보이고 실제 장수(예: 51장)는 보이지 않는다. 실제 장수를 보이려면 `CsCaseDetail` 또는 `ApprovalRequest`에 `cancelCount`·`windowStart` 같은 칸을 더해야 한다. 이번 화면 묶음은 계약을 바꾸지 않는다. 소유자·감독이 원하면 다음 백엔드 묶음으로 넘긴다.
2. **제한 기간·소명 기한 실제 값**: `ApprovalRequest`에는 실행 결과의 `endsAt`·`appealDueAt`이 없다. 승인 전에는 값이 아직 없고, 승인 뒤에는 팬 화면 `GET /v1/booking-restrictions/me`와 ops DB에만 있다. 그래서 이 화면은 정책 문구만 보이고 실제 값을 그리지 않는다. 실제 값을 승인 화면에 보이려면 `ApprovalRequest`에 읽기 전용 `restrictionEndsAt`·`appealDueAt`을 더해야 한다(별도 계약 변경).
3. **승인 목록 `kind` 질의가 서버에서 무시된다**: openapi `GET /v1/ops/approval-requests`는 `kind`를 받지만 `services/ops-svc/src/modules/approvals/inbound/approvals.controller.ts`가 `q.kind`를 라우터에 넘기지 않고 `ApprovalRouter.list`에도 `kind`가 없다. 이 화면은 `status`만으로 목록을 받아 클라이언트에서 거른다. 서버 계약을 맞추는 일은 이 묶음 밖이며, 별도 백엔드 고침이 필요하다. 이 결함은 화면이 승인 ID를 해시로 계산하지 않는 이유이기도 하다.
4. **CS 건에서 승인으로 가는 직접 링크**: 계약에 `caseId → approvalId` 칸이 없어 목록에서 `targetRef`로 찾는다. 열린 승인이 100건을 넘으면 못 찾고 `/cs/approvals` fallback이 된다. 항상 정확한 링크가 필요하면 `CsCaseDetail`에 `relatedApprovalId`를 더하는 계약 변경이 필요하다.
5. **`requiredApprovals: 1`의 뜻**: `AbuseRestrictions.view`는 1을 주는데 generic `quorumLabel(1)`은 '승인 없음'이다. 이 화면은 generic 배지를 숨기고 'CS 책임자 1명'으로 따로 쓴다. 서버가 `requiredApprovals`를 2로 바꾸거나 `quorumLabel`의 뜻을 바꾸는 일은 하지 않는다. 다른 화면과 뜻이 섞이지 않는지 확인이 필요하다.
6. **`ABUSE_FLAG` 건의 수동 변경**: 화면은 배정·진행·해결 단추를 숨기지만 서버 `PATCH /v1/ops/cases/{caseId}`는 이 종류도 받을 수 있다. 화면만 막는 것으로 충분한지, 서버에서도 `ABUSE_FLAG` 일반 갱신을 409/403으로 막을지는 이 묶음 밖이다. d5는 시스템이 닫는다고만 적는다.
7. **남용 소명 판별**: `APPEAL`+`category RESTRICTION`+`assignee null`을 남용 소명으로 본다. `FRAUD` 제한 소명은 `category FRAUD_CASE`+조사관 `assignee`라 구분된다. 이 판별이 정본인지, 아니면 `CsCaseDetail`에 대상 종류(`reasonCode ABUSE`/`FRAUD`)를 실어야 하는지 확인이 필요하다.
8. **문구**: 새 화면 문구(§2)는 d5에 그림이 없는 자리라 계획 담당이 [가정]으로 정했다. '남용 표시 확인'·'예매 제한 소명 확인'·'확인했습니다. 두 곳에 반영되면 완료됩니다.'는 시험 리뷰에서 정본과 대조해 고정한다.

## 7. 비목표

- 백엔드·openapi·asyncapi·`packages/contracts`·`packages/api-client` 변경. 계약 생성물을 다시 내지 않는다.
- 새 화면·새 라우트·새 내비게이션. SCR-045·SCR-046의 기존 경로만 쓴다.
- Q-T59 ⑦ 로컬 k6 부하, 현장 확인 '부정 의심' → 남용 표시 사람 경로(d5 §7.6), 남용 제한 이메일·푸시 알림(core notify 종류 없음).
- 브라우저 확인, Docker·kind, 실제 기기·본인확인, 실제 queue·purchase와의 E2E. 그 몫은 별도 T2/T4.
- `FRAUD_ACTION` 카드·부정 거래 조사 화면·`VERIFICATION_APPEAL` 패널 변경.
- `docs/BUILD_ORDER.md`·`docs/PROGRESS.md`·장부·기록 커밋.

## 8. 차례와 완료의 정의

1. **계획(이 커밋)**: 화면 계약·파일·시험 목록·열린 질문을 고정한다. 커밋은 이 문서만.
2. **시험**: 시험 담당이 §5의 시험을 쓰고 기준 트리에서 실패를 본다. 모델·컴포넌트 파일이 없어도 `need()`로 '이름 없음' 실패가 나게 한다. `cs-inbox/model/live.test.mjs`·`cs-approvals/model/live.test.mjs`·`cs-inbox/ui/wiring.test.mjs`의 기대값을 함께 고친다.
3. **시험 리뷰**: 리뷰 담당이 §2의 화면 계약과 §5의 단언을 정본·d5·ADR-0422에 대조한다. 지적은 `RV-NN`으로 `## 리뷰`의 `### 시험 리뷰`에 적고, 시험 담당이 고친 뒤 고정한다.
4. **구현**: 계획·시험을 받은 구현 담당이 §4 파일을 만든다. 시험을 고치지 않는다. 구현 뒤 `### 구현 리뷰`에 `IR-NN`을 적고, A등급이므로 고친 곳을 다시 본다.
5. **완료의 정의**: §5의 새 시험이 모두 통과하고, `pnpm --filter @peaket/console-host test`·`typecheck`·`pnpm lint`·`python tools/doc-check/check_all.py`가 통과한다. 화면은 새 API·계약 생성물·브라우저 저장소를 쓰지 않고, 팬 이름·전화·계좌·CI/DI·결제수단·증빙 파일을 그리지 않는다. `GET /v1/ops/approval-requests`의 `kind` 무시 같은 서버 결함은 이 묶음의 완료 조건이 아니며 §6에 남긴다.

## 실패 확인

시험 담당 `opencode-f064-console-test`이 2026-12-05에 기준 트리 `34f83b34c`(작업 가지 머리 `105f7ae49`)에서 §5의 시험을 먼저 쓰고 돌렸다. 실행 명령은 §5의 것에 `src/pages/cs-inbox/ui/wiring.test.mjs`를 더한 아래 한 줄이다.

```bash
corepack pnpm --filter @peaket/console-host exec node --test src/pages/cs-approvals/model/booking-restriction.test.mjs src/pages/cs-approvals/ui/booking-restriction-wiring.test.mjs src/pages/cs-inbox/model/abuse-flag.test.mjs src/pages/cs-inbox/ui/abuse-flag-wiring.test.mjs src/pages/cs-inbox/model/live.test.mjs src/pages/cs-approvals/model/live.test.mjs src/pages/cs-inbox/ui/wiring.test.mjs
```

- 결과: **66개 시험, 45 통과, 21 실패**. 구문 오류·가져오기 오류로 끝난 시험은 없고, 모두 새 모듈·부품·필드가 없거나 기존 기대값이 달라서 실패했다.
- `cs-approvals/model/live.test.mjs`의 `R-T13 ② kindLabel('BOOKING_RESTRICTION') === '예매 제한'` 지킴 시험 1개는 기준 트리에서도 통과했다.

| 시험 | 기준 트리에서 실패한 까닭(실제) |
| --- | --- |
| `booking-restriction.test.mjs` 7개 | `booking-restriction.ts`가 없어 `need()`가 `restrictionSummaryOf`·`restrictionDecisionOf`·`restrictionRejectIssue`·`restrictionApproveBody`·`restrictionApprovalOf`·`restrictionErrorOf`를 '이름 없음'으로 잡았다. 모듈 부재로 시험 파일이 통째로 죽지는 않았다 |
| `booking-restriction-wiring.test.mjs` 3개 | `BookingRestrictionCard.tsx`·`BookingRestrictionActions.tsx`·`model/booking-restriction.ts`가 없고 `cards.tsx`에 `BookingRestrictionCard` 가져오기·`BOOKING_RESTRICTION` 분기가 없으며 `ConnectedPage`에 `act="APPROVAL"` 재인증 대화상자·전용 카드/판 참조가 없다. 서버 그리기 시험은 `BookingRestrictionCard` 부품 부재로 실패했다 |
| `cs-inbox/model/abuse-flag.test.mjs` 5개 | `abuse-flag.ts`가 없어 `need()`가 `abuseFlagPanelOf`·`abuseAppealPanelOf`·`relatedApprovalOf`·`needsApprovalLink`·`abuseCategoryLabel`을 '이름 없음'으로 잡았다 |
| `cs-inbox/ui/abuse-flag-wiring.test.mjs` 3개 | `AbuseFlagPanel.tsx`·`model/abuse-flag.ts`가 없고 `ConnectedPage`에 패널 가져오기·`listOpsApprovalRequests`·`needsApprovalLink`·`relatedApprovalOf`·`?kind=` 읽기와 `FILTER_KINDS` 검사가 없다. 글자 노드 시험은 `AbuseFlagPanel` 부품 부재로 실패했다 |
| 기존 `cs-inbox/model/live.test.mjs` `R-T51 ①` 1개 | `FILTER_KINDS`에 `ABUSE_FLAG`가 없어 받는 종류 집합 단언이 실패했고, `canActOn('cs_agent'/'cs_lead', 'ABUSE_FLAG')`가 참이다 |
| 기존 `cs-inbox/ui/wiring.test.mjs` 2개 | 생성 호출 목록에 `listOpsApprovalRequests`가 없고, cs-inbox 운영 소스 파일 목록에 `AbuseFlagPanel.tsx`가 없다. 나머지 배선 시험은 통과했다 |
| 기존 `cs-approvals/model/live.test.mjs` `R-T13 ②` | 지킴 시험 1개 통과(실패 확인 대상 아님, 계획 §5 표와 같다) |

- 실패한 21개는 모두 §5가 말한 새 동작(모듈·카드·패널·필터·호출)의 부재에서 나왔다. 시험을 통과시키려면 구현 담당이 §4의 파일을 만들고 `cs-inbox/model/live.ts`의 `FILTER_KINDS`·`canActOn`을 고쳐야 한다.
- Docker·kind·k6·브라우저·실제 네트워크는 쓰지 않았다.

### 시험 리뷰 RV-01~04 반영(2026-12-05)

시험 담당 `opencode-f064-console-test`이 시험 리뷰 RV-01~04를 고친 뒤 같은 일곱 파일 명령을 다시 돌렸다.

- 결과: **67개 시험, 45 통과, 22 실패**. 실패는 모두 새 모듈·부품·필드가 없어서이고, 구문·가져오기 오류로 끝난 시험은 없다. 새 시험 1개(`R-T51 ① ?kind 첫 값만 …`)가 늘어 67개다.
- RV-01: `restrictionDecisionOf`를 정확한 `{approve,reject}` 모양으로 `deepEqual`하지 않고 `approve`·`reject` 값과 `withdraw !== true`만 본다. `withdraw:false`를 돌려주는 구현도 통과한다.
- RV-02: `const reject = `, `disabled={busy || !rejectReady}`, `반려 사유(필수)`, `panel.heading`, `sp`/`searchParams` 이름 같은 소스 글자 단언을 없앴다. 카드·판·패널을 `renderToString`으로 그려 글·링크·단추·`disabled`를 보고, 반려 사유 검사는 반려 생성 호출 앞 `restrictionRejectIssue`와 `return`으로 본다.
- RV-03: 전용 카드·판·패널의 렌더 결과에 `승인 없음`·`0원`·`재인증 토큰`·철회 단추·일반 배정/진행/해결 단추가 없음을 단언한다. `ConnectedPage`는 generic `quorumLabel`·`evidenceOf`·수동 토큰·철회를 `!restriction`일 때만, 일반 배정·진행·해결을 `!abusePanel`일 때만 그리는지 본다.
- RV-04: `live.ts`의 `kindFilterOf`를 값으로 시험한다(첫 값만, `FILTER_KINDS` 밖·마지막 값·빈 값은 `''`). `ConnectedPage`가 `kindFilterOf`로 `?kind`를 읽는지도 본다.

| 시험 | 이번 트리에서 실패한 까닭(실제) |
| --- | --- |
| `booking-restriction.test.mjs` 7개 | `booking-restriction.ts`가 없어 `need()`가 `restrictionSummaryOf`·`restrictionDecisionOf`·`restrictionRejectIssue`·`restrictionApproveBody`·`restrictionApprovalOf`·`restrictionErrorOf`를 '이름 없음'으로 잡았다 |
| `booking-restriction-wiring.test.mjs` 3개 | `cards.tsx`에 `BookingRestrictionCard` 가져오기·분기가 없고, `BookingRestrictionCard.tsx`·`BookingRestrictionActions.tsx` 부품이 없다 |
| `abuse-flag.test.mjs` 5개 | `abuse-flag.ts`가 없어 `need()`가 `abuseFlagPanelOf`·`abuseAppealPanelOf`·`relatedApprovalOf`·`needsApprovalLink`·`abuseCategoryLabel`을 '이름 없음'으로 잡았다 |
| `abuse-flag-wiring.test.mjs` 3개 | `ConnectedPage`에 `AbuseFlagPanel` 가져오기·패널 분기·`kindFilterOf`가 없고 `AbuseFlagPanel.tsx` 부품이 없다 |
| 기존 `cs-inbox/model/live.test.mjs` `R-T51 ①` 1개 | `FILTER_KINDS`에 `ABUSE_FLAG`가 없고 `canActOn('cs_agent'/'cs_lead', 'ABUSE_FLAG')`가 참이다 |
| 기존 `cs-inbox/model/live.test.mjs` `R-T51 ① ?kind` 1개 | `live.ts`에 `kindFilterOf`가 없다 |
| 기존 `cs-inbox/ui/wiring.test.mjs` 2개 | 생성 호출 목록에 `listOpsApprovalRequests`가 없고 cs-inbox 운영 소스 파일 목록에 `AbuseFlagPanel.tsx`가 없다 |

- Docker·kind·k6·브라우저·실제 네트워크는 쓰지 않았다.

### 구현 리뷰 IR-01·IR-02 시험 보강(2026-12-05)

시험 담당 `opencode-f064-console-test`이 구현 리뷰 IR-01·IR-02의 시험을 더한 뒤 같은 일곱 파일 명령을 다시 돌렸다.

- 결과: **68개 시험, 66 통과, 2 실패**. 새 시험 1개(`IR-01 이어진 승인 찾기 대상은 …`)가 늘어 68개다. 실패 2개는 모두 새 동작·문장의 부재이고 구문·가져오기 오류로 끝난 시험은 없다.
- IR-01: `abuse-flag.test.mjs`의 `approvalTargetOf` 값 시험이 `approvalTargetOf`가 없어 실패했다. `abuse-flag-wiring.test.mjs`는 `ConnectedPage`가 `relatedApprovalOf`에 `c.targetRef`를 직접 넘기고 `approvalTargetOf(c)`를 쓰지 않는다고 함께 잡았다.
- IR-02: 같은 배선 시험이 남용 표시 패널 글에 '이 건은 확인 결과에 따라 시스템이 닫습니다.'가 없다고 잡았다(계획 §2.2).

| 시험 | 이번 트리에서 실패한 까닭(실제) |
| --- | --- |
| `cs-inbox/model/abuse-flag.test.mjs` `IR-01 이어진 승인 찾기 대상은 …` 1개 | `abuse-flag.ts`에 `approvalTargetOf`가 없다 |
| `cs-inbox/ui/abuse-flag-wiring.test.mjs` `R-T13 ① ConnectedPage는 …` 1개 | `relatedApprovalOf`에 `approvalTargetOf(c)`가 없고 `c.targetRef`를 직접 넘긴다(IR-01). 패널 글에 '이 건은 확인 결과에 따라 시스템이 닫습니다.'가 없다(IR-02) |

- Docker·kind·k6·브라우저·실제 네트워크는 쓰지 않았다.

## 리뷰

### 시험 리뷰

**1차 판정(시험 `35865be56`): 고칠 것 있음 — 시험 고정 보류.** 리뷰 담당 `opencode-f064-console-test-review`가 시험 커밋 `35865be56`을 계획 §2·§5, ADR-0422 결정 3·4, d5 §7.6·§7.7, `docs/features/transfer-refund.md` §11 R-T13·R-T51에 대조했다(2026-12-05, 구현 전).

- **실행**: 계획 §5의 여섯 파일 명령과 '실패 확인'의 일곱 파일 명령을 각각 돌렸다. 여섯 파일은 53개 중 34 통과·19 실패, `cs-inbox/ui/wiring.test.mjs`를 더한 일곱 파일은 **66개 중 45 통과·21 실패**다. 실패는 모두 단언 실패이고 구문·가져오기 오류로 끝난 시험은 없다.
- **실패 까닭**: 21개는 `booking-restriction.test.mjs` 7(`booking-restriction.ts`의 함수 없음), `booking-restriction-wiring.test.mjs` 3(카드·판·모델 없음/배선 없음), `abuse-flag.test.mjs` 5(`abuse-flag.ts`의 함수 없음), `abuse-flag-wiring.test.mjs` 3(패널·모델·질의 읽기 없음), 기존 `cs-inbox/model/live.test.mjs` 1(`FILTER_KINDS`에 `ABUSE_FLAG` 없음·`canActOn` 참), 기존 `cs-inbox/ui/wiring.test.mjs` 2(승인 목록 호출·`AbuseFlagPanel.tsx` 없음)다. 기존 `cs-approvals/model/live.test.mjs`의 `kindLabel('BOOKING_RESTRICTION')` 지킴 시험 1개는 통과했다. 시험 버그로 실패한 것은 없다.
- **정본 대조**: R-T13 ①~⑤의 화면 몫(남용 표시 카드·cs_lead 1명·canApprove/상태 가드·반려 사유 필수·소명 링크·이어진 승인 찾기)과 R-T51 ①⑥(종류 거르기·생성 호출·글자 노드·저장소 0)은 계획 §2·§5와 ADR-0422 결정 4, d5 §7.6·§7.7의 값과 맞는다. `FILTER_KINDS` 19종은 서버 `ACCEPTED_KINDS`의 CS 처리함 몫과 같고, `approvals` 문자열 배열·`CsCase`의 `category`/`assignee`도 openapi와 맞다.
- **개인정보·금액**: `restrictionSummaryOf`·`abuseFlagPanelOf` 시험이 가짜 팬 이름·전화·계좌·CI·결제수단을 넣고 결과에 없음을 단언한다. 카드·패널 서버 그리기는 `0원`·`승인 없음`·PII·`<script>`가 없고, 소스에 저장소·`innerHTML`이 없음을 본다. 이 부분은 문제 없음.

**고칠 것**

| 번호 | 위치 | 문제 | 고칠 방향 |
| --- | --- | --- | --- |
| RV-01 | `cs-approvals/model/booking-restriction.test.mjs` 111~119 | `restrictionDecisionOf`를 `{approve,reject}` 정확한 모양으로 `deepEqual` 해 두고 116줄에서 `.withdraw`를 본다. 기존 `canAct`처럼 `{approve,reject,withdraw:false}`를 돌려주는 정당한 구현이 111·112·114·118·119줄에서 실패한다. 계획 §4는 함수 이름만 정하고 반환 모양을 정하지 않았다 | `approve`·`reject`를 각각 단언하고 `withdraw`는 `!== true`로만 본다. 또는 계획 §4에 반환 모양을 먼저 적고 116줄을 뺀다 |
| RV-02 | `cs-approvals/ui/booking-restriction-wiring.test.mjs` 78·93·101~103·106, `cs-inbox/ui/abuse-flag-wiring.test.mjs` 75·84 | 소스 글자에 구현 세부를 고정한다: `const reject = `, `disabled={busy || !rejectReady}`, `반려 사유(필수)`, `panel.heading` 같은 점 접근, `sp`/`searchParams` 이름. 계획 §4는 컴포넌트 소품·식 이름을 정하지 않았고 d5 §7.7은 `[ 반려 ](사유 필수)`만 말한다. 이름이 다른 처리기·역할까지 막는 `disabled` 식·구조 분해한 패널·다른 질의 변수 이름을 쓰는 정당한 구현이 실패한다. `amount`·`철회`를 소스에서 금지하는 것도 설명 주석에 걸린다 | 서버 그리기로 보이는 글·링크·`disabled` 속성을 단언하고, 반려 사유 검사는 처리기를 실제로 불러 보내기 전에 멈추는지로 본다. 소스 검사는 파일·내보내기 이름·금지 호출(`updateOpsCase`·`fetch`·저장소) 정도로 좁힌다. 소품 이름을 시험이 정할 거면 계획 §4에 먼저 적는다 |
| RV-03 | `cs-inbox/ui/abuse-flag-wiring.test.mjs` 61~79, `cs-approvals/ui/booking-restriction-wiring.test.mjs` 65~82 | 시험 제목은 "일반 해결·배정 단추를 숨기고", "금액·일반 승인 입력을 쓰지 않는다"고 하는데, 단언은 `<AbuseFlagPanel`·`const act = canActOn(`·`restrictionSummaryOf(`·`재인증 토큰` 문자열 개수만 본다. 패널이 있어도 `{act ? ...}` 일반 행동 영역을 그대로 그리거나, 예매 제한에서 `quorumLabel`('승인 없음')·`evidenceOf`·철회 단추·수동 토큰 칸을 그대로 그리는 구현이 통과한다. 현재 `ConnectedPage`는 `quorumLabel`과 철회 단추를 조건 없이 그리므로 실제로 초록불이 될 수 있다 | `ConnectedPage`를 예매 제한 승인·남용 표시/소명 상세로 서버 그리기 해 일반 해결·배정·진행·철회·수동 토큰·`승인 없음`·`0원`이 없음을 단언한다. 서버 그리기가 어려우면 일반 행동 영역을 감싸는 `!panel`/`!restriction` 조건을 그 자리에서 단언한다 |
| RV-04 | `cs-inbox/ui/abuse-flag-wiring.test.mjs` 81~90 | `?kind=APPEAL` 시험이 `useSearchParams`와 `FILTER_KINDS.includes(`가 질의 읽기 근처에 있는지만 본다. 첫 `kind` 값을 `FILTER_KINDS` 안에서만 받는다는 계획 §2.3·§5의 단언을 실제로 확인하지 않으므로, 질의를 무시하거나 마지막 값을 쓰거나 `APPEAL`이 아닌 값도 받는 구현이 통과한다 | 질의 해석을 순수 함수로 빼서 첫 값·`FILTER_KINDS` 밖 값 무시를 값으로 시험하거나, `ConnectedPage`를 `?kind=APPEAL`·`?kind=BAD`로 그려 초기 거르기를 단언한다. `sp`/`searchParams` 이름 고정은 풀어 준다 |

**고친 뒤**: RV-01~04를 시험 담당이 고치고 이 리뷰가 다시 보면 시험을 고정한다. 지금은 구현 착수 보류다.

#### 다시 보기(시험 `6e7bc6391`, 2026-12-05)

**재리뷰 판정: 통과 — RV-01~04 닫힘, 시험 고정.**

- **RV-01 닫힘**: `restrictionDecisionOf`를 정확한 `{approve,reject}` 모양으로 `deepEqual`하지 않는다. `approve`·`reject` 값을 역할·상태·`canApprove`별로 보고, `withdraw`는 `!== true`만 본다. `{approve,reject,withdraw:false}`를 돌려주는 구현이 통과하고, cs_lead·FAILED만 허용하는 동작 단언은 그대로다.
- **RV-02 닫힘**: `const reject = `, `disabled={busy || !rejectReady}`, `반려 사유(필수)`, `panel.heading`, `sp`/`searchParams` 이름 고정을 없앴다. 카드·판·패널을 `renderToString`으로 그려 제목·링크·안내·단추·`disabled`를 보고, 반려 사유 검사는 반려 생성 호출 앞 `restrictionRejectIssue`와 `return`으로 본다. generic을 숨기는 구조 검사는 계획 §4가 정한 `!restriction`·`!abusePanel` 가드와 맞는다.
- **RV-03 닫힘**: 카드·판 렌더에서 `승인 없음`·`0원`·`재인증 토큰`·철회 단추가 없고, 패널 렌더에서 일반 배정·진행·해결 단추가 없다. `ConnectedPage`는 `quorumLabel`·`evidenceOf`·수동 토큰·철회를 `!restriction`으로, 일반 배정·진행·해결을 `!abusePanel`로 가드하는지 본다. `cs_agent` 판은 열린 승인·반려 단추가 없다.
- **RV-04 닫힘**: `live.ts`의 `kindFilterOf(['APPEAL','DISPUTE'])==='APPEAL'`, `['DISPUTE','APPEAL']==='DISPUTE'`, `['BAD','APPEAL']===''`, 빈 배열·모르는 값은 `''`, 모든 `FILTER_KINDS` 값이 그대로인지를 값으로 본다. `ConnectedPage`가 `kindFilterOf`로 질의를 읽고 `useSearchParams`를 쓰는지도 확인한다.
- **실행**: 같은 일곱 파일 명령은 **67개 중 45 통과·22 실패**다. 실패 22개는 `booking-restriction.ts` 7, `booking-restriction-wiring` 3(카드·판·모델 없음), `abuse-flag.ts` 5, `abuse-flag-wiring` 3(패널·모델·`kindFilterOf` 없음), 기존 `cs-inbox/model/live.test.mjs` 2(`ABUSE_FLAG`·`kindFilterOf` 없음), 기존 `cs-inbox/ui/wiring.test.mjs` 2(승인 목록 호출·`AbuseFlagPanel.tsx` 없음)다. 모두 새 모듈·부품·필드의 부재이고, 구문·가져오기 오류나 시험 버그로 실패한 것은 없다.
- **src 불변**: `7349bfc8c..6e7bc6391`의 바뀐 파일은 시험 넷과 이 계획뿐이다. 제품 소스는 바뀌지 않았다. 계획 §4·§5는 새 소품과 `kindFilterOf`·`!restriction`·`!abusePanel` 경계를 시험과 같게 적었다.
- Docker·kind·k6·브라우저·실제 네트워크는 쓰지 않았다.

**최종 판정: 통과 — RV-01~04 닫힘, 시험 고정.** 구현 담당은 이 시험을 고치지 않고 §4 파일을 만든다.

#### 시험 리뷰 IR-01·IR-02 보강(2026-12-05)

`opencode-f064-console-test-review`가 IR-01·IR-02 시험 보강 커밋 `327fc5c43`을 다시 봤다. 고칠 것 0건, 시험 고정.

- IR-01은 `approvalTargetOf(c)`를 값으로 본다: `ABUSE_FLAG` → `caseId`, 남용 소명(`APPEAL`+`RESTRICTION`+담당 없음) → `targetRef`, 그 밖·`null` → `null`. 배선 시험은 `ConnectedPage`가 `relatedApprovalOf(r.data, approvalTargetOf(c))`를 쓰고 `c.targetRef`를 직접 넘기지 않는지 본다.
- IR-02는 렌더된 남용 표시 패널 글에 `이 건은 확인 결과에 따라 시스템이 닫습니다.`가 있는지 본다.
- 보강 뒤 일곱 파일 명령은 68개 중 66 통과·2 실패이고, 두 실패는 helper·문장 부재로 인한 구현 전 빨강이다. 구문·가져오기 오류는 없다.
- 시험 고정 뒤 구현 수정이 이어지고, 구현 재리뷰가 IR-01·IR-02를 닫는다.

### 구현 리뷰

**1차 판정(구현 `538c8f8b5`, 2026-12-05T23:12+09:00): 고칠 것 있음 — 구현 고정 보류.** 리뷰 담당 `opencode-f064-console-impl-review`가 구현 커밋 `538c8f8b5`를 계획 §2·§4·§5, ADR-0422 결정 3·4, d5 §7.6·§7.7에 대조했다. 구현은 고정된 시험을 고치지 않았고(`75c084b8d..538c8f8b5`에 시험 파일 없음), 게이트는 모두 통과했지만 아래 두 곳이 화면 계약과 어긋난다.

- **실행**: 계획 §5의 일곱 파일 명령 **67/67 통과**, `pnpm --filter @peaket/console-host test` **723/723 통과**, `typecheck`·`pnpm lint` 통과, `python tools/doc-check/check_all.py` 오류 0(경고 13, 기존), `node tools/ci/roles-check.mjs --base origin/develop` 통과(묶음 1개·커밋 6개).
- **시험 변경 없음**: `75c084b8d..538c8f8b5`의 바뀐 파일은 제품 소스 아홉과 이 계획뿐이다. 시험 파일은 바뀌지 않았다.
- **A등급 점검**: ① `restrictionDecisionOf`가 `cs_lead`·서버 `canApprove`·열린 상태(`PENDING_APPROVAL`·`FAILED`)를 모두 보고, `approve`·`reject` 처리기가 같은 판정을 다시 확인해 서버 판정을 덮지 않는다. ② `ABUSE_FLAG`는 `canActOn`에서 빠지고, `APPEAL`(RESTRICTION·담당 없음)은 `abusePanel`이 있을 때 generic 배정·진행·해결 영역을 그리지 않아 일반 `updateOpsCase`가 불리지 않는다. ③ 카드·판·패널은 `targetRef`·관리 계정 ID만 쓰고 팬 계정 ID·이름·전화·계좌·CI/DI·결제수단·금액을 그리지 않는다. ④ 재인증 토큰은 `approve` 인자로만 쓰고 화면 상태·저장소에 남기지 않는다. ⑤ `kindFilterOf`가 첫 `?kind=` 값을 `FILTER_KINDS` 안에서만 받는다. 서버 그리기·배선 시험도 카드·판·패널의 글·링크·단추·`disabled`를 실제로 보고, generic 영역의 `!restriction`·`!abusePanel` 가드를 확인해 의미가 남아 있다.

**고칠 것**

| 번호 | 위치 | 문제 | 고칠 방향 |
| --- | --- | --- | --- |
| IR-01 | `apps/console-host/src/pages/cs-inbox/ui/ConnectedPage.tsx` 163~169 (`loadRelatedApproval`) | `relatedApprovalOf(r.data, c.targetRef)`로 찾는다. 그런데 `ABUSE_FLAG` 건의 `CsCase.targetRef`는 **계정 ID**이고, 확인 승인 업무의 `targetRef`는 **남용 표시 건 ID(`c.caseId`)**다(`services/ops-svc/src/modules/investigations/application/abuse-restrictions.ts` 89줄 `#request('ABUSE_FLAG', c.caseId, c.targetRef, …)`). 그래서 남용 표시 상세의 '확인 승인 업무 열기'는 실제로는 승인을 찾지 못해 늘 `/cs/approvals` fallback이 된다. 계획 §2.2의 `targetRef === caseId`와 ADR-0422 결정 4에 어긋난다(계획 §3.2의 `c.targetRef` 문장은 §2.2와 모순이므로 함께 바로잡아야 한다). 시험 `relatedApprovalOf(page, CASE.caseId)`는 모델만 보고, `ConnectedPage`가 어떤 값을 넘기는지는 보지 않아 초록불이었다 | `ABUSE_FLAG`이면 `c.caseId`, `APPEAL`이면 `c.targetRef`를 넘기는 작은 함수(예: `approvalTargetOf(c)`)를 모델에 두고 값으로 시험한다. 시험 담당은 배선 시험에서 그 함수 호출을 확인한다 |
| IR-02 | `apps/console-host/src/pages/cs-inbox/model/abuse-flag.ts` `FLAG_GUIDE`·`apps/console-host/src/pages/cs-inbox/ui/AbuseFlagPanel.tsx` | 계획 §2.2 '행동' 행이 요구한 '이 건은 확인 결과에 따라 시스템이 닫습니다.'가 남용 표시 패널에 없다. `FLAG_GUIDE`는 '시스템은 표시만 하고…'까지만 말해, 일반 배정·진행·해결 단추가 없는 이유(시스템 해결)를 화면이 설명하지 않는다. 같은 표의 APPEAL 안내에는 '이 건은 결정 뒤 시스템이 닫습니다.'가 있어 두 갈래가 비대칭이다 | `FLAG_GUIDE` 또는 별도 안내 줄에 그 문장을 더하고, 시험 담당이 패널 서버 그리기에서 그 문장을 단언한다 |

**고친 뒤**: IR-01·IR-02를 구현 담당이 고치고(시험은 시험 담당이 보강), 이 리뷰가 다시 본 뒤 구현을 고정한다. 지금은 구현 고정 보류다. 기록·장부 커밋은 하지 않는다.

#### 다시 보기(구현 `a4e25c4b0`, 2026-12-05)

**재리뷰 판정: 통과 — IR-01·IR-02 닫힘, 구현 고정.**

- **IR-01 닫힘**: `abuse-flag.ts`에 `approvalTargetOf(c)`가 있고 `ABUSE_FLAG`는 `caseId`, 남용 소명(`APPEAL`+`RESTRICTION`+담당 없음)은 `targetRef`, 그 밖은 `null`을 돌려준다. `ConnectedPage`는 `relatedApprovalOf(r.data, approvalTargetOf(c))`를 써서 남용 표시 승인 업무의 `targetRef`(건 ID)와 맞춘다. 새 시험은 helper 값을 보고, 배선 시험은 `approvalTargetOf(c)` 호출과 `c.targetRef` 직접 전달 부재를 본다.
- **IR-02 닫힘**: `FLAG_GUIDE`에 '이 건은 확인 결과에 따라 시스템이 닫습니다.'가 들어가고 `AbuseFlagPanel`이 그 글을 그린다. 서버 그리기 시험이 문장 그대로를 본다.
- **실행**: 일곱 파일 명령 **68/68 통과**, `pnpm --filter @peaket/console-host test` **724/724 통과**, `typecheck`·`pnpm lint` 통과, `python tools/doc-check/check_all.py` 오류 0(경고 13, 기존), `node tools/ci/roles-check.mjs --base origin/develop` 통과(묶음 1개·커밋 10개).
- **시험 불변(구현 커밋)**: `6e0dd8640..a4e25c4b0`의 바뀐 파일은 제품 소스 둘뿐이다. 시험 보강 `327fc5c43`은 시험 리뷰 `6e0dd8640`이 고정했다.
- Docker·kind·k6·브라우저·실제 네트워크는 쓰지 않았다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-f064-console-plan | deepseek-v4.1-flash | 2026-12-05T21:35+09:00 | 2026-12-05T22:05+09:00 |
| test | opencode-f064-console-test | deepseek-v4.1-flash | 2026-12-05T21:45+09:00 | 2026-12-05T23:20+09:00 |
| review | opencode-f064-console-test-review | deepseek-v4.1-flash | 2026-12-05T22:06+09:00 | 2026-12-05T22:18+09:00 |
| review | opencode-f064-console-test-review | deepseek-v4.1-flash | 2026-12-05T22:28+09:00 | 2026-12-05T22:40+09:00 |
| impl | opencode-f064-console-impl | deepseek-v4.1-flash | 2026-12-05T22:40+09:00 | 2026-12-05T22:58+09:00 |
| review | opencode-f064-console-impl-review | deepseek-v4.1-flash | 2026-12-05T22:58+09:00 | 2026-12-05T23:12+09:00 |
| review | opencode-f064-console-test-review | deepseek-v4.1-flash | 2026-12-05T23:15+09:00 | 2026-12-05T23:25+09:00 |
| review | opencode-f064-console-impl-review | deepseek-v4.1-flash | 2026-12-05T23:29+09:00 | 2026-12-05T23:38+09:00 |

- 시험·리뷰·구현 담당은 커밋할 때 자기 줄을 실제 세션 ID·모델·시작·끝으로 더한다. 이 계획 커밋에는 `plan` 줄만 있다(검증·기록 담당 줄은 이 묶음에 두지 않는다).
