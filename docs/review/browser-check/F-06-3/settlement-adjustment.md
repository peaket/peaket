# 브라우저 확인: F-06-3 S3 SCR-046 정산서 수기 조정 양식·승인 카드

- 날짜: 2026-12-08(KST 오후, 15:15~16:10)
- 커밋: develop `3b7cb8464`(작업 폴더 `D:/ticketpass-lane-cs-b`). 확인 중 제품 코드·계약·마이그레이션은 고치지 않았다.
- 대본: `docs/review/plans/F-06-3-s1c.md` §4.2 BC-01~BC-15. 근거 ID는 SCR-046, `docs/features/settlement.md` §4.3·§9, `docs/design/d5-screen-blueprint.md` §3.9·§7.7.
- 무대: 데모 kind `lane4-demo`(계획 §4.1 무대 ㉮), 관제 콘솔 `https://console.peaket.example:19444`, API `https://ops-api.peaket.example:19444`.
- 브라우저: `tools/web-checks`의 Playwright 1.64.1 Chromium(HeadlessChrome 156) headless, `ignoreHTTPSErrors`, `--host-resolver-rules=MAP *.peaket.example 127.0.0.1`. 게이트웨이가 요구하는 원본 확인·관람자 주소 머리는 `context.route`로 네트워크 단에서 붙였다(페이지가 붙이면 CORS 사전 요청이 생긴다). 로그인은 브라우저 안 `fetch`로 비밀번호 → TOTP, commander 재인증은 화면의 대화상자에 비밀번호·TOTP를 넣고 가상 패스키(CDP WebAuthn)로 마쳤다. 기본 폭 1280×900, BC-13은 768×1024, BC-14는 360×780.
- 계정: `jun`(cs_lead, 요청), `sujin`(commander, 승인), `second-commander`(commander, 반려), `daeun`(cs_agent)·`minho`(operator)(양식 숨김 확인). 비밀번호·TOTP 시드는 클러스터 Secret `demo-bootstrap`에서 실행 중에만 읽었고 어디에도 적지 않았다.
- 결과 요약: **통과 12(그 가운데 차이 메모 넷: BC-01·06·08·10) · 일부 실패 2(BC-09·11) · 실패 1(BC-14)**, BC-10의 브리프 실패 때 잠김 한 항목은 확인 못 함(아래 표). 핵심 흐름(브리프 읽기 → 요청 202 → commander 재인증 승인 → 지급액·상태 반영, 반려 → 금액 그대로)은 실제 서비스로 통과했다. 계획이 미리 알린 BC-14 휴대폰 범위 밖 처리는 예상대로 실패했다.

## 무대 준비(이번에 한 것)

| 무엇 | 한 일 | 까닭 |
| --- | --- | --- |
| 이미지 | Docker 잠금(`lane-cs-F-06-3-scr046`, 자리 docker-2, 15:16 잡고 15:42 놓음) 안에서 이 작업 폴더로 `peaket/{ops-svc,bundle,console-host}:demo` 셋만 다시 빌드해 노드에 싣고(`docker save` → `docker cp` → `ctr images import`) 그 셋만 롤아웃했다. `cluster.mjs demo`는 부르지 않았다 | 떠 있던 이미지가 2026-12-04~05 판이라 S3(R-922, 2026-12-06)·S1b·S1c가 없었다. 콘솔 이미지는 이 무대 포트(19444·19445·19441)를 build-arg로 구웠다 |
| 마이그레이션 | ops `0061_payout_approval_shared`(ops 이미지 잡, 슈퍼유저 주소), payment `0041`·`0042`(bundle 이미지 잡, 앱 역할 주소)를 올렸다 | 새 이미지가 읽는 칸 |
| 게이트웨이 | gw-ops HTTPRoute 일곱(`gw-ops-api`·`-2`·`-3`·`-4`·`-not-found`·`-public`·`-trace`)을 이 작업 폴더의 `deploy/gateways` 정의(`demoGatewayObjects`)로 다시 적용했다 | 떠 있던 `gw-ops-api-4`에 `/v1/ops/settlements/{id}/approval-brief`가 없었다 |
| ops 환경 값 | Deployment `core/ops-svc`에 `PEAKET_PAYMENT_HTTP_URL=http://bundle.purchase.svc.cluster.local:8084`를 더했다 | 없으면 브리프·조정 요청·승인이 모두 503 `settlement-dependency-unavailable`이다(아래 '무대 틈' 1) |
| payment 비밀 | Secret `purchase/demo-bundle-env`의 `payment-svc.env`에 `PEAKET_INTERNAL_TOKEN`(ops와 같은 데모 값)을 더하고 bundle을 다시 띄웠다 | 없으면 승인 적용 때 payment → ops 내부 HTTP(`GET /internal/v1/approval-requests/{id}`)가 403이라 승인이 503·`FAILED`가 된다(아래 '무대 틈' 2) |
| 가상 패스키 | identity `admin_passkey`에 `sujin`의 시험 자격 한 행(이름 `scr046-browser-check`, 이 실행에서 만든 키)을 더했다 | 무대를 만든 PC의 패스키 개인키 파일(`.cache/peaket-tools/demo-secrets/secrets.json`)이 이 PC의 어느 작업 폴더에도 남아 있지 않았다 |

## 합성 자료(데모 payment DB에만, 끝에 지움)

| 이름 | 정산서 ID | 상태 | 금액(판매·환급·수수료·부가세·상계 → 지급액) |
| --- | --- | --- | --- |
| `S-ok` | `028e9aa1-fe59-43cb-8137-05444aeaa923` | `CONFIRMED` | 1,000,000 · 50,000 · 95,000 · 9,500 · 0 → 845,500 |
| `S-ok2` | `21ac19b9-de4c-4a5f-bec3-2c66ac70c7d0` | `CONFIRMED` | 같음 |
| `S-ok3` | `aba916b4-292e-4965-ae49-7bb4c80272a2` | `CONFIRMED` | 같음 |
| `S-disputed` | `05c05100-47b8-42a0-8235-1da9181ee953` | `DISPUTED`(열린 이의 `COMMISSION` `331c0485-…`) | 같음 |
| `S-scheduled` | `8cc2097f-a683-499b-98a0-cc46c1a11eaa` | `SCHEDULED` | 같음 |

promoter는 시드의 `stella`(`167b8579-…`), 회차 ID는 행마다 새 임의 값이다. 은행 코드·계좌 끝 4자리 칸에도 값을 넣어 브리프가 그 칸을 내보내지 않는지 보았다.

## 시나리오 결과

| 시나리오(근거 ID) | 결과 | 본 것 | 콘솔·요청 오류 | 캡처 |
| --- | --- | --- | --- | --- |
| BC-01 cs_lead 양식 보임·다른 역할 숨김(SCR-046, settlement §9) | 통과(글 하나 빠짐) | `jun`의 `/cs/approvals`에 '정산서 수기 조정 (이의 없음)' 양식이 있다. `daeun`·`minho`·`sujin`에는 양식이 없다. 다만 d5 §7.7 그림의 양식 머리 안내 한 줄('파트너 이의가 없는 정산서를 고칠 때 씁니다. 이의를 받아들인 조정은…')이 화면에 없다 | cs 역할에서 셸의 `GET /v1/ops/alerts` 403(이 화면 밖, BC-15) | 없음 |
| BC-02 불러오기 → 상태·금액 항목(settlement §9) | 통과 | `S-ok` → [불러오기] → '정산서 상태 확정'과 판매 대금·환급·중개수수료·수수료 부가세·상계·지급액 여섯 줄. `GET /v1/ops/settlements/028e9aa1-…/approval-brief` **200**, `Cache-Control: no-store`, 응답 칸은 `statementId`·`status`와 금액 여섯뿐이고 은행 코드·계좌 끝 4자리·결제사·상점 칸이 없다(DB 행에는 값이 있다) | 없음 | `scr046-adjust-brief.png` |
| BC-03 사유 3종(d5 §7.7) | 통과 | 사유 고르기는 `LEDGER_ERROR` 원장 오류 정정 · `CONTRACT_CORRECTION` 계약 수수료율 정정 · `AGREED_DEDUCTION` 합의한 차감 셋뿐이다. d5의 '합의한 차감 + 확인한 증빙 종류'는 따로 칸이 없고 근거 메모 안내 글로만 이끈다 | 없음 | 없음 |
| BC-04 ±금액 | 통과 | `0`·`1.5`·빈칸·`abc`는 [조정 요청]을 누르면 칸 오류 '금액은 0이 아닌 정수(안전 정수)로 적어 주세요'가 뜨고 요청이 나가지 않는다. `+10000`·`-10000`은 금액 오류 없이 다음 검사(메모)로 간다. 단추는 누르기 전에는 켜져 있고 누를 때 막는다 | 없음 | 없음 |
| BC-05 메모 2,000자 | 통과 | 빈 메모는 '근거 메모를 1~2,000자로 적어 주세요'. 2,000자는 받고, 한 글자를 더 쳐도·2,001자를 붙여 넣어도 2,000자에서 멈춘다 | 없음 | 없음 |
| BC-06 브리프 ID 일치(양식) | 통과(안내 글은 다름) | 불러온 뒤 ID 칸을 `S-ok2`로 바꾸면 금액 표가 사라지고 [조정 요청]이 꺼진다. 눌러도(강제 클릭) `POST …/adjustments`가 없다. 대본의 '지금 입력한 정산서의 금액 항목을 불러오지 못해…' 안내는 단추가 꺼져 있어 나오지 않는다(막는 동작은 맞다) | 없음 | 없음 |
| BC-07 요청 성공·멱등 | 통과 | `S-ok2` -10,000원 합의한 차감을 [조정 요청] **두 번 빠르게(dblclick)** → `POST /v1/ops/settlements/21ac19b9-…/adjustments` **한 번**, **202**, `Idempotency-Key` 머리 있음. '조정 요청을 만들었습니다. commander가 승인하면 적용됩니다.'와 [상세 열기], 누르면 `/cs/approvals/1d2d11b4-…`. ops `approval_request` 한 줄(`PENDING_APPROVAL`, `SETTLEMENT_ADJUSTMENT`), payment `statement_adjustment` 한 줄(`PENDING`, -10000). 성공 뒤 '그 승인 상세로 간다'는 자동 이동이 아니라 [상세 열기] 단추다(IR-05대로) | 없음 | 없음 |
| BC-08 이의 중·지급 요청 뒤 | 통과(막는 자리가 다름) | 화면이 서버까지 가지 않고 먼저 막는다. `S-disputed`는 '정산서 상태 이의 중'과 "이의 중인 정산서입니다. CS 처리함 '정산 이의' 건에서 처리해 주세요", `S-scheduled`는 '지급 예정'과 '지급을 요청한 정산서는 조정할 수 없습니다'(d5 §7.7 문구 그대로), 둘 다 [조정 요청]이 꺼져 요청이 없다. 같은 세션으로 API를 직접 부르면 `S-disputed` **422** `settlement-adjustment-dispute-mismatch`, `S-scheduled` **409** `settlement-adjustment-not-allowed`. 두 정산서 모두 승인 업무 0건 | 없음(직접 부른 422·409는 기대값) | 없음 |
| BC-09 요청자 상세: 철회 숨김 | 일부 실패 | `jun`이 자기 요청 상세를 열면 배지 '승인 대기', 정산서 ID·조정 금액·사유 '합의한 차감'·근거 메모·금액 표가 보이고 [철회]는 없다. 그러나 [승인]·[반려]가 **비활성으로 보이고**, 단추 설명(`aria-describedby`)이 '승인하면 재인증 창이 열립니다…'라 d5 §7.7 ③의 '요청한 분은 승인할 수 없습니다'가 없다 | 없음 | 없음 |
| BC-10 승인 카드 브리프 ID 일치 | 통과(잠김은 확인 못 함) | `sujin` 상세: 카드의 '정산서 aba916b4-…'가 승인 대상 `targetRef`와 같고, 금액 표가 BC-02와 같다(같은 합성 값). 응답 `canApprove: true`, [승인] 켜짐. 브리프를 못 읽을 때 [승인]이 잠기는 것은 무대에서 브리프 실패를 만들지 않아 보지 못했다(양식 쪽은 아래 '무대 틈' 1의 503 때 '정산서를 불러오지 못했습니다'와 [조정 요청] 꺼짐을 보았다) | 없음 | 없음 |
| BC-11 재인증 | 일부 실패 | [승인] → '다시 인증해 주세요' 대화상자. [취소] → 닫히고 요청 0건. TOTP 틀림 → `POST /v1/ops/auth/reauthentications` **422** `reauth-code-invalid`, 대화상자에 '비밀번호나 인증 앱 코드가 맞지 않습니다…', 승인 요청은 나가지 않는다. 바른 값 → 200 `next: PASSKEY` → 가상 패스키 → 200 `DONE`(factors password·totp·passkey) → `POST …/approvals` **200**. 그러나 (1) 대화상자 본문이 **'회차 취소 확정은 되돌릴 수 없습니다…'**로 정산 조정 승인과 맞지 않는다, (2) 첫 단계 단추가 d5 §7.7의 [재인증하고 승인합니다]가 아니라 [확인하고 계속]이다, (3) 둘째 단계 화면('비밀번호와 인증 앱 코드를 확인했습니다'·[패스키로 확인])이 없이 바로 브라우저 패스키 창을 부른다 | 기대한 422 한 건 | `scr046-adjust-reauth.png` |
| BC-12 승인 뒤 다시 읽기·반려 | 통과 | `S-ok3` -10,000원 승인 → '승인했습니다', 배지 '완료', 브리프를 다시 읽어 '통지됨'·지급액 **835,500원**(845,500 - 10,000). DB: 정산서 `NOTIFIED`·`payout_amount 835500`·`adjustment_amount -10000`, 조정 `APPLIED`, 승인 `DONE`. `second-commander`가 `S-ok2` 요청을 사유와 함께 [반려] → `POST …/rejections` **200**, 재인증 없음, '반려했습니다'·배지 '반려'·'닫힘 사유 …', DB: 승인 `REJECTED`, 조정 `VOID`, 정산서 `CONFIRMED`·845,500 그대로 | 없음 | `scr046-adjust-approved.png` |
| BC-13 768(태블릿) | 통과 | 폭 768에서 가로 넘침 없음(`scrollWidth` 768). `jun` 목록에 양식과 카드, `sujin` 목록에서 승인 ID 링크를 누르면 `/cs/approvals/{id}` 다음 화면으로 열린다. 상세의 [승인]·[반려]는 버튼 모양 없이 글자 크기(폭 28px)로 붙어 있다(1280에서도 같다, 아래 관찰) | cs 역할 `alerts` 403 | 없음 |
| BC-14 360(휴대폰) | **실패** | `jun` 폭 360 목록에 **양식 전체(정산서 ID·불러오기·사유·금액·메모·[조정 요청])가 그대로 그려진다**. d5 §3.9 SCR-046 행의 '요청 만들기'는 휴대폰 범위 밖이라 안내 카드('이 작업은 태블릿이나 데스크톱에서 합니다…' [링크 복사])여야 하는데 없다(계획 §4.2 '미리 아는 위험'과 같다). 승인 상세(`sujin`)는 넘침 없이 세로로 모두 보이고 단추가 하단 탭에 가리지 않는다. 그러나 단추 바로 위는 '반려 사유' 칸이고 무엇을 승인하는지 한 줄이 없다 | 없음 | `scr046-adjust-form-360.png`, `scr046-adjust-detail-360.png` |
| BC-15 콘솔·저장소 | 통과(화면 밖 403 하나) | 모든 실행에서 CSP·Trusted Types 보고와 페이지 오류가 없다. 콘솔 오류는 cs_lead·cs_agent 세션에서 셸이 부르는 `GET /v1/ops/alerts` 403 하나(SCR-046 밖)와 기대한 422뿐이고, 경고는 `No HydrateFallback element…` 하나다. `jun`·`sujin`의 `localStorage`·`sessionStorage`는 비어 있다(브리프·금액 없음) | 위와 같음 | 없음 |

## 실패와 확인 못 함

- **BC-14 휴대폰에서 요청 만들기 양식이 그려진다(실패).** 재현: `jun`(cs_lead)으로 로그인 → 창 폭 360 → `/cs/approvals`. 기대: 양식 자리에 안내 카드(d5 §3.9 '범위 밖의 일은 버튼을 숨기지 않고, 그 자리에 안내 카드'). 실제: `SettlementAdjustmentForm`이 폭과 상관없이 그려지고 [조정 요청]까지 쓸 수 있다. 코드 자리는 `apps/console-host/src/pages/cs-approvals/ui/ConnectedPage.tsx`의 `actor?.role === 'cs_lead' ? <SettlementAdjustmentForm /> : null`. 계획대로 이 묶음에서 고치지 않고 후속 조각(예 `F-06-3-s3b`, 가장 낮은 단계 재현 시험부터)으로 넘긴다. 같은 화면의 '단추 바로 위 무엇을 승인하는지 한 줄'도 없다.
- **BC-11 재인증 대화상자 글이 다른 업무 것이다(일부 실패).** 재현: `sujin`으로 정산 조정 승인 상세 → [승인]. 본문이 '회차 취소 확정은 되돌릴 수 없습니다. 비밀번호와 인증 앱의 6자리 코드를 넣고, 이어서 뜨는 패스키 창에서 확인해 주세요.'다. 첫 단계 단추가 [확인하고 계속](d5 §7.7 '패스키 확인' 행은 [재인증하고 승인합니다])이고, 패스키 둘째 단계 화면이 없다. 대화상자는 `features/admin-reauth/ReauthDialog.tsx`(act `APPROVAL`)이고 F-07-2 계약 승인 확인(`docs/review/browser-check/F-07-2/contract-approval.md` 3단계)에서도 같은 단추 글을 보았다. 승인 업무 종류별 본문을 넘기지 않는 것으로 보인다.
- **BC-09 요청자에게 [승인]·[반려]가 비활성으로 보이고 이유 글이 없다(일부 실패).** 재현: `jun`이 자기 요청 상세를 연다. d5 §7.7 ③은 '요청자 본인에게는 비활성 + aria-describedby "요청한 분은 승인할 수 없습니다"'라 비활성 자체는 정본과 맞고, 대본의 '[승인]이 없다'와는 다르다. 빠진 것은 이유 글이다(지금 설명은 '승인하면 재인증 창이 열립니다…').
- **BC-01 양식 머리 안내 한 줄이 없다(관찰).** d5 §7.7 그림의 '파트너 이의가 없는 정산서를 고칠 때 씁니다. 이의를 받아들인 조정은 CS 처리함의 '정산 이의' 건 상세에서 요청합니다.'가 양식에 없다.
- **BC-10 브리프를 못 읽을 때 [승인] 잠김: 확인 못 함.** 승인 상세에서 브리프 실패를 만들려면 무대를 더 흔들어야 해 하지 않았다. 코드(`ConnectedPage.tsx` `briefMatchesTarget`)와 S3 배선 시험이 덮는다.
- **관찰: 정산 조정 상세의 반려 사유 칸·[승인]·[반려]가 스타일 없는 기본 요소다.** 1280·768·360 모두 단추가 글자 크기(폭 28px)로 붙어 있고 반려 사유 칸도 작다(`scr046-adjust-detail-360.png`). 다른 승인 종류의 `ContractApprovalActions`처럼 버튼 모양이 없다. 정본 위반이라기보다 다듬을 거리다.
- **관찰: 승인 적용이 실패하면 그 정산서가 7일 묶인다.** '무대 틈' 2를 메우기 전 `S-ok` +10,000원 요청(`a8747011-…`)을 승인했을 때 ops는 503을 돌려주며 승인 업무를 `FAILED`로 닫았고, payment 조정 행은 `PENDING`으로 남았다. 화면은 '처리하지 못했습니다. 다시 불러와 확인해 주세요'를 띄우고 카드는 '승인 대기'로 남았다. 남은 `PENDING` 행 때문에 같은 정산서에 새 조정 요청은 유일 색인(`statement_adjustment_pending_uidx`)에 막히고, 7일 기한(`ADJUSTMENT_PENDING_TTL_MS`, [가정])까지 풀리지 않는다. d5 §7.7 '실패면 원인을 고친 뒤 [다시 실행]'과 어떻게 맞출지는 후속에서 정한다.

## 무대 틈(제품 결함 아님, 추적 파일은 고치지 않음)

1. **데모 ops-svc에 `PEAKET_PAYMENT_HTTP_URL`이 없다.** `deploy/envs/local/demo/ops-svc.yaml`·`deploy/workloads/ops-svc/values.yaml` 어디에도 없어서, 데모에서 ops → payment 정산 내부 HTTP(브리프·조정 요청·승인 적용)가 모두 503 `settlement-dependency-unavailable`이다. 이번에는 클러스터 Deployment에만 더했다. 다음 `cluster.mjs demo`가 차트를 다시 적용하면 사라진다.
2. **데모 bundle의 payment-svc에 `PEAKET_INTERNAL_TOKEN`이 없다.** `PRF-175` 확인(`docs/review/browser-check/PRF-175/charged-closed-refund.md` '무대 틈')이 purchase-svc에서 본 것과 같은 틈이 payment-svc에도 있다(`tools/local/demo-objects.mjs`의 `demo-bundle-env`). 승인 적용 때 payment → ops `GET /internal/v1/approval-requests/{id}`가 403이다. 이번에는 클러스터 Secret에만 더했다.
3. **payment 마이그레이션 실행기가 데모 앱 역할로 끝까지 돌지 않는다.** develop의 `services/payment-svc/scripts/migrate.mjs`는 매 실행 끝에 `db/roles.sql`을 돌리는데, 데모처럼 앱 역할(`payment_app`) 주소로 돌리면 `CREATE ROLE`이 42501로 실패한다. 이번에는 그 앞의 `0041`·`0042`가 이미 적용된 것을 확인하고 넘어갔다. `cluster.mjs demo`의 payment 마이그레이션 잡도 같은 주소를 쓰므로 다음 데모 재구성 때 걸릴 수 있다.
4. **무대를 만든 PC의 비밀 파일이 없다.** 지금 `lane4-demo`의 Secret은 이 PC의 어느 작업 폴더 `.cache/peaket-tools/demo-secrets/secrets.json`과도 맞지 않는다. 비밀번호·TOTP는 Secret `demo-bootstrap`에 있으나 패스키 개인키는 없어, commander 승인에는 시험 자격을 새로 더해야 했다.

## 되돌린 것과 남긴 것

- **되돌림**: 합성 정산서 다섯과 거기에 매달린 이의·조정·감사 행, ops 승인 업무 셋(`a8747011-…` FAILED, `1d2d11b4-…` REJECTED, `ee6667dc-…` DONE)과 그 표, identity 시험 패스키 한 행을 지웠다. ops 감사 사슬 행은 남겼다. 자세한 셈은 아래 '정리'.
- **남김**: 새 이미지 셋과 그 마이그레이션(ops 0061, payment 0041·0042), gw-ops 라우트 일곱, ops `PEAKET_PAYMENT_HTTP_URL`, payment `PEAKET_INTERNAL_TOKEN`. 모두 develop 정의 쪽으로 무대를 맞춘 것이라 다른 갈래의 확인을 막지 않는다. 옛 이미지는 이 PC Docker에 `peaket/{ops-svc,bundle,console-host}:demo-before-scr046` 태그로 남겼다.

## 정리

| DB | 지운 것 | 남긴 것 |
| --- | --- | --- |
| payment | `settlement_statement` 5, `statement_adjustment` 3, `statement_dispute` 1, `settlement_statement_audit` 1 | 없음(지운 뒤 다섯 ID 0건) |
| ops | `approval_request` 3, `approval_vote` 2 | `audit_chain` 8행(요청·승인·반려·실패 감사). 해시로 이어진 감사 사슬이라 지우면 사슬 검증이 깨지므로 남겼다 |
| identity | `admin_passkey` 시험 자격 1(`scr046-browser-check`) | `sujin`의 재인증 실패 셈(BC-11에서 일부러 틀린 TOTP 두 번). 그 뒤 성공한 재인증이 있었다 |

시험 세션 쿠키·패스키 키 파일은 이 PC 임시 폴더에서 지웠다.
