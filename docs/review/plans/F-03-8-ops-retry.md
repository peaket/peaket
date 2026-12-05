# 작업 계획: F-03-8-ops-retry — 실패한 뽑기를 정비 작업이 같은 승인으로 한 번만 다시 뽑고, 지표·경보·제출 파일 내려받기 열람 기록을 남긴다

- **무엇**: `F-03-8-ops`를 둘로 나눈 뒤쪽이다(감독 결정은 `docs/review/plans/F-03-8-ops.md` O-1). 모으기·CSV·조립은 앞쪽 계획 §3을 그대로 따르고, 이 파일은 ① 다시 뽑기 정비 작업과 파드 둘 겹침 막기(선점) ② 운영 확인 표(control-tower §16 자료 추출 줄)의 지표와 경보 둘 ③ 제출 파일을 내려받은 관리 계정의 개인정보 열람 기록(`admin_data_access` `DATA_EXPORT`)을 적는다. 이 파일은 그 묶음을 시작할 때 커밋한다(`F-03-8-src-b.md`와 같은 처리). 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 정본 값은 옮겨 적지 않고 자리만 가리키며, 정본에 없는 값은 [가정]으로 적는다.
- **쉬운 말**: 승인 순간에 자료 주인 하나가 죽어 있으면 요청은 '승인됨'(APPROVED)에 남는다. 정본은 '같은 승인으로 다시 뽑는다'고 정했지만 다시 뽑는 부품이 없다. 이 묶음은 5분마다 도는 정비 작업을 만들고, 관제 서버가 두 대여도 같은 건을 두 번 뽑지 않게 먼저 '내가 잡았다'는 표시(판 번호 올리기)를 한다. 오래 못 뽑은 건은 경보로 사람을 부르고, 제출 파일을 내려받은 사람은 개인정보 열람 기록에 남긴다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/wave-console-f45696`, 출발은 `-ops`를 합친 develop(계획 작성 기준 `6c4c28377`). 차례는 `-ops` → `-ops-retry` → `-stage`.
- **묶음 ID와 차례**: 묶음 ID `F-03-8-ops-retry`. B등급, ADR-0372 차례(계획 → 시험 → 시험 리뷰·고정 → 구현 → 기록).
- **정본**: `-ops`의 정본 목록과 같고 더해서 `docs/features/control-tower.md` §9 P7(5분 [가정]·판 번호 비교)·§14 C-T78 ②③·§16 자료 추출 줄(지표·SLI·경보 둘), `docs/data.md` `admin_data_access`(2764행·3366행, `DATA_EXPORT`·`DATA_REQUEST`), `docs/features/control-tower.md` §14 C-T19 ①, `docs/observability.md` §4(규칙 평가 간격)·§5, `deploy/platform/observability/alerts/access-review.yaml`(경보 파일 꼴), 런북 `docs/runbooks/RB-16.md`(법정 처리 기한).
- **용어**: `-ops` 머리의 용어와 같다. '선점'은 정비 작업이 건을 뽑기 전에 판 번호를 하나 올려 다른 파드가 같은 건을 집지 못하게 하는 일이다. '선점 창'은 마지막으로 바뀐 뒤 이만큼 지나야 정비 작업이 그 건을 집는 시간이다.

## 감독에게

1. **[확인] `-ops`에서 바뀐 점**: `-ops`의 시험 리뷰·구현에서 공통 규칙(앞쪽 §3)이 바뀌면 감독이 이 줄 아래에 적는다. (`-ops` 끝난 뒤 감독이 채운다)
2. **[감독 결정 필요] 선점 방식(R-1)**: 추천: 마이그레이션 없이 기존 판 번호로 선점한다. 정비 작업이 APPROVED 건을 읽고, `지금 − updatedAt ≥ 선점 창`이면 같은 내용에 판 +1·`updatedAt = 지금`으로 저장해 본다(`saveDataRequest(next, version)`, 판이 다르면 false). 이긴 파드만 뽑고, 뽑기 끝의 EXTRACTED 저장도 판 비교라 한 번만 된다. 선점 창 덕분에 승인 요청 안 바로 뽑기(요청 상한 15초)와 정비 작업이 겹치지 않고, 선점한 파드가 죽어도 창이 지나면 다른 파드가 다시 잡는다. 선점 없이 판 비교만 하면 두 파드가 둘 다 원천을 부르고 둘 다 버킷에 파일을 올려, 진 쪽 파일(개인정보가 든 P2 파일)이 문서 기록 없이 남는다(C-T78 ② '제출 파일이 하나'와 어긋남). 대안: DB 행 잠금(`FOR UPDATE SKIP LOCKED`)을 쥔 채 원천을 부른다(트랜잭션이 수십 초 열림, 비추천), 선점 칸 마이그레이션(새 번호, 비추천).
3. **[감독 결정 필요] 정비 작업 값 [가정](R-2)**: 주기 5분은 정본(§9 P7). 선점 창 **2분**, 한 바퀴 최대 **20건**(제출 기한 이른 차례), 한 건 뽑기 전체 예산 60초(앞쪽 O-9)를 둔다. 실행은 앱 안 타이머(모든 파드, 선점이 겹침을 막는다). 정비 작업도 실패한 건을 계속 다시 뽑는다 — 상한 초과·범위 밖처럼 다시 해도 같은 결과인 건도 정본 P7 글대로 다시 하고 경보가 사람을 부른다(앞쪽 ★O-10).
4. **[감독 결정 필요] 지표 하나를 더한다(R-3)**: §16의 제안 지표 셋(`ops_data_request_extract_total{result}`·`ops_data_request_approved_waiting`·`ops_data_request_approved_oldest_seconds`)만으로는 두 번째 경보('제출 기한 6시간 [가정] 안인데 뽑지 못함')를 식으로 쓸 수 없다. 추천: `ops_data_request_approved_due_in_seconds`(APPROVED 건 가운데 가장 이른 제출 기한까지 남은 초, 없으면 시계열 없음)를 더하고, 구현이 §16 지표 칸에 '(제안)'으로 한 구절 더한다. `result` 값은 정본 제안 넷(ok·source-error·out-of-scope·over-limit)에 저장소 실패 `storage-error`를 더한다 [가정](파일 저장소·문서 기록 실패를 원천 오류와 가른다). 'APPROVED에 머문 시간'은 승인 결정 시각(`data_request_approval.decided_at`)부터 잰다(선점이 `updatedAt`을 바꾸므로 `updatedAt`으로 재면 안 된다).
5. **[감독 결정 필요] 경보 파일과 규칙 시험(R-4)**: `deploy/platform/observability/alerts/data-request.yaml` 새 파일, 묶음 `data-request`, 30초 평가(§4), 경보 둘 — `data_request_approved_stuck`(`max(ops_data_request_approved_oldest_seconds) > 3600`, `for: 5m`, `severity: sev3`, `kind: legal`)와 `data_request_due_soon_unextracted`(`min(ops_data_request_approved_due_in_seconds) < 6 * 3600`, `for: 5m`, `severity: sev2`, `kind: legal`), 런북은 RB-16. 규칙 시험은 `deploy/platform/observability/test/data-request.test.yaml`과 실행기 `.test.mjs`(접속기록 점검 경보와 같은 꼴, promtool 고정 이미지라 Docker 잠금). 로컬 관측 묶음(`deploy/local/observability.yaml`)이 경보 파일 목록을 들고 있으면 같은 꼴로 더한다(`local-alerts.test.mjs`가 본다). **알림**: 경보 갈래(`wave2-alerts`)가 같은 폴더를 고칠 수 있다(새 파일이라 줄 겹침은 없다).
6. **[감독 결정 필요] `DATA_EXPORT` 열람 기록은 제출 파일을 내려받을 때 남긴다(R-5)**: 정본 data.md는 `admin_data_access.action`에 `DATA_EXPORT`(법정 자료 추출)·`target_kind` `DATA_REQUEST`를 두었지만 쓰는 곳이 없다. 행의 `source_ip`(접속지)·`admin_account_id`는 NOT NULL이라, 사람이 없는 정비 작업의 뽑기 때는 채울 수 없다. 개인정보가 실제로 사람 손에 넘어가는 때는 제출 파일 내려받기다. 추천: 문서 종류 `SUBMISSION_FILE` 내려받기마다 행 하나 — `admin_account_id` 내려받은 사람, `actor_role`, `action` `DATA_EXPORT`, `target_kind` `DATA_REQUEST`, `filter` `{ requestId, documentId, items, periodFrom, periodTo }`(대상자 값 없음), `reason` 추출 사유, `target_count` 대상자 수 [가정], `format` `CSV`, `source_ip` 요청의 접속지, `source_service` `ops-svc`. 기록이 실패하면 내려받기를 503으로 닫는다(팬 조회의 가림 열람과 같은 원칙, 기록 없이 내보내지 않는다). 법정 원본(공문 PDF) 내려받기는 남기지 않는다 [가정](대상자 자료가 아니다). 시험 이름은 정본 C-T19 ①(관리 계정 개인정보 접근 한 번에 행 하나·체인 기록 하나)을 쓰고, 감독이 기록 커밋에서 C-T19 ① 시나리오에 '법정 자료 제출 파일 내려받기(`DATA_EXPORT`)'를 한 구절 더한다(정본이 지금 명단만 적는다). 대안: 승인한 commander를 행위자로 뽑기 때 남긴다(정비 작업 뽑기에 접속지가 없다, 비추천).
7. **[알림] `app.module.ts`를 고친다**: 열람 기록 저장소(`dataAccess`, 메모리·DB 조립 모두 이미 만든다, 547·672행)를 compliance 모듈에 넘기는 두 줄. 이 파일은 최근 사흘 13번 바뀌었다. 정비 작업 시작·멈춤은 `src/main.ts` 몇 줄.
8. **하지 않음**: 모으기·CSV·조립(`-ops`), APPROVED에서 빠져나가는 전이(★O-10, 소유자 결정 뒤), 실제 무대(`-stage`), 실제 Alertmanager 연결(T4).
9. **'검증' 절**: '(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)' 한 줄로 둔다.

### 감독 결정 자리(감독이 채운다)

| # | 정할 것 | 계획의 추천 | 결정 |
| --- | --- | --- | --- |
| R-1 | 선점(감독에게 2) | 판 번호 올리기 + 선점 창, 마이그레이션 없음 | 추천대로(감독 결정 2026-12-05) |
| R-2 | 정비 작업 값(감독에게 3) | 5분(정본)·선점 창 2분·한 바퀴 20건·전체 예산 60초, 앱 안 타이머 | 추천대로(감독 결정 2026-12-05) |
| R-3 | 지표(감독에게 4) | 제안 셋 + `ops_data_request_approved_due_in_seconds`, `result`에 `storage-error`, 머문 시간은 승인 결정 시각부터 | 추천대로(감독 결정 2026-12-05) |
| R-4 | 경보(감독에게 5) | `data-request.yaml` 경보 둘, 규칙 시험, RB-16 | 추천대로(감독 결정 2026-12-05) |
| R-5 | `DATA_EXPORT`(감독에게 6) | 제출 파일 내려받기 때, 실패면 503, 시험 이름 C-T19 ①, 정본 C-T19 ① 한 구절(감독) | 추천대로(감독 결정 2026-12-05) |

## 계획

### 1. 범위와 비목표

**한다**: `DataRequests`에 다시 뽑기(선점 포함)와 뽑기 결과 신호, 정비 작업 `DataRequestExtractRetryJob`, Prometheus 신호 어댑터와 저장소 읽기(머문 건 수·가장 오래 머문 승인 시각·가장 이른 기한), 경보 파일·규칙 시험, 제출 파일 내려받기의 `DATA_EXPORT` 기록, `main.ts`·`app.module.ts` 배선, 정본 §16 지표 칸 한 구절.

**하지 않는다**: 감독에게 8.

### 2. 지금 상태(`-ops` 합친 뒤 기대)

| 무엇 | 지금 | 자리 |
| --- | --- | --- |
| 뽑기 | 승인 요청 안 한 번. 모든 실패를 삼키고 APPROVED, 까닭을 남기지 않는다(`-ops` 뒤에는 유스케이스 로그에만 `result`) | `application/data-requests.ts:393-434` |
| APPROVED 목록 | `listDataRequests({ statuses: ['APPROVED'], sort: 'DUE_ASC', limit })`가 있다 | `domain/ports.ts` `DataRequestStore` |
| 판 비교 저장 | `saveDataRequest(next, expectedVersion)` | 같은 곳 |
| 승인 결정 시각 | `data_request_approval`(결정 `APPROVED`의 `decided_at`) | `decisionsOf(requestId)` |
| 신호 꼴 | 긁힐 때 DB를 읽는 `PromAccessReviewSignals`, 경보 `access-review.yaml`과 규칙 시험 | `modules/access-review/adapters/prom-access-review-signals.ts`, `deploy/platform/observability/` |
| 정비 작업 꼴 | `start()`·`stop()`과 한 바퀴 실패를 경고로 남기는 작업들 | `src/jobs/*.ts`(예 `restriction-dispatch.ts`) |
| 열람 기록 | `AdminDataAccessStore.record(row)`(행 + 체인 한 트랜잭션), 조립마다 `dataAccess`가 있다 | `modules/audit/data-access.ts:137-142`, `src/app.module.ts:547·672` |
| 내려받기 | `ComplianceDocuments.download`가 감사 `DOCUMENT_DOWNLOADED`만 남긴다 | `application/compliance-documents.ts:120-142` |

### 3. 설계

#### 3.1 다시 뽑기(`DataRequests`, application)

- 새 메서드 `retryExtractions(o?: { limit?: number }): Promise<{ picked: number; extracted: number; failed: number }>`: APPROVED를 기한 이른 차례로 `limit`(기본 20)건 읽고, 건마다 ⓐ `지금 − updatedAtMs < DATA_REQUEST_EXTRACT_CLAIM_MS`(2분)이면 건너뜀 ⓑ 같은 내용·판 +1·`updatedAtMs = 지금`으로 `saveDataRequest` — false면 건너뜀(다른 파드가 잡음) ⓒ 잡은 판으로 기존 `#extract`. 한 건의 실패는 다음 건을 막지 않는다.
- 결과 신호: `DataRequestsDeps`에 선택 포트 `extractSignals?: { extracted(result: 'ok' | 'source-error' | 'out-of-scope' | 'over-limit' | 'storage-error'): void }`. `#extract`가 승인 안 뽑기·다시 뽑기 모두에서 한 번 부른다 — 원천 실패는 `AuthorityExtractionFailed.result`, 원천이 `undefined`(배선 없음)는 `source-error`, 파일 저장소·문서 기록(판 비교 false 포함) 실패는 `storage-error`. 판 비교에서 진 것은 실패가 아니라 다른 파드가 이긴 것이라 `ok`도 세지 않는다 [가정].
- 감사: EXTRACTED 감사 사건은 지금처럼 판 비교에 이긴 쪽만 한 번. 선점 저장은 감사 사건을 만들지 않는다(상태가 바뀌지 않는다).

- 감독 덧붙임(2026-12-05, 시험 리뷰 TR-01): `retryExtractions`가 돌려주는 `picked`는 선점에 이긴 건 수다. 추출기가 배선되지 않아 `undefined`면 그 건은 `failed`로 세고 결과 값은 `source-error`다.

#### 3.2 정비 작업과 조립

- `src/jobs/data-request-extract-retry.ts`: `DataRequestExtractRetryJob(dataRequests, logger, { intervalMs = 5 * 60_000 })`, `start()`·`stop()`·`runOnce()`(시험이 부른다). 한 바퀴가 겹치지 않게(앞 바퀴가 안 끝났으면 건너뜀). 실패는 `warn` 한 줄(`event`·오류 이름만).
- `main.ts`: `service.app.get(DataRequests)`로 작업을 만들어 시작하고 SIGTERM에서 멈춘다. `-ops` 조립의 `missing`이 원천 전부면(뽑을 원천이 하나도 없으면) 작업을 켜지 않고 경고 한 줄.
- 선점 창 상수 `DATA_REQUEST_EXTRACT_CLAIM_MS`와 한 건 예산(앞쪽 `totalBudgetMs` 60초)은 같은 도메인 파일에 두고 '예산 < 선점 창'을 주석으로 적는다.

#### 3.3 지표(R-3)

- 계수기 `ops_data_request_extract_total{result}`(값 다섯, 0으로 미리 둠).
- 긁힐 때 DB 읽기(새 저장소 메서드 `approvedExtractionBacklog(): Promise<{ count: number; oldestApprovedAtMs: number | null; earliestDueAtMs: number | null }>` — Drizzle은 `data_request`와 `data_request_approval`(결정 APPROVED)을 잇는 SQL 한 문장, 메모리는 같은 뜻): `ops_data_request_approved_waiting`(수), `ops_data_request_approved_oldest_seconds`(지금 − 가장 이른 승인 결정, 없으면 0), `ops_data_request_approved_due_in_seconds`(가장 이른 기한 − 지금, APPROVED가 없으면 시계열 없음). 읽기 실패는 경고 한 줄이고 긁기를 실패시키지 않는다(접속기록 점검 신호와 같다).
- 이름표에 요청 ID·기관·대상자 값을 넣지 않는다.

#### 3.4 경보(R-4)

- 감독에게 5의 두 규칙. `annotations`에 요약·런북(RB-16)·대시보드(`/d/peaket-svc-ops-svc`)·설명(무엇을 확인할지: 원천 상태, 실패 로그의 `result`, 상한 초과면 범위 다시 고르기는 ★O-10 결정 전까지 사람 절차).

#### 3.5 `DATA_EXPORT`(R-5)

- `ComplianceDocumentsDeps`에 `dataAccess?: AdminDataAccessStore`(compliance는 `modules/audit/index.ts`로만 가져온다). `download(documentId, actor, o: { sourceIp: string })` — 문서가 `SUBMISSION_FILE`이면 바이트를 읽은 뒤·돌려주기 전에 `record(row)`, 결과가 `conflict`이거나 던지면 503(`compliance-document-storage-unavailable`과 다른 새 종류를 만들지 않고 같은 503 [가정]). 저장소가 배선되지 않았으면(시험 조립) 기록 없이 그대로.
- 컨트롤러는 요청 접속지(`request.ip`, 플랫폼이 믿는 프록시 규칙대로)를 넘긴다.
- 행 ID는 UUIDv7, `occurred_at`은 시계, 보존 끝은 `accessLogRetainUntil`.

### 4. 공개 인터페이스(시험이 기댈 이름)

| 이름 | 모양 |
| --- | --- |
| `DataRequests.retryExtractions` | §3.1 |
| `DataRequestsDeps.extractSignals` | §3.1 |
| `DATA_REQUEST_EXTRACT_CLAIM_MS` | 120000(compliance `index.ts`가 내보냄) |
| `DataRequestExtractRetryJob` | `src/jobs/data-request-extract-retry.ts`, §3.2 |
| `PromDataRequestSignals` | compliance `index.ts`, `new PromDataRequestSignals(store, { onError })`, `extracted(result)`, 레지스트리에 붙이는 방법은 `PromAccessReviewSignals`와 같다 |
| `ComplianceRecordsStore.approvedExtractionBacklog` | §3.3(메모리·Drizzle 둘) |
| `ComplianceDocuments.download(documentId, actor, { sourceIp })` | §3.5 |
| `ComplianceModule.register({ …, dataAccess })` | 새 선택 배선 |

### 5. 판정 항목별 시험(시험 담당)

- 규칙은 앞쪽 §5 머리와 같다. 가짜는 원천 포트와 시계만. `DataRequests`·저장소(메모리)·파일 저장소(메모리)는 진짜.

| 파일 | 번호·단언 |
| --- | --- |
| `test/data-request-extract-retry.test.ts`(단위) | **C-T78 ② ⓐ** 원천 하나를 실패시킨 채 승인 → APPROVED, 메모리 파일 저장소 객체 0. 원천을 살리고 시계를 선점 창 + 1초 넘겨 `retryExtractions()` → EXTRACTED, 객체 하나, 그 SHA-256이 기록의 값과 같고 제출 파일 문서 하나, 신호 `ok` 하나·`source-error` 하나. **ⓑ** 승인 직후(선점 창 안) 다시 뽑기는 그 건을 건너뛴다. **ⓒ** REFUSED·EXTRACTED·SUBMITTED·PENDING_APPROVAL 건은 집지 않는다(원천 호출 0). 기한이 지난 APPROVED 건은 집는다. `limit`보다 많으면 기한 이른 차례로 `limit`건. **ⓓ** 한 건의 실패가 다음 건을 막지 않는다. **C-T78 ③ ⓐ**(결정적): 같은 메모리 저장소·파일 저장소를 쓰는 `DataRequests` 둘(파드 둘)에서, 파드 A의 원천 호출을 문(promise)으로 붙잡아 둔 채 파드 B가 `retryExtractions()`를 끝까지 돈다 → B는 그 건을 건너뛴다(원천 호출 0). 문을 열면 A가 EXTRACTED. 전이·`DATA_REQUEST_EXTRACTED` 감사·파일 객체가 각각 하나. **ⓑ** 선점 뒤 파드가 죽은 흉내(A가 선점만 하고 뽑기 전에 던짐) → 선점 창이 지난 뒤 B가 집어 EXTRACTED. 신호 `result`가 §3.1 규칙대로(범위 밖은 `out-of-scope`, 문서 기록 판 비교 실패는 `storage-error`) |
| `test/data-request-signals.test.ts`(단위) | **C-T78 ② ⓔ** 긁기 글에 세 게이지와 계수기 값 다섯(0 포함)이 있다. 승인 결정이 90분 전·기한이 5시간 뒤인 APPROVED 건 하나 → oldest 5400(±1)·due_in 18000(±1)·waiting 1. 선점으로 `updatedAt`이 바뀌어도 oldest는 그대로. APPROVED가 없으면 due_in 시계열 없음. 저장소가 던지면 긁기는 성공하고 경고 한 줄 |
| `deploy/platform/observability/test/data-request.test.yaml`·`.test.mjs` | **C-T78 ② ⓕ** 합성 시계열로 두 경보: oldest 3,601초가 5분 이어지면 SEV3, 3,599초면 없음, due_in 21,599초가 5분이면 SEV2, 21,601초면 없음(양성·음성 짝). 실행기는 묶음 0개 실행을 통과로 내지 않는다(접속기록 점검 실행기와 같은 꼴) |
| `test/compliance-documents-export.test.ts`(단위, HTTP 경계) | **C-T19 ① ⓐ** operator가 제출 파일을 내려받으면 열람 기록 행 하나(§3.5 칸, `filter`·로그에 대상자 값 없음, `source_ip`가 요청 접속지)와 체인 기록 하나. 법정 원본 PDF 내려받기는 행 없음(양성 짝과 함께). **ⓑ** 열람 기록이 던지면 내려받기 503이고 바이트를 돌려주지 않는다 |
| `test-int/authority-extract-retry.int.test.ts`(Docker) | `-ops` 통합 무대(앞쪽 §5.2)를 쓴다. **C-T78 ②** core 서버를 멈춘 채 승인 → APPROVED, 버킷 객체 0 → 서버를 다시 올리고 시계를 넘겨 `runOnce()` → EXTRACTED, 버킷 객체 하나·제출 파일 문서 행 하나·SHA-256 같음. **C-T78 ③** ops 서비스 둘(같은 DB·버킷)이 `runOnce()`를 함께(`Promise.all`) → EXTRACTED 전이·감사 사건·버킷 객체가 각각 하나(결정적 증명은 단위 ③ ⓐ, 이 시험은 실제 DB 판 비교 확인). **C-T19 ① ⓒ** DB 조립에서 제출 파일 내려받기 → `admin_data_access` 행 하나(`action` `DATA_EXPORT`, `target_kind` `DATA_REQUEST`)와 체인 기록 |

- 틀린 구현 표본:

| # | 결함 | 잡을 시험 |
| --- | --- | --- |
| R1 | **다시 뽑기 중복**: 선점 없이 판 비교만(두 파드가 둘 다 원천 호출·파일 올림) | C-T78 ③ ⓐ(원천 호출 0·객체 하나) |
| R2 | 선점 창 무시(승인 안 바로 뽑기와 겹침) | C-T78 ② ⓑ |
| R3 | 선점 저장에 상태를 바꿈·감사 사건을 남김 | C-T78 ③ ⓐ(감사 하나), ② ⓐ |
| R4 | EXTRACTED·SUBMITTED·REFUSED 건을 다시 뽑음 | C-T78 ② ⓒ |
| R5 | 한 건 실패에서 바퀴 전체가 멈춤 | C-T78 ② ⓓ |
| R6 | 부분 실패·문서 기록 실패를 `ok`로 셈 | C-T78 ③ ⓑ |
| R7 | 머문 시간을 `updatedAt`으로 잼 | 신호 시험(선점 뒤 oldest 그대로) |
| R8 | 경보 식의 문턱·지속이 다름 | 규칙 시험 |
| R9 | **감사 빠짐**: 제출 파일 내려받기에 열람 기록 없음·`source_ip` 빠짐·`filter`에 대상자 값 | C-T19 ① ⓐ ⓒ |
| R10 | 열람 기록 실패에도 내려받기 성공(열린 쪽) | C-T19 ① ⓑ |
| R11 | `main.ts`가 작업을 켜지 않음 | `-stage`(무대에서 C-T78 ②를 돌린다)와 조립 글 경계 한 단언(`DataRequestExtractRetryJob` 생성·`start`·SIGTERM `stop`) |

### 6. 바뀔 파일

| 파일 | 바꿈 | 역할 |
| --- | --- | --- |
| `services/ops-svc/test/data-request-extract-retry.test.ts`·`data-request-signals.test.ts`·`compliance-documents-export.test.ts`(새) | §5 | 시험 |
| `services/ops-svc/test-int/authority-extract-retry.int.test.ts`(새) | §5 | 시험 |
| `deploy/platform/observability/test/data-request.test.yaml`·`data-request.test.mjs`(새) | §5 | 시험 |
| `services/ops-svc/src/modules/compliance/application/data-requests.ts` | §3.1 | 구현 |
| `services/ops-svc/src/modules/compliance/application/compliance-documents.ts`·`inbound/compliance-document.controller.ts`·`compliance.module.ts` | §3.5 | 구현 |
| `services/ops-svc/src/modules/compliance/domain/ports.ts`·`adapters/memory-compliance-records.ts`·`adapters/db/drizzle-compliance-records.ts` | `approvedExtractionBacklog` | 구현 |
| `services/ops-svc/src/modules/compliance/adapters/prom-data-request-signals.ts`(새)·`index.ts` | §3.3·§4 | 구현 |
| `services/ops-svc/src/jobs/data-request-extract-retry.ts`(새) | §3.2 | 구현 |
| `services/ops-svc/src/main.ts`·`src/app.module.ts` | 작업 시작·멈춤, 신호 레지스트리, `dataAccess` 넘기기 | 구현 |
| `deploy/platform/observability/alerts/data-request.yaml`(새), `deploy/local/observability.yaml`(경보 목록이 있으면) | §3.4 | 구현 |
| `docs/features/control-tower.md` | §16 자료 추출 줄 지표 칸에 `ops_data_request_approved_due_in_seconds`(제안)·`storage-error` 한 구절, §15 2026-12-05 줄에 선점 창·한 바퀴 건수 [가정] 자리 | 구현 |
| 이 계획 파일 | '실패 확인'·'리뷰'·'시험 결과'·담당 표 | 각 역할 |
| **고치지 않음** | 마이그레이션, 모으기·CSV(`-ops`), 계약, CLAUDE.md | — |

### 7. 게이트

`-ops` §8과 같고 더해서: `node --test deploy/platform/observability/test/data-request.test.mjs`(Docker 잠금, promtool), `node --test deploy/platform/observability/test/local-alerts.test.mjs`, `node tools/ci/prom-rules.mjs`의 저장소 검사(도움말대로), 통합 `test-int/authority-extract-retry.int.test.ts`와 열람 기록을 읽는 기존 통합 시험(`test-int/access-review.int.test.ts` — 하루 탐지가 `DATA_EXPORT` 행을 읽는다).

### 8. 다른 갈래와 겹칠 파일(develop 최근 3일)

| 파일 | 최근 | 줄이는 법 |
| --- | --- | --- |
| `services/ops-svc/src/app.module.ts` | 13 | 두 줄(메모리·DB 조립의 `ComplianceModule.register`에 `dataAccess`) |
| `services/ops-svc/src/main.ts` | 11 | 작업 몇 줄, 합치기 직전 HEAD에서 |
| `deploy/platform/observability/alerts/` | 5 | 새 파일 |
| `deploy/local/observability.yaml` | 2 | 한 줄 |
| `application/data-requests.ts` | 같은 갈래 | 새 메서드와 선택 포트 |

### 9. 위험과 남은 몫

1. **★ 영영 실패하는 뽑기**: 앞쪽 ★O-10. 경보는 울리지만 빠져나갈 전이가 없다.
2. **하루 탐지 영향**: 접속기록 점검의 하루 탐지(FR-064)가 `admin_data_access`를 읽어 근무 시간 밖·허용 IP 밖 열람을 이상 건으로 잡는다. 제출 파일 내려받기도 그 대상이 된다(의도한 일). 점검 규칙이 `DATA_EXPORT`를 모르는 값으로 다루는지 구현이 확인하고 적는다.
3. **선점과 판 번호**: 선점이 판을 올리므로 콘솔이 판(ETag)을 들고 있다가 다른 쓰기를 하면 409가 날 수 있다. APPROVED 건에서 사람이 하는 쓰기는 없다(제출 기록은 EXTRACTED에서) — 구현이 확인한다.

### 10. 차례

1. 감독: `-ops` 합친 뒤 '`-ops`에서 바뀐 점'과 R-1~R-5를 적고 이 파일을 커밋한다.
2. 시험 → 시험 리뷰(새 세션)·고정 → 구현 → 기록(감독: 정본 C-T19 ① 한 구절, ★O-10 정리 목록).

## 실패 확인

시험 담당(2026-12-05, 바탕 HEAD 7219d64e4, 운영 코드 손대지 않음). 새 파일: `services/ops-svc/test/data-request-retry-support.ts`(공용 무대: 문(Gate)으로 붙잡는 identity 원천 가짜·파일 저장소 스위치·재인증 가짜, `DataRequests`·`AuthorityExtraction`·메모리 저장소·감사 체인은 진짜), `test/data-request-extract-retry.test.ts`(11), `test/data-request-signals.test.ts`(4), `test/compliance-documents-export.test.ts`(4), `test-int/authority-extract-retry.int.test.ts`(3), `deploy/platform/observability/test/data-request.test.yaml`(묶음 5)·`data-request.test.mjs`(4). 시험이 기대는 이름은 §4 그대로이고, 계획에 없던 기댐 셋을 적는다: ① `PromDataRequestSignals(store, { now, onError })` — `PromAccessReviewSignals`처럼 시계 `now`를 받는다 ② `retryExtractions()`의 `picked`는 선점에 이긴 건 수, 배선 없는 추출기(`undefined`)도 `failed`·`source-error`로 센다 ③ C-T19 ① ⓐ ⓑ는 `createService` + `ComplianceModule.register({ storage: 'memory', …, dataAccess })`만으로 HTTP를 부른다(앱 조립 없이). `filter`의 기간 값은 ISO 글자·밀리초 어느 쪽이든 같은 시각이면 통과, `promoterId`·`eventId`는 `null`, `targetCount`는 대상자 수(2), `occurredAt`은 시계, `retainUntil`은 `accessLogRetainUntil`.

- **단위**(`pnpm --filter @peaket/ops-svc exec vitest run test/data-request-extract-retry.test.ts test/data-request-signals.test.ts test/compliance-documents-export.test.ts`): 3파일 모두 실패, 까닭이 '아직 없음'이다. `data-request-extract-retry`는 `Cannot find module '../src/jobs/data-request-extract-retry.js'`(파일 단위 실패, 시험 11개 수집 전), `data-request-signals` 4개는 `PromDataRequestSignals is not a constructor`·`retryExtractions is not a function`, `compliance-documents-export` 4개는 열람 기록 행 0(ⓐ 둘)과 200·CSV 바이트를 돌려줌(ⓑ 둘, 503이어야 함). 무대 자체는 새 이름 없이 돌린 임시 탐침(지움)으로 확인했다: 원천 죽음 → APPROVED, 살아 있음 → EXTRACTED·파일 하나, 범위 밖·상한·부분 실패·파일 저장소 실패·문서 기록 판 비교 실패 → APPROVED, 거부·제출 흐름, 문 붙잡기.
- **타입 검사**(`tsc --noEmit`, 새 파일만 걸러 봄): 오류는 모두 새 이름(`retryExtractions`·`extractSignals`·`DATA_REQUEST_EXTRACT_CLAIM_MS`·`PromDataRequestSignals`·`dataAccess`·`approvedExtractionBacklog` override·작업 모듈) 없음 하나뿐이다.
- **promtool**(Docker 잠금 `wave-console-F-03-8-ops-retry-test`, `node --test deploy/platform/observability/test/data-request.test.mjs`): 4개 모두 실패 — 경보 파일 없음(`alerts/data-request.yaml이 없다`, `막음: … rule_files … 파일이 없다`). 규칙 시험 자체는 임시 저장소(실행기와 같은 꼴, 스크래치 폴더, 지움)에 계획 §3.4대로 쓴 참고 규칙을 넣어 통과(묶음 5개)를 보고, 틀린 규칙 다섯이 잡히는 것을 봤다: 머문 시간 문턱 3,000·지속 3분, 기한 문턱 7시간·등급 sev3, 파드별(max 없이) 경보 → 모두 '시험 묶음 n개 실패'. 문턱 `>=`(3,600 같음)는 3,599·3,601 짝으로 가르지 못한다(정본 '넘으면'과 1초 차이라 남김).
- **통합**(같은 잠금, `pnpm --filter @peaket/ops-svc test:integration test-int/authority-extract-retry.int.test.ts`): `Cannot find module '../src/jobs/data-request-extract-retry.js'`로 실패(컨테이너 띄우기 전). 무대(PostgreSQL·moto·identity·UNAVAILABLE 스위치 core·ops 둘)는 작업 모듈 없이 같은 무대를 쓴 임시 탐침(지움)으로 통과를 봤다: core 멈춤 승인 → APPROVED·객체 0, 살아난 뒤 승인 → EXTRACTED·객체 하나·SHA-256 같음, 내려받기 200, `admin_data_access` 0행(구현 전). 끝난 뒤 띄운 컨테이너 없음 확인, 잠금 놓음.
- **틀린 구현 R1~R11 대응**: R1 ③ ⓐ(B 원천 호출 0·파일 하나), R2 ② ⓑ(승인 안 뽑기가 원천을 기다리는 동안·1분 59초 건너뜀), R3 ② ⓐ·③ ⓐ(선점 중 상태 APPROVED·감사 사건 종류별 수 정확히), R4 ② ⓒ(다섯 상태 원천 호출 0, 이미 뽑은 건 파일·감사 하나), R5 ② ⓓ, R6 ③ ⓑ 신호(부분 실패·배선 없음 source-error, 파일 저장소·문서 판 비교 storage-error, 양성 짝 ok), R7 신호 시험(선점으로 `updatedAt`이 지금이 돼도 oldest 5400), R8 규칙 시험(위 다섯), R9 C-T19 ① ⓐ(행 칸·`sourceIp`·`filter` 다섯 키·filter·체인·로그에 대상자 값 없음)·ⓒ(DB), R10 ① ⓑ(던짐·conflict 둘 다 503, 바이트 없음, PDF는 200), R11 ② ⓗ(main.ts 생성·start·SIGTERM stop). 정비 작업 주기는 ② ⓖ(5분 − 1ms 안 돎·5분에 돎·stop 뒤 안 돎, 가짜 시계)와 실패 바퀴 경고 한 줄(오류 글·대상자 값 없음)로 본다.
- **하지 않은 것**: 로컬 관측 묶음(`deploy/local/observability.yaml`)의 경보 목록은 `local-alerts.test.mjs` V-T55 ①이 ops-100 부분집합 열 개로 고정해 두어 더하지 않는다(더하면 V-T55가 깨진다, 구현도 건드리지 않는다). 시험 이름 C-T19 ①의 정본 시나리오 한 구절은 감독 몫이다.

## 리뷰

### 시험 리뷰(claude-console-F-03-8-ops-retry-test-review, 시험 커밋 `249f1c829`, 2026-12-05 08:30~)

**판정: 통과 — 시험 고정.** 기준 트리에서 단위 3파일이 '아직 없음'으로만 실패(통합·promtool은 읽기만, 시험 담당의 참고 규칙·탐침 결과를 믿음). C-T78 ②(죽은 원천은 APPROVED·객체 0 → 살린 뒤 EXTRACTED·SHA-256 같음, 1분 59초 건너뜀·2분 1초 집음, 다섯 상태 원천 호출 0·기한 순·한도, 한 건 실패가 다음을 막지 않음), ③(파드 A가 문에 붙잡힌 동안 B 원천 호출 0, 문을 열면 전이·감사·파일 하나씩, 선점 뒤 죽은 파드), C-T19 ①(행 칸·`filter` 다섯 키·체인 하나·대상자 값 없음, PDF 양성 짝, 던짐·conflict 둘 다 503·바이트 없음)을 결정적으로 본다. R1~R11이 모두 걸리고 가짜는 원천 포트·재인증·시계·저장소 스위치·기록 실패 흉내뿐. 기댐 셋은 정본·계획과 맞고 구현을 과하게 묶지 않는다. 로컬 관측 묶음을 안 고치는 판단(V-T55)도 타당.

- TR-01(참고, Fix-By: 감독): `retryExtractions`의 `picked`(선점에 이긴 건 수)와 추출기 없음 처리(`failed`·`source-error`)를 계획 §3.1에 한 줄 — 아래 감독 덧붙임.
- TR-02(낮음): 경보 문턱 `>=`·`for` 30초 차는 1초 짝으로 가르지 못한다 — 정본 '넘으면 / 5분'이라 둔다.
- TR-03·TR-04(참고): `main.ts` 글 경계 시험과 가짜 시계는 구현을 묶지 않는다.

## 시험 결과

구현 담당(2026-12-05, 바탕 HEAD `ca78e7fcd`, 고정 시험 파일은 손대지 않음). 시험 이의 없음.

- **단위**: 새 3파일 19개 통과(`data-request-extract-retry` 11·`data-request-signals` 4·`compliance-documents-export` 4). ops-svc 전체 `vitest run` 229파일 1,876개 통과. `tsc --noEmit` 오류 0.
- **정적 검사**: 바꾼 경로 eslint 0, `pnpm lint` 통과.
- **경보**: `node --test deploy/platform/observability/test/data-request.test.mjs` 4개 통과(promtool 묶음 5), `deploy/platform/observability/test/*.test.mjs` 전부 49개 통과, `node tools/ci/prom-rules.mjs check` 규칙 파일 15개 통과, `node tools/ci/observability-config.mjs --check` 통과, `tools/ci/alert-rules`·`local-alerts`·`f09-11-t3`·`ops-275-t3` 21개 통과. 로컬 관측 묶음(`deploy/local/observability.yaml`)은 고치지 않았다(V-T55).
- **통합**(Docker 잠금 `wave-console-F-03-8-ops-retry-impl`, 의존 dist 먼저 build): `authority-extract-retry.int.test.ts`·`authority-extraction.int.test.ts` 2파일 11개 통과, 열람 기록을 읽는 `access-review.int.test.ts` 2개 통과. 끝난 뒤 띄운 컨테이너 없음 확인, 잠금 놓음.
- **문서·장부**: `check_all.py` 오류 0(경고 14, 기존). `ledger.mjs`를 다시 써서 자동 시험 2,654 → 2,656, ID만 966 → 964(C-T78 ②③이 자동 시험, C-T19 ① 시험 목록에 새 파일), 다시 `--check` 통과. `records.mjs --check` 통과.
- **구현 메모**: ① 선점은 `listDataRequests(APPROVED, DUE_ASC, limit)` 뒤 건마다 `지금 − updatedAt ≥ 2분`일 때 같은 내용·판 +1로 `saveDataRequest`, 진 건은 세지 않는다. ② 문서 기록(`extractDataRequest`)이 던져도 `storage-error`로 세고 APPROVED에 둔다(앞에는 던짐이 승인 응답까지 번졌다). ③ 정비 작업은 `complianceExtractionFromEnv`에 새 칸 `hasSources`(원천이 하나라도 배선됨)가 거짓이면 켜지 않는다. ④ 접속지는 팬 조회 가림 열람과 같은 `clientIpOf`(fan-lookup `index.ts`로 내보냄)이고, 비면 503. ⑤ 하루 탐지(§9 위험 2): `DATA_EXPORT`는 `DOWNLOAD`가 아니라 대량·반복 내려받기 규칙에는 들지 않고, 근무 시간 밖·허용 IP 밖 규칙에는 든다(행동 그대로 둠). ⑥ 판 번호(§9 위험 3): 자료 요청 경로에 If-Match·ETag가 없고 APPROVED에서 사람이 하는 쓰기도 없다. ⑦ `app.module.ts`는 계획의 `dataAccess` 두 줄에 더해 `compliance.extractSignals` 칸·넘김 줄 셋(메모리·DB 조립)을 더했다. ⑧ 정본 C-T19 ① 시나리오 구절, §16 자료 추출 줄 지표 칸, §15 2026-12-05 줄 자리, RB-16 즉시 조치 4번은 구현 담당이 넣었다.

## 검증

(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-console-F-03-8-ops-plan | claude-opus-5-5 | 2026-12-05T06:59+09:00 | 2026-12-05T07:18+09:00 |
| test | claude-console-F-03-8-ops-retry-test | claude-opus-5-5 | 2026-12-05T08:13+09:00 | 2026-12-05T08:30+09:00 |
| review | claude-console-F-03-8-ops-retry-test-review | claude-sonnet-5-5 | 2026-12-05T08:30+09:00 | 2026-12-05T08:31+09:00 |
| impl | claude-console-F-03-8-ops-retry-impl | claude-opus-5-5 | 2026-12-05T08:36+09:00 | 2026-12-05T09:03+09:00 |
