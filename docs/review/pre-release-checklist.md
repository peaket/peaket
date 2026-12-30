# 출시 전 운영 확인 체크리스트

- **무엇**: 출시 전에 실제 운영 환경과 실제 결제사 가맹 계정, 실제 운영자 계정이 생긴 뒤 사람이 직접 확인해야 할 항목을 한 문서에 모은 목록이다. 자동 시험으로 확인된 것과 아직 사람이 운영에서 확인해야 할 것을 나눠 적었다.
- **바탕**: 2026-12-18 소유자 결정 D18-1~D18-5를 [소유자 결정 기록](../lanes/owner-decisions-2026-12-18.md)에서 옮겼다. 근거 문서는 [ADR-0476](../adr/0476-payment-reconciliation-onsale-calendar-source.md), [ADR-0477](../adr/0477-payment-ops-tools-two-person-approval.md), [payment §4.1·§6·§8·§12](../features/payment.md), [RB-19](../runbooks/RB-19.md)다.
- **정본 아님**: 이 문서는 정본이 아니다. 확인이 끝나면 결과를 해당 정본과 런북에 반영한다. 확인한 실제 값이 정본·코드와 다르면 그 정본·코드·시험을 함께 고치는 묶음을 따로 연다(이 문서는 확인 결과를 적는 곳이고, 코드나 정본을 고치는 곳이 아니다).
- **말 풀이**: '보수 운영값'은 실제 값이 확인되기 전까지 더 안전한 쪽으로 정해 둔 값이다. '결제사 단건 조회'는 주문이나 결제 하나를 결제사에 물어 그 답(원문)을 보는 일이다. '온세일'은 좌석이 한꺼번에 열리는 판매 시작이고, '온세일 일정 어댑터'는 그 시작 시각을 읽어 대사 실행을 미루는 부품이다.
- **아직 하지 않은 것**: 모든 확인 항목은 아직 확인하지 않았으므로 `- [ ]`다. 확인하지 않은 일을 통과처럼 적지 않는다. 실제 비밀 값과 실제 계정 값(토큰·비밀번호·계좌번호·운영자 이메일 등)은 이 문서에 적지 않는다.

## 1. D18-5 — RB-19 [가정] 값과 실제 결제사 화면·단건 조회

- **확정한 운영 보수값(유지)**: `REQUESTED` 행을 기다리는 24시간 [가정], 처리 중·확인하지 못함의 기다림 끝인 만든 날 다음 두 번째 영업일 18시 [가정], 영업일 10시와 17시 [가정]에 다시 보는 규칙을 운영 보수값으로 확정했다. 지금은 코드와 [RB-19](../runbooks/RB-19.md)의 `[가정]` 표시를 그대로 둔다. 실제 화면과 응답으로 이 값이 맞는지 확인하기 전에는 `[가정]`을 떼지 않는다.
- **실제 토스·포트원 가맹 계정이 생기면 확인할 항목**:
  - [ ] **토스 상점관리자 콘솔**: 실제 결제를 찾아 '결제조회 > 가상계좌'의 '취소' 표시(전액 환불)를 확인한다. 부분 환불이 끝났을 때 화면에 나오는 표시 이름([RB-19](../runbooks/RB-19.md) 표의 `[확인 필요]`)과 '결제 취소'·'취소요청'이라는 문구가 실제 화면에 있는지 확인한다.
  - [ ] **포트원 관리자콘솔**: '통합 조회 > 통합 결제'의 '결제 취소' 표시(`CANCELLED`·`PARTIAL_CANCELLED`)와 상태 이름을 확인한다. 처리 중인 취소 요청이 콘솔 화면에 따로 보이는지도 확인한다([RB-19](../runbooks/RB-19.md) 표의 `[확인 필요]` — 화면에 없다는 것만으로 안 나갔다고 판단하지 않는다).
  - [ ] **단건 조회 응답(토스·포트원 둘 다)**: 토스 `cancels[]`의 금액과 `cancelStatus`(특히 `DONE`이 아닌 실제 상태 이름과 처리 중 표시), 포트원 `cancellations[]`의 상태(`REQUESTED`·`SUCCEEDED`·`FAILED` 등)와 결제 상태(`PAID` 등)를 확인한다. [RB-19](../runbooks/RB-19.md)가 말하는 `취소요청`·처리 중 표시·상태 이름이 실제 응답과 맞는지 대조한다.
  - [ ] **환급 도착·안내**: 토스의 영업일 2일(의심 거래로 잡히면 최대 9영업일) 안내, 포트원의 1~2영업일 안내, 그리고 토스 은행 실패 시 정산 담당자에게 보내는 메일 안내가 API로 요청한 환불에도 오는지([RB-19](../runbooks/RB-19.md) 54행 `[확인 필요]`) 확인한다.
  - [ ] **값 확인 결과**: 24시간, 두 번째 영업일 18시, 영업일 10시·17시 재확인을 실제 화면·응답으로 확인한다. 값이 같으면 정본과 런북에서 `[가정]`·`[확인 필요]` 표시를 걷거나 실제 값으로 바꾼다. 다르면 [payment.md](../features/payment.md) §6·§12, [RB-19](../runbooks/RB-19.md), payment-svc의 24시간 상수(`RECON_STALE_CANCEL_MS`, `REFUND_RESEND_MIN_AGE_MS`)와 그 시험(`payment-reconciliation.test.ts`, `payment-tools.test.ts` 등)을 함께 고치는 코드 묶음을 따로 연다.

## 2. D18-1 — 운영 일일 대사(온세일 일정 어댑터) 켜짐 확인

- [ ] **운영 배포 값**: 출시 때 만드는 운영 격리 값 파일(`deploy/envs/prod/payment-svc.yaml`)에 `PEAKET_CORE_HTTP_URL=http://core-svc:8080`(서비스와 릴레이가 함께 쓰는 값. 최상위 `env` 또는 `outboxRelay.env`)을 넣고 `outboxRelay.enabled`를 켠다. 기본 값 파일 `deploy/workloads/payment-svc/values.yaml`의 최상위 `env.PEAKET_CORE_HTTP_URL`이 서비스와 릴레이에 함께 가고 `service.env`와 이름이 겹치지 않는지 확인한다.
- [ ] **내부 토큰·통신**: 릴레이 파드가 `payment-svc-secrets`의 `PEAKET_INTERNAL_TOKEN`을 받고 core-svc의 `GET /internal/v1/events/onsale-opens`를 호출할 수 있는지 확인한다(메시는 payment-svc에서 core-svc로 가는 호출을 이미 허용한다).
- [ ] **정비 일 등록**: 운영 릴레이 시작 로그에 `payment-reconciliation` 정비 일이 등록되고, 주소가 없다는 경고(`payment-reconciliation-calendar`)가 나오지 않는지 확인한다. 경고가 나오면 운영 값의 `PEAKET_CORE_HTTP_URL`, 릴레이 켬 여부, 토큰을 먼저 본다.
- [ ] **첫 실행**: KST 00:10 뒤 첫 실행이 시작되는지 확인한다. 대형·중형 온세일 창([오픈 − 10분, 오픈 + 60분))에 걸리면 10분 뒤로 미뤄지고, 04시대에는 창 안이어도 시작하며, 일정 읽기에 실패하면 `payment-reconciliation-calendar` 경고 한 줄 뒤 일정 없이 돈다. 실행 결과(`reconciliation_run`·지표·경보)로 확인한다. 근거: [ADR-0476](../adr/0476-payment-reconciliation-onsale-calendar-source.md), [payment §8](../features/payment.md).

## 3. D18-2 — 운영 결제 도구 셋 활성화 확인

- [ ] **운영 배포 값**: ops-svc에 `PEAKET_PAYMENT_HTTP_URL=http://payment-svc:8080`, payment-svc 서비스에 `PEAKET_OPS_HTTP_URL=http://ops-svc:8080`(릴레이에는 필요 없음)과 각 내부 토큰(`ops-svc-secrets`·`payment-svc-secrets`)이 있는지 확인한다. `deploy/envs/prod` 값 파일이 `service.env`를 덮어쓰면 두 URL을 함께 넣는다.
- [ ] **게이트웨이 경로**: gw-ops에 `/v1/ops/payment-tools` PathPrefix 경로가 반영되고(`deploy/gateways/gw-ops.routes.yaml`), `GET /v1/ops/payment-tools/pg-lookups`, `POST /v1/ops/payment-tools/refund-resends`, `POST /v1/ops/payment-tools/ledger-corrections`가 ops 인증으로 닿는지 확인한다.
- [ ] **운영자 계정 권한·화면**: 실제 운영자 계정으로 SCR-046(`/cs/approvals`)을 열어 `operator`·`commander`만 결제 도구 패널과 승인 카드를 보고 `cs_agent`·`cs_lead`·`viewer`는 쓸 수 없는지(403 또는 숨김) 확인한다. 결제사 단건 조회는 `no-store`(브라우저·중간 캐시에 남기지 않음), 민감 키 `[REDACTED]` 가림, 32KiB를 넘으면 원문 대신 요약(`rawTruncated`)을 주는지, 열람 감사 기록에 실패하면 503으로 닫히는지 본다.
- [ ] **2인 승인·재인증 흐름**: 실제 admin 계정 둘로 요청자(`operator`·`commander`)가 사유 1~2,000자와 `Idempotency-Key`를 붙여 환불 재전송·원장 정리를 요청하고, 다른 `commander`가 `/cs/approvals/{approvalId}`에서 패스키 재인증(`act=APPROVAL`)으로 승인·실행하는지 확인한다. 요청자 본인 승인·반려 불가, 반려는 `PENDING_APPROVAL`에서만 사유 필수, 승인 요청 철회 없음, 같은 취소 행에 열린 요청이 있으면 409, 같은 초안에 같은 키와 바뀐 초안에 새 키가 어떻게 동작하는지 본다.
- [ ] **감사 체인·결과 기록**: `PAYMENT_OPS_REQUESTED`·`PAYMENT_OPS_EXECUTING`·`PAYMENT_OPS_APPROVED`·`PAYMENT_OPS_FAILED`·`PAYMENT_OPS_REJECTED`·`PAYMENT_TOOL_LOOKUP_VIEWED`가 감사 체인에 남고, 사유 글·결제사 원문·개인정보는 감사 payload에 없는지 확인한다. 승인 결과 `DONE`은 도구 동작이 반영됐다(재장전·기록)는 뜻이지 결제사 돈이 최종 도착했다는 뜻이 아님을 확인한다. 근거: [ADR-0477](../adr/0477-payment-ops-tools-two-person-approval.md), [payment §4.1·§8](../features/payment.md), [RB-19](../runbooks/RB-19.md).

## 4. D18-3·D18-4 — Docker/CI 환경 PostgreSQL 통합 확인(이번 세션 미실행)

이번 세션(2026-12-18) PC에는 Docker가 없어 아래 실제 PostgreSQL 통합 시험을 돌리지 못했다. 합치기 전 또는 출시 전에 Docker/CI 환경에서 모두 돌려 통과를 확인한다.

- [ ] **D18-3 불변식 검사 P7·P8**: `services/invariant-checker` 통합 시험(`test-int/invariants.int.test.ts`, `test-int/payment-migrated.int.test.ts`)과 `services/v0-monolith` 통합 시험(`test-int/invariants.int.test.ts`)을 돌려 불변식 19개 기준선(Q1·Q2, S1~S4, P1~P8, M1~M5)과 P7(취소 행과 결제 원장 사이 이중 환불·덜 준 환불), P8(결제사 취소 합과 결제 원장) 통과를 확인한다. v0 검사 뷰의 새 칸(`payment.cancelled_amount=0`·`failure_category=null`, 빈 `order_cancellation.refund_amount`)도 확인한다.
- [ ] **D18-4 대사 완료 원장**: `services/payment-svc` 통합 시험 `test-int/reconciled-ledger-day.int.test.ts`(13개)와 payment-svc 통합 전체를 돌려 표시용 `CANCELED` 행이 환급 건수·금액에 두 번 세어지지 않고, 같은 환급이 한 번만, 실제 환급 날짜에만 세어지는지 확인한다. payment-svc·purchase-svc·core-svc 원본을 띄우는 ops-svc 통합 시험도 돌린다(CLAUDE.md).
- [ ] **D18-1·D18-2 마이그레이션·제약·동시성**: Docker/CI에서 payment-svc·purchase-svc·core-svc·ops-svc 통합 시험 전체를 돌린다. 특히 새 마이그레이션 넷(ops `0070_payment_ops_tools.sql`, payment `0044_payment_ops_correction.sql`, purchase `0051_refund_ops.sql`, core `0085_merch_refund_ops.sql`)의 CHECK·부분 유일 인덱스(`payment_ops_action_open_uq`)·`payment_ops_correction(payment_id, cancellation_id, attempt)` 유일·도메인 op 표 PK·권한(RLS 포함)을 확인한다. 같은 승인을 두 번 승인·실행했을 때, 같은 취소 행에 다른 키로 요청을 두 번 보냈을 때, 같은 `approvalId`로 원장 보정을 두 번 했을 때가 실제 PostgreSQL 잠금에서 한 번만 반영되는지 확인한다.
- [ ] **정적 검사**: `node tools/ci/migration-check.mjs check`, `node tools/ci/app-role-grants.mjs check`를 통과시킨다.
- [ ] 돌릴 명령(예시):
  ```bash
  corepack pnpm --filter @peaket/invariant-checker test:integration
  corepack pnpm --filter @peaket/v0-monolith test:integration test-int/invariants.int.test.ts
  corepack pnpm --filter @peaket/payment-svc test:integration
  corepack pnpm --filter @peaket/ops-svc test:integration
  corepack pnpm --filter @peaket/purchase-svc test:integration
  corepack pnpm --filter @peaket/core-svc test:integration
  node tools/ci/migration-check.mjs check
  node tools/ci/app-role-grants.mjs check
  ```

## 법률 결정에 딸린 확인(2026-12-24, D24-6~12)

변호사의 법률 자문이 아니라 자체 평가([LEGAL-review](plans/LEGAL-review-2026-12-24.md))에 따른 소유자 결정이다. 실제 이용자를 받기 전에 모두 확인한다.

- [ ] **서버 악성코드 탐지(결정 4, 필수 조건)**: 웹서버·업무 서버·DB 서버의 운영체제에 악성코드 탐지를 켠다. 클라우드 회사의 관리형 기능으로 해도 된다. 켜기 전에 비용 견적과 소유자 승인을 받는다. 최소 이미지와 주 1회 재빌드만으로는 이 항목을 채우지 못한다([내부 관리계획](../security/internal-management-plan.md) 제9호).
- [ ] **사업자 정보와 개인정보 보호책임자**: 소비자 웹의 사업자 정보와 개인정보 처리방침 7절은 가상 값이다(`apps/web/src/entities/policy-doc/model.ts`). 실제 상호·대표자·사업자등록번호·통신판매업 신고번호·주소·전화와 보호책임자의 이름·연락처로 바꾸고, '예시입니다' 문장을 지운다(POL-023, `legal/BAT-590-legal-review.md`).
- [ ] **전기통신사업자 지위(결정 2)**: 부가통신사업 신고를 했거나 신고한 것으로 보는 지위인지 확인한 기록을 남긴다. 확인하기 전에는 ops-svc의 `PEAKET_EMERGENCY_CDR`을 `closed`로 둔다(ADR-0549).
- [ ] **파트너 계약 조항(결정 3)**: 파트너 계약서에 30분 이상 지연, 관람시간 표기 오류, 전염병 취소의 환급·배상 비용을 판매자가 부담한다는 조항을 넣는다. 저장소에는 파트너 약관 문서가 아직 없다(POL-032, ADR-0556).
- [ ] **오류 도구(결정 5)**: 실제 서비스에서 5xx를 하나 내, 오류 도구의 사건에 이용자 가명과 추적 ID가 없고 우리 로그 줄의 `errorEventId`로 찾아지는지 본다(ADR-0552).
- [ ] **광고 동의의 처리 결과 알림(결정 6, 필수 조건)**: 만들었다(2026-12-27, ADR-0618, [notify](../features/notify.md) §7.5). 남은 확인은 실제 이메일이다. 배포한 환경에서 계정 설정의 광고성 정보 수신 동의를 켜고 끈 뒤, 전송자 명칭·날짜·처리 결과가 적힌 이메일이 한 통씩 오는지 본다(정보통신망법 제50조 제7항, 같은 법 시행령 제62조의2).
- [ ] **광고(결정 6)**: 광고 기능은 없다. 먼저 갖춰야 할 2년마다 동의 확인은 만들었다(2026-12-27, ADR-0621). 답이 없으면 동의를 유지하는 해석을 변호사 검토 때 확인한다. 실제 이메일의 수신 거부가 계정의 두 동의를 지우는지도 본다(ADR-0550, [notify](../features/notify.md) §7.4).
- [ ] **가입 때 받는 연계정보(ADR-0631)**: 아직 표를 사지 않은 회원의 연계정보를 가입 때 받는 근거를 변호사 검토로 확인한다(공연법의 구매자 확인 의무로 충분한지, 별도 동의로 받는 지금 방식이 맞는지, 동의를 거부하면 가입할 수 없게 해도 되는지). 1년마다 다시 확인하는 주기도 함께 본다.
- [ ] **탈퇴한 사람의 구매 한도 잇기(ADR-0633)**: 표를 사서 양도하고 탈퇴한 사람의 식별값을 그 회차의 판매가 끝날 때까지 남겨도 되는지 변호사 검토로 확인한다(근거가 되는 법 조항, 알릴 내용, 남기는 기간). 만들어 두었지만 운영에서는 꺼져 있다. 근거가 확인되면 처리방침과 탈퇴 확인 화면에 적고 purchase-svc에 `PEAKET_REJOIN_QUOTA=on`을 준다. 안 된다고 나오면 끈 채로 둔다.
- [ ] **공연·상품 표시·광고 기록 6개월**: 만들었다(ADR-0581, 전자상거래법 제6조 제1항, 같은 법 시행령 제6조 제1항 제1호). 실제 판매 전에 확인한다. 첫 공연을 승인하고 가격을 한 번 고쳐 `production_revision`에 두 판본이 남는지, 정비 일 `display-revision-purge`가 날마다 도는지다. 보인 포스터를 바꾼 뒤 옛 그림 주소가 404가 되고 저장소의 `hidden/production/`에 남는지, 정비 일 `display-image-retention`이 도는지도 본다. 관제에서 그림 한 장을 내리고 되돌려 주소가 404였다가 다시 열리는지, 정비 일 `production-image-place`가 도는지도 본다(ADR-0582). 저장소의 수명 주기 규칙이 `hidden/`을 먼저 지우지 않는지도 확인한다. 개인정보가 아니어서 처리방침에는 적지 않는다.
- [ ] **가린 후기 사진의 CDN 사본**: 실제 CDN 지우기를 이은 뒤(ADR-0257 결정 3), 후기를 가리고 사진 주소가 404가 되는지 본다(ADR-0582).
- [ ] **고지 문안의 판을 올릴 때**: 이미 가입한 사람에게 바뀐 글을 알리고 필요하면 다시 동의받는 흐름이 없다. 실제 이용자가 생긴 뒤 처음 판을 올리기 전에 만든다(ADR-0550).
- [ ] **연계정보 동의를 철회한 사람의 팬미팅 예매**: 동의 기록이 없으면 [예매하기]와 [로비 입장]에서 다시 묻는다(2026-12-25 구현, ADR-0550 결정 6). 실제 서버에서 철회한 계정으로 눌러 보고, 거부하면 대기실로 가지 않는지 본다.
- [ ] **보존 기록의 분리 방식(결정 10, 필수 조건)**: 같은 DB의 전용 스키마가 '기술적 방법'의 분리로 충분한지 전문가에게 묻는다. 감독기관 통합 안내서 110쪽의 'DB와 분리하여'를 함께 보인다. 부족하다는 답이면 보존 전용 DB로 옮긴다(ADR-0592).
- [ ] **사람 확인 없이 막는 힘(결정 9, 필수 조건)**: 공연 상세와 로비에서 사람 확인 도구를 뺀 뒤 봇이 얼마나 더 지나가는지 재지 않았다. **실제 이용자를 받기 전에** 봇 등급별 탐지율과 사람 오탐(NFR-022)을 도구 없이 다시 재고(소유자 결정 2026-12-25), 추가 검증에서 도구를 거부한 통과(`queue_verification_submissions_total{result="passed_without_human_check"}`)를 지켜본다(ADR-0590).
- [ ] **비공개 봇 규칙 판**: 사람 확인을 뺀 가중치 합이 기준값에 닿아야 trust-svc가 읽는다. 배포하기 전에 Secrets Manager의 판을 확인한다. 배포 차례는 trust-svc·identity-svc, queue-svc, 화면이다(ADR-0590).
- [ ] **문의 지우기(결정 7)**: 정비 일 `inquiry-retention`이 날마다 도는지와, 파기 기록(ADR-0555)에 지운 문의가 남는지 확인한다. 소송·수사기관 요청을 받으면 관련 문의에 보전 표시를 하는 일을 CS 절차에 넣는다(ADR-0551).
