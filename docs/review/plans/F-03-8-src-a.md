# 작업 계획: F-03-8-src-a — identity-svc·purchase-svc의 수사기관 자료 원천 gRPC 서버(AuthorityDataService)

- **무엇**: 상위 계획 `docs/review/plans/F-03-8-extract.md` §4.6의 셋째 묶음 `F-03-8-src`(자료 주인 넷의 `AuthorityDataService` 서버)를 둘로 나눈 앞쪽이다(감독 결정 S-1). 이 묶음은 **identity-svc**(대상자 잇기, 통신이용자정보)와 **purchase-svc**(예매번호 잇기, 예매 내역·예매자 칸)의 서버를 시험 먼저 만든다. 뒤쪽 `F-03-8-src-b`(payment-svc·core-svc, 예정 계획 `docs/review/plans/F-03-8-src-b.md` — 그 묶음을 시작할 때 커밋)는 이 파일 §3 '공통 규칙'을 그대로 따른다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 정본 값은 옮겨 적지 않고 자리만 가리키며, 정본에 없는 값은 [가정]으로 적는다.
- **쉬운 말**: 경찰·신고기관 공문의 자료 요청이 승인되면 관제 서버(ops-svc)가 자료를 가진 서비스에 "이 사람들의 이 기간 자료를 달라"고 묻는다. 앞 묶음 `F-03-8-canon`이 그 '묻는 말의 모양'(계약 파일 `authority_data.proto`)과 '누가 물을 수 있나'(메시 허용)를 정했다. 이 묶음은 **묻는 말에 답하는 쪽**(받는 서버)을 만든다. 답하는 쪽은 ① ops-svc가 아니면 거절하고 ② 요청한 계정·기간·항목 밖의 행을 하나도 내지 않으며 ③ 카드 번호 같은 금지 칸을 싣지 않고 ④ 로그에 사람 정보나 행 내용을 남기지 않아야 한다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/wave-console-f45696`(가지 `claude/wave-console-f45696`), 출발 develop `0e13fa64a`(F-03-8-canon 합친 뒤, R-881). 소유자 결정 D-1~D-10은 상위 계획, 감독 결정 C-1~C-6은 `F-03-8-canon.md` '감독 결정 자리'에 있다.
- **묶음 ID와 차례**: 묶음 ID `F-03-8-src-a`. F-03-8 행은 B등급이다(ADR-0372: 계획 → 시험(기준 트리에서 실패) → 시험 리뷰·고정 → 구현 → 기록, 구현 뒤 리뷰 없음). 틀린 구현 표본에 '범위 밖 행 누출'과 '부르는 쪽 확인 빠짐'을 반드시 넣는다(상위 계획 D-4).
- **정본**: `docs/features/control-tower.md` §9 '자료 추출·제출 승인'(④의 '뽑는 길'과 대상자 잇기·기간·성명 규칙 ⓐⓑⓒ, 행 상한·데드라인·한 쪽 행 수)·§13 '수사기관 자료 추출 원천' 행·§14 C-T77(569행)·§15 2026-12-05 [가정] 줄, [ADR-0430](../../adr/0430-authority-data-extraction-sources.md) 결정 2~5·7, 계약 `docs/api/proto/peaket/identity/v1/authority_data.proto`·`docs/api/proto/peaket/purchase/v1/authority_data.proto`(머리 주석의 공통 규칙·상한), `docs/api/proto/README.md` §2 '부르는 쪽 확인', `docs/api/guidelines.md` §8.1(ops-svc → 자료 주인 실패 모양), `docs/data.md` §2 `account`·`account_merge`·`purchase_order`와 §6 '탈퇴 회원 거래 기록의 보존 전용 스키마'(자료 추출 서버 예외), `docs/security/asvs/control-tower.md` 8.2.2·13.2.2·16.2.5 행, `docs/architecture.md` §3.1(서비스 안 층)·§3.2, `docs/devops.md` §7.2·§7.3(마이그레이션 규칙·Squawk).
- **용어**: '자료 주인'은 그 자료를 자기 DB에 가진 서비스다. '대상자'는 공문이 가리킨 사람(계정 ID·예매번호·전화·이메일)이다. '셈'은 `CountAuthorityRows`, '뽑기'는 `ExtractAuthorityRows`, '잇기'는 `ResolveAuthoritySubjects`다. '쪽'은 뽑기 응답 한 번에 담기는 행 묶음이고 '커서'는 다음 쪽을 가리키는 표시다. '카나리아 값'은 시험이 금지 칸에 일부러 넣어 두고 응답·로그에 나오지 않는지 보는 눈에 띄는 글자다. '짝 시험'은 메모리 가짜 저장소와 실제 DB 저장소에 같은 시험 묶음을 돌려 둘이 똑같이 답하는지 보는 시험이다.

## 감독에게

1. **[감독 결정 필요] 묶음을 둘로 나눈다(S-1)**: 네 서버가 같은 틀(부르는 쪽 확인·입력 검사·기간·커서·로그)을 되풀이한다. 앞쪽 `-a`(identity·purchase)에서 틀을 세우고 시험 리뷰를 받은 뒤 뒤쪽 `-b`(payment·core)가 그 틀을 베끼면 결함이 덜 퍼지고, 시험 리뷰 한 번의 양도 절반이 된다. 둘 다 끝나야 `-ops`가 C-T59 ⑤⑥·C-T17을 끝까지 볼 수 있으므로 차례는 `-a` → `-b` → `-ops`다. 나누지 않기로 하면 이 파일 이름을 `F-03-8-src.md`로 바꾸고 `-b` 파일의 §4·§6을 이 파일 §4·§6 뒤에 붙인다(roles-check는 `docs/review/plans/<Batch>.md`를 찾는다).
2. **[감독 결정 필요] 부르는 쪽 확인을 늘 엄격하게 하고, 토큰이 틀려도 `PERMISSION_DENIED`로 답한다(S-2)**: 정본 C-T77 ①과 ADR-0430 결정 4는 'ops-svc가 아닌 신원(메시 신원·내부 토큰·호출자 머리 값)이면 `PERMISSION_DENIED`'다. 그런데 플랫폼 공통 방식은 서버 가로채기(`internal.services`에 올린 서비스)가 토큰이 틀리면 `UNAUTHENTICATED`로 끊고, 비슷한 ops 전용 읽기 `FanAccountService`는 토큰이 설정되지 않은 local·ci 조립에서는 부르는 쪽을 아예 보지 않는다(`services/identity-svc/src/modules/fan-read/inbound/fan-account.grpc.ts:46-51`). 추천: **(가)** 이 서비스는 가로채기 목록에 올리지 않고 처리기가 한 번에 본다. 호출자 머리 값 `x-peaket-internal-grpc-caller`가 `ops-svc`가 아니면 토큰 설정과 상관없이 `PERMISSION_DENIED`, 토큰이 설정된 조립에서 토큰이 없거나 틀려도 `PERMISSION_DENIED`다(정본 글자 그대로, guidelines §8.1의 '다시 하지 않고 SEV2' 갈래와도 맞는다). 법정 자료라 local·ci에서도 부르는 쪽을 빼지 않는다. ops-svc 클라이언트(`-ops`)는 플랫폼 `createGrpcClient`의 `caller: 'ops-svc'`로 머리 값을 늘 싣는다(`packages/platform/src/grpc-channel.ts:126`). 대안 (나): 플랫폼 공통대로 토큰 틀림은 `UNAUTHENTICATED`로 두고 정본 C-T77 ① 기대 칸에 '(내부 토큰이 틀리면 공통 규칙대로 UNAUTHENTICATED)'를 더한다(정본 고침이 생긴다).
3. **[감독 결정 필요] identity 대상자 찾기 색인 마이그레이션을 하나 더한다(S-3)**: 전화로 찾는 색인은 `ACTIVE` 계정만 담는 부분 색인뿐이고(`services/identity-svc/migrations/0040_recipient_phone_index.sql`), 이메일 색인은 없다. 자료 요청은 탈퇴 대기·병합된 계정도 찾아야 하므로 지금 색인을 못 쓰고 `account` 표 전체를 훑는다. 팬 계정이 수백만이면 한 번에 수 초가 걸려 데드라인 5초 [가정](control-tower §9)에 걸릴 수 있다. 추천: **(가)** identity 마이그레이션 하나(번호는 커밋 직전 develop의 다음 번호, 2026-12-05 기준 `0044`)로 식 색인 둘 — `regexp_replace(phone, '[^0-9]', '', 'g')`(phone이 있는 행 전부)와 `lower(email)`(email이 있는 행 전부). 운영 전이라 0040·0028처럼 트랜잭션 안에서 만들고 머리 주석에 '운영 뒤면 CONCURRENTLY 파일'을 적는다. identity 마이그레이션은 최근 이틀 바뀐 것이 없어 번호 충돌 위험이 낮다. 대안 (나): 마이그레이션 없이 훑기를 받아들이고 `-stage`·운영 확인에서 잰다. purchase는 새 색인이 필요 없다(§4.2).
4. **[감독 결정 필요] 행 범위의 [가정] 넷(S-4)**: 정본에 없는 세부라 추천을 적는다. ⓐ 예매 내역(BOOKINGS)은 주문 상태와 상관없이 그 계정의 모든 주문(상태 칸이 함께 나간다). ⓑ 예매자 칸(BUYER_INFO)은 예매자 이름이나 전화 가운데 하나라도 있는 주문만(빈 줄을 내지 않는다, 최소 수집). ⓒ 통신이용자정보(SUBSCRIBER_INFO)는 요청한 계정 ID 가운데 `account` 표에 행이 있는 계정마다 한 줄, 상태와 상관없이(탈퇴로 파기된 칸은 빈 글). ⓓ 기간은 한쪽만 줘도 된다(시작만 있으면 그 뒤 전부, 끝만 있으면 그 앞 전부), 시작 = 끝이면 0행. `-b`의 같은 결정(결제 메타·게시물)은 그 파일 S-4다.
5. **[감독 결정 필요] 입력 검사 [가정](S-5)**: `data_request_id`가 비었거나 64자를 넘으면, `account_ids`에 UUID가 아닌 값이 있으면 `INVALID_ARGUMENT`(조용히 빼면 ops-svc의 결함이 숨는다). 같은 ID가 두 번이면 한 번으로 친다. 잇기의 대상자 값은 공문 글자라 형식이 틀려도 오류가 아니라 '못 찾음'(빈 목록)이다(계정 ID 대상자가 UUID가 아니면 빈 목록).
6. **[확인] 서비스 보안 추적 표 '서버 구현' 줄은 이 묶음 몫이다(C-6)**: 이 묶음은 `docs/security/asvs/auth.md`(identity)와 `docs/security/asvs/payment.md`(purchase 주문 몫, 그 표의 구현 위치 안내가 purchase-svc booking 모듈을 든다)의 8.2.2·13.2.2·16.2.5 행 '구현 위치' 칸 끝에 '서버 구현:' 구절을 더한다. `-b`는 `payment.md`(payment-svc)와 `catalog-review.md`(core)다. 구절에 경로·서비스 이름을 넣으면 장부의 코드 영역이 바뀔 수 있어 앞 묶음 게이트 7과 같이 장부 상태 수를 전후로 견준다(§8 7).
7. **[감독 결정 필요] F-03-8 행의 장부 범위 칸(S-6)**: 상위 계획대로 `-src` 시작 때 감독이 채운다. 추천 값 `C-T77, C-T78, C-T17, C-T59 ⑤, C-T59 ⑥, C-T74 ⑤`. 이 묶음 뒤 C-T77 ①~④는 identity·purchase 시험으로 '자동 시험'이 되지만 payment·core는 `-b`까지 없다(장부는 서비스별로 나누어 보지 않는다 — 감독 정리 목록에 '`-b` 전까지 C-T77은 두 서버만'을 적는다).
8. **[알림] Docker 통합 시험이 필요하다**: 범위 거르기는 SQL의 일이라 메모리 가짜만으로는 증명되지 않는다. 서비스마다 통합 시험 하나(§6.3)를 시험 담당·구현 담당이 `docker` 잠금으로 돌린다(공통 규칙 문서 'Docker'). 이 계획 담당은 Docker를 쓰지 않았다.
9. **[알림] 다른 갈래와 겹침**: purchase-svc `src/start.ts`는 최근 사흘 8번 바뀌었다(PRF-175-FIX·F-06-4 등). 이 묶음은 `start.ts`에 gRPC 묶음 하나를 넣는 몇 줄만 바꾸고, 나머지는 새 폴더다(§9).
10. **하지 않음**: ops-svc(`-ops`), payment·core 서버(`-b`), 계약·메시·접속기록 자격(앞 묶음에서 끝), 탈퇴 때 예매자 칸을 보존 표로 옮기기(C-2 (가), 감독 정리 목록), 배포 값(`deploy/workloads/**`)·무대(`-stage`).
11. **'검증' 절**: '(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)' 한 줄로 둔다(roles-check 빈 절 실패를 막는다).

### 감독 결정 자리(감독이 채운다)

| # | 정할 것 | 계획의 추천 | 결정 |
| --- | --- | --- | --- |
| S-1 | 묶음 나눔(감독에게 1) | `-a` identity·purchase → `-b` payment·core → `-ops` | 추천대로(감독 결정 2026-12-05) |
| S-2 | 부르는 쪽 확인(감독에게 2) | (가) 처리기가 늘 확인, 머리 값·토큰 어느 쪽이 틀려도 `PERMISSION_DENIED`, 가로채기 목록에 올리지 않음 | 추천대로(감독 결정 2026-12-05) |
| S-3 | identity 찾기 색인(감독에게 3) | (가) 마이그레이션 하나, 식 색인 둘 | 추천대로(감독 결정 2026-12-05) |
| S-4 | 행 범위 [가정](감독에게 4) | ⓐ~ⓓ | 추천대로(감독 결정 2026-12-05) |
| S-5 | 입력 검사 [가정](감독에게 5) | 요청 ID 1~64자, UUID 아님 `INVALID_ARGUMENT`, 중복은 한 번, 잇기는 못 찾음 | 추천대로(감독 결정 2026-12-05) |
| S-6 | 장부 범위 칸(감독에게 7) | `C-T77, C-T78, C-T17, C-T59 ⑤, C-T59 ⑥, C-T74 ⑤` | 추천대로(감독 결정 2026-12-05) |

## 계획

### 1. 범위와 비목표

**한다**

1. identity-svc: 새 모듈 `authority-data`(받는 층·유스케이스·도메인·DB 어댑터·메모리 어댑터), 시작 파일 `src/main.ts`에 서비스 묶음 하나, S-3 (가)면 마이그레이션 하나와 그 스냅숏·저널.
2. purchase-svc: 새 모듈 `authority-data`, 시작 파일 `src/start.ts`에 서비스 묶음 하나(마이그레이션 없음).
3. 두 서비스의 단위 시험·짝 시험·통합 시험(§6), 보안 추적 표 두 곳의 '서버 구현' 구절(C-6), `docs/data.md`의 `account` 색인 한 구절(S-3 (가)일 때).

**하지 않는다**: '감독에게' 10.

### 2. 지금 상태(2026-12-05, `0e13fa64a`에서 직접 확인)

| 무엇 | 지금 | 자리 |
| --- | --- | --- |
| 계약 | proto 넷과 생성물이 있다. 내보내는 이름 `identityV1Authoritydata`·`purchaseV1Authoritydata`(`@peaket/contracts/proto`) | `packages/contracts/src/gen/proto/index.ts` |
| 메시 | 네 서비스 모두 `AuthorityDataService: [ops-svc]` | `deploy/platform/mesh/port-allow.yaml` |
| 받는 서버 | 없다(`git grep AuthorityDataService -- services` 0건) | — |
| 비슷한 ops 전용 읽기 | identity `fan-read` 모듈(`FanAccountService`, 처리기·DB 어댑터·`index.ts`, Nest 모듈 파일 없이 `main.ts`가 이음), purchase `fan-read` 모듈(내부 HTTP, Nest 모듈) | `services/identity-svc/src/modules/fan-read/`, `services/purchase-svc/src/modules/fan-read/` |
| 부르는 쪽 확인 도우미 | `verifyInternalGrpcActor(metadata, token, { caller })`(토큰이 없으면 실패), 머리 값 이름 상수 | `packages/platform/src/internal-grpc.ts:35-52` |
| 처리기 꼴 | 함수가 `grpc.UntypedServiceImplementation`을 돌려주고 시험은 실제 포트에 올린다 | `services/ticket-svc/src/modules/ticket/inbound/account-merge-check.grpc.ts`, `services/core-svc/test/account-merge-check-grpc.test.ts` |
| proto 싣기 | `protoLoader.fromJSON(<생성물>, { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true })` | `services/identity-svc/src/modules/session/inbound/session.grpc.ts:22·52` |
| 읽기 트랜잭션 | `database.transaction(fn, { accessMode: 'read only', statementTimeoutMs })`가 `statement_timeout`을 그 트랜잭션에만 건다 | `packages/platform/src/database.ts:182-199` |
| 로그에 실어도 되는 오류 표지 | payment `safeErrorCode`(코드·이름만, 글 없음). 플랫폼 `errorSummary`는 오류 글을 싣는다(값이 섞일 수 있어 이 묶음에서는 쓰지 않는다) | `services/payment-svc/src/safe-error-code.ts`, `packages/platform/src/keyed-consumer.ts:124` |
| identity `account` | `id`·`email`·`phone`·`saved_booker_name`·`created_at`·`status`(ACTIVE·WITHDRAWAL_PENDING·MERGED·DELETED)·`merged_into_account_id`. 이메일은 가입 때 소문자로 맞춘다(`normalizeEmail`) | `migrations/0000_identity_session.sql:1-18`, `src/modules/session/domain/session.ts:84` |
| identity `account_merge` | `primary_account_id`·`merged_account_id`(흡수 계정마다 한 줄) | `migrations/0013_account_hold_and_merge.sql:14-24` |
| identity 색인 | 전화 숫자 식 색인은 ACTIVE만(0040), 이메일 색인 없음, 마지막 번호 0043 | `services/identity-svc/migrations/` |
| purchase `purchase_order` | `id`·`account_id`·`booking_no`(날짜 8자리+일련 5자리, UNIQUE)·`event_id`·`status`·`amount`(정수 원)·`created_at`(주문 시각)·`buyer_name`·`buyer_phone` | `services/purchase-svc/src/modules/fan-read/adapters/db/drizzle-fan-orders.ts:7-30`, `migrations/0043_booking_no.sql` |
| purchase 색인 | `purchase_order_account_idx (account_id, id)`(0028), `purchase_order_booking_no_key`(0043) | 같은 폴더 |
| purchase 보존 표 | 없다. 탈퇴 회원 예매자 칸은 `purchase_order`에 그대로 있다(C-2 (가)) | `F-03-8-canon.md` 감독에게 2 |
| gRPC 조립 | identity `main.ts` 310~403행 `services` 배열, purchase `start.ts` 1148~1229행 `grpcServices`(DB가 있을 때만 넣는 묶음이 있다) | 각 시작 파일 |
| 시작 파일 통합 시험 | identity는 `main.ts`를 실제로 띄워 gRPC를 부르는 시험이 있다 | `services/identity-svc/test-int/main-reverification.int.test.ts` |

### 3. 공통 규칙(네 서버가 같다. `-b`도 이 절을 따른다)

#### 3.1 모듈 자리와 층

- 서비스마다 새 바운디드 컨텍스트 `src/modules/authority-data/`를 둔다. 팬 조회 `fan-read`와 목적(CS 열람·하루 상한)이 달라(상위 계획 §4.3) 섞지 않고, 다른 갈래가 고치는 모듈(identity `session`, purchase `booking`)을 건드리지 않는다. `fan-read`처럼 같은 서비스 DB의 표를 SQL로 읽기만 한다(쓰기 없음). 다른 모듈의 층 파일을 가져오지 않는다(다른 모듈 것이 필요하면 그 `index.ts`로만, `pnpm lint`가 막는다).
- 층(`docs/architecture.md` §3.1, `packages/config/eslint/service-layers.mjs`):
  - `domain/authority-data.ts`: 형(항목·대상자 종류·질의·행), 상수, 입력 검사(순수 함수), 커서 풀기·만들기, 저장소 포트 `Authority…Store`. 프레임워크·저장소·계약을 가져오지 않는다.
  - `application/authority-data-reads.ts`: 유스케이스(검사 → 저장소 → 행 모양·건수 로그). `@peaket/contracts`·`pg`·`drizzle-orm`을 가져오지 않는다.
  - `adapters/db/drizzle-authority-….ts`: SQL. `adapters/memory-authority-….ts`: 같은 포트의 메모리 구현(시험과 `-ops` 짝용).
  - `inbound/authority-data.grpc.ts`: proto 싣기(`…AuthorityPackage()`), 부르는 쪽 확인, 요청 → 질의, 결과 → 응답, 오류 → 상태 코드.
  - `index.ts`: 공개 표면(§5). Nest 모듈 파일은 두지 않는다(주입할 것이 없고 gRPC 처리기는 시작 파일이 잇는다, identity `fan-read`와 같다).

#### 3.2 부르는 쪽 확인(S-2 (가))

- 처리기 맨 앞에서 본다. 저장소를 부르기 전에 끝낸다.
- 머리 값 `INTERNAL_GRPC_CALLER_HEADER`가 정확히 `ops-svc`가 아니면(없음 포함) `PERMISSION_DENIED`. 조립에 토큰이 있으면 `INTERNAL_GRPC_TOKEN_HEADER`도 같아야 하고(상수 시간 비교, `verifyInternalGrpcActor`), 아니면 `PERMISSION_DENIED`. 오류 글은 '부를 수 없는 호출자다' 하나(어느 쪽이 틀렸는지 알리지 않는다).
- 시작 파일의 `internal.services` 목록에는 넣지 않는다(넣으면 가로채기가 먼저 `UNAUTHENTICATED`로 끊는다). 그 까닭을 시작 파일 주석에 적는다.

#### 3.3 입력 검사(모두 `INVALID_ARGUMENT`, 저장소를 부르지 않는다)

| 무엇 | 규칙 | 근거 |
| --- | --- | --- |
| `data_request_id` | 앞뒤 공백을 뗀 뒤 1~64자 [가정] | S-5 |
| `account_ids` | 1~500개 [가정], 모두 UUID(소문자로 맞춤), 중복은 하나로 | proto 머리 주석, S-5 |
| `item` | 그 서비스 파일이 정의한 값만(UNSPECIFIED, 정의 밖 번호는 오류). proto-loader가 정의 밖 번호를 숫자로 넘기므로 글자 값과 견준다 | proto, C-T77 ③ |
| `subjects`(잇기) | 1~100개(정본), 그 서비스가 받는 종류만(identity: ACCOUNT_ID·PHONE·EMAIL, purchase: ORDER_NUMBER). 다른 종류가 하나라도 있으면 오류 | proto, C-T77 ③ |
| 기간 | Timestamp 모양이 틀리면 오류. 0초 0나노는 '없음'(proto-loader `defaults`가 빈 시각을 0으로 채우는 경우, `core-svc …/booking-restriction-views.grpc.ts:18`과 같다). 둘 다 있고 시작 > 끝이면 오류 | proto, C-T77 ③ |
| 커서 | 빈 글이면 첫 쪽. 아니면 풀 수 있어야 한다(§3.5) | proto, C-T77 ③ |
| 통신이용자정보의 기간 | 기간 값으로 거르지 않는다. 모양이 틀린 기간과 시작 > 끝은 공통 규칙대로 INVALID_ARGUMENT(감독 바로잡음 2026-12-05, 시험 리뷰 TR-01·TR-02 — C-T77 ③·proto 공통 규칙) | control-tower §9 ⓑ |

#### 3.4 범위 거르기(SQL의 WHERE 하나를 셈과 뽑기가 함께 쓴다)

- 계정 조건 `account_id = any($ids::uuid[])`, 기간 조건 `시각 >= from`(있을 때)·`시각 < to`(있을 때), 항목 조건(S-4). 셈과 뽑기는 **같은 조건 조각을 쓰는 함수 하나**에서 만든다(셈만 다른 조건을 쓰는 결함을 구조로 막는다). 값은 늘 매개변수로 묶고 `sql.raw`를 쓰지 않는다(ESLint 허용 목록, ADR-0037).
- 받은 계정 ID 밖·기간 밖·맡지 않은 항목의 행은 0건이다(C-T77 ②). 잇기에서 남의 주문 예매자 칸으로 계정을 끌어오지 않는다(control-tower §9 ⓐ).

#### 3.5 쪽과 커서

- 한 쪽 최대 1,000행 [가정](control-tower §9, proto 머리 주석). `limit 1001`로 읽어 다음 쪽이 있는지 안다. 마지막 쪽이면 `next_cursor`는 빈 글.
- 차례는 정해진 키셋이다(아래 서비스별). 커서는 마지막 행의 키를 `base64url(JSON)`으로 싼 것 [가정](`{"v":1,"t":<ms>,"id":"<uuid>"}`, 시각 키가 없는 차례는 `t` 없음). 풀 수 없거나 모양이 틀리면 `INVALID_ARGUMENT`. 커서를 다른 요청에 써도 범위 조건은 늘 함께 걸려 범위 밖 행은 나오지 않는다.
- 같은 입력이면 셈의 수 = 끝까지 넘긴 뽑기 행 수다(C-T77 ④). 둘 사이에 자료가 바뀌는 것은 막지 않는다(ops-svc가 셈은 추출 요청 때, 뽑기는 승인 뒤에 부르고, 제출 파일은 뽑은 행이 기준이다).

#### 3.6 읽기 트랜잭션과 데드라인

- 저장소 호출 한 번을 `database.transaction(fn, { accessMode: 'read only', statementTimeoutMs })`로 감싼다. `statementTimeoutMs`는 5,000 [가정](control-tower §9의 '자료 주인 호출 한 번 5초')과 호출의 남은 시간(`call.getDeadline()`) 가운데 작은 값(1 이상 정수)이다. 문장이 시간을 넘으면(SQLSTATE 57014) `DEADLINE_EXCEEDED`, 그 밖의 저장소 오류는 `INTERNAL`이고 빈 목록이나 0으로 답하지 않는다(ticket `account-merge-check.grpc.ts`와 같은 원칙).

#### 3.7 로그(C-T77 ④, asvs control-tower 16.2.5)

- 성공: `info` 한 줄 `{ method, dataRequestId, item, rowCount }`(잇기는 `{ method, dataRequestId, subjectCount, resolvedCount }`). 대상자 값·계정 ID·행 칸 값·커서를 싣지 않는다.
- 실패: `error` 한 줄 `{ method, dataRequestId, code }`. `code`는 오류와 그 원인의 코드(SQLSTATE 등)나 오류 이름뿐이다(payment `safeErrorCode`와 같은 규칙. 서비스마다 같은 작은 함수를 `authority-data` 모듈 안에 두거나, 그 서비스에 이미 있으면 그것을 쓴다). 오류 객체·오류 글·SQL을 싣지 않는다(pg 오류 글에 입력 값이 섞일 수 있다).
- 입력 검사 실패·부르는 쪽 거절도 `warn` 한 줄 `{ method, reason }`만(`reason`은 `caller`·`invalid-argument` 같은 고정 낱말).
- 로그 포트는 `{ info(obj, msg), warn(obj, msg), error(obj, msg) }` 꼴로 처리기 선택지에 받는다(시작 파일은 `service.logger`를 넘기고, 시험은 받아 적는 가짜를 넘긴다).

#### 3.8 응답 칸

- 계약 메시지의 칸만 채운다(직렬화가 모르는 칸을 버리지만, 금지 값을 아는 칸에 섞어 넣는 결함이 남는다 — 그래서 카나리아 시험, §6). 시각은 `{ seconds, nanos }`, 금액은 `{ krw }`, 없는 글 칸은 빈 글.
- `AuthorityRow`는 `oneof row`로 그 항목 칸 하나만 채운다.

### 4. 서비스별 설계

#### 4.1 identity-svc

| 메서드 | 받는 것 | 읽는 표·칸 | 규칙 |
| --- | --- | --- | --- |
| `ResolveAuthoritySubjects` | ACCOUNT_ID·PHONE·EMAIL | `account`(`id`·`phone`·`email`·`status`·`merged_into_account_id`), `account_merge`(`primary_account_id`·`merged_account_id`) | ACCOUNT_ID: 값이 UUID면 **그 값을 늘 넣고**(계정 행이 없어도, 탈퇴 뒤 주문을 찾게) 병합 관계를 더한다. PHONE: 숫자만 남긴 값이 1자 이상일 때 `regexp_replace(phone,'[^0-9]','','g')`가 같은 계정 전부(상태 무관). EMAIL: 앞뒤 공백을 떼고 소문자로 맞춘 값이 `lower(email)`과 같은 계정 전부. 찾은 계정마다 병합 묶음을 더한다: 그 계정이 흡수된 계정이면 대표 계정과 대표의 다른 흡수 계정들, 대표 계정이면 그 흡수 계정들(`account_merge` 기준, D-10 ③). 결과는 `subject_index`(0부터)마다 정렬·중복 없는 `account_ids`. 못 찾으면 빈 목록 |
| `CountAuthorityRows`·`ExtractAuthorityRows` | `AUTHORITY_DATA_ITEM_SUBSCRIBER_INFO`만 | `account`(`id`·`phone`·`email`·`created_at`·`saved_booker_name`) | 요청 계정 ID 가운데 행이 있는 계정마다 한 줄(S-4 ⓒ). 기간을 보지 않는다. 차례·커서 키는 `id` 오름차순. `joined_at` = `created_at`, `saved_booker_name`이 없으면 빈 글 |

- 읽지 않는 칸(응답에 나오면 안 되는 것): `nickname`·`member_code`·`saved_booker_phone`, `identity_verification`의 연계정보 HMAC·pid, `account_contact_ref`, 로그인 수단 식별값. 카나리아 시험이 이 가운데 몇을 본다(§6).
- 색인(S-3 (가)): 마이그레이션 `0044_authority_subject_lookup.sql`[번호·이름 제안] — `CREATE INDEX "account_phone_digits_idx" ON "account" (regexp_replace("phone", '[^0-9]', '', 'g')) WHERE "phone" IS NOT NULL;`와 `CREATE INDEX "account_email_lower_idx" ON "account" (lower("email")) WHERE "email" IS NOT NULL;`. 잇기 SQL의 식이 색인 식과 글자까지 같아야 색인을 쓴다(0040 머리 주석과 같은 주의). drizzle 스냅숏·저널(`migrations/meta/`)은 그 서비스의 `db:generate` 또는 0040처럼 손 SQL과 저널 등록 방식 가운데 그 서비스가 쓰는 쪽을 따른다(identity 0043 '저널에 등록' 고침 커밋 `1888b4d70` 참고). `tools/ci/migration-check.mjs`가 통과해야 한다.
- 조립(`src/main.ts`): `services` 배열 끝에 `{ definition: identityAuthorityPackage().AuthorityDataService.service, handlers: authorityDataHandlers({ reads: new AuthorityDataReads(new DrizzleAuthorityAccounts(database)) }, { log: service.logger, ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) }) }`. `internal.services`는 그대로(§3.2). identity의 DB 핸들 이름은 그 파일의 것을 쓴다.

#### 4.2 purchase-svc

| 메서드 | 받는 것 | 읽는 표·칸 | 규칙 |
| --- | --- | --- | --- |
| `ResolveAuthoritySubjects` | ORDER_NUMBER만 | `purchase_order`(`booking_no`·`account_id`) | 값에서 공백·`-`를 뗀 글이 `booking_no`와 같으면 그 주문의 계정 ID 하나 [가정]. 주문 UUID(`id`)로는 잇지 않는다(대상자 종류의 뜻이 예매번호). 못 찾으면 빈 목록 |
| 셈·뽑기 `BOOKINGS` | 계정 ID 묶음·기간 | `purchase_order`(`id`·`account_id`·`booking_no`·`event_id`·`status`·`amount`·`created_at`) | 모든 상태(S-4 ⓐ), 기간은 `created_at`. 차례·커서 키 `(created_at, id)` 오름차순. `ordered_at` = `created_at`, `amount` = `{ krw: amount }`, `booking_no`가 없으면 빈 글 |
| 셈·뽑기 `BUYER_INFO` | 같음 | `purchase_order`(`id`·`account_id`·`booking_no`·`buyer_name`·`buyer_phone`·`created_at`) | `buyer_name`이나 `buyer_phone`이 있는 주문만(S-4 ⓑ), 기간은 `created_at`. 같은 차례. `retained`는 늘 `false`(C-2 (가), 보존 표가 생기면 그때 더한다) |

- 색인: `purchase_order_account_idx (account_id, id)`로 계정마다 주문을 찾고 시각 차례는 정렬로 한다(한 계정의 주문 수는 작고 계정 ID는 500 이하다). 새 마이그레이션 없음(purchase 마이그레이션은 최근 이틀 7개라 번호 충돌을 피한다).
- 읽지 않는 칸: `hold_id`·`purchase_session_id`·결제 관련 칸·연락처 가명 같은 그 밖의 칸. 카나리아 시험이 몇을 본다.
- 조립(`src/start.ts`): `if (database) { … }` 안(탈퇴 참여자 묶음 옆)에 `grpcServices.push({ definition: purchaseAuthorityPackage().AuthorityDataService.service, handlers: authorityDataHandlers({ reads: new AuthorityDataReads(new DrizzleAuthorityOrders(database)) }, { log: service.logger, ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) }) })`. `internal.services` 목록은 그대로. purchase gRPC 포트는 `PEAKET_GRPC_PORT`가 있을 때만 열린다(지금 규칙 그대로).

### 5. 공개 인터페이스(시험이 기댈 이름. 다르면 '시험 이의')

각 서비스 `src/modules/authority-data/index.ts`가 내보낸다.

| 이름 | identity | purchase | 모양 |
| --- | --- | --- | --- |
| proto 싣기 | `identityAuthorityPackage()` | `purchaseAuthorityPackage()` | `{ AuthorityDataService: grpc.ServiceClientConstructor }`(`.service`가 서버 정의) |
| 처리기 | `authorityDataHandlers(uc, o)` | 같음 | `uc = { reads: AuthorityDataReads }`, `o = { log: AuthorityDataLog; internalToken?: string }` → `grpc.UntypedServiceImplementation` |
| 유스케이스 | `AuthorityDataReads` | 같음 | `new AuthorityDataReads(store)` |
| 로그 포트 | `AuthorityDataLog` | 같음 | `{ info(obj: Record<string, unknown>, msg: string): void; warn(…): void; error(…): void }` |
| DB 저장소 | `DrizzleAuthorityAccounts` | `DrizzleAuthorityOrders` | `new …(database: Database)` |
| 메모리 저장소 | `MemoryAuthorityAccounts` | `MemoryAuthorityOrders` | 아래 씨앗 모양을 생성자로 받는다 |
| 상수 | `AUTHORITY_PAGE_SIZE`(1000)·`AUTHORITY_MAX_ACCOUNT_IDS`(500)·`AUTHORITY_MAX_SUBJECTS`(100) | 같음 | 값은 [가정], 근거는 proto 머리 주석 |

- 메모리 씨앗 모양:
  - identity `new MemoryAuthorityAccounts({ accounts: [{ id, email: string|null, phone: string|null, savedBookerName: string|null, createdAt: Date, status, mergedIntoAccountId: string|null }], merges: [{ primaryAccountId, mergedAccountId }] })`
  - purchase `new MemoryAuthorityOrders([{ id, accountId, bookingNo: string|null, eventId, status, amount: number, createdAt: Date, buyerName: string|null, buyerPhone: string|null }])`
- 메모리 저장소는 실제 DB 저장소와 같은 답을 내야 한다(§6.2 짝 시험). `-ops`의 ops-svc 시험은 이 처리기·메모리 저장소를 원본 경로로 가져와 진짜 gRPC 포트에 올려 짝으로 쓴다(CLAUDE.md '의존 선언 밖 상대 경로 가져오기'에 ops-svc가 이 두 서비스 원본을 읽는다는 줄이 그때 생긴다 — `-ops` 몫).

### 6. 판정 항목별 시험(시험 담당)

- 시험 이름은 `C-T77 <번호> <서비스> …`다(예 `C-T77 ① identity 호출자가 core-svc면 PERMISSION_DENIED이고 저장소를 부르지 않는다`). C-T77 말고 다른 판정 ID·ASVS 태그는 달지 않는다(이 서버 시험이 서비스 보안 표의 넓은 행을 대신 채우지 않게).
- `peaket-test-antipatterns` 스킬을 먼저 읽는다: 고정 대기 금지, 내부 업무 로직 모킹 금지(유스케이스·SQL을 가짜로 바꾸지 않는다), 음성 단언(0건·없음)은 같은 시험 안 양성 단언(대상 행은 나옴)과 짝.
- 처리기 시험은 실제 gRPC 포트에 올려 클라이언트로 부른다(`core-svc/test/account-merge-check-grpc.test.ts` 꼴, `startGrpcServer`는 그 서비스의 `src/grpc-server.ts`).

#### 6.1 단위 시험(메모리 저장소, Docker 없음) — `services/<서비스>/test/authority-data-grpc.test.ts`

| 번호 | 단언 | identity | purchase |
| --- | --- | --- | --- |
| ① | 토큰을 준 조립에서 호출자 `ops-svc`+맞는 토큰이면 OK(양성 짝). 호출자 없음·`core-svc`·맞는 토큰+다른 호출자·틀린 토큰·토큰 없음이면 `PERMISSION_DENIED`이고 저장소를 부르지 않는다(부르면 던지는 저장소로 본다). 토큰을 주지 않은 조립에서도 호출자 없음·`core-svc`는 `PERMISSION_DENIED`(S-2). 세 메서드 모두 | ○ | ○ |
| ② | 대상 계정 둘·다른 계정 하나·기간 앞뒤 경계 행(시작 시각과 같은 행은 들고, 끝 시각과 같은 행은 빠진다)을 섞은 저장소에서 셈·뽑기: 대상·기간 안 행만, 다른 계정·기간 밖 0건. purchase는 BOOKINGS를 부를 때 예매자 칸만 있는 결과가, BUYER_INFO를 부를 때 예매 내역 칸이 섞이지 않는다(`oneof`가 그 항목 칸 하나). purchase BUYER_INFO는 이름·전화가 다 빈 주문을 내지 않는다(S-4 ⓑ). identity는 기간을 줘도 행 수가 같다 | ○ | ○ |
| ② 잇기 | identity: 같은 전화(형식만 다름 `010-1234-5678`/`01012345678`)·같은 이메일(대소문자·공백만 다름)이면 이어지고, 남의 계정·한 자리 다른 번호는 이어지지 않는다. 흡수 계정을 찾으면 대표·같은 대표의 다른 흡수 계정이 함께, 대표를 찾으면 흡수 계정들이 함께 온다. ACCOUNT_ID는 계정 행이 없어도 그 값이 온다. purchase: 예매번호(하이픈 섞임 포함)가 그 주문의 계정 하나로, 남의 주문 예매자 전화를 ORDER_NUMBER로 줘도 아무것도 오지 않는다 | ○ | ○ |
| ③ | `INVALID_ARGUMENT`이고 저장소를 부르지 않는다: 맡지 않는 항목(identity에 BOOKINGS=1·POSTS=4, purchase에 SUBSCRIBER_INFO=5·POSTS=4)·UNSPECIFIED, 맡지 않는 대상자 종류(identity에 ORDER_NUMBER, purchase에 PHONE)·UNSPECIFIED, 시작 > 끝, 빈 `account_ids`, UUID 아닌 계정 ID, 계정 ID 501개, 대상자 101개, 빈 대상자, 빈·65자 요청 ID, 풀 수 없는 커서. 경계 양성 짝: 계정 ID 500개·대상자 100개는 OK | ○ | ○ |
| ④ 수 | 대상 행 2,001개(쪽 셋)에서 셈 = 끝까지 넘긴 뽑기 행 수, 쪽마다 1,000행 이하, 마지막 `next_cursor` 빈 글, 행이 겹치거나 빠지지 않는다(ID 집합 비교) | ○ | ○ |
| ④ 금지 칸 | 카나리아: identity 계정의 `saved_booker_phone`·닉네임·회원 코드에 눈에 띄는 글자를 넣고(메모리 씨앗에 없는 칸은 int에서), purchase 주문의 다른 계정 예매자 이름에 카나리아를 넣어 응답 직렬화(JSON) 어디에도 그 글자가 없다. 응답 행의 칸 이름 집합이 계약 칸과 같다 | ○ | ○ |
| ④ 로그 | 받아 적는 로그에서: 성공이면 `dataRequestId`와 `rowCount`(잇기는 건수)가 든 줄이 있고, 모든 줄을 JSON으로 이은 글에 대상자 값(전화·이메일·예매번호)·계정 ID·행 값(예매자 이름·전화·이메일)이 없다. 저장소가 대상자 전화가 든 글로 던지면 `INTERNAL`이고 오류 줄에도 그 글이 없다 | ○ | ○ |

#### 6.2 짝 시험(같은 묶음을 메모리·DB 저장소에) — `services/<서비스>/test/authority-store-contract.ts`(시험 묶음 함수, 파일 이름에 `.test`가 없어 단독으로 돌지 않는다)

- `describeAuthorityStoreContract(name, makeStore)`가 씨앗을 넣는 방법을 받아 ②(범위·경계·항목)·④(셈=뽑기, 쪽 넘김)·잇기를 저장소 포트 수준에서 본다. 단위 시험 파일이 메모리 저장소로, 통합 시험 파일이 DB 저장소로 부른다. 이름은 `C-T77 ② …`·`C-T77 ④ …`.

#### 6.3 통합 시험(실제 PostgreSQL, Docker, `docker` 잠금) — `services/<서비스>/test-int/authority-data.int.test.ts`

- `startPostgres()`(그 서비스 `test-int/postgres.ts`)와 그 서비스 마이그레이션 실행기로 빈 DB를 만들고 SQL로 씨앗을 넣는다(필수 칸이 많은 표는 최소 칸만).
- 짝 시험 묶음을 DB 저장소로 돈다.
- DB에만 있는 칸의 카나리아(④ 금지 칸): identity `nickname`·`member_code`·`saved_booker_phone`와 본인확인 기록 행, purchase `purchase_order`의 다른 칸(예 `hold_id`와 같은 식별값). 처리기를 DB 저장소로 실제 포트에 올려 응답에 없음을 본다.
- 데드라인(선택): 업무 SQL을 바꾸지 않고 결정적으로 보기 어렵다. 시험 담당이 다른 세션의 표 잠금 등으로 결정적인 길을 찾으면 '문장이 시간을 넘으면 `DEADLINE_EXCEEDED`이고 빈 목록이 아니다'를 보고, 못 찾으면 빼고 '실패 확인'에 까닭을 적는다(그때 §3.6은 구현 읽기로만 확인한다).
- identity만: 시작 파일 조립 `C-T77 ①` — `main-reverification.int.test.ts`처럼 `main.ts`를 실제로 띄워(`PEAKET_INTERNAL_GRPC_TOKEN`을 준 운영 같은 조립) `AuthorityDataService`가 실려 있고 호출자 `core-svc`는 `PERMISSION_DENIED`, `ops-svc`+토큰은 OK. purchase는 `start.ts`를 띄우는 기존 시험 꼴(`test-int/f021-sale-pause-control.int.test.ts` 등)이 있으면 같은 단언을 더하고, 무거우면 빼고 `-stage`에 넘긴다(그때 '실패 확인'에 적는다).
- S-3 (가)면 identity 시험에 '새 색인 둘이 있다'(`pg_indexes`) 단언 하나.

#### 6.4 틀린 구현 표본(시험 리뷰가 시험이 잡는지 읽어 보고, 시험 담당이 흉내 내어 확인한다)

| # | 결함 | 잡을 시험 |
| --- | --- | --- |
| W1 | 부르는 쪽 확인 빠짐(토큰이 없으면 통과 — `FanAccountService` 꼴 그대로) | ① 토큰 없는 조립 |
| W2 | 머리 값만 보고 토큰을 안 봄 | ① 틀린 토큰 |
| W3 | 확인을 저장소 호출 뒤에 함 | ①의 던지는 저장소 |
| W4 | 계정 조건 빠짐·`account_ids[0]`만 씀 | ②, 짝 |
| W5 | 기간 끝을 `<=`로(끝 경계 행 누출)·기간을 무시 | ② 경계 |
| W6 | purchase가 BUYER_INFO 요청에 BOOKINGS 칸까지 채움·항목을 무시 | ② `oneof` |
| W7 | 셈만 다른 조건(예 상태 거르기)을 씀 | ④ 수 |
| W8 | 쪽 끝 판정 틀림(1,000행째 중복·누락) | ④ 수 |
| W9 | 상한 무시(501개 받음) | ③ |
| W10 | 맡지 않는 항목에 빈 목록으로 답함 | ③ |
| W11 | 잇기가 남의 주문 `buyer_phone`으로 계정을 끌어옴 | ② 잇기 |
| W12 | 병합 묶음 빠짐·ACCOUNT_ID를 계정 행이 있을 때만 냄 | ② 잇기 |
| W13 | 다른 칸 값을 아는 칸에 섞음(예 `phone`에 `saved_booker_phone`) | ④ 금지 칸(카나리아) |
| W14 | 오류 객체·글을 로그에 실음 | ④ 로그 |
| W15 | 성공 로그에 대상자 값·계정 ID를 실음 | ④ 로그 |
| W16 | 저장소 오류에 빈 목록으로 답함 | ④ 로그(`INTERNAL`) |
| W17 | 시작 파일에 서비스를 싣지 않거나 토큰을 넘기지 않음 | 6.3 시작 파일 조립(identity), purchase는 `-stage` |

- 처음 기대(기준 트리): 새 모듈이 없어 단위·통합 시험이 가져오기 단계에서 모두 실패한다. 시험 담당은 가져오기 실패가 '없는 모듈' 까닭뿐인지(문법·경로 오류가 아닌지) 적는다. 가져오기가 파일 전체를 깨뜨려 단언별 실패를 볼 수 없으므로, '실패 확인'에 바른 구현 표본(작업 폴더 밖 일회용 사본)과 W1~W16 흉내로 단언이 잡는지를 적는다(앞 묶음들과 같은 방식).

### 7. 바뀔 파일

| 파일 | 바꿈 | 역할 |
| --- | --- | --- |
| `services/identity-svc/test/authority-data-grpc.test.ts`(새) | §6.1 | 시험 |
| `services/identity-svc/test/authority-store-contract.ts`(새) | §6.2 | 시험 |
| `services/identity-svc/test-int/authority-data.int.test.ts`(새) | §6.3 | 시험 |
| `services/purchase-svc/test/authority-data-grpc.test.ts`(새) | §6.1 | 시험 |
| `services/purchase-svc/test/authority-store-contract.ts`(새) | §6.2 | 시험 |
| `services/purchase-svc/test-int/authority-data.int.test.ts`(새) | §6.3 | 시험 |
| `services/identity-svc/src/modules/authority-data/**`(새) | §3·§4.1·§5 | 구현 |
| `services/identity-svc/src/main.ts` | 서비스 묶음 하나와 주석(§4.1) | 구현 |
| `services/identity-svc/migrations/<다음 번호>_authority_subject_lookup.sql`·`meta/`(S-3 (가)) | §4.1 | 구현 |
| `services/purchase-svc/src/modules/authority-data/**`(새) | §3·§4.2·§5 | 구현 |
| `services/purchase-svc/src/start.ts` | 서비스 묶음 하나와 주석(§4.2) | 구현 |
| `docs/security/asvs/auth.md` | 8.2.2·13.2.2·16.2.5 행 '구현 위치' 끝에 '서버 구현:' 구절(수사기관 자료 원천 `AuthorityDataService`: ops-svc만, 계정 ID로 거름, 로그는 요청 ID·건수만, F-03-8) | 구현 |
| `docs/security/asvs/payment.md` | 같은 세 행에 purchase 몫 구절 | 구현 |
| `docs/data.md` | `account` 색인 설명에 한 구절(S-3 (가)) | 구현 |
| `services/README.md` | identity·purchase 줄 끝에 한 구절(`AuthorityDataService`, ops-svc만, F-03-8) [선택, 다른 갈래와 겹치면 뺀다] | 구현 |
| 이 계획 파일 | '실패 확인'(시험), '리뷰'(시험 리뷰), '시험 결과'(구현), 담당 표 자기 줄 | 각 역할 |
| **고치지 않음** | `docs/api/**`·`packages/contracts/**`(계약은 앞 묶음에서 고정. 칸이 모자라면 멈추고 보고), `deploy/**`, `services/ops-svc/**`, `packages/platform/**`, 다른 모듈(`session`·`fan-read`·`booking` 등) | — |

### 8. 게이트(구현 담당, 저장소 뿌리 기준)

1. 의존 dist: `pnpm exec turbo run build --filter=@peaket/identity-svc^... --filter=@peaket/purchase-svc^...`(막히면 패키지별 `tsc -b`, 공통 규칙).
2. 타입: `pnpm exec turbo run typecheck --filter=@peaket/identity-svc --filter=@peaket/purchase-svc`.
3. 단위: `pnpm --filter @peaket/identity-svc test`, `pnpm --filter @peaket/purchase-svc test`(전체. 실패가 있으면 이 묶음 파일을 읽는 시험인지 적는다).
4. 통합(Docker, `docker` 잠금): `pnpm --filter @peaket/identity-svc test:integration test-int/authority-data.int.test.ts`, purchase 같음. identity 마이그레이션을 더했으면 identity 통합 시험 가운데 마이그레이션 전체를 도는 `n1-compat.int.test.ts`도. 끝나면 컨테이너·볼륨을 지우고 잠금을 푼다.
5. purchase를 원본으로 읽는 ops-svc 통합 시험이 있으므로(CLAUDE.md) `pnpm exec turbo run typecheck --filter=@peaket/ops-svc`. 이 묶음은 purchase 기존 파일을 `start.ts` 말고 바꾸지 않으므로 ops 통합 시험은 돌리지 않는다(바꿨으면 돌린다).
6. 린트: `pnpm exec eslint services/identity-svc/src services/purchase-svc/src`(층 방향·`sql.raw`). 전체 `pnpm lint`는 다른 갈래 파일 탓 실패가 있으면 적는다.
7. 장부: 보안 표 구절을 넣기 전후 `docs/review/ledger/README.md` 상태 수를 견준다. `node tools/ci/ledger.mjs`(다시 쓰기) → `--check` 0. C-T77 ①~④가 '자동 시험'으로 바뀌는 것 말고 다른 수가 바뀌면 구절을 경로 대신 말로 고쳐 되돌리고 적는다.
8. 마이그레이션(S-3 (가)): `node tools/ci/migration-check.mjs`(그 도움말의 인자대로, Squawk가 없으면 끝 코드 2 — 그때 '실행 못 함'과 까닭을 적는다).
9. 문서: `python -I -X utf8 tools/doc-check/check_all.py`(오류 0, 경고가 기준 14보다 늘지 않음), `node tools/ci/records.mjs --check`.
10. 메시·계약 그대로인지: `node tools/ci/mesh-policies.mjs --check`, `pnpm --filter @peaket/contracts gen:check`.

### 9. 다른 갈래와 겹칠 파일(develop 최근 3일 커밋 수, 2026-12-05)

| 파일 | 최근 | 줄이는 법 |
| --- | --- | --- |
| `services/purchase-svc/src/start.ts` | 8 | 묶음 하나만 `if (database)` 안 끝에 더한다. 합치기 직전 HEAD에서 다시 붙인다 |
| `services/identity-svc/src/main.ts` | 1 | `services` 배열 끝에 한 묶음 |
| `services/identity-svc/migrations/` | 0(이틀) | 번호는 커밋 직전 develop에서 다시 본다(알림 갈래의 계정 병합 일이 identity를 고칠 수 있다) |
| `docs/security/asvs/auth.md`·`payment.md` | 적음 | 행 끝 구절만 |
| `docs/data.md` | 많음 | 한 구절, 합치기 직전 HEAD에서 |
| `services/README.md` | 많음, 긴 줄 | 선택 항목. 겹치면 빼고 감독 정리 목록 |
| 새 폴더 `authority-data/`·새 시험 파일 | 0 | — |

- 지금 열린 다른 갈래(worktree 이름으로만 봄): 알림(core·identity), CS(core support·ops), 결제 경계(payment·purchase 가능), 포렌식. purchase·identity의 새 모듈 폴더와는 겹치지 않는다.

### 10. 위험과 남은 몫

1. **시작 파일 조립을 purchase는 단위로 못 본다**(W17): identity만 시작 파일 통합 시험으로 보고 purchase는 `-stage`가 실제 무대에서 본다. 그 전까지 'purchase 조립 빠짐'은 게이트 사람 확인 몫이다.
2. **셈과 뽑기 사이 자료 변화**: 막지 않는다(§3.5). ops-svc가 제출 파일을 뽑은 행으로 만든다.
3. **탈퇴 회원 보존 표**: 없다(C-2 (가)). `retained`는 늘 거짓이고, 옮기는 일은 감독 정리 목록이다.
4. **색인 마이그레이션 운영 뒤 방식**: 운영 전이라 트랜잭션 안에서 만든다. 운영 뒤라면 CONCURRENTLY 파일로 다시 써야 한다(devops §7.2).
5. **결제 메타·게시물**: `-b` 몫. `-b` 전까지 ops-svc는 BUYER_INFO의 결제 메타와 POSTS를 뽑지 못한다.

### 11. 차례

1. 감독: S-1~S-6을 '감독 결정 자리'에 적는다. 바뀐 결정이 §3~§6에 닿으면 시험 전에 이 계획을 고친다(S-2 (나)면 §3.2·§6.1 ①의 기대 코드, S-3 (나)면 §4.1 색인·§6.3 끝 단언, S-4·S-5가 바뀌면 그 규칙 줄).
2. 시험 담당: §6과 §7 시험 줄 → 기준 트리에서 단위 시험 실행(통합 시험은 Docker 잠금으로, 가져오기 실패 까닭 확인) → '실패 확인'.
3. 시험 리뷰(새 세션) → 지적 반영 → 시험 고정.
4. 구현 담당: §7 구현 줄 → §8 게이트 → '시험 결과'.
5. 감독: 기록 커밋. `-b` 계획 파일의 '`-a`에서 바뀐 점' 줄을 채운다.

## 실패 확인

시험 담당(`claude-console-F-03-8-src-a-test`, 2026-12-05, 기준 트리 `a2384336c`). 새 시험 파일 여섯(§7 시험 줄 그대로): identity·purchase 각각 `test/authority-data-grpc.test.ts`(단위)·`test/authority-store-contract.ts`(짝 시험 묶음, 혼자 돌지 않음)·`test-int/authority-data.int.test.ts`(통합). 시험 이름은 모두 `C-T77 <번호> <서비스> …`다.

1. **기준 트리에서 실패(까닭은 '아직 없음'뿐)**: `pnpm --filter @peaket/identity-svc test test/authority-data-grpc.test.ts`, purchase 같음 → 두 파일 모두 `Cannot find module '../src/modules/authority-data/index.js'`로 가져오기 단계에서 실패(시험 0개 실행, 끝 코드 1). 통합 시험은 `pnpm exec turbo run build --filter=@peaket/identity-svc^... --filter=@peaket/purchase-svc^...`(4개 캐시) 뒤 `docker` 잠금을 잡고 `test:integration test-int/authority-data.int.test.ts`를 두 서비스에서 돌림 → 같은 '없는 모듈' 까닭으로 실패. 문법·경로 오류는 없다(아래 2의 사본에서 같은 파일이 그대로 돈다). 컨테이너는 남지 않았고 잠금은 풀었다.
2. **바른 구현 표본(작업 폴더 밖 일회용 사본)으로 단언 확인**: 스크래치 폴더에 두 서비스의 `src/grpc-server.ts`·설정을 복사하고 `node_modules`·`packages`는 연결(읽기만)해, 계획 §3·§4·§5대로 짠 표본 `src/modules/authority-data/index.ts`(메모리·DB 저장소, 유스케이스, 처리기)를 두고 이 시험 파일들을 그대로 돌렸다. 단위: identity 9/9, purchase 8/8 통과. 통합(실제 PostgreSQL 18): purchase 4/4 통과. identity는 표본에 마이그레이션과 `main.ts` 조립이 없을 때 색인 시험(`{ phone: 0, email: 0 }`)과 시작 파일 시험(`UNIMPLEMENTED`) 둘만 실패했고, 사본에 식 색인 둘(0044·저널 등록)과 `main.ts` 묶음을 더하자 7/7 통과.
3. **틀린 구현 흉내(표본을 환경 값으로 바꿔 돌림)** — 모두 빨강:
   - W1(토큰 없는 조립에서 확인 빠짐) → ① 토큰 없는 조립 시험. W2(머리 값만 봄) → ① 토큰 조립(틀린 토큰). W3(저장소 호출 뒤 확인) → ① 두 시험(감시 저장소에 호출이 남음). 두 서비스 같음.
   - W4(`account_ids[0]`만) → ②·④(두 서비스). W5(끝 `<=`) → purchase ②. W6(BUYER_INFO에 booking·buyer 둘 다 채움)·항목 무시(BUYER_INFO를 BOOKINGS로) → purchase ②·④ 수·④ 금지 칸. W7(셈만 상태 거르기) → identity ②, purchase ②·④. W8(커서가 시각만 봄, 같은 시각 묶음이 쪽 경계에 걸림) → purchase ④. W9(상한 무시)·W10(맡지 않는 항목에 빈 답) → ③(두 서비스). W11(예매자 전화로 잇기) → purchase ② 잇기. W12(병합 묶음 빠짐+ACCOUNT_ID를 행이 있을 때만) → identity ② 잇기. W13(아는 칸에 다른 칸 값) → identity ②(행 전체 일치); DB에만 있는 칸은 통합 ④ 금지 칸이 카나리아로 본다. W14(오류 객체를 로그에)·W15(성공 로그에 계정 ID·대상자)·W16(저장소 오류에 빈 답) → ④ 로그(두 서비스).
   - W17: identity 사본 `main.ts`에서 토큰을 넘기지 않음 → 시작 파일 시험 빨강('ops-svc+틀린 토큰'이 OK). 가로채기 목록(`internal.services`)에 올림 → 같은 시험 빨강(`UNAUTHENTICATED`). 서비스를 싣지 않음 → `UNIMPLEMENTED`(위 2).
4. **계획과 다르게 쓴 것·해석(시험 리뷰가 볼 것)**:
   - 짝 시험 묶음은 '저장소 포트 수준'이 아니라 **저장소 → 공개 `AuthorityDataReads` → `authorityDataHandlers` → 실제 gRPC 포트**로 본다. 저장소 포트 메서드 이름이 §5 공개 표면에 없어서다(구현이 이름을 정해도 시험이 바뀌지 않는다). 묶음 함수는 `describeAuthorityStoreContract(name, makeStore)`, `makeStore(seed)`는 §5 메모리 씨앗 모양을 받아 저장소를 돌려준다(DB 쪽은 SQL로 씨앗을 넣는다).
   - '저장소를 부르지 않는다'는 메모리 저장소를 감싸 메서드 호출을 적는 감시(Proxy)로 본다. 저장소 오류 흉내도 같은 감시가 모든 메서드를 거부시킨다(메서드 이름에 기대지 않는다). 유스케이스·처리기는 가짜로 바꾸지 않았다.
   - identity ④ 수: 계정 ID 상한 500 < 한 쪽 1,000이라 identity 뽑기는 늘 한 쪽이다. 그래서 500개 → 셈 500 = 한 쪽 500행·id 차례·빈 커서로 본다. 여러 쪽 넘김·쪽 경계(W8)는 purchase(2,001행, 1,000·1,000·1)가 본다.
   - identity ③에서 '시작 > 끝'은 넣지 않았다. §3.3 마지막 줄 '통신이용자정보의 기간은 보지 않는다(오류도 아니다)'와 proto 공통 규칙이 부딪혀서다(purchase ③에는 있다). identity가 이 경우 무엇을 답해야 하는지 시험 리뷰가 정하면 더한다.
   - 잇기 응답은 대상자마다 한 칸(못 찾으면 빈 `account_ids`)이 있다고 보고 `subject_index` 차례로 펴서 전부 견준다(proto `ResolvedAuthoritySubject` 주석 '못 찾으면 빔').
   - 로그 칸 이름은 §3.7 그대로 기댄다: 성공 `dataRequestId`·`rowCount`(셈·뽑기)·`subjectCount`(잇기), 실패 `error` 줄의 `dataRequestId`. 오류 객체는 `JSON.stringify`로 `{}`가 되므로 이름·글·쌓임·원인까지 펼쳐 값이 없는지 본다.
   - ① 거절 오류 글은 모든 거절 경우에 같은지(하나)만 보고 글자는 단언하지 않는다. 틀린 커서는 '풀 수 없는 글'과 '모양이 틀린 JSON(`{"x":1}`의 base64url)' 둘이다.
   - **넣지 않은 것**: 데드라인(57014 → `DEADLINE_EXCEEDED`)은 업무 SQL을 바꾸지 않고 결정적으로 재현할 길을 찾지 못해 뺐다(§3.6은 구현 읽기로 확인). purchase 시작 파일(`start.ts`) 조립(W17)은 Valkey·좌석맵·키가 필요한 무거운 시작이고 다른 갈래가 고치는 파일이라 `-stage`로 넘긴다(§10 1).
5. **TR-01 반영(2026-12-05 05:33~05:36)**: identity ③에 '셈·뽑기 시작 > 끝 → INVALID_ARGUMENT, 저장소 부르지 않음'을 더하고, 양성 짝으로 시작 = 끝·시작만·끝만 준 기간은 오류가 아니고 셈 1·뽑기 응답이 기간 없을 때와 같음을 더했다(§3.3 감독 바로잡음). 기준 트리에서는 여전히 '없는 모듈'로 실패한다. 사본 표본에 기간 검사를 두면 9/9 통과, 기간 검사를 통째로 뺀 흉내는 ③이 빨강(`셈 시작 > 끝`이 OK)이었다. 사본은 연결을 `cmd /c rmdir`로 끊은 뒤 지웠다.
6. **새 시험이 손대지 않은 것**: 운영 코드·`start.ts`·`main.ts`·다른 시험 파일. 단위 시험은 루프백 gRPC 포트를 연다(`// real-time:` 표기, core-svc `account-merge-check-grpc.test.ts`와 같은 꼴). 사본에서 `tsc --noEmit`(표본을 둔 상태)으로 새 시험 파일 타입 오류 0을 봤다. 시험 파일은 뿌리 ESLint 범위 밖이다.

## 리뷰

### 시험 리뷰(claude-console-F-03-8-src-a-test-review, 2026-12-05 05:32~)

**판정: 고칠 것 1(TR-01) 뒤 시험 고정.** 기준 트리에서 identity·purchase 단위 시험이 '없는 모듈'로 실패하는 것을 다시 확인했다. C-T77 ①~④를 두 서비스 모두 올바른 까닭으로 보고(①은 토큰 있는·없는 조립 모두 양성 짝과 거절 여섯, ②는 시작 포함·끝 제외와 남의 행 0, ③은 상한 경계 양성 짝, ④는 셈·뽑기 같음·금지 칸 카나리아·로그·오류 펼침) W1~W16을 잡는다. 고정 대기·`vi.mock`·skip 없음, 저장소만 Proxy 감시. 시험 담당 해석 1·2·4·5·6은 타당하다.

- **TR-01(중간, Fix-By: test)**: 해석 3 — 정본 C-T77 ③ 기대 칸과 proto 공통 규칙은 서비스를 가리지 않고 '시작이 끝보다 늦은 기간'을 INVALID_ARGUMENT로 둔다. identity ③에 셈·뽑기 둘 다 INVALID_ARGUMENT·저장소 부르지 않음, 양성 짝(시작 = 끝·한쪽만 준 기간은 오류 아님·행 수 같음)을 더한다.
- TR-02(참고, 감독이 바로잡음): §3.3 '통신이용자정보의 기간' 줄은 '기간 값으로 거르지 않는다(모양이 틀린 기간·시작 > 끝은 공통 규칙대로 오류)'로 읽는다 — 아래 감독 바로잡음.
- TR-03(참고): identity 정의 밖 항목 번호(1·4) 시험이 '정의 밖 번호는 글자 값과 견준다'를 보장한다.
- 참고: §3.6 데드라인(57014 → DEADLINE_EXCEEDED, 그 밖 INTERNAL)은 시험이 없어 구현 확인과 `-stage`가 받는다.

### 시험 리뷰 다시 보기(claude-console-F-03-8-src-a-test-review, 기준 `a85894b4d`)

**판정: 통과 — 시험 고정. TR-01 해소.** identity ③에 셈·뽑기 시작 > 끝(INVALID_ARGUMENT, 저장소 호출 0)과 양성 짝(시작 = 끝·시작만·끝만은 기간 없을 때와 결과가 같고, 가입 시각과 겹치지 않는 기간이라 '기간으로 거르는' 구현도 잡음)이 들어가 감독 바로잡음(§3.3)과 맞는다. 기준 트리에서 여전히 '없는 모듈'로 실패.

## 시험 결과

구현 담당(`claude-console-F-03-8-src-a-impl`, 2026-12-05, 기준 `d6e113d19`). 고정 시험 파일은 고치지 않았다. 두 서비스에 `src/modules/authority-data/`(도메인 → 유스케이스 → 받는 층, DB·메모리 저장소, `index.ts`)를 두고 identity `main.ts`·purchase `start.ts`(`if (database)` 안)에 서비스 묶음 하나씩 더했다(가로채기 목록 `internal.services`는 그대로, S-2 (가)). identity 마이그레이션 `0044_authority_subject_lookup.sql`(식 색인 둘, 저널 등록, 2026-12-05 develop 마지막 번호 0043 확인)과 Squawk 예외(`tools/ci/squawk-exceptions.json`, 0040·ops 0060과 같은 트랜잭션 안 색인 까닭)를 더했다.

1. **게이트 결과**: 의존 dist build 4/4(캐시). typecheck identity·purchase·ops-svc 13/13 통과. 단위 identity 78파일 849/849(첫 전체 실행은 몰림으로 `terminated-session-consume` 하나가 5초 시간 초과 — 이 묶음과 무관, 혼자 1/1·다시 전체 849/849), purchase 189파일 4692/4692. 새 단위 시험 identity 9/9·purchase 8/8. 통합(Docker 잠금): identity `authority-data` 7/7, purchase `authority-data` 4/4, identity `n1-compat` 4/4. ESLint 바뀐 경로·`pnpm lint` 0. `migration-check` check·roles·n1(0044) 0, squawk(2.74.0 이미지, 0044) 0 — 날 결과는 `require-concurrent-index-creation` 둘뿐이고 예외로 통과. 장부: 보안 표 구절 전후 상태 수가 같고, 바뀐 것은 C-T77 ①~④ 빈칸 → 자동 시험(control-tower 빈칸 62 → 58)뿐, `--check` 0. 문서 점검 오류 1·경고 14(오류는 이 파일 3행의 `F-03-8-src-b.md` 없는 경로로 기준 트리부터 있던 것), `records.mjs --check`·`mesh-policies --check`·`contracts gen:check` 0. `node --test` migration-check·ledger 49/49.
2. **데드라인(§3.6, 고정 시험 없음)**: 일회용 통합 시험(작업 폴더 안에 두고 돌린 뒤 지움)으로 확인했다. 다른 연결이 `account`에 ACCESS EXCLUSIVE 잠금을 쥔 채 ① 저장소를 `statementTimeoutMs: 300`으로 직접 부르면 `AuthorityReadTimeout`, ② 처리기를 실제 포트에 올려 클라이언트 데드라인 10초로 셈을 부르면 약 5초(상한 5,000ms) 뒤 `DEADLINE_EXCEEDED`이고 오류 줄 `code`는 `STATEMENT_TIMEOUT`(1/1 통과). 그 밖 저장소 오류 → `INTERNAL`은 고정 단위 시험 ④ 로그가 본다. 남은 시간이 없으면 저장소를 부르지 않고 `DEADLINE_EXCEEDED`다.
3. **계획과 다르게 한 것·정한 세부**: ⓐ 커서 시각 `t`는 밀리초가 아니라 **마이크로초**다(DB `created_at` 정밀도 그대로라 같은 시각 묶음이 쪽 경계에서 겹치거나 빠지지 않는다). 기간·응답 시각도 마이크로초로 다룬다(요청 Timestamp의 나노초 아래 셋은 버림). ⓑ `docs/security/asvs/auth.md`에는 13.2.2·16.2.5 행이 없어 8.2.2 행 하나에만 '서버 구현' 구절(로그 규칙 포함)을 넣었다(새 행을 만들지 않았다). 구절에는 장부 코드 영역이 바뀌지 않게 서비스 이름·경로를 넣지 않았다. ⓒ 예매자 칸(BUYER_INFO)의 '이름이나 전화가 있다'는 빈 글도 없음으로 본다. ⓓ DB 뽑기는 항목에 필요한 칸만 읽는다(예매 내역은 예매자 칸을, 예매자 칸은 회차·상태·금액을 읽지 않는다). ⓔ 잇기의 병합 묶음은 `account_merge` 한 단계(대표와 그 흡수 계정)다. ⓕ `services/README.md` 선택 줄은 다른 갈래와 겹쳐 넣지 않았다.
4. **시험 이의**: 없다.

## 검증

(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-console-F-03-8-src-plan | claude-opus-5-5 | 2026-12-05T04:49+09:00 | 2026-12-05T05:11+09:00 |
| test | claude-console-F-03-8-src-a-test | claude-opus-5-5 | 2026-12-05T05:12+09:00 | 2026-12-05T05:36+09:00 |
| review | claude-console-F-03-8-src-a-test-review | claude-sonnet-5-5 | 2026-12-05T05:32+09:00 | 2026-12-05T05:33+09:00 |
| review | claude-console-F-03-8-src-a-test-review | claude-sonnet-5-5 | 2026-12-05T05:35+09:00 | 2026-12-05T05:36+09:00 |
| impl | claude-console-F-03-8-src-a-impl | claude-opus-5-5 | 2026-12-05T05:36+09:00 | 2026-12-05T06:05+09:00 |
