# 브라우저 확인: F-07-9 T2 SCR-065 판매자 정보 변경 검토·승인

- 날짜: 2026-12-02
- 무대: 데모 kind `lane4-demo`, 게이트웨이 포트 19441~19445(관제 콘솔·ops-api 19444)
- 가지·커밋: `merge/freeze-all`, 서버·계약은 `fee7daf08`(F-07-9 T1). 확인 중 코드·계약은 고치지 않았다.
- 계정:
  - 승인: commander `sujin`(`sujin@peaket.test`, `seller_profile_change.decided_by = 2a04fcd7-88c3-41ba-ae32-3708ed69a823`)
  - 읽기 전용: cs_lead `jun`(`jun@peaket.test`)
- 결과: **통과**. 판매자 정보 탭의 검토 카드에서 승인 → HTTP 200 → 성공 안내 → `pendingSellerChange` null·값 반영까지 실제 클릭으로 확인했다. 같은 요청 재승인은 같은 200(같은 `decidedAt`)이었고, CS 역할은 버튼 비활성·직접 POST 403이었다.
- 브라우저: `tools/web-checks`의 Playwright(Chromium) headless, 1280×1000, `ignoreHTTPSErrors: true`, `--host-resolver-rules=MAP *.peaket.example 127.0.0.1`.

## 준비(실행한 명령)

1. core-svc 이미지(저장소 뿌리):
   - `docker build -f services/core-svc/Dockerfile -t peaket/core-svc:demo .` → 성공.
   - `.cache/peaket-tools/kind-v0.33.0/kind.exe load docker-image peaket/core-svc:demo --name lane4-demo` → 성공.
   - `kubectl --kubeconfig .cache/peaket-tools/kubeconfig-lane4-demo -n core rollout restart deploy/core-svc` → `deployment.apps/core-svc restarted`, `rollout status` → `successfully rolled out`.
2. 0068 마이그레이션(데모 DB에는 아직 `decided_by`·`decision_reason`이 없었다):
   - 새 core-svc 이미지로 `demo-migrate-core-f079` Job을 `purchase` 네임스페이스에 만들고 `PEAKET_MIGRATION_DATABASE_URL=postgres://postgres:${POSTGRES_PASSWORD}@demo-postgres.purchase.svc.cluster.local:5432/peaket_demo_core`로 `node scripts/migrate.mjs`를 돌렸다.
   - 첫 실행은 `PEAKET_ENV`가 없어 `MigrationError: DIRECT_URL_REQUIRED`(sslmode=verify-full 요구)로 실패했다. `PEAKET_ENV=local`을 넣어 다시 돌려 `core-svc 마이그레이션 끝(1개 적용, 0개 이관)`으로 통과했다. 표에 `decided_by`·`decision_reason`이 생겼다.
3. 데모 픽스처(데모 DB에만 넣었고 코드·계약이 아니다):
   - 시드 promoter 스텔라(`167b8579-ea5c-4451-a5b9-5f13b1f41cd0`)에 `promoter_contract` 첫 계약 행이 없어 `GET /v1/ops/promoters/{id}`가 404였다(0033 백필은 마이그레이션 시점의 기존 행만 채우고, 데모 시드는 그 뒤에 들어간다). 1000bp·1000bp·DEPOSIT·`[now,∞)` 계약 1행을 넣어 상세가 200이 됐다.
   - `seller_profile_change`에 검토 대기 1건(`id 0190f0f0-…-0079`, `changes = {items:[{legalName,(주)스텔라라이브},{representative,김대표},{phone,02-1234-5678}], evidenceRef:"demo-fixture:F-07-9-T2"}`, `status IN_REVIEW`, `requested_at now()`)을 넣었다. 표에 `requested_by`·`requested_account_id` 칸은 없다(0066·0068 구조 확인).
4. 게이트웨이·콘솔:
   - 다른 세션이 `node tools/ci/gateway-routes.mjs --write`로 만든 판매자 결정 경로(`POST`·`OPTIONS /v1/ops/promoters/[^/]+/seller-profile-change-decisions/[^/]+`)를 데모 클러스터에 적용했고, 내가 `gw-ops-api` 라우트에 그 정규식 2건이 있음을 확인했다.
   - 다른 세션이 `peaket/console-host:demo`를 다시 빌드·적재하고 `deploy/console-host`를 재시작했다. 다만 이미지 안 데모 nginx 설정의 CSP `connect-src`가 `https://ops-api.peaket.example:18444`로 고정돼 있어 19444 무대에서 브라우저가 ops-api를 부르지 못했다. 저장소는 고치지 않고 데모 무대에서만 그 문자열을 19444로 바꾼 이미지 층을 `peaket/console-host:demo`에 얹어 다시 싣고 `deploy/console-host`를 재시작했다(콘솔 JS 자체는 19444를 가리켰다).
   - gw-ops는 `requireOriginVerify: true`라 브라우저가 `x-peaket-origin-verify`를 보낼 수 없다(운영은 CloudFront가 붙인다). 화면·권한 로직은 바꾸지 않고, Playwright 요청에 CloudFront가 붙이는 `x-peaket-origin-verify`·`cloudfront-viewer-address: 127.0.0.1:443` 두 머리만 더했다(사전 요청에도 붙도록 `context.route`에서 처리).

## 단계와 결과

| 단계 | 결과 | 근거 |
| --- | --- | --- |
| 검토 카드 표시 | 통과 | `검토 중인 변경 요청 2026.12.02. 19:05 KST 접수 · 상호·대표자 변경이라 판매자 정보를 다시 확인합니다 · 근거 서류: demo-fixture:F-07-9-T2`. 표 3행: 상호 `(주)스텔라엔터테인먼트 → (주)스텔라라이브`, 대표자 `예시 대표 → 김대표`, 전화 `02-0000-0000 → 02-1234-5678` |
| 승인 | 통과 | 사유(1~500자)를 넣고 [승인하기] → **HTTP 200**, `status: APPLIED`, `fields: [legalName, representative, phone]`, `decidedAt: 2026-12-02T10:05:12.291Z`. 화면에 `판매자 정보 변경 요청을 승인했습니다.`, 판매자 정보 표가 새 값으로 바뀌고 `검토할 판매자 정보 변경 요청이 없습니다.` |
| 승인 뒤 조회 | 통과 | `GET /v1/ops/promoters/{id}` → 200, `pendingSellerChange: null`, `seller.legalName=(주)스텔라라이브`, `representative=김대표`, `phone=02-1234-5678`. DB도 `status APPLIED`, `decided_by`(수진), `decision_reason`, `decided_at`, `promoter` 3칸 반영. core 구조화 로그 `seller_profile_change_decided`에 `reviewerRole: commander`·전후 3칸이 남았다 |
| 같은 요청 재승인(멱등) | 통과 | 같은 본문으로 다시 POST → **HTTP 200**, 같은 `decidedAt`(2026-12-02T10:05:12.291Z), 같은 `seller`·`fields`. 409가 아니었다(정본의 자연 멱등 규칙) |
| CS 읽기 전용(선택) | 통과 | `cs_lead`(준)로 판매자 정보 탭을 열면 [승인]/[반려]가 비활성이고 `판매자 정보 검토는 operator·commander만 할 수 있습니다. CS는 읽기만 합니다.`가 보인다. 같은 요청 직접 POST는 **HTTP 403**. 확인용 이메일 변경 대기 1건은 끝난 뒤 지웠다 |
| 콘솔 오류 | 통과 | 승인 흐름의 페이지 콘솔 오류 0(CS 직접 POST 403 1건은 일부러 낸 요청의 응답이라 제외) |

## 스크린샷

- `docs/review/browser-check/F-07-9/scr065-seller-pending.png` — 검토 카드(현재 값·바꿀 값·사유 버튼)
- `docs/review/browser-check/F-07-9/scr065-seller-approved.png` — 승인 성공 안내·바뀐 값·대기 없음
- `docs/review/browser-check/F-07-9/scr065-seller-cs-readonly.png` — CS 역할의 비활성 버튼·안내

개인정보·계좌번호는 넣지 않았다.

## 404 이력과 원인

- 판매자 결정 경로의 **404는 관찰하지 못했다**. 다른 세션이 게이트웨이 라우트를 생성·적용한 뒤에 내가 처음 POST했기 때문이다. 적용된 `gw-ops-api` 라우트에 그 경로의 POST·OPTIONS가 있음을 확인했다.
- 첫 `GET /v1/ops/promoters/{id}`의 404는 게이트웨이가 아니라 core-svc의 `not-found`였고, 원인은 위 `promoter_contract` 행 누락이었다. 계약 행을 넣은 뒤 200이 됐다.

## 남은 위험과 T4

1. **실제 cloud·실기기**는 보지 않았다. 이번 확인은 데모 kind와 headless Chromium 1280×1000이다. CloudFront·Argo CD·실기기 레이아웃은 T4다.
2. 이 탭의 **360·768 레이아웃**은 이번에 보지 않았다(데스크톱 1280만). 소스 시험·기존 reflow와 별개다.
3. UI에서 **반려(REJECTED)**는 누르지 않았다. 반려는 core 단위·HTTP 시험이 덮는다.
4. 데모 도구는 이 확인 뒤에 고쳤다(같은 날):
   - 관제 콘솔 nginx CSP의 `connect-src`를 빌드 인자 `PEAKET_OPS_API_ORIGIN`으로 바꿔 19444 무대에서도 ops-api를 부를 수 있게 했다(`69b276ec8`).
   - 데모 시드가 `promoter`와 함께 `promoter_contract` 첫 계약을 만들게 했다(`b1a8d1f35`). 새로 시드한 무대에서는 시드 파트너 상세가 404가 아니다.
5. 파트너 알림(이메일·문자)과 ops-svc 감사 체인 편입은 여전히 후속 몫이다(T1 기록 그대로).

## 정리

- 확인용 CS 대기 행은 지웠고, 승인된 행(`0190f0f0-…-0079`, `APPLIED`)만 남겼다. `promoter` 값은 승인 결과(`(주)스텔라라이브`·`김대표`·`02-1234-5678`)다.
- 다른 세션의 추적 안 된 파일은 건드리지 않았고, 이 세션은 스테이징·커밋·푸시를 하지 않았다.
