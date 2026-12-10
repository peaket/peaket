# 작업 계획: F-03-8-canon — 수사기관 자료 추출의 결정·정본·계약(proto 넷)·메시 허용·접속기록 자격을 먼저 고정한다

- **무엇**: 상위 계획 `docs/review/plans/F-03-8-extract.md` §4.6의 두 번째 묶음 `F-03-8-canon`이다. 새 ADR 하나, 정본 문서(관제 설계서 §9·§13·§14·§16, 보안 추적 표, data.md, observability §9, 비밀 문서, architecture §3.2, API 지침 §8.1), 내부 gRPC 계약 파일 넷과 그 생성물, 메시 허용 원천과 그 생성물, 접속기록 DB 자격(SQL과 그 검사 도구)을 바꾼다. 서비스 코드(`services/**`)는 바꾸지 않는다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 정본 값은 옮겨 적지 않고 자리만 가리키며, 정본에 없는 값은 [가정]으로 적는다.
- **쉬운 말**: 경찰·신고기관 공문으로 '이 사람의 자료를 달라'는 요청이 승인되면, 관제 서버(ops-svc)가 자료를 가진 서비스 넷(계정 identity-svc, 예매 purchase-svc, 결제 payment-svc, 후기 core-svc)에 물어 자료를 모으고, 접속기록은 접속기록 DB에서 직접 읽어 제출 파일을 만든다. 이 묶음은 그 '묻는 말의 모양'(계약, gRPC: 서비스끼리 함수를 부르듯 호출하는 통신 방식)과 '누가 부를 수 있나'(메시 허용: 서비스 사이 연결을 신원으로 거르는 장치), '접속기록을 읽을 자격'을 먼저 문서와 설정으로 못 박는다. 실제 서버(받는 쪽)는 다음 묶음 `-src`, 모으는 쪽은 `-ops`가 만든다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/wave-console-f45696`(가지 `claude/wave-console-f45696`), 출발 develop `a40026980`(F-03-8-rows 합친 뒤). 소유자 결정 D-1~D-10은 상위 계획 '정할 것' 표에 있다(2026-12-05).
- **묶음 ID와 차례**: 묶음 ID `F-03-8-canon`. F-03-8 행은 B등급이다(ADR-0372: 계획 → 시험(기준 트리에서 실패) → 시험 리뷰·고정 → 구현 → 기록. 구현 뒤 리뷰 없음). 서비스 코드는 없지만 계약 생성물·메시 생성물·검사 도구를 바꾸므로 '시험 먼저 코드 묶음'으로 다룬다(roles-check는 계획 파일에 '실패 확인'·'리뷰'·'담당 표'를 요구한다).
- **정본**: `docs/features/control-tower.md` §9('법적 자료 요청서 검증'·'자료 추출·제출 승인'·'자료 추출 및 법정 대장 관리' 행, P1~P8 표)·§13·§14(C-T17 508행·C-T59 550행·C-T74)·§16, `docs/api/proto/README.md` §2 '패키지와 폴더'·'부르는 쪽 확인'·§3 '호출 목록', `docs/api/guidelines.md` §3(커서)·§8.1, `docs/architecture.md` §3.2(290행 gRPC 덧붙임 문단)·§5 '포트별 허용 표'(740행), `deploy/platform/mesh/port-allow.yaml` 머리 주석(ADR-0285), `docs/data.md` 3871행(접속기록 사용자)·§6 '탈퇴 회원 거래 기록의 보존 전용 스키마'(3925~3940행), `docs/observability.md` §9 '접속기록 저장소 사용자'(693행), `docs/security/secrets-and-keys.md` 80행, `data/clickhouse/access-log/002_users.sql`·`README.md`, `docs/security/asvs/control-tower.md`(8.2.2·13.2.2·14.2.4·16.2.5 행), ADR-0146 결정 6, ADR-0162 결정 1·7, ADR-0173 결정 6.
- **용어**: '자료 주인'은 그 자료를 자기 DB에 가진 서비스다. '대상자'는 공문이 가리킨 사람이다(계정 ID·예매번호·전화·이메일). '항목'은 예매 내역(BOOKINGS)·구매자 정보(BUYER_INFO)·접속기록(ACCESS_LOGS)·관련 게시물(POSTS)·통신이용자정보(SUBSCRIBER_INFO)다. '생성물'은 원천 파일에서 생성기가 만드는 파일이고 손으로 고치지 않는다.

## 감독에게

1. **[확인] ADR 번호는 0430을 추천한다(감독이 합치기 직전 다시 본다)**: develop `a40026980`의 `docs/adr/` 끝 번호는 0429이고 0427이 비어 있다(0425·0426·0428·0429는 있음). 0427은 저장소 어디에도 가리키는 글이 없고(그 번호의 ADR을 가리키는 글이 develop에 0건, 모든 로컬 가지에도 파일 없음), 다른 갈래가 미리 잡았다가 아직 합치지 않았을 수 있다. 빈 자리를 메우면 그 갈래와 부딪칠 수 있어 다음 번호 0430을 쓰고, 구현 담당이 커밋 직전 develop을 다시 보고, 감독이 합치기 직전 또 본다. 파일 이름 제안 `0430-authority-data-extraction-sources.md`.
2. **[감독 결정 필요] 탈퇴 회원 보존 표 `retention.order_buyer`가 purchase DB에 아직 없다(D-2 적용 방법)**: 소유자는 D-2에서 '넣는다'로 정했다. 그런데 purchase-svc에는 보존 전용 스키마도 그 표도 보존 읽기 역할도 없다(`git grep "retention_reader\|order_buyer" -- services/purchase-svc deploy tools` 0건, identity만 `0009_account_withdrawal.sql`로 `retention` 스키마가 있다). purchase의 탈퇴 처리(`process-account-withdrawal.ts`)도 예매자 이름·전화를 옮기거나 비우지 않는다. 그래서 지금은 탈퇴 회원의 예매자 칸이 `purchase_order`에 그대로 남아 있고, 추출이 `purchase_order`만 읽어도 탈퇴 회원 자료가 빠지지 않는다. 길 둘:
   - **(가) 추천 — 계약과 정본에 자리만 둔다**: 응답 행에 `retained`(보존 표에서 읽었는지) 칸을 두고(§4.1), 정본(data.md §6)에 '수사기관 자료 추출 서버는 보존 읽기 역할로 이 스키마를 읽는 예외'와 '표가 생기는 탈퇴 칸 옮기기와 함께 그 읽기를 더한다'를 적는다. `-src`는 지금 `purchase_order`만 읽는다(값은 늘 `retained=false`). 소유자 결정의 뜻(탈퇴 회원도 낸다)을 지금 데이터로 지킨다. 남는 일 '탈퇴 때 예매자 칸 옮기기(purchase)'는 감독 정리 목록 후보(맡을 행 없음)다.
   - (나) `-src`에서 purchase 마이그레이션으로 `retention` 스키마·`order_buyer` 표·`purchase_retention_reader` 역할을 새로 만든다: 옮기는 잡이 없어 늘 빈 표를 읽게 되고, purchase 마이그레이션 번호를 다른 갈래와 나눠야 한다(상위 계획 §4.5, purchase 마이그레이션 최근 3일 14개). 비추천.
3. **[감독 결정 필요] 접속기록 추출 자격의 권한을 칸으로 좁힌다(D-1 세부)**: 소유자는 추출 전용 서비스 자격 `al_authority_reader`(이름 제안)를 정했다. 추천은 `access_log` 표의 **네 칸만** SELECT(`ts`·`client_ip`·`user_agent`·`account_id`, ClickHouse 칸 단위 권한 `GRANT SELECT(칸, …) ON …`)이다. 정본 항목 뜻이 '접속기록(일시·IP·기기)'이고(openapi `dataItems` 설명, POL-025) 거를 칸이 `account_id`·`ts`라서다. 경로(`path`)·요청 ID·관리 계정 표시 등은 읽지 못한다. 행 정책(행마다 보이는 조건)은 두지 않는다(대상자가 요청마다 달라 정해진 조건이 없다. `al_investigation`과 같은 처리). 대안: 표 전체 SELECT(`al_investigation`과 같음) — 더 넓다.
4. **[감독 결정 필요] 새 판정 ID 둘을 §14에 더한다(추천)**: 지금 판정(C-T17·C-T59 ⑤⑥·C-T74 ⑤)은 'ops-svc로 끝까지'만 본다. 받는 쪽 서버의 부르는 쪽 확인·범위 거르기·응답 칸과 다시 뽑기 정비 작업은 판정 행이 없어, `-src`·`-ops` 시험이 기댈 ID가 없다. 추천: **C-T77**(자료 주인 넷의 `AuthorityDataService`: ops-svc 밖이면 `PERMISSION_DENIED`, 다른 계정·기간 밖·그 서비스가 맡지 않은 항목의 행 0건, 셈과 뽑기의 행 수가 같음, 응답에 금지 칸 없음)과 **C-T78**(뽑기 실패 → APPROVED 유지 → 정비 작업이 같은 승인으로 다시 뽑아 한 번만 EXTRACTED, 두 파드가 겹쳐도 한 번). 더하면 장부(`node tools/ci/ledger.mjs`, 생성물 `docs/review/ledger/*.md`)를 다시 만들고, 두 항목은 `-src`·`-ops`까지 빈칸이다. F-03-8 행의 장부 범위 칸은 상위 계획대로 `-src` 시작 때 감독이 채운다.
5. **[감독 결정 필요] [가정] 값 넷**(정본 §9에 '[가정]'으로 적는다): 항목마다 행 상한 **10만 행**(넘으면 뽑기 실패로 APPROVED에 남기고 경보, 셈 단계에서는 센 값 그대로 보여 요청자가 범위를 좁힌다), 다시 뽑기 주기 **5분**, 경보 'APPROVED에 1시간 넘게 머묾' **SEV3**·'제출 기한 6시간 안인데 미추출' **SEV2**, 호출 한 번 데드라인 **5초**(행 쪽 하나 1,000행). 근거: 접속기록은 게이트웨이 요청마다 한 줄이라 몇 달이면 한 사람에 수만 줄이 될 수 있고, 10만 행 CSV는 약 15MB [가정]로 ops-svc 메모리에 담을 만하다.
6. **[확인] payment는 계정 ID가 아니라 주문 ID로 묻는다**: payment DB `payment` 표에는 계정 ID 칸이 없다(`services/payment-svc/migrations/0000_payment.sql`, data.md §6 '계정 ID·금액·상태만'은 다른 표 이야기). 그래서 payment 계약은 `order_ids`를 받고, ops-svc가 purchase에서 받은 주문 ID로 다시 묻는다(§4.1). 상위 계획 §4.3 '계정 ID 묶음'과 다른 점이다.
7. **[확인] 자료 주인 서비스 쪽 보안 추적 표(auth·payment·seat-hold·catalog-review)의 '서버 구현' 줄은 `-src`로 미룬다(추천)**: 그 칸은 실제 서버 코드 자리를 적는 곳이라 코드가 생기는 묶음이 쓴다. 이 묶음은 관제 표(`docs/security/asvs/control-tower.md`)만 고친다. 상위 계획 §5는 이 묶음에서 '한 줄씩 가리킨다'고 했으니 감독이 다르게 정하면 §3 표에 넷을 더한다.
8. **[알림] 메시 시험의 '정본 표'는 시험 파일 안에 있다**: `deploy/platform/mesh/test/mesh-policies.test.mjs`의 `GRPC` 표(117~225행)는 proto 서비스마다 부르는 쪽을 손으로 적은 시험 기대 값이고, MS-08이 'proto의 모든 서비스가 이 표에 있다'를 본다. 그래서 proto를 더하면 이 시험 파일을 고쳐야 하고, 그것은 시험 담당 몫이다(구현 담당은 고치지 않는다). 시험 담당이 이 표에 넷을 더하면 기준 트리에서 MS-08·MS-09·D-T36 T3M-01 등 이 표를 쓰는 옛 시험도 함께 실패한다(뜻한 것, '실패 확인'에 적는다).
9. **하지 않음**: 서비스 코드·마이그레이션(`-src`·`-ops`), openapi·콘솔 화면(D-6·D-7로 바뀌지 않음), C-T74 ①~④(D-9, 이 행 밖), Docker 시험(이 묶음은 Docker를 쓰지 않는다), 배포 값(`deploy/workloads/ops-svc/values.yaml`의 새 gRPC 주소·자격 비밀은 `-ops`).
10. **'검증' 절**: '(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)' 한 줄로 둔다(roles-check 빈 절 실패를 막는다).

### 감독 결정 자리(감독이 채운다)

| # | 정할 것 | 계획의 추천 | 결정 |
| --- | --- | --- | --- |
| C-1 | ADR 번호(감독에게 1) | 0430, 합치기 직전 다시 봄 | 0430(감독 결정 2026-12-05, 0427은 다른 갈래 몫일 수 있어 비움 — 합치기 직전 다시 봄) |
| C-2 | `retention.order_buyer`가 없음(감독에게 2) | (가) 계약 `retained` 칸과 정본 예외만, `-src`는 `purchase_order`를 읽음, 옮기기는 정리 목록 | (가) 추천대로(감독 결정 2026-12-05). 소유자 결정 D-2의 뜻(탈퇴 회원 예매자 자료도 뽑는다)은 지금 purchase_order에 남은 자료로 지킨다. '탈퇴 때 예매자 칸 옮기기'는 감독 정리 목록 |
| C-3 | 접속기록 자격 권한(감독에게 3) | `access_log` 네 칸 SELECT만, 행 정책 없음 | 추천대로(감독 결정 2026-12-05) |
| C-4 | 새 판정 ID(감독에게 4) | C-T77·C-T78을 §14에 더하고 장부를 다시 만든다 | 추천대로(감독 결정 2026-12-05) |
| C-5 | [가정] 값 넷(감독에게 5) | 10만 행·5분·1시간 SEV3·6시간 SEV2·5초(1,000행) | 추천대로(감독 결정 2026-12-05) |
| C-6 | 자료 주인 쪽 보안 추적 표(감독에게 7) | `-src`로 미룸 | 추천대로(감독 결정 2026-12-05) |

## 계획

### 1. 범위와 비목표

**한다**

1. 새 ADR(0430 제안): D-1(추출 전용 접속기록 자격)·D-2(보존 읽기 예외, C-2)·D-5(자료 주인 넷의 새 내부 gRPC, 부르는 쪽 ops-svc만)·D-6(CSV 고정, 머리·수식 정화·이용 제한 문구)·D-7(다시 뽑기 정비 작업)·D-10(대상자 잇기·기간·성명)·C-5 값·D-9(C-T74 ①~④는 이 행 밖)을 결정으로 적는다.
2. 정본 문장(§4.4): 관제 설계서 §9·§13·§14(C-4)·§16, 보안 추적 표, data.md, observability §9, 비밀 문서, architecture §3.2·§5, API 지침 §8.1, proto README.
3. proto 넷(§4.1)과 `packages/contracts` 생성물, `packages/api-client` 생성물이 그대로인지 확인.
4. 메시 원천 `port-allow.yaml`에 넷을 더하고 생성기로 정책 파일을 다시 만든다(§4.2).
5. 접속기록 자격: `002_users.sql`·접속기록 README·검사 도구 `tools/ci/access-log-config.mjs`(§4.3).
6. C-4를 고르면 장부를 생성기로 다시 만든다.

**하지 않는다**: §'감독에게' 9.

### 2. 현재 상태(2026-12-05, `a40026980`에서 직접 확인)

| 무엇 | 지금 | 자리 |
| --- | --- | --- |
| proto 파일 | 13개, `authority_data.proto`·`AuthorityDataService`·`al_authority`는 저장소에 없다 | `docs/api/proto/peaket/*/v1/`, `git grep AuthorityData` |
| 계약 생성물 | proto 파일마다 `src/gen/proto/<경로를 -로 이음>.ts` 하나와 `index.ts`. 내보내는 이름은 `exportName`(예 `fraud_cancellation.proto` → `purchaseV1Fraudcancellation`) | `packages/contracts/scripts/proto-descriptors.mjs:23-27`, `src/gen/proto/index.ts` |
| proto 규칙 검사 | buf 형식 검사(STANDARD)는 설정만 있고 CI에서 돌지 않는다. CI는 `gen:check`·contracts 시험·메시 시험이 proto를 읽는다 | `docs/api/proto/buf.yaml`, `.github/workflows/contract-check.yml:32-33`, `tools-check.yml:48` |
| 메시 원천 | 받는 워크로드마다 `grpc.services`에 proto 서비스 → 부르는 쪽. 원천에 없는 proto 서비스가 있으면 `--check`가 막는다 | `deploy/platform/mesh/port-allow.yaml:16-17`, `tools/ci/mesh-policies.mjs:477-501` |
| 메시 시험 정본 표 | 시험 파일 안 `GRPC` 표와 새로 연 경로 표 `T3_NEW`. MS-08이 proto 전부가 표에 있는지 본다 | `deploy/platform/mesh/test/mesh-policies.test.mjs:117-225·1247-1290·761` |
| 내부 gRPC 호출자 확인 | 메시 위에 공유 토큰과 호출자 머리 값(`x-peaket-internal-grpc-caller`) | `packages/platform/src/internal-grpc.ts:8-60` |
| 접속기록 사용자 | `al_ingest`·`al_admin_reader`(행 정책)·`al_investigation`(개인 계정)·`al_migrator`, 파기 `al_purger` | `data/clickhouse/access-log/002_users.sql`·`003_purge.sql`, data.md 3871행, observability 693~699행 |
| 접속기록 검사 도구 | 사용자 넷의 GRANT 줄을 글자로 본다. 새 사용자는 모른다 | `tools/ci/access-log-config.mjs:254-260`, 시험 `access-log-config.test.mjs:124-131` |
| 사용자 SQL을 쓰는 통합 시험 | ops-svc 접속기록 보존 시험이 `002_users.sql`의 비밀번호 자리 넷만 바꿔 적용한다(새 자리는 글자 그대로 비밀번호가 된다) | `services/ops-svc/test-int/access-log-retention.int.test.ts:67-72` |
| payment 계정 칸 | `payment` 표에 계정 ID 없음, 주문 ID·금액·상태·승인 시각·카드 BIN·가상계좌 번호 있음 | `services/payment-svc/migrations/0000_payment.sql:1-24` |
| 후기 표 | `review`(계정 ID·회차·본문·상태·작성 시각) | `services/core-svc/migrations/0013_review.sql:3-21` |
| 보존 표 | identity만 `retention` 스키마. purchase는 없음 | 감독에게 2 |
| 운영 확인 표 | §16에 자료 추출 줄이 없다 | control-tower.md 591행~ |
| 판정 번호 | §14 끝은 C-T76 | control-tower.md §14 |

### 3. 바뀔 파일

| 파일 | 바꿈 | 역할 |
| --- | --- | --- |
| `packages/contracts/test/authority-data-proto.test.ts`(새) | §5 ①②③ | 시험 |
| `deploy/platform/mesh/test/mesh-policies.test.mjs` | `GRPC` 표에 넷(§4.2), 새 시험 ④. 옛 시험은 고치지 않는다 | 시험 |
| `tools/ci/access-log-config.test.mjs` | 새 시험 ⑤ 하나(옛 시험은 고치지 않는다) | 시험 |
| `tools/ci/f038-canon-docs.test.mjs`(새) | §5 ⑥⑦ | 시험 |
| `docs/api/proto/peaket/identity/v1/authority_data.proto`(새) | §4.1 | 구현 |
| `docs/api/proto/peaket/purchase/v1/authority_data.proto`(새) | §4.1 | 구현 |
| `docs/api/proto/peaket/payment/v1/authority_data.proto`(새) | §4.1 | 구현 |
| `docs/api/proto/peaket/core/v1/authority_data.proto`(새) | §4.1 | 구현 |
| `packages/contracts/src/gen/proto/*`(생성물) | 새 파일 넷과 `index.ts`. `pnpm --filter @peaket/contracts gen`으로만 | 구현 |
| `docs/api/proto/README.md` | §1 파일 목록 넷, §2 '부르는 쪽 확인'에 넷, §3 호출 목록 줄, §3 끝 변경 기록 한 줄(서비스·메서드 수) | 구현 |
| `deploy/platform/mesh/port-allow.yaml` | 받는 워크로드 넷의 `grpc.services`에 한 줄씩(주석에 근거) | 구현 |
| `deploy/platform/mesh/policies.yaml`·`meshless-networkpolicies.yaml`(생성물) | `node tools/ci/mesh-policies.mjs --write`로만 | 구현 |
| `data/clickhouse/access-log/002_users.sql` | 사용자 `al_authority_reader`·비밀번호 자리 `${PEAKET_AL_AUTHORITY_READER_PASSWORD}`·칸 SELECT 한 줄, 머리 주석 | 구현 |
| `data/clickhouse/access-log/README.md` | 파일 표의 '사용자 넷' 글, '권한' 목록 한 줄 | 구현 |
| `tools/ci/access-log-config.mjs` | `al_authority_reader` 검사(§4.3) | 구현 |
| `docs/adr/<번호>-authority-data-extraction-sources.md`(새, 번호는 C-1, 추천 0430) | §1 1 | 구현 |
| `docs/features/control-tower.md` | §9 두 행에 구절, §13 한 줄, §14 C-T77·C-T78(C-4), §15 [가정] 한 줄, §16 한 줄(§4.4) | 구현 |
| `docs/security/asvs/control-tower.md` | 8.2.2·13.1.1·13.2.2·14.2.4·16.2.5 행의 '구현 위치' 칸에 구절(§4.4) | 구현 |
| `docs/data.md` | 3871행 사용자 목록, §6 보존 스키마 예외 한 항목(C-2) | 구현 |
| `docs/observability.md` | §9 '접속기록 저장소 사용자' 표 한 줄 | 구현 |
| `docs/security/secrets-and-keys.md` | 80행 접속기록 사용자 목록에 한 구절 | 구현 |
| `docs/architecture.md` | §3.2 290행 덧붙임 문단에 한 문장, §5 포트 표 첫 줄의 예시는 그대로(받는 서비스 목록이 같다) | 구현 |
| `docs/api/guidelines.md` | §8.1 표 한 줄(ops-svc → 자료 주인 넷 실패 모양) | 구현 |
| `docs/review/ledger/*.md`(생성물, C-4 때만) | `node tools/ci/ledger.mjs`로만 | 구현 |
| 이 계획 파일 | '실패 확인'(시험), '리뷰'(시험 리뷰), '시험 결과'(구현), 담당 표 자기 줄 | 각 역할 |
| **고치지 않음** | `services/**`, `apps/**`, `docs/api/openapi.yaml`·`asyncapi.yaml`, `packages/api-client/**`(생성 결과가 같아야 한다), `deploy/workloads/**`, 마이그레이션, 자료 주인 쪽 보안 추적 표(C-6) | — |

- 시험·구현 경계: 구현 커밋은 위 시험 파일 넷을 바꾸지 않는다(roles-check). 구현이 시험을 틀렸다고 보면 '시험 이의'로 올린다.

### 4. 공개 인터페이스(시험이 기댈 이름)

#### 4.1 proto 넷

- 공통 규칙(README §2, buf STANDARD를 따른다): 패키지 `peaket.<받는 서비스>.v1`, 폴더가 패키지와 같다. 서비스 이름은 넷 모두 **`AuthorityDataService`**(패키지가 달라 전체 이름은 다르다. 메시 도구는 전체 이름으로 센다, `mesh-policies.mjs:156`). 요청·응답은 `<메서드>Request`·`<메서드>Response`. enum 0번은 `<ENUM 이름>_UNSPECIFIED`, 값은 enum 이름을 대문자 뱀꼴로 붙인다. 시각은 `google.protobuf.Timestamp`, 금액은 `peaket.common.v1.Money`. 주석은 한국어이고 서비스 바로 위 줄에 `// 부르는 쪽: ops-svc만(…)`을 둔다(다른 파일과 같은 꼴, `fraud_cancellation.proto:11`). 파일 머리 주석에 정본(control-tower §9 P3·P7, POL-025, 새 ADR)을 적는다.
- 같은 이름의 메시지를 파일마다 따로 둔다(패키지가 달라 겹치지 않는다. 공용 `common.proto`는 다른 갈래가 쓰므로 고치지 않는다).
- 내보내는 생성물 이름: `identityV1Authoritydata`·`purchaseV1Authoritydata`·`paymentV1Authoritydata`·`coreV1Authoritydata`(파일 `peaket-<서비스>-v1-authority_data.ts`).

**메서드**

| 파일 | 메서드(이 차례) |
| --- | --- |
| identity | `ResolveAuthoritySubjects`, `CountAuthorityRows`, `ExtractAuthorityRows` |
| purchase | `ResolveAuthoritySubjects`, `CountAuthorityRows`, `ExtractAuthorityRows` |
| payment | `CountAuthorityRows`, `ExtractAuthorityRows` |
| core | `CountAuthorityRows`, `ExtractAuthorityRows` |

**enum(번호는 ops-svc 코드의 차례와 같다, `domain/data-request.ts:9-10`)**

| enum | 값(번호) | 두는 파일 |
| --- | --- | --- |
| `AuthorityDataItem` | `AUTHORITY_DATA_ITEM_UNSPECIFIED`(0)에 그 파일이 맡는 값만: `_BOOKINGS`(1)·`_BUYER_INFO`(2) purchase, `_BUYER_INFO`(2) payment, `_POSTS`(4) core, `_SUBSCRIBER_INFO`(5) identity. 3(ACCESS_LOGS)은 어느 파일에도 없다(ops-svc가 접속기록 DB에서 직접 읽는다) | 넷 |
| `AuthoritySubjectKind` | `_UNSPECIFIED`(0)·`_ACCOUNT_ID`(1)·`_ORDER_NUMBER`(2)·`_PHONE`(3)·`_EMAIL`(4) | identity·purchase |

**메시지(필드 이름 번호 형)**

| 메시지 | 필드 | 두는 파일 |
| --- | --- | --- |
| `ResolveAuthoritySubjectsRequest` | `data_request_id` 1 string, `subjects` 2 repeated `AuthoritySubject` | identity·purchase |
| `AuthoritySubject` | `kind` 1 `AuthoritySubjectKind`, `value` 2 string | identity·purchase |
| `ResolveAuthoritySubjectsResponse` | `subjects` 1 repeated `ResolvedAuthoritySubject` | identity·purchase |
| `ResolvedAuthoritySubject` | `subject_index` 1 int32(요청 `subjects`의 자리), `account_ids` 2 repeated string(못 찾으면 빔) | identity·purchase |
| `CountAuthorityRowsRequest` | `data_request_id` 1 string, **`account_ids` 2 repeated string(payment만 `order_ids` 2 repeated string)**, `item` 3 `AuthorityDataItem`, `period_from` 4 Timestamp, `period_to` 5 Timestamp | 넷 |
| `CountAuthorityRowsResponse` | `row_count` 1 int64 | 넷 |
| `ExtractAuthorityRowsRequest` | `CountAuthorityRowsRequest`의 1~5와 같고 `cursor` 6 string | 넷 |
| `ExtractAuthorityRowsResponse` | `rows` 1 repeated `AuthorityRow`, `next_cursor` 2 string(끝이면 빔) | 넷 |
| `AuthorityRow` | `oneof row`. 칸 번호는 항목 번호와 같다: identity `subscriber_info` 5 `SubscriberInfoRow` / purchase `booking` 1 `BookingRow`·`buyer` 2 `BuyerRow` / payment `payment_meta` 2 `PaymentMetaRow` / core `post` 4 `PostRow` | 넷 |
| `SubscriberInfoRow` | `account_id` 1, `phone` 2, `email` 3, `joined_at` 4 Timestamp, `saved_booker_name` 5(저장된 예매자 성명, 없으면 빈 글자 — D-10) | identity |
| `BookingRow` | `account_id` 1, `order_id` 2, `booking_no` 3, `event_id` 4, `status` 5 string, `amount` 6 Money, `ordered_at` 7 Timestamp | purchase |
| `BuyerRow` | `account_id` 1, `order_id` 2, `booking_no` 3, `buyer_name` 4, `buyer_phone` 5, `retained` 6 bool(보존 표에서 읽었는지, C-2) | purchase |
| `PaymentMetaRow` | `order_id` 1, `method` 2 string(결제 수단 종류 코드 [가정, `-src`가 payment 저장값에서 정한다]), `amount` 3 Money, `status` 4 string, `approved_at` 5 Timestamp | payment |
| `PostRow` | `account_id` 1, `review_id` 2, `event_id` 3, `body` 4, `status` 5 string, `created_at` 6 Timestamp | core |

- 특별히 적지 않은 필드는 string이다. 필드 번호는 이 표가 고정이다(계약 검사 `buf breaking` 전에 정한 값을 바꾸지 않는다).
- **금지 칸**(어느 메시지에도 없다, C-T74 ⑤·ADR-0173 결정 6·POL-025 '카드 번호 미저장'): 카드 번호·BIN·가상계좌 번호·결제사 결제 키·토큰, 연계정보·주민등록번호, 위험 점수·봇 라벨·TLS 지문(JA4), 연결 그래프, 조사관 의견, 비밀번호. 시험 ③이 이름 꼴로 본다(§5).
- **주석에 적을 규칙**(정본 §9와 같은 글, 값은 C-5): 부르는 쪽은 ops-svc만이고 밖이면 `PERMISSION_DENIED`(메시 신원과 내부 토큰·호출자 머리 값). 기간은 `[period_from, period_to)`이고 항목마다 거르는 시각(BOOKINGS·BUYER_INFO 주문 시각, 결제 메타 승인 시각, 게시물 작성 시각)에 건다. 둘 다 비면 기간으로 거르지 않고, SUBSCRIBER_INFO는 기간을 보지 않는다. `period_from > period_to`, 그 서비스가 맡지 않는 항목·대상자 종류, 빈 ID 목록, 상한(대상자 100은 정본, 계정 ID 500·주문 ID 1,000은 [가정]) 초과, 틀린 커서는 `INVALID_ARGUMENT`. 한 쪽은 최대 1,000행 [가정], 셈과 뽑기는 같은 입력에 같은 행 수다. 읽기라 멱등 키가 없고 `data_request_id`는 감사 상관용이며, 받는 쪽 로그에는 요청 ID와 건수만 남기고 대상자 값·행 내용을 남기지 않는다. 데드라인 5초 [가정]. identity의 `ResolveAuthoritySubjects`는 ACCOUNT_ID·PHONE·EMAIL만 받고, 전화·이메일은 계정의 저장값과 같을 때만 잇고, 병합된 계정은 대표·흡수를 함께 준다(D-10 ①③). purchase의 것은 ORDER_NUMBER만 받는다.

#### 4.2 메시 원천과 시험 정본 표

- `port-allow.yaml`의 받는 워크로드 `grpc.services`에 서비스 단위로 한 줄씩(메서드로 나누지 않는다): `identity-svc`에 `peaket.identity.v1.AuthorityDataService: [ops-svc]`, `purchase-svc`에 `peaket.purchase.v1.AuthorityDataService: [ops-svc]`, `payment-svc`에 `peaket.payment.v1.AuthorityDataService: [ops-svc]`, `core-svc`에 `peaket.core.v1.AuthorityDataService: [ops-svc]`. 각 줄 위 주석에 근거(새 ADR, README §3).
- 시험 파일의 `GRPC` 표에도 같은 넷을 더한다(시험 담당). 값은 원천과 글자까지 같다.

#### 4.3 접속기록 자격

- `002_users.sql`에 더할 글(구현 담당이 이 글자대로, C-3을 바꾸면 그대로 고친다):

```sql
CREATE USER IF NOT EXISTS al_authority_reader IDENTIFIED WITH sha256_password BY '${PEAKET_AL_AUTHORITY_READER_PASSWORD}';
GRANT SELECT(ts, client_ip, user_agent, account_id) ON access_log.access_log TO al_authority_reader;
```

- 그 사용자에게 가는 `GRANT … TO al_authority_reader;` 줄은 정확히 위 하나다. `access_log_otel`·`ALTER`·`INSERT`·다른 DB 권한은 없다.
- 검사 도구 `access-log-config.mjs`는 ① 위 `CREATE USER` 줄, ② 위 GRANT 줄 글자 그대로(칸 넷), ③ `TO al_authority_reader;`로 끝나는 GRANT 줄이 하나뿐인지 본다. 막을 때 글에 `al_authority_reader`가 든다(시험 ⑤가 그 글로 찾는다).

#### 4.4 정본에 적을 것(자리와 뜻, 글은 구현 담당이 쉬운 말로)

| 자리 | 적을 뜻 |
| --- | --- |
| control-tower §9 '자료 추출·제출 승인' ④ 뒤 | 뽑기는 자료 주인 넷의 `AuthorityDataService`(identity: 대상자 잇기·통신이용자정보, purchase: 예매번호 잇기·예매 내역·예매자 칸, payment: 결제 메타(주문 ID로), core: 후기)와 접속기록 DB(`al_authority_reader`)로 한다. 대상자 잇기·기간·성명 규칙 셋(D-10 ①②③, '추천 적용 2026-12-05'), ACCOUNT_ID 대상자는 그 값 자체를 늘 쓰고 병합 관계를 더한다. 받은 행이 대상자·기간·항목 밖이면 버리지 않고 뽑기 실패로 본다. 제출 파일은 CSV 고정(D-6, '형식 칸이 생기면 PDF·XLSX'), 머리에 요청 ID·항목·기간·이용 제한·안전조치 요청 문구(개인정보 보호법 §18⑤), 수식 첫 글자 정화(ADR-0162 결정 7). 행 상한 10만 [가정]. |
| 같은 행의 P7 설명 또는 P7 표 줄 | 뽑기 실패 → APPROVED, 정비 작업이 5분 [가정]마다 제출 파일이 없는 APPROVED 건을 같은 승인으로 다시 뽑는다(D-7). 두 파드가 겹쳐도 한 번만 EXTRACTED(판 번호 비교). |
| '자료 추출 및 법정 대장 관리' 행 | 탈퇴 회원 예매자 칸은 보존 표가 생기면 함께 읽는다(C-2), 영장 없이 내지 않는 것은 계약에 칸이 없다. |
| §13 | 내부 gRPC `peaket.<identity·purchase·payment·core>.v1.AuthorityDataService`(docs/api/proto/peaket/*/v1/authority_data.proto), ClickHouse `access_log`의 `al_authority_reader` |
| §14 | C-T77·C-T78(C-4, 감독에게 4의 판정 글). 근거 칸 FR-034·POL-025·ASVS 8.2.2·13.2.2 |
| §15 | 이 묶음의 [가정](C-5 값, payment `method` 코드) 한 줄 |
| §16 새 줄 | 확인할 동작 '승인된 자료 요청이 제출 파일로 뽑힌다(F-03-8)' / 사건·필드 감사 사건 `DATA_REQUEST_APPROVED`·`DATA_REQUEST_EXTRACTED`, `ops_data_request_extract_total{result}`(제안: result는 ok·source-error·out-of-scope·over-limit)·`ops_data_request_approved_waiting`·`ops_data_request_approved_oldest_seconds`(제안) / SLI 승인 뒤 EXTRACTED까지 걸린 시간(다시 뽑기 포함 15분 [가정] 안) / 패널 법정 조치 패널 / 경보 APPROVED 1시간 [가정] 초과 SEV3, 제출 기한 6시간 [가정] 안 미추출 SEV2 / 배포 뒤 확인 로컬 무대에서 C-T59 ⑤·C-T17을 돌리고 자료 주인 하나를 멈췄다 살려 다시 뽑기(C-T78)를 본다 |
| asvs control-tower 8.2.2 | 자료 주인 서버가 계정 ID·기간·항목으로 거르고 ops-svc가 한 번 더 확인한다(범위 밖이면 실패), C-T77 |
| asvs 13.1.1 | 통신 목록에 자료 주인 넷의 `AuthorityDataService`와 접속기록 DB 추가 |
| asvs 13.2.2 | `AuthorityDataService` 넷은 ops-svc 신원만(메시 원천)·내부 토큰·호출자 확인, `al_authority_reader`는 `access_log` 네 칸 SELECT만 |
| asvs 14.2.4 | 제출 파일 CSV 머리 문구·수식 정화, 보존 표 읽기 예외는 추출 서버만 |
| asvs 16.2.5 | 자료 주인 서버와 ops 추출 로그에는 요청 ID·항목·건수만, 대상자 값·행 내용 없음 |
| data.md 3871행 | 사용자 목록에 '수사기관 자료 추출 읽기 `al_authority_reader`(ops-svc 추출 어댑터만, 네 칸 SELECT, 새 ADR)' |
| data.md §6 보존 스키마 목록 | 서비스 역할 예외: purchase-svc의 자료 추출 서버만 보존 읽기 역할로 읽고, 사유는 자료 요청 ID다. 그 읽기도 접속기록 점검 대상. 표가 아직 없음(C-2) |
| observability §9 표 | `al_authority_reader` 줄(권한·쓰는 곳) |
| secrets-and-keys 80행 | 접속기록 사용자 목록에 `al_authority_reader`(ops-svc 추출, 비밀 `PEAKET_AL_AUTHORITY_READER_PASSWORD`) |
| architecture §3.2 290행 문단 | 'F-03-8(2026-12-05)이 ops-svc → identity·purchase·payment·core `AuthorityDataService`를 더했다(ops-svc만 부른다)' |
| guidelines §8.1 표 | ops-svc → 자료 주인 넷 `AuthorityDataService`: 무응답·지연(5초 [가정])·`UNAVAILABLE`이면 셈은 행 수 없이 접수(지금 동작, `data-requests.ts:232-237`), 뽑기는 APPROVED에 남고 정비 작업이 다시 뽑는다. `PERMISSION_DENIED`·`INVALID_ARGUMENT`는 다시 하지 않고 SEV2 [가정] |
| proto README §2 '부르는 쪽 확인' | '`AuthorityDataService`(identity·purchase·payment·core 넷)는 ops-svc 신원만' 한 구절 |
| proto README §3 | 줄 둘: `ops-svc → identity-svc·purchase-svc` `ResolveAuthoritySubjects`, `ops-svc → identity-svc·purchase-svc·payment-svc·core-svc` `CountAuthorityRows`·`ExtractAuthorityRows`(멱등 키 '읽기라 없음', 정본 흐름 control-tower §9 P3·P7, 통신 표 '있음(2026-12-05)') |

### 5. 판정 항목별 시험

- 시험 이름은 `F-03-8-canon <번호> …`다. 이름에 C-T·FR·POL·ASVS 태그를 넣지 않는다(장부가 이 정적 시험을 그 판정의 증거로 잘못 센다. F-03-8-rows와 같은 규칙).
- 고정 대기·모킹이 없는 정적 시험이다(`.claude/skills/peaket-test-antipatterns/SKILL.md`). 음성 단언(금지 칸 없음·다른 부르는 쪽 없음)은 같은 시험 안의 양성 단언(칸·부르는 쪽이 있음)과 짝을 짓는다.
- '처음 기대'는 기준 트리 결과의 예상이다. 실제는 '실패 확인'에 적는다.

| 시험 이름 머리 | 단언 | 파일 | 처음 기대 |
| --- | --- | --- | --- |
| `F-03-8-canon ① proto 넷이 설명자가 되고 이름이 규칙대로다` | `protoDescriptors()`(원천을 읽는다)에 `peaket/<identity·purchase·payment·core>/v1/authority_data.proto` 넷이 있고 `name`이 §4.1의 넷이다. 생성물 `src/gen/proto/index.ts`가 그 넷을 내보낸다(파일 글로 확인, import하지 않는다 — import는 기준 트리에서 파일 전체를 깨뜨린다) | `packages/contracts/test/authority-data-proto.test.ts` | 실패 |
| `F-03-8-canon ② 서비스·메서드·요청 응답 형과 enum 번호가 계약 표와 같다` | 넷마다 `peaket.<x>.v1.AuthorityDataService`의 메서드 목록(차례 포함)과 `requestType`·`responseType`, 메시지의 필드 이름·번호·형·`repeated`(§4.1 표 전부), enum 값·번호, `AuthorityRow` oneof의 칸 번호 = 항목 번호, payment 요청은 `order_ids`이고 `account_ids`가 없다. STANDARD 꼴(서비스 이름 끝 `Service`, enum 0번 `_UNSPECIFIED`, 값 앞머리)도 본다 | 같은 파일 | 실패 |
| `F-03-8-canon ③ 넷의 어느 메시지에도 영장 없이 내지 않는 칸·결제 비밀 칸이 없다` | 넷의 모든 메시지 필드 이름이 금지 꼴(`card`·`bin`·`virtual_account`·`pg_payment`·`token`·`secret`·`password`·`ci`(단어)·`resident`·`risk`·`score`·`bot`·`label`·`ja4`·`tls`·`graph`·`investigator`·`opinion`)에 걸리지 않는다. 양성 짝: 같은 시험이 먼저 넷에서 읽은 필드 수가 0보다 크고 §4.1 표의 칸(예 `buyer_phone`·`saved_booker_name`·`approved_at`)이 실제로 읽혔는지 본다(빈 읽기로 통과하지 않게). 금지 꼴은 이름을 `_`로 나눈 마디와 견준다(`account_ids`의 `ids`가 `ci`에 걸리지 않게) | 같은 파일 | 실패(파일 없음) |
| `F-03-8-canon ④ 생성 메시 정책이 AuthorityDataService 넷을 ops-svc에게만 연다` | 시험 정본 `GRPC` 표에 넷이 있고(§4.2), 생성 정책(`policies.yaml`)에서 각 받는 워크로드 웨이포인트가 그 서비스의 모든 메서드 경로에 허용하는 주체가 정확히 ops-svc 하나이고, 게이트웨이·web·partner·다른 받는 워크로드에는 그 경로가 없다(`T3M-01 ①`과 같은 도우미 `waypointAllowed`·`principalOf`를 쓴다). 원천 `port-allow.yaml`에서도 그 넷이 `[ops-svc]`다 | `deploy/platform/mesh/test/mesh-policies.test.mjs` | 실패. `GRPC` 표 덧붙임 때문에 MS-08·MS-09·T3M-01 등 표를 쓰는 옛 시험도 실패(감독에게 8) |
| `F-03-8-canon ⑤ al_authority_reader는 access_log 네 칸 SELECT 하나만 받는다` | 저장소 `002_users.sql`에 §4.3의 두 줄이 있고 그 사용자의 GRANT 줄이 하나다. 사본에서 ⓐ `GRANT INSERT ON access_log.access_log_otel TO al_authority_reader;`를 더하면 ⓑ GRANT 줄의 칸 목록에 `path`를 더하면 ⓒ 그 GRANT 줄을 지우면 각각 끝 코드 1과 `al_authority_reader`가 든 막음 줄 하나(같은 파일의 `expectBlocked`·`set`을 쓴다) | `tools/ci/access-log-config.test.mjs` | 실패(줄이 없어 `set`이 찾지 못하거나 막지 않음) |
| `F-03-8-canon ⑥ proto README가 파일 넷과 부르는 쪽 ops-svc만을 적는다` | §1 파일 목록에 넷의 경로, §2 '부르는 쪽 확인' 행에 `AuthorityDataService`와 `ops-svc`, §3 호출 목록에서 `ResolveAuthoritySubjects`가 든 줄의 첫 칸이 `ops-svc → `로 시작하고 받는 쪽에 identity-svc·purchase-svc, `CountAuthorityRows`·`ExtractAuthorityRows`가 든 줄의 첫 칸이 `ops-svc → `로 시작하고 받는 쪽 넷이 모두 든다. 넷의 proto 파일 글에서 `service AuthorityDataService` 바로 위 주석 줄에 `부르는 쪽: ops-svc` | `tools/ci/f038-canon-docs.test.mjs` | 실패 |
| `F-03-8-canon ⑦ 운영 확인 표·보안 추적 표·사용자 표·ADR이 구현 전에 있다` | control-tower §16 표에 `DATA_REQUEST_EXTRACTED`가 든 줄이 있고 그 줄의 칸 수가 머리와 같으며 경보 칸이 비지 않는다. asvs control-tower `v5.0.0-13.2.2` 줄에 `AuthorityDataService`와 `al_authority_reader`. observability.md와 data.md에 `al_authority_reader`. `docs/adr/`에 제목 줄에 `al_authority_reader`나 '자료 추출'이 들고 본문에 `AuthorityDataService`가 든 파일이 하나(번호는 보지 않는다, C-1) | 같은 파일 | 실패 |

- 틀린 구현 표본(시험 리뷰가 시험이 잡는지 읽어 본다. B등급 필수 표본 '부르는 쪽 확인 빠짐'·'범위 밖 행 누출'을 이 묶음의 몫으로 옮긴 것):

| # | 결함 | 잡아야 할 시험 |
| --- | --- | --- |
| M1 | 메시 원천에 `[ops-svc, core-svc]`처럼 다른 부르는 쪽을 섞는다 | ④ |
| M2 | 원천에 서비스를 빼먹고 생성 정책만 손으로 고친다 | ④(원천 단언), `mesh-policies.mjs --check`(게이트) |
| M3 | payment 요청을 `account_ids`로 둔다 | ② |
| M4 | `PaymentMetaRow`에 `card_bin`이나 `virtual_account_no`를 싣는다 | ③ |
| M5 | 접속기록 자격에 표 전체 SELECT를 준다(칸 목록 없음) | ⑤(GRANT 글자) |
| M6 | 접속기록 자격에 `access_log_otel` 읽기를 더한다 | ⑤ ⓐ와 저장소 GRANT 줄 하나 |
| M7 | README §3 줄의 부르는 쪽을 'ops-svc·core-svc'로 적는다 | ⑥ |
| M8 | enum 번호를 파일마다 다르게 매긴다(예 core `POSTS`=1) | ② |
| M9 | 생성물을 손으로 쓰고 원천 proto는 다르다 | `gen:check`(게이트), ①(원천 읽기) |
| M10 | 운영 확인 표 줄 없이 구현만 한다 | ⑦ |

- 장부: 이 시험들은 판정 ID가 없어 장부 항목을 채우지 않는다. C-4를 고르면 새 항목 C-T77·C-T78이 빈칸으로 생긴다(뜻한 것).

### 6. 게이트(구현 담당이 돌린다, 저장소 뿌리 기준)

1. 계약: `pnpm --filter @peaket/contracts gen` → `pnpm --filter @peaket/contracts gen:check`(0) → `pnpm --filter @peaket/contracts test`(실패 0, ①②③ 포함) → `pnpm --filter @peaket/contracts typecheck` → `pnpm --filter @peaket/contracts build`. 막히면 패키지별 `tsc`(공통 규칙).
2. 화면 클라이언트: `pnpm --filter @peaket/api-client gen` 뒤 `git status --short packages/api-client`가 비어야 한다, `pnpm --filter @peaket/api-client gen:check`·`test`.
3. 계약을 읽는 서비스: 내보내기만 더해지므로 `pnpm exec turbo run typecheck --filter=@peaket/ops-svc`만 돌린다(막히면 `tsc --noEmit`). 실패하면 까닭을 적는다.
4. 메시: `node tools/ci/mesh-policies.mjs --write` → `--check`(0) → `node --test "deploy/platform/mesh/test/*.test.mjs"`(실패 0, ④ 포함) → `node --test tools/ci/mesh-policies.test.mjs`.
5. 접속기록: `node tools/ci/access-log-config.mjs`(0) → `node --test tools/ci/access-log-config.test.mjs`(실패 0, ⑤ 포함).
6. 문서 시험: `node --test tools/ci/f038-canon-docs.test.mjs`(⑥⑦). 그 뒤 `node --test "tools/ci/*.test.mjs"` — 실패가 있으면 이 묶음 파일을 읽는 시험인지 적는다(F-03-8-rows 때 이미 있던 실패: `claude-hooks.test.mjs` 여섯, `gateway-routes.test.mjs` D-T42 ①②).
7. 장부(C-4 때): `node tools/ci/ledger.mjs`(다시 쓰기) → `node tools/ci/ledger.mjs --check`(0). 보안 추적 표 '구현 위치' 칸에 경로·서비스 이름을 더하면 그 행의 코드 영역이 바뀌어 옛 항목 상태가 바뀔 수 있다 — 다시 만들기 전후 `docs/review/ledger/README.md`의 상태 개수를 견주어, C-T77·C-T78 말고 바뀐 것이 있으면 문장을 고쳐(경로 대신 말로) 되돌리고 적는다.
8. 문서·기록: `python -I -X utf8 tools/doc-check/check_all.py`(오류 0, 경고가 기준보다 늘지 않음, 새 ADR 포함), `node tools/ci/records.mjs --check`.
9. 린트: `pnpm exec eslint tools/ci/access-log-config.mjs`, `node --check tools/ci/access-log-config.mjs`.
10. 계약 깨짐: 새 파일뿐이라 `buf breaking` 대상이 없다. `node tools/ci/contract-breaking.mjs`가 있으면 그 도움말대로 돌려 결과를 적는다(없거나 인자가 PR 전용이면 '해당 없음').
11. 하지 않음: Docker 통합 시험(`services/ops-svc/test-int/access-log-retention.int.test.ts`는 새 비밀번호 자리를 바꾸지 않아도 SQL이 적용된다고 보지만 `-ops`가 Docker로 함께 본다, §8 3).

### 7. 다른 갈래와 겹칠 파일(최근 3일 커밋 수, `git log --since='3 days ago'`)

| 파일 | 최근 | 줄이는 법 |
| --- | --- | --- |
| `docs/data.md` | 31 | 두 곳(3871행 한 구절, §6 목록 한 항목)만. 합치기 직전 HEAD에서 다시 붙인다 |
| `docs/review/ledger/*.md`(생성물) | README 9 | 손으로 합치지 않는다. 합친 뒤 develop 위에서 `ledger.mjs`로 다시 만든다(감독) |
| `docs/observability.md` | 7 | 표 한 줄 |
| `deploy/platform/mesh/port-allow.yaml`·생성물 둘 | 4 | 원천 네 줄만 손으로, 생성물은 합친 트리에서 `--write`로 다시 만든다 |
| `deploy/platform/mesh/test/mesh-policies.test.mjs` | 여러 갈래가 표를 더함 | `GRPC` 표 네 줄과 파일 끝 새 시험 하나. 합칠 때 표 줄 차례(알파벳)를 지킨다 |
| `docs/architecture.md`·`docs/security/secrets-and-keys.md` | 4·4 | 한 문장씩 |
| `docs/api/proto/README.md` | 3 | §1·§2 한 구절, §3 끝 줄 둘과 기록 한 줄 |
| `docs/features/control-tower.md`·asvs control-tower | 2·2(같은 갈래) | 같은 갈래 다른 묶음과 차례로 |
| `packages/contracts/src/gen/proto/index.ts` | 0 | 다른 갈래가 proto를 더하면 생성기로 다시 만든다 |
| `tools/ci/access-log-config.*`·`002_users.sql` | 0 | — |

### 8. 위험과 남은 몫

1. **`retention.order_buyer` 없음(C-2)**: (가)를 고르면 탈퇴 때 예매자 칸을 옮기는 일이 생길 때까지 보존 표 읽기는 빈 길이다. 그 일은 맡을 행이 없다(감독 정리 목록 후보).
2. **장부 코드 영역 흔들림**: 게이트 7.
3. **접속기록 사용자 SQL을 읽는 통합 시험**: ops-svc 시험이 새 비밀번호 자리를 바꾸지 않아 `${PEAKET_AL_AUTHORITY_READER_PASSWORD}` 글자가 그대로 비밀번호가 된다. 칸 단위 GRANT는 ClickHouse 24.12에서 받는 문법이지만 이 묶음은 Docker로 확인하지 않는다. `-ops`가 그 시험과 새 어댑터 통합 시험에서 함께 본다. 또 `access_log`에 행 정책(`admin_rows_only`)이 하나 있으면 정책 없는 사용자가 행을 읽을 수 있는지는 서버 설정(`users_without_row_policies_can_read_rows`)에 달려 있다 [확인 필요] — `al_investigation`도 같은 처지라 `-ops` 통합 시험이 실제 읽기로 확인하고, 막히면 `al_authority_reader`에 허용 행 정책(`USING 1`)을 더하는 고침을 그 묶음에서 한다.
4. **계약 고정의 무게**: 필드 번호를 이 묶음에서 고정한다. `-src`가 칸을 더 바라면 새 번호로 더한다(지우거나 번호를 다시 쓰지 않는다, README §2 '버전').
5. **buf 형식 검사가 CI에 없음**: ②가 STANDARD 꼴 일부만 본다. CI에 buf를 붙이는 일은 이 묶음 밖이다.
6. **C-T74 ①~④(D-9)**: 이 행 밖, 감독 정리 목록 '맡을 행 없음'.

### 9. 차례

1. 감독: C-1~C-6을 '감독 결정 자리'에 적는다. 바뀐 결정이 §4·§5에 닿으면 시험 전에 이 계획을 고친다.
2. 시험 담당: §5 ①~⑦과 메시 `GRPC` 표 넷을 쓰고, 기준 트리에서 `pnpm --filter @peaket/contracts test test/authority-data-proto.test.ts`, `node --test "deploy/platform/mesh/test/*.test.mjs"`, `node --test tools/ci/access-log-config.test.mjs tools/ci/f038-canon-docs.test.mjs`를 돌려 '실패 확인'을 채운다(실패가 모두 '없음' 까닭인지, 문법·경로 오류가 아닌지).
3. 시험 리뷰(새 세션) → 지적이 있으면 시험 담당이 고치고 리뷰가 확인 → 시험 고정.
4. 구현 담당: §3 구현 줄 → §6 게이트 → '시험 결과' 절.
5. 감독: 기록 커밋(PROGRESS·F-03-8 행 비고 한 구절, 정리 목록에 C-2 (가)의 옮기기·C-T74 ①~④).

## 실패 확인

- 기준 트리(`53c34a8be` 위에 시험 파일 넷만 더한 작업 트리, 2026-12-05)에서 돌렸다. 새 시험은 모두 '없음' 까닭으로만 실패하고 문법·경로 오류는 없다.
  - `pnpm --filter @peaket/contracts test test/authority-data-proto.test.ts`: 3개 중 실패 3. ①은 `peaket/identity/v1/authority_data.proto`의 내보내는 이름이 없음, ②③은 `loadRoot`가 설명자 목록에서 그 파일을 찾지 못함(③의 금지 꼴 견주기 자기 확인 두 줄은 그 앞에서 통과). contracts `tsc --noEmit` 오류 0.
  - `node --test "deploy/platform/mesh/test/*.test.mjs"`: 29개 중 통과 25·실패 4. ④는 'proto에 `peaket.identity.v1.AuthorityDataService`가 없다'. 시험 정본 `GRPC` 표에 넷을 더한 탓에 `methodTable()`이 '정본 표의 `peaket.core.v1.AuthorityDataService`가 proto에 없다'로 멈춰 MS-03·MS-08·MS-09가 함께 실패한다(뜻한 것, 감독에게 8). 계획이 예상한 T3M-01은 `GRPC` 표를 거치지 않아 통과한다. MS-02·MS-10은 업무 gRPC 포트의 부르는 쪽 합이 그대로라(넷 모두 이미 ops-svc를 받는다) 통과한다.
  - `node --test tools/ci/access-log-config.test.mjs tools/ci/f038-canon-docs.test.mjs`: 14개 중 통과 11·실패 3. ⑤는 '`002_users.sql`에 `al_authority_reader` 만들기 줄이 없다', ⑥은 §1 경로 넷·§2 문장·§3 메서드 줄 셋·proto 파일 넷이 없음(12건), ⑦은 §16 줄·§14 C-T77·C-T78·§9 행의 두 이름·asvs 13.2.2의 두 이름·observability·data.md·data.md 보존 스키마 예외·ADR(11건)이 없음. 옛 시험 11개는 통과.
- 바른 구현 표본으로 덧확인(일회용 사본, 끝나고 지움): 계획 §4.1 표대로 쓴 proto 넷을 작업 트리에 잠시 두면 ②③ 통과(①은 생성물이 없어 실패, 같은 표본을 `writeProtoModules`로 사본 폴더에 생성하면 `index.ts` 줄이 ①의 기대 글과 같다). 사본 저장소에 proto 넷·`port-allow.yaml` 네 줄을 넣고 `mesh-policies.mjs --write --root`로 만든 뒤 메시 시험 29개 모두 통과. 사본에 §4.3 두 줄과 표본 검사(만들기 줄, 그 사용자 GRANT 줄이 칸 넷 그 한 줄인지 한 번에 보고 한 줄로 막음)를 넣으면 접속기록 시험 12개 모두 통과. 사본 문서에 §4.4 자리마다 한 구절과 ADR 하나를 넣으면 ⑥⑦ 통과.
- 틀린 구현 표본(정적으로 흉내 낸 것): M1(core 원천 `[ops-svc, purchase-svc]`) → ④(+MS-02·MS-09·MS-10), M2(원천 core 줄을 빼고 생성 정책은 그대로) → ④ 원천 단언·`--check` 끝 코드 1, M3(payment `account_ids`) → ②, M4(`PaymentMetaRow.card_bin`) → ②③, 여분 메시지 `virtual_account_no` → ②(맨 위 이름)·③, M5(표 전체 SELECT) → ⑤ ⓓ, M6(`access_log_otel` 권한 더함) → ⑤ ⓐ, M7(§3 부르는 쪽 'ops-svc·core-svc') → ⑥, proto 주석 '부르는 쪽: ops-svc·core-svc' → ⑥, M8(core `POSTS`=1) → ②, 메서드 차례 바꿈 → ②, M10(§16 줄 없음)·경보 칸 빔·ADR 없음 → ⑦. M9(생성물 손 편집)는 `gen:check` 게이트 몫이고 ①②는 원천을 읽는다.
- 계획과 다른 점: ⑤에 ⓓ(M5, 칸 목록 없는 표 전체 SELECT)를 더했다. ⑦에 감독 지시대로 §14 C-T77(`AuthorityDataService`·`PERMISSION_DENIED`)·C-T78(`APPROVED`·`EXTRACTED`) 줄, §9 '자료 추출·제출 승인' 행의 `AuthorityDataService`·`al_authority_reader`, data.md 보존 전용 스키마 문단(머리 줄에서 뒤따르는 표·목록까지)의 '자료 추출' 또는 `AuthorityDataService`를 더했다. ②는 패키지 맨 위 이름이 계획 표의 메시지·enum·서비스와 정확히 같기를 본다(표 밖 메시지를 더하면 실패).
- 구현 담당에게: ⑤ ⓒ(GRANT 줄을 지움)는 막음 줄이 정확히 하나여야 한다(`expectBlocked`). '정확한 GRANT 줄 없음'과 'GRANT 줄 수가 1이 아님'을 따로 찍으면 두 줄이 되어 실패하니, 그 사용자의 GRANT 줄 목록이 정확히 그 한 줄인지를 한 번에 보고 한 줄로 막는다. ⑥은 proto의 `service AuthorityDataService` 바로 위 줄(빈 줄 없이)이 `// 부르는 쪽: ops-svc…`여야 한다.

## 리뷰

### 시험 리뷰(claude-console-F-03-8-canon-test-review, 2026-12-05 03:58~)

**판정: 통과 — 시험 고정.** 기준 트리 다시 실행: contracts 새 시험 3/3 실패, 메시 29개 중 통과 25·실패 4(④·MS-03·MS-08·MS-09, T3M-01 통과), 접속기록·문서 14개 중 통과 11·실패 3(⑤⑥⑦). ①~⑦이 계획 §5와 정본 자리를 모두 덮고 M1~M8·M10을 잡는다(M9는 `gen:check` 게이트). 시험 담당이 넓힌 셋(⑤ⓓ 표 전체 SELECT 막기, ⑦ 정본 자리 글, ② 맨 위 이름 정확 일치)은 C-3·C-4·C-2와 §4.1 '메시지 표가 파일의 전부'에 근거가 있다. ⑤ⓒ 막음 줄 하나는 기존 `expectBlocked` 공통 규칙, ⑥ `service` 바로 위 주석은 §4.1과 기존 proto(`fraud_cancellation.proto:11`) 꼴. 메시 옛 시험이 함께 실패하는 것은 시험 정본 `GRPC` 표가 proto와 짝이라 뜻한 결과.

- TR-01(낮음, 구현 안내로 충분): ⑥ 주석은 `// 부르는 쪽: ops-svc만(…)` 꼴로 쓴다 — 쉼표로 이어 쓰면 다른 부르는 쪽으로 보고 실패한다.
- TR-02(참고): ⑦은 data.md 예외 문단의 글자만 본다 — 뜻은 검증·구현이 읽어 확인.
- TR-03(참고): ②와 ④가 proto 메서드 차례를 함께 잠근다(의도한 이중 잠금).

## 시험 결과

- 구현(claude-console-F-03-8-canon-impl, 2026-12-05, 시험 파일 넷은 고치지 않음): proto 넷(§4.1 표대로, `service AuthorityDataService` 바로 위 `// 부르는 쪽: ops-svc만(…)` — TR-01), 계약 생성물, proto README §1·§2·§3·변경 기록, 메시 원천 네 줄과 `--write`(바뀐 생성물은 `policies.yaml` 하나, `meshless-networkpolicies.yaml`은 ops-svc가 이미 네 포트에 들어 그대로), `002_users.sql` 두 줄과 머리 주석, 접속기록 README, 검사 도구(만들기 줄 하나와 '그 사용자의 GRANT 줄 목록이 정확히 네 칸 그 한 줄'을 한 번에 보아 막음 줄 하나), ADR-0430, 정본(control-tower §9 세 행·§13·§14 C-T77·C-T78·§15·§16, asvs control-tower 8.2.2·13.1.1·13.2.2·14.2.4·16.2.5, data.md 사용자 목록·§6 예외, observability §9, secrets-and-keys, architecture §3.2, guidelines §8.1), 장부 다시 만들기.
- 계약: `contracts gen` → `gen:check` '생성물이 계약과 같다', `contracts test` 13파일 51개 통과(①②③ 포함), `typecheck`·`build` 오류 0. `api-client gen` 뒤 `git status` 차이 없음, `gen:check` 같음, `api-client test` 10파일 119개 통과.
- 계약을 읽는 서비스: `turbo run typecheck` ops-svc·identity-svc·purchase-svc·payment-svc·core-svc(다섯 모두 캐시 없이 실행) 17작업 성공.
- 메시: `mesh-policies.mjs --check` 0, `node --test "deploy/platform/mesh/test/*.test.mjs"` 29개 통과(④·MS-03·MS-08·MS-09 포함), `tools/ci/mesh-policies.test.mjs` 15개 통과.
- 접속기록·문서: `access-log-config.mjs` 0(통과), `node --test tools/ci/access-log-config.test.mjs tools/ci/f038-canon-docs.test.mjs` 14개 통과(⑤⑥⑦ 포함). `eslint tools/ci/access-log-config.mjs`·`node --check` 통과, `pnpm lint` 0.
- `node --test "tools/ci/*.test.mjs"`: 1311개 중 통과 1299·실패 7. 실패는 `claude-hooks.test.mjs` 여섯(CH-02 ②·CH-04 ①②·CH-05 ①·CH-12 ①②)과 `gateway-routes.test.mjs` D-T42 ①②로, 계획 게이트 6이 적은 이미 있던 실패와 같고 이 묶음 파일을 읽지 않는다.
- 장부: 다시 만들기 전후 `docs/review/ledger/README.md`는 항목 4362 → 4370, 빈칸 369 → 377(control-tower B 54 → 62)만 바뀌었다. 늘어난 여덟은 C-T77 ①~④·C-T78 ①~④이고 다른 상태 수는 그대로다(보안 추적 표에는 경로·자료 주인 서비스 이름을 넣지 않고 말로 적었다). `ledger.mjs --check` '장부가 맞다(항목 4370개, 빈칸 377, ID만 959, 미검증 15)'.
- 문서·기록: `python -I -X utf8 tools/doc-check/check_all.py` 오류 0·경고 14(이 묶음 파일의 경고 0), `records.mjs --check` '기록 표가 맞다'.
- 계약 깨짐: `contract-breaking.mjs --target origin/develop`은 openapi·Avro만 마지막 출시 태그 v0.2.0과 견주고 proto는 보지 않는다(해당 없음). openapi는 이 묶음이 바꾸지 않았고 그 검사의 openapi 실패(v0.2.0 대비)는 develop에 이미 있는 것이다.
- ADR 번호: 2026-12-05 04:4x에 `git fetch origin develop`(7a7589335) 뒤 `docs/adr/` 끝은 0429, 0430 없음. 같은 develop에서 이 묶음 파일과 겹치는 것은 `docs/data.md` 하나다(합칠 때 두 곳만 다시 붙인다, §7).
- 남은 것: `services/ops-svc/test-int/access-log-retention.int.test.ts`는 새 비밀번호 자리를 바꾸지 않아 `${PEAKET_AL_AUTHORITY_READER_PASSWORD}` 글자가 그대로 비밀번호가 된다. 칸 단위 GRANT와 행 정책 아래 읽기는 Docker로 확인하지 않았다(§8 3, `-ops` 몫).

## 검증

(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-console-F-03-8-canon-plan | claude-opus-5-5 | 2026-12-05T03:26+09:00 | 2026-12-05T03:44+09:00 |
| test | claude-console-F-03-8-canon-test | claude-opus-5-5 | 2026-12-05T03:45+09:00 | 2026-12-05T03:58+09:00 |
| review | claude-console-F-03-8-canon-test-review | claude-sonnet-5-5 | 2026-12-05T03:58+09:00 | 2026-12-05T03:59+09:00 |
| impl | claude-console-F-03-8-canon-impl | claude-opus-5-5 | 2026-12-05T04:00+09:00 | 2026-12-05T04:47+09:00 |
