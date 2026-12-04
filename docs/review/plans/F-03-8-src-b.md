# 작업 계획: F-03-8-src-b — payment-svc·core-svc의 수사기관 자료 원천 gRPC 서버(AuthorityDataService)

- **무엇**: `F-03-8-src`를 둘로 나눈 뒤쪽이다(감독 결정은 `docs/review/plans/F-03-8-src-a.md` S-1). **payment-svc**(구매자 정보 가운데 결제 메타, 주문 ID로 묻는다)와 **core-svc**(관련 게시물 = 대상자가 쓴 관람 후기 [가정])의 서버를 시험 먼저 만든다. 공통 규칙(모듈 자리·부르는 쪽 확인·입력 검사·범위 거르기·쪽과 커서·읽기 트랜잭션·로그·응답 칸)은 **`F-03-8-src-a.md` §3을 그대로 따르고**, 이 파일은 두 서비스에 다른 점만 적는다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 정본 값은 옮겨 적지 않고 자리만 가리키며, 정본에 없는 값은 [가정]으로 적는다.
- **쉬운 말**: 승인된 수사기관 자료 요청에서 ops-svc가 "이 주문들의 결제 기록"과 "이 사람들이 쓴 후기"를 묻는다. 결제 서버는 카드 번호·가상계좌 번호·결제 키 없이 결제 수단 종류·금액·상태·승인 시각만, 공연 서버는 신고자·조치 사유·조사관 의견 없이 후기 본문·상태·작성 시각만 답한다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/wave-console-f45696`, 출발은 `-a`를 합친 develop(계획 작성 기준 `0e13fa64a`). 차례는 `-a` → `-b` → `-ops`다.
- **묶음 ID와 차례**: 묶음 ID `F-03-8-src-b`. B등급, ADR-0372 차례(계획 → 시험 → 시험 리뷰·고정 → 구현 → 기록). 틀린 구현 표본에 범위 밖 누출·부르는 쪽 확인 빠짐·금지 칸 누출·상한 무시를 넣는다.
- **정본**: `-a`의 정본 목록과 같고, 계약은 `docs/api/proto/peaket/payment/v1/authority_data.proto`·`docs/api/proto/peaket/core/v1/authority_data.proto`, 보안 추적 표는 `docs/security/asvs/payment.md`·`docs/security/asvs/catalog-review.md`, 데이터는 `docs/data.md` §2 `payment`·`review`.
- **용어**: `-a` 머리의 용어와 같다.

## 감독에게

1. **[확인] `-a`에서 바뀐 점**: `-a`의 시험 리뷰·구현에서 공통 규칙(§3)이 바뀌면 감독이 이 줄 아래에 적고, 이 묶음 시험은 바뀐 규칙을 따른다. (`-a` 끝난 뒤 감독이 채운다)
2. **[감독 결정 필요] 결제 메타 [가정](T-1)**: payment DB `payment` 표에는 결제 수단 칸이 없다(`services/payment-svc/migrations/0000_payment.sql:1-24`, 결제 수단 목록은 코드 `PAY_METHODS`뿐, `src/modules/payment/domain/payment-gateway.ts:25`). 추천: `method`는 저장값에서 끌어낸다 — `virtual_account_no`나 `deposit_due_at`이 있으면 `VIRTUAL_ACCOUNT`, `payment_method_ref`(카드 등록 표시, `card_bin`과 함께 있거나 없다, 같은 파일 CHECK)가 있으면 `CARD`, 둘 다 없으면 `UNKNOWN`. 값 자체(가상계좌 번호·BIN·결제 키)는 싣지 않는다. 결제 행 범위: 받은 주문 ID의 결제 행 전부(주문마다 하나, `payment_order_id_key`), 기간을 주면 `approved_at`이 그 안인 행만(승인 시각이 없는 행은 기간을 준 요청에서 빠진다), 기간이 없으면 상태와 상관없이 전부. `amount`는 `{ krw: amount }`(부분 취소 금액은 싣지 않는다). 대안: 결제 수단을 표에 새 칸으로 저장하는 일(payment 마이그레이션, 이 행 밖).
3. **[감독 결정 필요] 게시물 범위 [가정](T-2)**: core `review` 표에서 받은 계정 ID의 후기 전부(VISIBLE·HIDDEN·DELETED 모두, 기간은 `created_at`). 지운 후기는 정비가 본문을 비우거나 계정 ID를 떼므로(`migrations/0026_review_purge_recheck.sql`), 계정 ID가 남아 있으면 남은 본문 그대로 낸다. 신고(`content_report`)·조치(`takedown_action`)·사진은 내지 않는다(ADR-0173 결정 6, proto 머리 주석). 대안: VISIBLE·HIDDEN만.
4. **[감독 결정 필요] core의 내부 토큰 이름(T-3)**: core-svc는 업무 gRPC 가로채기에 `PEAKET_INTERNAL_TOKEN`을 쓴다(`services/core-svc/src/main.ts:499`, 다른 서비스는 `PEAKET_INTERNAL_GRPC_TOKEN`). 추천: core 처리기의 토큰 확인도 core가 이미 쓰는 `PEAKET_INTERNAL_TOKEN`을 쓰고, `-ops`의 core 클라이언트가 그 값을 싣는다(ops-svc도 core 호출에 같은 이름을 쓴다, `services/ops-svc/src/main.ts:134`). `-a` S-2 (가)대로 `CORE_INTERNAL_TOKEN_GRPC_SERVICES`에는 넣지 않고 `CORE_BUSINESS_GRPC_SERVICES`에만 넣는다(`src/grpc-services.ts`).
5. **[확인] 마이그레이션 없음**: payment는 `payment_order_id_key`(주문 ID UNIQUE), core는 `review_account_idx (account_id)`(`migrations/0022_review_role_grants.sql:30`)로 찾는다. core 앱 역할 `core_app`은 `review` SELECT가 있다(같은 파일 7행). 두 서비스 모두 마이그레이션이 잦아(core 이틀 8개, payment 1개) 새 번호를 만들지 않는다.
6. **[알림] 겹침**: core-svc `src/main.ts`는 최근 사흘 11번 바뀌었다(알림 갈래). 이 묶음은 `businessGrpcServices`에 한 묶음, `grpc-services.ts` 목록에 한 줄만 바꾼다. 목록 시험 `services/core-svc/test/core-grpc-services.test.ts`는 시험 담당이 고친다. payment `src/start.ts`는 3번(결제 KMS 갈래).
7. **하지 않음**: identity·purchase(`-a`), ops-svc(`-ops`), 결제 수단 저장 칸, 무대(`-stage`).
8. **'검증' 절**: '(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)' 한 줄로 둔다.

### 감독 결정 자리(감독이 채운다)

| # | 정할 것 | 계획의 추천 | 결정 |
| --- | --- | --- | --- |
| T-1 | 결제 메타(감독에게 2) | `method` 끌어내기(VIRTUAL_ACCOUNT·CARD·UNKNOWN), 기간을 주면 `approved_at` 안인 행만 | 추천대로(감독 결정 2026-12-05) |
| T-2 | 게시물 범위(감독에게 3) | 상태 무관 전부, 신고·조치·사진 없음 | 추천대로(감독 결정 2026-12-05) |
| T-3 | core 토큰 이름(감독에게 4) | `PEAKET_INTERNAL_TOKEN`, 업무 목록에만 | 추천대로(감독 결정 2026-12-05) |

## 계획

### 1. 범위와 비목표

**한다**: payment-svc·core-svc 새 모듈 `authority-data`(`-a` §3.1의 층), 시작 파일 조립(payment `src/start.ts`의 `services` 배열, core `src/main.ts`의 `businessGrpcServices`와 `src/grpc-services.ts` 목록), 단위·짝·통합 시험, 보안 추적 표 두 곳의 '서버 구현' 구절(C-6).

**하지 않는다**: 감독에게 7.

### 2. 지금 상태(2026-12-05, `0e13fa64a`)

| 무엇 | 지금 | 자리 |
| --- | --- | --- |
| payment `payment` 표 | `id`·`order_id`(UNIQUE)·`amount`·`status`(ACCEPTED·AWAITING_DEPOSIT·APPROVED·UNKNOWN·FAILED·PARTIAL_CANCELED·CANCELED)·`approved_at`, 금지 칸 `card_bin`·`payment_method_ref`·`virtual_account_no`·`virtual_account_bank`·`pg_payment_ref`·`pg_confirm_token`·`deposit_secret_hash`·`idempotency_key`·`pg_tx_id` | `services/payment-svc/migrations/0000_payment.sql`, `src/modules/payment/adapters/db/schema.ts` |
| payment gRPC 조립 | `startGrpcServer({ services: [PaymentService, CompensationTransferService], internal: { services: ['…CompensationTransferService'] } })`, 오류 로그는 `safeErrorCode` | `services/payment-svc/src/start.ts:494-514`, `src/safe-error-code.ts` |
| core `review` 표 | `id`·`event_id`·`account_id`·`body`·`status`(VISIBLE·HIDDEN·DELETED)·`created_at`, 그 밖 `notice`·`content_fingerprint`·`author_display`·`basis_order_id`·`rating` | `services/core-svc/migrations/0013_review.sql`·`0026_review_purge_recheck.sql` |
| core gRPC 조립 | 실은 정의의 이름을 `CORE_BUSINESS_GRPC_SERVICES`와 견주고 다르면 시작하지 않는다 | `services/core-svc/src/grpc-services.ts`, `src/main.ts:485-501` |
| core 부르는 쪽 확인 꼴 | 처리기가 토큰·호출자 머리 값을 직접 본다(호출자가 없으면 통과 — 이 묶음은 `-a` §3.2대로 없어도 거절) | `services/core-svc/src/modules/support/inbound/booking-restriction-views.grpc.ts:40-49` |

### 3. 공통 규칙

`F-03-8-src-a.md` §3 전부. 다른 점:

- 입력: payment는 `order_ids`(1~1,000 [가정], 모두 UUID, proto 머리 주석)이고 `account_ids`가 없다. 대상자 잇기 메서드가 없다(둘 다 셈·뽑기 둘뿐).
- 오류 표지: payment는 이미 있는 `safeErrorCode`를 쓴다. core는 같은 규칙의 작은 함수를 `authority-data` 모듈 안에 둔다.

### 4. 서비스별 설계

#### 4.1 payment-svc

| 메서드 | 받는 것 | 읽는 표·칸 | 규칙 |
| --- | --- | --- | --- |
| 셈·뽑기 | `AUTHORITY_DATA_ITEM_BUYER_INFO`만, `order_ids`, 기간 | `payment`(`id`·`order_id`·`amount`·`status`·`approved_at`, `method`를 끌어내는 데만 `virtual_account_no is not null`·`deposit_due_at is not null`·`payment_method_ref is not null`의 참거짓) | `order_id = any($ids::uuid[])`, 기간은 `approved_at`(T-1). 차례·커서 키 `order_id` 오름차순. 행 `PaymentMetaRow { order_id, method, amount: { krw }, status, approved_at }`(승인 시각이 없으면 칸을 비운다) |

- SQL은 금지 칸의 **값**을 고르지 않는다(SELECT 목록에 `card_bin`·`virtual_account_no` 등을 넣지 않고 `… is not null as has_va` 꼴의 참거짓만).
- 모듈 자리: `services/payment-svc/src/modules/authority-data/`. 공개 이름: `paymentAuthorityPackage()`, `authorityDataHandlers`, `AuthorityDataReads`, `DrizzleAuthorityPayments`, `MemoryAuthorityPayments`(씨앗 `[{ id, orderId, amount, status, approvedAt: Date|null, hasVirtualAccount: boolean, hasCardRef: boolean }]` — 메모리 씨앗에는 금지 값 자체를 두지 않는다), 상수 `AUTHORITY_PAGE_SIZE`·`AUTHORITY_MAX_ORDER_IDS`(1000).
- 조립: `services` 배열에 한 묶음, `internal.services`는 그대로(`-a` §3.2).

#### 4.2 core-svc

| 메서드 | 받는 것 | 읽는 표·칸 | 규칙 |
| --- | --- | --- | --- |
| 셈·뽑기 | `AUTHORITY_DATA_ITEM_POSTS`만, `account_ids`, 기간 | `review`(`id`·`account_id`·`event_id`·`body`·`status`·`created_at`) | `account_id = any($ids::uuid[])`, 기간은 `created_at`, 상태 무관(T-2). 차례·커서 키 `(created_at, id)` 오름차순. 행 `PostRow { account_id, review_id, event_id, body, status, created_at }` |

- 모듈 자리: `services/core-svc/src/modules/authority-data/`(`review` 모듈은 다른 갈래가 자주 고쳐 넣지 않는다. `review` 표는 SQL로 읽기만 한다 — identity·purchase `fan-read`와 같은 처리). 공개 이름: `coreAuthorityPackage()`, `authorityDataHandlers`, `AuthorityDataReads`, `DrizzleAuthorityPosts`, `MemoryAuthorityPosts`(씨앗 `[{ id, accountId, eventId, body, status, createdAt: Date }]`), 상수는 `-a`와 같다.
- 조립: `businessGrpcServices`에 한 묶음(core 앱 DB 연결, 후기 모듈이 쓰는 것과 같은 `core_app` 연결), `CORE_BUSINESS_GRPC_SERVICES`에 `'peaket.core.v1.AuthorityDataService'`. `CORE_INTERNAL_TOKEN_GRPC_SERVICES`에는 넣지 않는다(T-3).

### 5. 판정 항목별 시험(시험 담당)

- 이름·꼴·안티패턴 규칙은 `-a` §6 머리와 같다(`C-T77 <번호> <서비스> …`).
- 단위 `services/<서비스>/test/authority-data-grpc.test.ts`, 짝 묶음 `test/authority-store-contract.ts`, 통합 `test-int/authority-data.int.test.ts`.

| 번호 | payment | core |
| --- | --- | --- |
| ① | `-a` §6.1 ①과 같다(토큰을 준 조립·안 준 조립, 던지는 저장소) | 같음(토큰은 T-3의 이름) |
| ② | 대상 주문 둘·다른 주문 하나·승인 시각 경계 행(시작과 같은 행 듦, 끝과 같은 행 빠짐)·승인 시각 없는 행(기간을 주면 빠지고 안 주면 듦): 대상·기간 안 행만 | 대상 계정 둘·다른 계정·작성 시각 경계: 대상·기간 안 행만. DELETED 후기도 계정 ID가 있으면 듦(T-2) |
| ③ | 맡지 않는 항목(BOOKINGS=1·POSTS=4·UNSPECIFIED), 시작 > 끝, 빈 `order_ids`, UUID 아닌 주문 ID, 주문 ID 1,001개(1,000개는 OK), 빈·65자 요청 ID, 틀린 커서 → `INVALID_ARGUMENT` | 맡지 않는 항목(SUBSCRIBER_INFO=5·BUYER_INFO=2·UNSPECIFIED), 계정 ID 501개(500 OK) 등 `-a`와 같음 |
| ④ 수 | 2,001행에서 셈 = 끝까지 뽑은 행 수, 쪽 1,000 이하, 겹침·누락 없음 | 같음 |
| ④ 금지 칸 | 통합 시험: `card_bin`·`virtual_account_no`·`pg_payment_ref`·`pg_confirm_token`·`payment_method_ref`·`idempotency_key`에 카나리아를 넣고 응답 직렬화에 없음. `method`가 T-1 규칙의 세 값 가운데 하나 | 통합 시험: `content_report`(신고 사유·신고 계정)·`takedown_action`(조치 사유)·`review.author_display`·`notice`에 카나리아, 응답에 없음 |
| ④ 로그 | `-a` §6.1 ④ 로그와 같음(주문 ID·행 값이 로그에 없음) | 같음(후기 본문이 로그에 없음) |
| 조립 | — (payment 시작 파일 시험이 무거우면 `-stage`) | `core-grpc-services.test.ts`의 목록 기대에 `AuthorityDataService`를 더하고(옛 시험 고침, 시험 담당), 토큰 가로채기 목록에는 없음을 본다 |

- 틀린 구현 표본: `-a` §6.4의 W1~W10·W13~W16에 더해
  - W18 payment가 SELECT에 `card_bin`·`virtual_account_no`를 고르고 `method`에 섞음(예 `CARD:123456`) → ④ 금지 칸
  - W19 payment가 `account_ids`로 거르려 하거나 주문 조건을 빼먹음 → ②
  - W20 payment가 기간을 `created_at`에 걸음 → ② 승인 시각 경계(만든 시각과 승인 시각을 다르게 씨앗)
  - W21 core가 신고 사유·조치 사유를 함께 읽어 `body`에 붙임 → ④ 금지 칸
  - W22 core가 `CORE_BUSINESS_GRPC_SERVICES`에 안 넣음(시작 실패)·토큰 가로채기 목록에 넣음(토큰 틀림이 `UNAUTHENTICATED`) → 조립 시험, ①
- 처음 기대: 새 모듈이 없어 새 시험은 가져오기 단계에서 실패, `core-grpc-services.test.ts`는 목록에 새 이름이 없어 실패. '실패 확인'에 바른 구현 표본·틀린 구현 흉내 결과를 적는다(`-a`와 같은 방식).

### 6. 바뀔 파일

| 파일 | 바꿈 | 역할 |
| --- | --- | --- |
| `services/payment-svc/test/authority-data-grpc.test.ts`·`test/authority-store-contract.ts`·`test-int/authority-data.int.test.ts`(새) | §5 | 시험 |
| `services/core-svc/test/authority-data-grpc.test.ts`·`test/authority-store-contract.ts`·`test-int/authority-data.int.test.ts`(새) | §5 | 시험 |
| `services/core-svc/test/core-grpc-services.test.ts` | 목록 기대에 한 이름 | 시험 |
| `services/payment-svc/src/modules/authority-data/**`(새), `src/start.ts` | §4.1 | 구현 |
| `services/core-svc/src/modules/authority-data/**`(새), `src/main.ts`, `src/grpc-services.ts` | §4.2 | 구현 |
| `docs/security/asvs/payment.md` | 8.2.2·13.2.2·16.2.5 행 끝 '서버 구현:' 구절(payment-svc 결제 메타, 금지 칸 없음) | 구현 |
| `docs/security/asvs/catalog-review.md` | 같은 세 행(있는 행만, 13.2.2가 없으면 8.2.2·14.2.4·16.2.5)에 core 몫 구절 | 구현 |
| `services/README.md` | payment·core 줄 끝 한 구절 [선택] | 구현 |
| 이 계획 파일 | '실패 확인'·'리뷰'·'시험 결과'·담당 표 | 각 역할 |
| **고치지 않음** | 계약·생성물·메시·ops-svc·platform·`review`·`payment` 모듈 안 파일·마이그레이션 | — |

### 7. 게이트

`-a` §8과 같고 대상만 `@peaket/payment-svc`·`@peaket/core-svc`다. 더해서:

- payment·core를 원본으로 읽는 시험: purchase-svc 시험이 payment 원본을 읽으므로 `pnpm exec turbo run typecheck --filter=@peaket/purchase-svc`, ops-svc 통합 시험이 payment 원본을 읽으므로 `--filter=@peaket/ops-svc` 타입 검사(CLAUDE.md '의존 선언 밖 상대 경로 가져오기').
- core 시작 목록: `pnpm --filter @peaket/core-svc test test/core-grpc-services.test.ts`.
- 마이그레이션 검사는 해당 없음(새 파일 없음).

### 8. 다른 갈래와 겹칠 파일(develop 최근 3일)

| 파일 | 최근 | 줄이는 법 |
| --- | --- | --- |
| `services/core-svc/src/main.ts` | 11 | 한 묶음, 합치기 직전 HEAD에서 다시 붙인다 |
| `services/core-svc/src/grpc-services.ts`·`test/core-grpc-services.test.ts` | 1 | 한 줄씩 |
| `services/payment-svc/src/start.ts` | 3 | 한 묶음 |
| `docs/security/asvs/payment.md` | `-a`와 같은 파일 | `-a` 뒤 차례로 |

### 9. 위험과 남은 몫

1. **결제 수단 종류가 저장되지 않는다**(T-1): 간편결제·계좌이체·휴대폰은 `UNKNOWN`으로 나온다. 결제 수단 칸 저장은 이 행 밖(감독 정리 목록 후보).
2. **지운 후기의 본문**: 정비가 비운 뒤면 빈 본문이다(T-2). 보존 기간 안 원문 보관은 정본에 없다.
3. **시작 파일 조립**: core는 목록 시험이 잡고, payment는 `-stage`가 본다.

### 10. 차례

1. 감독: `-a`가 끝난 뒤 '`-a`에서 바뀐 점'과 T-1~T-3을 적는다.
2. 시험 → 시험 리뷰(새 세션)·고정 → 구현 → 기록(`-a` §11과 같다).

## 실패 확인

시험 담당(`claude-console-F-03-8-src-b-test`, 2026-12-05, 기준 트리 `94fe22cfd`). 새 시험 파일 여섯과 고친 파일 하나(§6 시험 줄 그대로): payment·core 각각 `test/authority-data-grpc.test.ts`(단위)·`test/authority-store-contract.ts`(짝 시험 묶음, 혼자 돌지 않음)·`test-int/authority-data.int.test.ts`(통합), core `test/core-grpc-services.test.ts`(조립). 꼴은 develop의 `-a` purchase 파일을 그대로 본떴다. 시험 이름은 모두 `C-T77 <번호> <서비스> …`다.

1. **기준 트리에서 실패(까닭은 '아직 없음'뿐)**: `pnpm --filter @peaket/payment-svc test test/authority-data-grpc.test.ts` → `Cannot find module '../src/modules/authority-data/index.js'`로 가져오기 단계에서 실패(시험 0개, 끝 코드 1). core는 `test` 스크립트가 `vitest run && node --test …`라 파일 인자가 vitest에 닿지 않아 `pnpm --filter @peaket/core-svc exec vitest run test/authority-data-grpc.test.ts test/core-grpc-services.test.ts`로 돌렸다 → 단위 파일은 같은 '없는 모듈'로 실패, 조립 파일은 4개 가운데 3개 실패(N-T23 ⑧ 첫 시험은 새 정의를 가져오는 곳에서 '없는 모듈', `C-T77 ①` 목록 시험은 `expected [ …(5) ] to include 'peaket.core.v1.AuthorityDataService'`, 시작 파일 시험은 `authorityDataHandlers` 호출 0개), N-T23 ⑧ 시작 파일 시험 1개는 그대로 통과. 통합은 `pnpm exec turbo run build --filter=@peaket/payment-svc^... --filter=@peaket/core-svc^...`(5개 캐시) 뒤 `docker` 잠금을 잡고 두 서비스 `test-int/authority-data.int.test.ts` → 같은 '없는 모듈'로 실패. 문법·경로 오류는 없다(아래 2의 사본에서 같은 파일이 그대로 돌고, 사본 `tsc --noEmit`에서 새 시험 파일 타입 오류 0).
2. **바른 구현 표본(작업 폴더 밖 일회용 사본)으로 단언 확인**: 스크래치 폴더에 두 서비스의 `src`·`test`·`test-int`·`scripts`·`migrations`·설정만 복사하고 `node_modules`·`packages`·`pg-simulator`는 연결(junction)해, §4·`-a` §3대로 짠 표본 `src/modules/authority-data/index.ts`(메모리·DB 저장소, 유스케이스, 처리기)를 두고 이 시험 파일들을 그대로 돌렸다. core 사본은 `grpc-services.ts` 목록에 한 이름, `main.ts`의 `businessGrpcServices`에 한 묶음(`PEAKET_INTERNAL_TOKEN`을 `internalToken`으로)을 더했다. 단위: payment 7/7, core 7/7, core 조립 4/4. 통합(실제 PostgreSQL 18): payment 3/3, core 3/3(core DB 저장소는 `core_app` 로그인 연결).
3. **틀린 구현 흉내(표본을 환경 값으로 바꿔 돌림)** — 모두 빨강:
   - W1(토큰 없는 조립에서 확인 빠짐) → ① 토큰 없는 조립. W2(머리 값만 봄) → ① 토큰 조립. W3(저장소 호출 뒤 확인) → ① 두 시험·③(감시 저장소에 호출이 남음). 두 서비스 같음.
   - W4(첫 ID만) → ②·④ 수(두 서비스), payment ④ 금지 칸(단위·통합). W5(끝 `<=`) → ②(단위·통합). W7(셈만 다른 조건: payment는 승인 시각 없는 결제를 셈에 넣음, core는 VISIBLE만 셈) → ②·④ 수. W8(core 커서가 시각만 봄) → core ④ 수(단위·통합). W9(상한 무시)·W10(맡지 않는 항목에 빈 답) → ③. W14·W15·W16 → ④ 로그(두 서비스).
   - W18(payment `method`에 `CARD:<BIN>`) → ②·④ 수·④ 금지 칸(통합). W19(주문 조건 빠짐) → ②·④ 수·④ 금지 칸. W20(기간을 `created_at`에 걺, 통합 씨앗은 만든 시각을 1년 앞에 둠) → ②·④ 수(통합). 승인 시각 없는 결제에 0초 시각을 채움 → ②·④(단위·통합).
   - W21(core 신고 내용을 `body`에 붙임) → core ④ 금지 칸(통합). T-2 어김(지운 후기 뺌) → core ②·④ 수(단위·통합).
   - W22: 목록에서 빠짐 → N-T23 ⑧·`C-T77 ①` 목록 시험. 토큰 가로채기 목록에 넣음 → `C-T77 ①` 목록 시험. 시작 파일이 토큰을 넘기지 않음·`PEAKET_INTERNAL_GRPC_TOKEN`을 읽음 → `C-T77 ①` 시작 파일 시험.
4. **계획과 다르게 쓴 것·해석(시험 리뷰가 볼 것)**:
   - payment ④ 수: 주문 ID 상한 1,000과 주문마다 결제 하나(`payment_order_id_key`)라 한 요청의 행이 1,000을 넘지 못해 뽑기는 늘 한 쪽이다(계획 §5 표의 '2,001행'은 payment에 맞지 않는다). 그래서 주문 ID 1,000개 → 셈 1,000 = 한 쪽 1,000행·주문 ID 차례·빈 커서(`limit 1001` 규칙, `-a` §3.5)로 보고, 기간을 주면 승인 시각 안 결제만 같은 수로 나오는지 본다. 여러 쪽 넘김·쪽 경계(W8)는 core(2,001행)가 본다(identity ④와 같은 해석).
   - payment 승인 시각이 없으면 응답 `approved_at`은 비운 칸이다(계약 직렬화가 `null`로 돌려준다). 0초 시각으로 채우면 빨강이다.
   - payment 결제 수단(T-1)은 메모리 씨앗의 두 표시(`hasVirtualAccount`·`hasCardRef`)에서 기대 값을 끌어낸다(둘을 함께 켜지 않는다). 통합 씨앗은 가상계좌 표시를 '번호+입금 기한'·'입금 기한만'으로 번갈아 넣고, 금지 칸 시험에 '번호만'도 둔다(둘 가운데 하나라도 있으면 VIRTUAL_ACCOUNT). 결제 행 ID는 계약 칸이 아니라 응답에 없어야 한다고 본다.
   - core ④ 금지 칸의 `notice`는 CHECK가 `RIGHTS_TEMP`·`POLICY`만 받아 카나리아 글을 못 넣는다. `RIGHTS_TEMP` 글자가 응답에 없음으로 본다(신고 분류 `ILLEGAL_FILMING`·조치 사유 `FILMING_HOLD`도 같은 방식).
   - core 조립: `businessDefinitions`를 비동기로 바꿔 새 모듈의 정의를 더했다(N-T23 ⑧ 첫 시험이 목록 = 실은 정의를 계속 본다). 새 `C-T77 ①` 두 시험은 목록·가로채기 목록·정의 이름과 시작 파일 소스 경계(처리기 한 번·`internalToken` 넘김·`PEAKET_INTERNAL_TOKEN`만)를 본다. 시작 파일은 고치지 않았다.
   - **넣지 않은 것**: 데드라인(57014 → `DEADLINE_EXCEEDED`)은 `-a`와 같은 까닭으로 뺐다(구현 확인 몫). payment 시작 파일(`start.ts`) 조립은 결제사·KMS·Kafka가 필요한 무거운 시작이고 다른 갈래가 고치는 파일이라 `-stage`로 넘긴다(§9 3).
5. **새 시험이 손대지 않은 것**: 운영 코드·`start.ts`·`main.ts`·`grpc-services.ts`·다른 시험 파일(core-grpc-services 말고). 단위 시험은 루프백 gRPC 포트를 연다(`// real-time:` 표기). 컨테이너는 남지 않았고 잠금은 풀었다. 사본의 연결은 모두 `cmd /c rmdir`로 끊었다(스크래치 폴더 안 연결 0개 확인). 사본 파일 지우기는 재귀 지우기가 막혀 스크래치 폴더에 남았다(감독 정리 몫).

## 리뷰

### 시험 리뷰(claude-console-F-03-8-src-b-test-review, 기준 `d64f506cb`, 2026-12-05 06:42~06:43)

**판정: 통과 — 시험 고정.** 기준 트리에서 payment·core 새 시험이 '없는 모듈'로, core 조립 시험 셋이 '새 이름·처리기 없음'으로 실패하는 것을 다시 확인했다. C-T77 ①~④를 두 서비스 모두 `-a`와 같은 강도로 본다: ① 토큰 준·안 준 조립 모두 거절 여섯과 양성 짝·저장소 호출 0, ② 시작 포함·끝 제외·한쪽 기간·대문자·중복 ID·남의 행 0, payment 승인 시각 없는 행·T-1 결제 수단 세 값, core DELETED·HIDDEN 포함(T-2), ③ INVALID_ARGUMENT 경우들과 상한 경계 양성 짝, ④ 셈=뽑기·금지 칸 카나리아(통합)·로그·오류 펼침·응답 칸 이름. W1~W5·W7~W10·W14~W16·W18~W21과 T-1·T-2 어김을 잡는다. payment ④를 1,000행·한 쪽·빈 커서로 본 것은 주문 ID 상한 1,000과 주문마다 결제 하나라 타당하고 여러 쪽 넘김은 core 2,001행이 본다. core-grpc-services 고침은 시험을 약하게 하지 않는다(정의 이름 대조를 여섯으로 넓힘, T-3 토큰).

- TR-01(참고): payment 여러 쪽 넘김은 상한 때문에 시험으로 닿지 않는다 — 구현 확인 때 `limit 1001` 규칙을 눈으로 본다.
- TR-02(낮음): core 조립 시험은 `main.ts` 글을 정규식으로 봐 업무 gRPC 묶음 안인지까지는 못 가린다 — 업무 목록 이름 대조와 `-stage`가 보완.
- 참고: 데드라인과 payment 시작 파일 조립은 구현 확인·`-stage` 몫(`-a`와 같음). 통합 시험은 읽어서만 봤다.

## 시험 결과

구현 담당(`claude-console-F-03-8-src-b-impl`, 2026-12-05, 기준 `9e7936bbe`). 고정 시험 파일은 고치지 않았다. 두 서비스에 `src/modules/authority-data/`(도메인 → 유스케이스 → 받는 층, DB·메모리 저장소, `index.ts`)를 `-a` purchase 짜임 그대로 두었다(부르는 쪽 확인 S-2 (가)·마이크로초 기간·읽기 전용 트랜잭션·`statement_timeout`·57014 → `DEADLINE_EXCEEDED`·로그 규칙). payment `src/start.ts`는 업무 gRPC `services` 배열에 묶음 하나(일반 풀 `batchDatabase`, `internal.services`는 그대로), core는 `src/main.ts`의 `businessGrpcServices`에 묶음 하나(`core_app` 연결 `database`, 토큰은 `PEAKET_INTERNAL_TOKEN` — T-3)와 `src/grpc-services.ts`의 `CORE_BUSINESS_GRPC_SERVICES`에 한 줄(토큰 가로채기 목록에는 넣지 않음). 마이그레이션 없음.

1. **게이트 결과**: 의존 dist build 5/5(캐시). typecheck payment·core·purchase·ops-svc 16/16 통과. 단위 payment 94파일 3702/3702, core 217파일 1410/1410과 `node --test` 24/24(새 시험 payment 7/7·core 7/7, core 조립 `core-grpc-services` 4/4). 통합(Docker 잠금): payment `authority-data` 3/3, core `authority-data` 3/3. ESLint 바뀐 경로·`pnpm lint` 0. 장부: 보안 표 구절 전후 상태 수가 같다(항목 4370·빈칸 373·ID만 959·미검증 15). 바뀐 것은 control-tower 장부의 C-T77 ①~④ 시험 파일 목록에 payment·core 시험이 더해진 것뿐(시험 커밋 뒤 다시 쓰지 않았던 몫), `--check` 0. 문서 점검 오류 0·경고 14, `records.mjs --check` 0.
2. **데드라인(고정 시험 없음)**: 일회용 통합 시험(작업 폴더 안에 두고 돌린 뒤 지움)으로 두 서비스 모두 확인했다. 다른 연결이 `payment`·`review` 표에 ACCESS EXCLUSIVE 잠금을 쥔 채 ① 저장소를 `statementTimeoutMs: 300`으로 부르면 `AuthorityReadTimeout`, ② 처리기를 실제 포트에 올려 클라이언트 데드라인 10초로 셈을 부르면 4.5~8초 안(상한 5,000ms)에 `DEADLINE_EXCEEDED`이고 오류 줄 `code`는 `STATEMENT_TIMEOUT`(각 1/1). core는 `core_app` 로그인 연결로 봤다.
3. **정한 세부**: ⓐ payment 커서는 시각 키가 없는 차례라 `{"v":1,"id":"<주문 uuid>"}`(칸 둘)이고, 뽑기는 늘 `limit 1001`로 읽는다(TR-01, 주문 ID 상한 때문에 지금은 늘 한 쪽). ⓑ 기간을 한쪽이라도 주면 SQL에 `approved_at is not null`을 함께 건다(메모리 판정과 같은 뜻). ⓒ 결제 수단은 SELECT에서 `virtual_account_no is not null or deposit_due_at is not null`·`payment_method_ref is not null`의 참거짓만 고르고 도메인 함수 하나(`paymentMethodOf`)가 세 값으로 바꾼다(메모리·DB 같은 함수). 승인 시각이 없으면 응답 `approved_at` 칸을 싣지 않는다. ⓓ payment 오류 표지는 이미 있는 `src/safe-error-code.ts`를 쓰고, core는 같은 규칙의 작은 함수를 받는 층 파일 안에 두었다. ⓔ 보안 추적 표는 `payment.md` 8.2.2·13.2.2·16.2.5, `catalog-review.md`(13.2.2 행이 없어) 8.2.2·14.2.4·16.2.5 행 끝에 구절을 더했고, 장부 코드 영역이 바뀌지 않게 서비스 이름·경로를 넣지 않았다. ⓕ `services/README.md` 선택 줄은 다른 갈래와 겹쳐 넣지 않았다.
4. **알림**: 작업 폴더의 `packages/contracts/node_modules`·`packages/config/node_modules` 연결이 06:28(시험 담당의 사본 정리 무렵)에 비어 purchase 타입 검사가 `zod`를 못 찾았다. `corepack pnpm install --frozen-lockfile --offline`(잠금 파일 그대로)으로 되살린 뒤 위 게이트를 돌렸다.
5. **시험 이의**: 없다.

## 검증

(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-console-F-03-8-src-plan | claude-opus-5-5 | 2026-12-05T04:49+09:00 | 2026-12-05T05:11+09:00 |
| test | claude-console-F-03-8-src-b-test | claude-opus-5-5 | 2026-12-05T06:07+09:00 | 2026-12-05T06:41+09:00 |
| review | claude-console-F-03-8-src-b-test-review | claude-sonnet-5-5 | 2026-12-05T06:42+09:00 | 2026-12-05T06:43+09:00 |
| impl | claude-console-F-03-8-src-b-impl | claude-opus-5-5 | 2026-12-05T06:43+09:00 | 2026-12-05T06:58+09:00 |
