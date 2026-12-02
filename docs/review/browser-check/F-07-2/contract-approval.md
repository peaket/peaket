# 브라우저 확인: F-07-2 T2 SCR-046 계약 조건 변경 승인

- 날짜: 2026-12-03(KST 새벽)
- 무대: 데모 kind `lane4-demo`, 관제 콘솔 `https://console.peaket.example:19444`
- 가지: `merge/freeze-all`. 확인 중 제품 코드·계약·마이그레이션은 고치지 않았다.
- 계정:
  - 요청: `minho`(operator, 표시 이름 민호)
  - 승인: `sujin`(commander, 표시 이름 수진)
  - 409 재시도: `second-commander`(commander, 표시 이름 두 번째 commander)
- 브라우저: `tools/web-checks`의 Playwright(Chromium) headless 1440×1000, `ignoreHTTPSErrors: true`, `--host-resolver-rules=MAP *.peaket.example 127.0.0.1`. 재인증은 실제 비밀번호·TOTP·가상 패스키(CDP WebAuthn)로 마쳤다.
- 결과: **통과(정상 흐름·409)**. 실제 core-svc가 승인 업무를 예약하고 ops-svc가 승인 뒤 core에 적용해 `promoter_contract` 새 행과 `promoter.commission_rate_bp`가 바뀌는 것을 화면과 DB로 확인했다.

## 단계와 결과

| # | 단계 | 실제 응답·화면 | 결과 |
| --- | --- | --- | --- |
| 1 | operator가 계약 조건 변경 요청 | `POST /v1/ops/promoters/167b8579-…/contract-term-changes` → **202** `{"approvalId":"01a23757-d005-72d4-8017-1aff93c04ded","status":"PENDING_APPROVAL",…}`. core `promoter.pending_contract_approval_id`가 이 ID로 예약됐다 | 통과 |
| 2 | 요청 직후 상세 | `/cs/approvals/01a23757-…`에 `1인 승인`, `계약 조건 변경`, 파트너 ID, 요청자 `d40f02cd-…`(operator), 사유, 표 `중개수수료율 10% → 8.75%`, `계약 보증 10% → 8.75%`, `보증 종류 보증금 → 보증금`이 보인다. 승인 단추가 활성이다 | 통과 |
| 3 | 승인 → 재인증 | [승인]을 누르면 `다시 인증해 주세요` 대화상자가 열린다. 비밀번호·TOTP를 넣고 `확인하고 계속`을 누르면 가상 패스키 창이 이어서 확인된다 | 통과 |
| 4 | 승인 결과 | `POST /v1/ops/approval-requests/01a23757-…/approvals` **200**, 응답 `status: DONE`, `approverId: 2a04fcd7-…`(수진). 화면에 `계약 조건 변경을 승인했습니다. 승인 뒤 판매 승인을 받는 공연부터 바뀐 값이 적용됩니다.`가 뜨고, 다시 읽으면 단추가 비활성이며 `이미 처리된 승인 요청입니다.`가 보인다 | 통과(스크린샷) |
| 5 | core 반영 | core `promoter.commission_rate_bp` **1000 → 875**, `pending_contract_approval_id` **NULL**. `promoter_contract`에 새 행 `01a23759-…`(875/875, `DEPOSIT`, `["2026-12-02 15:22:31.753+00",)`, `approval_id=01a23757-…`)이 생겼고 이전 행의 상한이 그 시각으로 닫혔다 | 통과 |
| 6 | 같은 승인 재시도 | `second-commander`로 같은 승인에 `POST …/approvals`(재인증 토큰 없이) → **409** `contract-approval-not-pending` `승인 대기 중인 계약 변경이 아닙니다`. 화면도 `이미 처리된 승인 요청입니다.`로 단추가 비활성이다 | 통과 |
| 7 | 권한(정본 대조) | 상세는 요청자·commander만 200이고 `cs_lead`·`cs_agent`·다른 operator는 404다(기존 J-T29 ⑦ 시험). 이번에는 화면에서 요청자 minho·승인자 sujin만 눌렀다 | 통과(기존 시험) |

## 확인한 값

| 무엇 | 값 |
| --- | --- |
| 승인 ID | `01a23757-d005-72d4-8017-1aff93c04ded` |
| 승인 상태·승인자 | `DONE`, `2a04fcd7-88c3-41ba-ae32-3708ed69a823`(수진) |
| 파트너 | `167b8579-ea5c-4451-a5b9-5f13b1f41cd0`((주)스텔라라이브) |
| 바뀐 계약 | 중개수수료율 875bp·보증 875bp·`DEPOSIT`, 새 계약 행 ID `01a23759-a5e7-7645-9054-8ac0bc2cbae5` |
| 이전 계약 | 1000/1000, 상한 `2026-12-02 15:22:31.753+00` |
| 화면 글 | `계약 조건 변경을 승인했습니다. 승인 뒤 판매 승인을 받는 공연부터 바뀐 값이 적용됩니다.`, `이미 처리된 승인 요청입니다.` |

## 시험 방법에서 배운 것

- ops 내부 `PUT /internal/v1/approval-requests/{id}`로 승인을 직접 만들면 core의 `promoter.pending_contract_approval_id`가 예약되지 않아, 승인 때 core가 `409 contract-terms-changed`로 거절한다. 실제 흐름은 **core의 `POST /v1/ops/promoters/{id}/contract-term-changes`**로 만들어야 한다. 이 경로가 core 예약과 ops 승인 업무를 한 번에 만든다.
- 승인은 요청자와 다른 commander **1명**이 하면 끝난다. 화면의 `1인 승인`은 이 뜻이고, `requiredApprovals: 2`는 요청자+승인자를 세는 일반 승인 모델의 값이다. 요청자 본인은 승인할 수 없다(403 `approval-self-not-allowed`).
- 패스키 가상 인증기의 `signCount`는 identity DB의 현재 값보다 커야 한다. 이전 확인에서 `signCount=2`가 남아 있었는데 1로 시작해 `422 passkey-assertion-invalid`가 났고, 3으로 올려 통과했다. 데모 확인 스크립트는 DB의 `admin_passkey.sign_count`를 읽어 \(+1\)로 시작해야 한다.

## 남은 T4

- 실제 AWS·Argo CD·CloudFront에서 같은 승인을 다시 본다.
- 실제 결제·정산에서 바뀐 수수료율이 판매 승인 뒤 회차에 고정되는지 본다.
- 요청자·승인자 역할을 실제 운영 계정으로 나눈 무대에서 403·404를 다시 본다.

## 스크린샷

- `docs/review/browser-check/F-07-2/scr046-contract-approved.png` — 승인 직후 성공 안내와 `이미 처리된 승인 요청입니다.`가 보이는 SCR-046 상세
