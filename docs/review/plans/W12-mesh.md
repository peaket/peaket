# 작업 계획: W12-mesh(메시 정책 정적 시험의 배상 송금·payment REST 부르는 쪽)

- **무엇**: `deploy/platform/mesh/test/mesh-policies.test.mjs`의 MS-09·MS-10·MS-19가 실패한다(PR #50 실행 44916859307 `tools-check`. develop에서는 앞 단계 D-T42에서 멈춰 가려져 있었다). 이 PC 재현: 시험 22·통과 19·실패 3. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: 작업 폴더 `D:/ticketpass-lane4-mesh`(가지 `feature/lane4-W12-mesh`, 출발점 `origin/develop` `5cf51bc3d`).
- **등급·차례**: 버그 고침이라 재현 시험부터 쓴다(§8.6의 5). 계획 → 시험 → 구현 → 리뷰·검증. 새 ADR 없음.
- **감독 결정**: 정책을 되돌리지 않고 정본 표를 맞춘다. 정본 표 보충(docs)은 이 계획 커밋에서 했다(아래 2).

## 감독에게

1. **REST 경로의 정본은 있다(멈추지 않음).** purchase-svc `HttpPgCircuits`가 payment-svc `GET /internal/v1/circuits`를 읽는다(`services/purchase-svc/src/modules/refund/adapters/http-pg-circuits.ts:59-64`, 조립 `src/start.ts:395-408`, 주소 `deploy/workloads/purchase-svc/values.yaml:27-29`). 정본: `docs/features/transfer-refund.md:257` '서킷 연결', `docs/features/payment.md:721`, `docs/api/guidelines.md:197`(§8.1 내부 HTTP 줄, `docs/architecture.md` §5 REST 행이 가리키는 목록).
2. **근거 표기 바로잡기**: 원천 주석(`port-allow.yaml:166`)과 `guidelines.md:197`이 ADR-0316을 근거로 다는데, ADR-0316(지연 환급 계좌 새 시도)은 서킷 읽기를 다루지 않는다. 원천 주석은 구현이 transfer-refund §5로 고친다. guidelines 줄은 BAT-425 묶음 표기라 이 묶음에서 고치지 않았다.
3. **gRPC는 메서드로 좁힌다.** 원천은 `CompensationTransferService` 통째(`/*`)를 purchase-svc에 연다. 정본(ADR-0317 결정 1, transfer-refund.md:131)은 `RequestCompensationTransfer`만 적고, `GetCompensationTransfer`는 코드·정본 어디에도 부르는 곳이 없다(받는 쪽 `compensation-transfer.grpc.ts:72`뿐). 지시 '할 일 1'대로 Request만 연다. 되돌림이 아니라 좁힘이다.
4. **REST는 경로로 좁히지 못한다.** 노드 프록시는 L4라 경로를 보지 못하고(ADR-0285 결정 5·대안 2), 원천 `rest` 칸에 경로가 없다. 경로 단위는 ADR-0285 '되돌릴 조건'의 새 ADR 몫이라 하지 않는다. 남는 위험(purchase-svc가 공유 토큰으로 `POST /internal/v1/settlements/*`에 닿음)을 ADR-0285 되돌릴 조건에 보충 한 줄로 적었다. 새 ADR 번호는 쓰지 않는다.
5. **참고(이 묶음 밖)**: ① purchase-svc 릴레이(`relay-app.ts:221-231`)도 같은 경로를 부른다. 릴레이는 서비스 계정이 `purchase-svc-outbox-relay`(차트 `outbox-relay.yaml:3·79`)이고 지금 배포 값이 켜지 않아(차트 기본 `enabled: false`) ADR-0285 결정 4대로 그 배포가 생길 때 원천에 더한다. ② `tools/local/e2e/mesh-netpol.e2e.mjs:72`는 payment-svc REST 게이트웨이를 `gw-fan`·`gw-partner`로 박았는데 생성물은 `gw-partner`뿐이다(웹훅 라우트가 gw-partner로 감). ci-kind MK-01이 깨질 수 있다(손으로 보지 않음).

## 계획

### 1. 범위와 바른 동작

- 원인: 원천(`deploy/platform/mesh/port-allow.yaml:166-172`)과 생성물(`policies.yaml`·`meshless-networkpolicies.yaml`, `node tools/ci/mesh-policies.mjs --check` exit 0)은 BAT-420-rest(6e7a2a7c1)·BAT-425(84f30f86c) 때 purchase-svc를 넣었다. 시험이 스스로 든 기대 표만 그대로다: `INTERNAL_HTTP`(`mesh-policies.test.mjs:77-95`, ADR-0285 결정 9 표 14쌍 + ADR-0288 결정 8), `GRPC`의 `CompensationTransferService: []`(`:129-130`, 근거 주석 `:96-100`은 README §4 '넣지 않은 것' 줄), 배상 송금 0 단언(`:768-770`), 쌍 수 15(`:1111`).
- 그 표들의 정본: gRPC는 `docs/api/proto/README.md` §3 '호출 목록'(시험 주석 `:98`), REST는 ADR-0285 결정 9 표(`:77`). 둘 다 이 커밋에서 보충했다.

허용이 늘어나는 것(정본 근거 1:1):

| # | 받는 쪽·포트·경로 | 새로 받는 신원 | 판 | 정본 근거 | 코드 근거 |
| --- | --- | --- | --- | --- | --- |
| A1 | payment-svc 웨이포인트 `/peaket.payment.v1.CompensationTransferService/RequestCompensationTransfer` | purchase-svc | 운영(웨이포인트 정책) | ADR-0317 결정 1, transfer-refund.md:131, README §3 `:75`(이 커밋) | purchase-svc `refund/adapters/grpc-compensation-transfer.ts:41-58` |
| A2 | payment-svc REST 8080 | purchase-svc | 운영·메시 없는 둘 다 | transfer-refund.md:257, guidelines.md:197, ADR-0285 결정 9 보충 `:48·:54`(이 커밋) | 위 감독에게 1 |

좁아지는 것: payment-svc 웨이포인트 `/…/GetCompensationTransfer`는 purchase-svc를 빼고 아무도 받지 않는다(지금 원천은 `/*`로 연다). 업무 gRPC 포트의 메시 없는 판은 부르는 쪽 합이라 그대로다(purchase-svc는 이미 `PaymentService`로 들어 있다).

### 2. 손댈 파일

| 파일 | 할 일 | 몫 |
| --- | --- | --- |
| `docs/api/proto/README.md` | §2 '부르는 쪽 확인'에 한 문장, §3에 purchase-svc → payment-svc `RequestCompensationTransfer` 행(`:75`)과 기록 줄(`:128`), §4 배상 송금 행을 '실제 지급대행 연결'로 바꿈(`:138`) | 계획(끝남) |
| `docs/adr/0285-…md` | 결정 9 표에 purchase-svc → payment-svc 행(`:48`)과 보충 줄(`:54`), 되돌릴 조건 보충(`:85`). 원래 줄은 그대로 | 계획(끝남) |
| `deploy/platform/mesh/test/mesh-policies.test.mjs` | `GRPC` 배상 송금을 `{ RequestCompensationTransfer: ['purchase-svc'], GetCompensationTransfer: [] }`로(주석 근거 ADR-0317 결정 1·README §3), `INTERNAL_HTTP`에 `['purchase-svc', 'payment-svc']`, `:768-770` 단언과 MS-09·MS-19 이름의 '아무도 없음'·쌍 수(15+1=16), 새 W12M-01 | 시험 |
| `deploy/platform/mesh/port-allow.yaml` | `:172`을 `methods: { GetCompensationTransfer: [], RequestCompensationTransfer: [purchase-svc] }`로, `:166` 주석 근거를 transfer-refund §5 '서킷 연결'로 | 구현 |
| `policies.yaml`·`meshless-networkpolicies.yaml` | 손으로 고치지 않는다. `node tools/ci/mesh-policies.mjs --write`로만 다시 만든다. 기대 차이: 웨이포인트 경로 `/*` → `/RequestCompensationTransfer`, 머리 주석 `:4`의 '부르는 쪽이 없는 업무 gRPC'에 `GetCompensationTransfer`. 메시 없는 판은 차이 없음(있으면 멈추고 까닭을 본다) | 구현 |

서비스 코드는 고치지 않는다.

### 3. 시험 목록

- 시험 담당은 먼저 `peaket-test-antipatterns` 스킬을 읽는다. 기대값은 지금처럼 정본에서 시험이 스스로 들고, 원천·생성기에서 가져오지 않는다(시험 머리 주석 `:3`). ★는 시험만 고친 트리에서 실패해야 한다.

| 시험 | 단언 | 시험만 고친 트리 |
| --- | --- | --- |
| MS-09 ★(기존) | 메서드마다 웨이포인트 주체가 정본 표와 같다. 배상 송금은 Request = purchase-svc, Get = 없음 | 실패(Get이 `/*`로 purchase-svc를 받는다) |
| MS-10(기존) | 받는 포트·신원이 정본 표와 정확히 같다(payment-svc REST: gw-partner·ops-svc·purchase-svc) | 통과 |
| MS-19(기존) | 결정 9 표 15쌍 + ADR-0288 한 쌍(16쌍)마다 REST에 닿고, 표 밖 서비스 신원은 없다 | 통과 |
| W12M-01 ① ★(새) | payment-svc 웨이포인트: `RequestCompensationTransfer`는 purchase-svc 주체 하나뿐(ops-svc·core-svc·web·게이트웨이 다섯 없음), `GetCompensationTransfer`는 0, 어느 규칙에도 `/peaket.payment.v1.CompensationTransferService/*`가 없다 | 실패 |
| W12M-01 ②(새, 지킴) | purchase-svc는 payment-svc REST 8080에 메시·메시 없는 둘 다 닿고, 제어 50061·지표 9464에는 둘 다 닿지 않는다. purchase-svc 릴레이 파드(`component: outbox-relay`)·이름 라벨만 단 파드는 메시 없는 판에서 payment-svc REST에 닿지 않는다(`:1127` PRF-050 시험 꼴) | 통과 |

### 4. 틀린 구현 표본(검증 담당용)

| # | 틀린 구현 | 잡을 것 |
| --- | --- | --- |
| M1 | 원천을 서비스 통째 `[purchase-svc]` 그대로 둔다(지금 원천, 넓게 엶) | MS-09·W12M-01 ① |
| M2 | 두 메서드 모두 purchase-svc에 연다(넓게 엶) | MS-09·W12M-01 ① |
| M3 | Request에 ops-svc도 더한다(ADR-0317 맥락에서 버린 ops 송금 경로, 넓게 엶) | MS-09·W12M-01 ① |
| M4 | payment-svc의 메시 없는 출처를 이름 라벨만으로 고르거나 purchase-svc를 제어·지표 포트에도 더한다(넓게 엶) | MS-10·MS-18·W12M-01 ② |
| M5 | payment-svc REST에서 purchase-svc를 뺀다(되돌림) | MS-19·W12M-01 ② |

### 5. 범위 밖

- 릴레이의 바깥 호출, kind e2e 게이트웨이 목록(감독에게 5), REST 경로 단위 거르기(새 ADR 몫), guidelines.md:197의 ADR 표기.

### 6. 게이트

- `node --test deploy/platform/mesh/test/*.test.mjs` 실패 0.
- `node tools/ci/mesh-policies.mjs --check` exit 0(부르는 쪽 없는 업무 gRPC에 `GetCompensationTransfer` 하나), `node --test tools/ci/mesh-policies.test.mjs` 실패 0. `node --test "tools/ci/*.test.mjs"`가 10분을 넘으면 `mesh-policies`·`gateway-routes` 두 파일만.
- `pnpm exec eslint deploy/platform/mesh/test/mesh-policies.test.mjs`(뿌리 설정이 보는 경우), `python tools/doc-check/check_all.py` 오류 0, `node tools/ci/roles-check.mjs`.
- 생성물 diff가 2의 기대 차이뿐인지 본다. 메시 없는 판이 바뀌면 ci-kind도 돌린다.
- **리뷰 담당은 꼭 본다**: 허용이 늘어난 신원·경로(1의 A1·A2)가 정본 근거와 1:1인가, 그 밖에 늘어난 주체·포트·경로가 없는가(생성물 diff 전체를 표와 견준다).

## 실패 확인

- 까닭: 원천이 `CompensationTransferService`를 통째(`/*`)로 purchase-svc에 열어, 부르는 쪽이 없는 `GetCompensationTransfer`까지 purchase-svc를 받는다.
- `node --test deploy/platform/mesh/test/*.test.mjs`(시험만 고친 트리, 201d8cd5e 위): 시험 24·통과 22·실패 2.
  - MS-09: `payment-svc /peaket.payment.v1.CompensationTransferService/GetCompensationTransfer`가 `[purchase-svc]`를 받는다(기대 `[]`).
  - W12M-01 ①: `GetCompensationTransfer를 받는 주체가 있다(부르는 쪽 없음)`, 같은 `[purchase-svc]`.
  - MS-10·MS-19·W12M-01 ②는 통과(정본 표를 고쳐 원천과 맞음).

## 구현 메모

- 바꾼 파일: `deploy/platform/mesh/port-allow.yaml` 하나(원천). payment-svc `CompensationTransferService`를 서비스 통째 `[purchase-svc]`에서 `methods`로 나눠 `RequestCompensationTransfer: [purchase-svc]`, `GetCompensationTransfer: []`로 했다(근거 주석 ADR-0317 결정 1·README §3). REST 줄 주석의 근거를 ADR-0316에서 transfer-refund §5 '서킷 연결'·ADR-0285 결정 9 표 보충으로 고쳤다(감독에게 2).
- 생성물은 `node tools/ci/mesh-policies.mjs --write`로만 다시 만들었다. `policies.yaml` 차이 두 줄뿐: 머리 주석 `:4`의 '부르는 쪽이 없는 업무 gRPC'가 `없음` → `peaket.payment.v1.CompensationTransferService/GetCompensationTransfer`, 웨이포인트 경로 `/…CompensationTransferService/*` → `/…/RequestCompensationTransfer`(같은 주체 purchase-svc). `meshless-networkpolicies.yaml`은 차이 없음. 그 밖에 늘거나 준 주체·포트·경로 없음(계획 2의 기대 차이와 같다, A2는 원천에 이미 있어 생성물 차이 없음).
- 게이트: `node --test deploy/platform/mesh/test/*.test.mjs` 시험 24·통과 24·실패 0(MS-09·W12M-01 ① 통과), `node tools/ci/mesh-policies.mjs --check` exit 0(부르는 쪽 없는 업무 gRPC는 `GetCompensationTransfer` 하나), `node --test tools/ci/mesh-policies.test.mjs` 시험 14·통과 14·실패 0, `python tools/doc-check/check_all.py` 오류 0·경고 4(기존 openapi 3·mermaid 건너뜀 1, 이 묶음과 무관).
- 시험 이의 없음. 시험 파일은 고치지 않았다.

## 시험 결과

- `node --test deploy/platform/mesh/test/*.test.mjs`(49eebb291): 시험 24·실패 0.
- `node --test tools/ci/mesh-policies.test.mjs`(49eebb291): 시험 14·실패 0.

## 리뷰

- 본 것: `git diff origin/develop...HEAD`(b165f9276·201d8cd5e·29526b6d1·49eebb291·7bfb2cf6d), 정본은 ADR-0285 결정 4·5·8·9와 되돌릴 조건, ADR-0288 결정 8(이 묶음이 바꾸지 않음), ADR-0317 결정 1·7, `docs/api/proto/README.md` §2~§4, `docs/features/transfer-refund.md:131·:257`, `docs/features/payment.md:720-721`, `docs/api/guidelines.md:197`. 다시 돌림: `node tools/ci/mesh-policies.mjs --check` exit 0(부르는 쪽 없는 업무 gRPC `GetCompensationTransfer` 하나), `node --test deploy/platform/mesh/test/*.test.mjs` 시험 24·실패 0.
- **결론: 막는 지적 0.** 생성물에서 늘어난 주체·포트·경로는 0이다. `policies.yaml` 차이는 머리 주석 한 줄과 웨이포인트 경로 `/…CompensationTransferService/*` → `/…/RequestCompensationTransfer` 한 줄(주체는 그대로 `cluster.local/ns/purchase/sa/purchase-svc` 하나, `:674-681`)이고, `meshless-networkpolicies.yaml`은 차이가 없다. 계획의 A1·A2는 origin/develop에 이미 있던 허용(BAT-425 84f30f86c)이라 아래 표는 "남은 허용이 정본과 1:1인가"로 본다.

허용 1:1 대조(생성물 diff 전체와 계획 1의 A1·A2):

| # | 받는 쪽·포트·경로 | 주체 | 이 묶음의 변화 | 정본 근거 | 코드 근거 | 판정 |
| --- | --- | --- | --- | --- | --- | --- |
| A1 | payment-svc 웨이포인트 `/peaket.payment.v1.CompensationTransferService/RequestCompensationTransfer` | purchase-svc | 좁힘(서비스 통째 → 메서드 하나) | ADR-0317 결정 1(`0317-…md:16` "ops-svc는 송금을 부르지 않는다"), transfer-refund.md:131 '배상 계좌 입력', 메서드 규칙 꼴은 ADR-0285 결정 8(`:33`) | `services/purchase-svc/src/modules/refund/adapters/grpc-compensation-transfer.ts:41`(`RequestCompensationTransfer`만 든 클라이언트) | 1:1 |
| A1′ | payment-svc 웨이포인트 `/…/GetCompensationTransfer` | 없음 | 닫힘(purchase-svc 빠짐) | 정본·코드 어디에도 부르는 쪽 없음(받는 쪽 `compensation-transfer.grpc.ts:72`와 그 단위 시험뿐), ADR-0285 결정 4 '부르는 쪽 빠진 규칙은 만들지 않는다' | — | 맞음 |
| A2 | payment-svc REST 8080(메시·메시 없는 둘 다) | purchase-svc | 없음(원천 주석 근거만 고침) | transfer-refund.md:257 '서킷 연결', payment.md:721, guidelines.md:197, ADR-0285 결정 9 표 `:48`·보충 `:54`(15쌍, 셌음) | `refund/adapters/http-pg-circuits.ts`(`GET /internal/v1/circuits`), 받는 쪽 `payment/inbound/internal-circuits.controller.ts:15-26` | 1:1(경로 단위는 아래 RV-01) |
| — | payment-svc 업무 gRPC 포트(메시 없는 판) | 부르는 쪽 합 | 없음 | ADR-0285 결정 8 끝 문장(메시 없는 판은 합) | purchase-svc는 `PaymentService`로 이미 들어 있음 | 맞음 |

- 원천: `port-allow.yaml:172-177`이 `methods: { GetCompensationTransfer: [], RequestCompensationTransfer: [purchase-svc] }`로 메서드 단위이고, 생성물은 `--check`가 원천·라우트·proto와 같다고 답한다(손 편집 없음).
- 정본 보충: ADR-0285는 덧붙임뿐이다(표 한 행 `:48`, 보충 문단 `:54`, 되돌릴 조건 한 줄 `:85`, 지운 줄 0). proto README §2 '부르는 쪽 확인'은 줄 끝에 한 문장을 더했고 §3은 행 `:75`·기록 `:128`을 더했다. §4 `:138`만 원래 줄을 고쳐 썼는데, 옛 줄("송금 … 결제사 계약 뒤 더한다")은 R-592(2026-11-15, `payment.proto:484` 서비스 있음) 뒤로 낡은 줄이었고, 남은 사실(ADR-0046, 지급대행 계약 전)은 새 줄에 남겼으며 옮김을 `:128`에 적었다. 뜻을 거꾸로 바꾼 곳은 없다.
- 남는 위험 판단(감독 3): 보안 높음으로 이 묶음에서 막을 것은 아니다. ① payment-svc `InternalSettlementController`(`internal-settlement.controller.ts:61-63`)는 공유 토큰 `InternalTokenGuard`(`packages/platform/src/auth.ts:115-121`, 토큰 값만 견줌)만 보고 부르는 쪽 신원을 보지 않으므로 purchase-svc가 토큰으로 `POST /internal/v1/settlements/*`에 닿는 것은 맞다. ② 그러나 이 허용은 origin/develop에 이미 있고 이 묶음은 넓히지 않았다(생성물 REST 차이 0). ③ 쓰려면 purchase-svc 장악이 먼저 필요하고, 같은 꼴의 core-svc 위험(BAT-420-rest RV-07)도 같은 되돌릴 조건 줄로 다뤘다. 다만 적힌 위험이 실제보다 가볍게 적혔다(RV-01).
- 시험: 기대 표(`INTERNAL_HTTP` 16쌍, `GRPC` 배상 송금 메서드 표, 포트 상수, 릴레이 파드 라벨)는 시험이 스스로 들고 원천·생성기에서 가져오지 않는다. proto 메서드 목록만 정본 proto에서 읽는다(W12M-01 ①). 커밋 경계: 시험 커밋 29526b6d1은 시험 파일과 이 계획만, 구현 커밋 49eebb291은 원천·생성물·이 계획만 건드렸다(시험 파일 0). 계획 커밋 b165f9276의 ADR·README는 계획 몫으로 적힌 대로다.

| 번호 | 등급 | 파일:줄 | 근거와 방향 |
| --- | --- | --- | --- |
| RV-01 | 중간(보안 성격, 기존 위험·이 묶음 밖) | `docs/adr/0285-mesh-port-allow-source-generated-policies.md:85`, `services/payment-svc/src/modules/settlement/application/settlements.ts:481-490·494-498`, `inbound/internal-settlement.controller.ts:137-158` | 보충 줄은 "닿는다"까지만 적었다. 실제로는 `approveBatch`가 `approvalId`를 ops-svc 승인 기록과 견주지 않고 아무 문자열이나 받아 `PENDING_APPROVAL`을 `APPROVED`로 바꾸고, `execution`이 그 상태만 보므로, 공유 토큰을 가진 부르는 쪽은 ops 승인 없이 지급 묶음을 승인·실행할 수 있다(지급처는 확정 정산서의 등록 판매자, 합계 대조 `:504-505`가 있어 돈이 엉뚱한 곳으로 가지는 않는다). 방향: 감독이 정리 목록에 올리고, 대안 2 새 ADR(경로 거르기)이나 앱 층 부르는 쪽 확인(부르는 쪽별 토큰, 또는 승인 ID를 ops-svc에 확인)을 그때 정한다. 보충 줄에 '승인 우회'를 한 구절 더하는 것도 그 묶음 몫 |
| RV-02 | 중간(기존·이 묶음 밖) | `tools/local/e2e/mesh-netpol.e2e.mjs:72·117` | kind 시험 MK-01은 `gw-fan` → payment-svc REST를 '닿음'으로 기대하는데 메시 없는 생성물(`meshless-networkpolicies.yaml:473`)은 `gw-partner`뿐이다. 이 묶음이 바꾼 것이 아니지만 ci-kind가 돌면 빨갛게 될 수 있다(손으로 돌리지 않음). 방향: 라우트 원천을 정본으로 e2e 표를 고치는 작은 묶음 |
| RV-03 | 낮음(이 묶음 밖) | `docs/api/guidelines.md:197` | 서킷 읽기 줄의 근거 ADR-0316(지연 환급 계좌)은 서킷을 다루지 않는다. 이 묶음의 ADR-0285 보충 `:54`가 이 줄을 근거로 가리키므로 표기를 transfer-refund §5 '서킷 연결'로 고치는 일을 정리 목록에 올린다 |
| RV-04 | 낮음(이 묶음 밖) | `services/purchase-svc/src/relay-app.ts:221-231` | 릴레이도 운영에서 `PEAKET_PAYMENT_HTTP_URL`을 꼭 요구하는데 원천에 릴레이 신원이 없다. ADR-0285 결정 4대로 릴레이 배포를 켜는 단계에서 원천·결정 9 표에 함께 더해야 한다(계획 '감독에게 5' ①). 정리 목록에 올린다 |

## 검증

- 임시 사본(7bfb2cf6d, detached)에서 틀린 구현을 하나씩 넣고 `node --test deploy/platform/mesh/test/*.test.mjs`와 `node tools/ci/mesh-policies.mjs --check`를 돌린 뒤 되돌렸다. 원천 표본은 `--write`로 생성물을 다시 만들었고, 생성물 표본(M4)은 생성물에 직접 넣었다. 사본은 `yaml` 패키지가 없어 `corepack pnpm install --frozen-lockfile` 뒤 돌렸다. 넣기 전 기준: 시험 24·통과 24, `--check` exit 0.

| # | 넣은 결함 | 실패한 시험 |
| --- | --- | --- |
| M1 | 원천 `CompensationTransferService: [purchase-svc]` 서비스 통째(`/*`) | MS-09, W12M-01 ①(`--check` exit 0) |
| M2 | 원천 `GetCompensationTransfer: [purchase-svc]`(두 메서드 모두 엶) | MS-09, W12M-01 ①(`--check` exit 0) |
| M3 | 원천 `RequestCompensationTransfer: [ops-svc, purchase-svc]` | MS-09, W12M-01 ①(`--check` exit 0) |
| M4 | 생성물 `meshless-networkpolicies.yaml` payment-svc 8080의 purchase-svc 출처를 이름 라벨만으로(`component: service` 지움) | MS-10, MS-18, W12M-01 ②(`--check` exit 1, 줄 488) |
| M5 | 원천 payment-svc `rest` 부르는 쪽에서 purchase-svc를 뺌 | MS-10, MS-19, W12M-01 ②(`--check` exit 0) |

- 넣은 5·잡힌 5·놓친 0. M4는 '이름 라벨만' 갈래만 넣었다('제어·지표 포트에 더함' 갈래는 표본 5개 상한으로 따로 돌리지 않음).
- 판정 기준 대조 ①: 시험 `GRPC`의 배상 송금 `{ RequestCompensationTransfer: ['purchase-svc'], GetCompensationTransfer: [] }`가 `docs/api/proto/README.md` §3 `:75`·`:39`, ADR-0317 결정 1(ops-svc는 송금을 부르지 않음)과 같다.
- 판정 기준 대조 ②: 시험 `INTERNAL_HTTP` 16쌍 중 15쌍이 ADR-0285 결정 9 표(`purchase-svc → payment-svc` `:48`, 보충 `:54` 포함)와 1:1로 같고, 남은 한 쌍 `purchase-svc → queue-svc`는 ADR-0288 결정 8이다. 경로 `GET /internal/v1/circuits`는 `docs/features/transfer-refund.md` §5 '서킷 연결', `docs/api/guidelines.md:197`과 같다.
- CI: PR #53 실행 44920667562(7bfb2cf6d)에서 `tools-check / tools` success. 같은 실행의 `node / node`·`ci-summary`는 failure이고 이 검증에서 까닭을 보지 않았다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | w12mesh-plan-8d4c | claude-opus-5-5 | 2026-11-22T00:15+09:00 | 2026-11-22T00:29+09:00 |
| test | w12mesh-test-2f9a | claude-opus-5-5 | 2026-11-22T00:31+09:00 | 2026-11-22T00:41+09:00 |
| impl | w12mesh-impl-5e7b | claude-opus-5-5 | 2026-11-22T00:35+09:00 | 2026-11-22T00:39+09:00 |
| review | w12mesh-review-3a6f | claude-opus-5-5 | 2026-11-22T00:43+09:00 | 2026-11-22T00:47+09:00 |
| verify | w12mesh-verify-7c2d | claude-opus-5-5 | 2026-11-22T00:43+09:00 | 2026-11-22T00:50+09:00 |

## 기록

- R-738. 합치기 전 `origin/develop`(650ef80e0) 위로 다시 쌓음. 다시 쌓은 트리에서 `node --test deploy/platform/mesh/test/*.test.mjs tools/ci/mesh-policies.test.mjs` 38/38, `mesh-policies --check` 통과, `roles-check` 통과(커밋 7).
- PR #53 CI 44920667562: tools-check success(develop에서 처음 끝까지 초록), node는 갈래 2에 맡긴 `@peaket/partner#test` 기준선 실패.
- 정리 목록: `docs/lanes/lane4-cleanup.md`(RV-01 정산 승인 대조 — 감독에게 따로, RV-02~04).

## 잔여 2026-12-03

- **무엇**: 기준 트리(`integrate/2026-12-03`, 082be10b4)에서 `node tools/ci/mesh-policies.mjs --check`가 대조 오류 12건으로 1이다. 원천에 없는 proto 서비스 7개, `TicketService`의 새 메서드 3개, 배포 값 포트 2건(admission-ctrl `service.port` 8080 ↔ 원천 REST 없음, image-worker `service.port` 50051 ↔ 원천 REST 없음). 정적 시험은 MS-08·09·16·20, MG-01·02·03·06·07이 실패한다. 묶음 T3(감독 지시 2026-12-03). 맡은 번호 ADR-0411은 쓰지 않는다(아래 포트 결정은 ADR-0285 결정 6 보충 한 줄로 충분하다).
- **목표**: 원천 부르는 쪽을 정본(proto 서비스·메서드 머리 주석, `docs/api/proto/README.md` §3, 기능 설계서)과 실제 클라이언트 코드(`createGrpcClient`)에 맞추고 생성물을 `--write`로만 다시 만든다. 정적 시험의 기대 표(시험이 스스로 드는 정본 값)도 같은 근거로 맞춘다. §3에 빠진 줄은 정본에 더한다.
- **비목표**: `services/*/src`·`apps` 고침, proto 파일 주석 고침(계약 생성물에 닿는다), REST 경로 단위 거르기, 표 밖 워크로드(릴레이 등) 더하기.
- **이미 들어 있는 판단 유지**: `RecipientQueryService` 메서드 단위(`BatchGetRecipients` core-notify-sender, `ResolvePhone` ticket-svc, `BatchGetNicknames` core-svc·ticket-svc, ADR-0402, 0c3885483). 원천에는 있으나 정적 시험 표·README §2·architecture §5 예시가 따라오지 않아 함께 맞춘다.

부르는 쪽(허용이 늘어나는 것, 정본·코드 1:1):

| # | 받는 쪽 | 서비스·메서드 | 부르는 쪽 | 정본 근거 | 코드 근거(`services/<부르는 쪽>/src/…`) |
| --- | --- | --- | --- | --- | --- |
| T1 | core-svc | `MergeNoticeService` | identity-svc | core.proto 머리 주석(POL-034, identity.md §2.1·§22) | `modules/session/adapters/grpc-merge-notice.ts`(main.ts 188) |
| T2 | core-svc | `NotificationTemplateService` | ops-svc | core.proto 머리 주석, README §3 F-06-11 행 | `modules/notice-templates/adapters/grpc-core-notification-template-provider.ts` |
| T3 | identity-svc | `FanAccountService` | ops-svc | identity.proto 머리 주석(SCR-066, F-06-5) | `modules/fan-lookup/adapters/grpc-identity-fans.ts` |
| T4 | identity-svc | `MemberCodeService` | core-svc + **ticket-svc** | ADR-0261 결정 6, BUILD_ORDER GAT-050 '양도 받는 사람 찾기와 같은 회원 코드 찾기', transfer-refund §4 | `modules/ticket/adapters/identity-member-codes.ts`(start.ts 188) |
| T5 | identity-svc | `ReverificationCheckService`를 메서드로 나눔: `CheckReverification` queue-svc, `VerifyBoothReverification` **ticket-svc** | — | identity.proto rpc·`VerifyBoothReverificationRequest` 주석, identity.md §6.1, offline-gate §9.1 | `modules/ticket/adapters/grpc-booth-reverification.ts`(start.ts 237), queue-svc `modules/verification/adapters/grpc-reverification.ts` |
| T6 | queue-svc | `FanQueueQueryService` | ops-svc | queue.proto 머리 주석 | `modules/fan-lookup/adapters/grpc-queue-fan.ts` |
| T7 | ticket-svc | `TicketService/ListFraudTickets` | ops-svc | ticket.proto rpc 주석(F-04-13) | `modules/investigations/adapters/grpc-fraud-tickets.ts`(main.ts 248) |
| T8 | ticket-svc | `TicketService/GetReclaimBasis`·`ReclaimTransfer` | ops-svc | ticket.proto rpc 주석(F-06-3, transfer-refund §3.1·§7.2) | `modules/approvals/adapters/service-ports.ts`(main.ts 211) |
| T9 | ticket-svc | `TicketService/VoidTickets` | purchase-svc + **ops-svc** | ticket.proto rpc 주석(F-06-3 IR-30) | 같은 `service-ports.ts` |
| T10 | ticket-svc | `TicketTransferService` | purchase-svc | ticket.proto 머리 주석(F-05-11, transfer-refund §5) | `modules/refund/adapters/grpc-transfer-withdrawals.ts`(start.ts 420) |
| T11 | ticket-svc | `WithdrawalParticipantService` | identity-svc | ticket.proto 머리 주석, identity.md §8 | `modules/session/adapters/grpc-withdrawal-participants.ts` |
| T12 | ticket-svc | `FanTicketQueryService` | ops-svc | ticket.proto 머리 주석(SCR-066) | `modules/fan-lookup/adapters/grpc-ticket-fan.ts` |

- 메시 없는 판(업무 gRPC 포트는 부르는 쪽의 합, ADR-0285 결정 8)은 새 쌍이 모두 이미 합에 들어 있어 바뀌지 않아야 한다. 바뀌면 멈추고 까닭을 본다.
- **열지 않는 것(정본과 코드가 다름, 감독에게)**: core-svc export가 identity `AdminAccountService.GetAdminAccount`로 내려받은 사람의 표시 이름을 읽는다(`services/core-svc/src/modules/export/adapters/sources.ts:67`, BAT-610 b8332d63a). 정본(README §2, identity.proto)은 `AdminAccountService`를 ops-svc 신원만으로 둔다. 관리 계정 읽기를 core-svc에 여는 것은 정본을 바꾸는 결정이라 열지 않는다(코드는 실패하면 역할 이름으로 내려앉는다). payment-svc `TicketGrpcIssuer`는 조립되지 않아(Saga 연결 후속) 부르는 쪽이 아니다.
- **포트(ADR-0285 결정 6)**: admission-ctrl은 앱 포트 8080을 열지만(`createService`가 `PORT`로 듣는다) 부르는 쪽이 없다 → 원천 `rest: { port: 8080, callers: [] }`(규칙 없음, 생성물 차이 없음). image-worker는 업무 gRPC만 연다(`services/core-svc/src/image-worker/main.ts`가 `PEAKET_GRPC_PORT`만 듣는다)라 차트 `service.port`가 곧 업무 gRPC 포트 50051이다 → 생성기 배포 값 대조를 "REST 포트가 없는 워크로드의 `service.port`는 업무 gRPC 포트"로 넓히고 ADR-0285 결정 6에 보충 한 줄. REST도 업무 gRPC도 없는 워크로드의 `service.port`는 지금처럼 막는다.
- **정본 보충**: README §2 '부르는 쪽 확인'(바뀐 셋 고쳐 쓰기와 새 일곱 한 문장), §3 빠진 줄, architecture §5 '포트별 허용 표' 예시의 `RecipientQueryService`·`ReverificationCheckService`.
- **MS-20**: F-01-8·9(a7a34e16f)의 접근 로그 차트 `deploy/platform/observability/access-log/chart/templates/networkpolicy.yaml`이 메시 밖 NetworkPolicy라 실패한다. 그 정책은 `ingress: []`(들어옴을 막기만 함)라 합집합으로 표를 넓히지 못한다. 시험 뜻(다른 파일의 정책이 표를 넓힘)을 지키며 "메시·차트 템플릿 밖 NetworkPolicy는 들어옴 허용 규칙이 없어야 한다"로 고친다(그 파일은 건드리지 않는다).
- **덤(빌드 맥락)**: `.dockerignore`가 `services`를 통째로 빼고 이미지 폴더만 다시 여는데 `services/evidence-collector`(F-01-1, OPS-030)와 `services/alert-issue-relay`(F-01-6, OPS-110)가 빠졌다. 두 Dockerfile의 `COPY services/<그 폴더>`가 빌드 맥락에 없다. 다른 서비스와 같은 꼴 `!services/<폴더>`를 더한다.

시험(★는 고치기 전 트리에서 실패해야 한다):

| 시험 | 단언 | 고치기 전 |
| --- | --- | --- |
| MS-08·MS-09 ★(기존, 표 고침) | 시험 표 `GRPC`에 T1~T12와 `RecipientQueryService` 메서드 표를 더하고, proto 메서드마다 웨이포인트 주체가 표와 같다(`VoidTickets`는 ops-svc·purchase-svc) | 실패 |
| D-T36 T3M-01 ① ★(새) | 새 경로는 정확히 그 부르는 쪽만 받는다: `VerifyBoothReverification`은 ticket-svc 하나·`CheckReverification`에 ticket-svc 없음, `ResolvePhone`에 core-svc 없음, `ListFraudTickets`·`ReclaimTransfer`·`GetReclaimBasis`·팬 조회 셋은 ops-svc 하나, `MergeNoticeService`·ticket `WithdrawalParticipantService`는 identity-svc 하나, `TicketTransferService`는 purchase-svc 하나, 웹·게이트웨이 없음 | 실패 |
| MS-16 ★(기존, 고침) | 배포 값 `service.port`는 REST 포트, REST 없는 업무 gRPC 작업자(image-worker·seatmap-worker)는 업무 gRPC 포트 | 실패 |
| MS-20(기존, 고침) | 메시·차트 템플릿 밖 NetworkPolicy 파일은 들어옴 허용 규칙이 없다(`ingress: []`뿐) | 실패 |
| D-T36 MG-11 ★(새, 생성기) | 배포 값: image-worker `service.port` 50051은 통과, 8080이면 1과 그 파일 이름. admission-ctrl 원천에서 `rest`를 빼면 1 | 실패 |
| MG-01·02·03·06·07(기존) | 저장소 대조가 0으로 끝나야 도는 사례 | 실패 → 통과 |
| OPS-030 OPS-110 빌드 맥락 ① ★(새 `tools/ci/dockerignore-context.test.mjs`) | `services/*/Dockerfile`·`apps/**/Dockerfile`의 `COPY` 원본 경로가 `.dockerignore`로 빠지지 않는다(나중 줄이 이긴다, `!` 다시 넣기) | 실패(evidence-collector·alert-issue-relay) |

실패 확인(시험만 고친 트리, 082be10b4 위):

- `node --test deploy/platform/mesh/test/mesh-policies.test.mjs tools/ci/mesh-policies.test.mjs`: 시험 40·통과 32·실패 8. MS-09·T3M-01 ①은 `core-svc /peaket.core.v1.MergeNoticeService/SendAbsorbedNotice`가 `[]`를 받는다(기대 identity-svc). MG-11은 저장소 복사본 `--check`가 대조 오류 12건으로 1. MG-01·02·03·06·07은 같은 12건.
- MS-08·MS-16·MS-20은 시험 고침만으로 통과한다(표가 proto를 모두 덮음, image-worker 50051이 업무 gRPC 포트, 접근 로그 차트 정책은 `ingress: []`뿐). 이 셋은 시험 쪽 판정이 틀렸던 것이라 ★가 아니다.
- `node --test tools/ci/dockerignore-context.test.mjs`: 시험 2·통과 1·실패 1. ②가 `services/alert-issue-relay`·`services/evidence-collector`(폴더와 `package.json`) 넷을 빌드 맥락에 없다고 보인다.

구현 메모(2026-12-03):

- 원천 `port-allow.yaml`: T1~T12를 더하고 `ReverificationCheckService`를 메서드로 나눴다. admission-ctrl에 `rest: { port: 8080, callers: [] }`. 머리 주석에 배포 값 앱 포트 규칙 두 줄.
- 생성기 `valuesProblems`: 원천에 REST가 없고 업무 gRPC가 있으면 `service.port`를 업무 gRPC 포트와 견주고 까닭 줄에 '업무 gRPC 포트'라고 적는다. REST도 gRPC도 없으면 그대로 '(없음)'으로 막는다.
- 생성물은 `--write`로만 다시 만들었다. `policies.yaml`은 웨이포인트 정책 경로 규칙만 늘었다(T1~T12, `RecipientQueryService`·`ReverificationCheckService`의 `/*`가 메서드 경로로 바뀜. `RecipientQueryService`는 0c3885483 원천 변경 뒤 `--check`가 막혀 생성물이 아직 `/*`였다). 노드 프록시 정책·`meshless-networkpolicies.yaml` 차이 0. 부르는 쪽 없는 업무 gRPC는 그대로 `GetCompensationTransfer`·`ListTickets` 둘.
- 정본: ADR-0285 결정 6 보충 한 줄, README §2 '부르는 쪽 확인'(셋 고쳐 씀·새 일곱 한 문장), §3 끝 아홉 줄과 기록 줄, LCH-150이 남긴 §3 두 줄의 빈 칸(표 열 수 오류, doc-check 오류 1의 원인)을 채움, architecture §5 예시 두 곳.
- `.dockerignore`: `!services/evidence-collector`·`!services/alert-issue-relay`.
- 시험 커밋 뒤 고친 것: T3M-01 ①의 빈 통과 막이 하한을 22에서 21로(셈 실수, 펼친 경로가 21이다). 단언 뜻은 그대로.

시험 결과(f43263bd9):

- `node tools/ci/mesh-policies.mjs --check` exit 0(부르는 쪽 없는 업무 gRPC `GetCompensationTransfer`·`ListTickets`).
- `node --test deploy/platform/mesh/test/mesh-policies.test.mjs deploy/platform/mesh/test/runbook-control-port.test.mjs tools/ci/dockerignore-context.test.mjs` 30/30, `node --test tools/ci/mesh-policies.test.mjs tools/ci/bat450b-contract.test.mjs tools/ci/bat450a-contract.test.mjs tools/ci/inv-forensics-image.test.mjs` 24/24, `node --test tools/local/demo-images.test.mjs tools/ci/image-build.test.mjs` 28/28.
- `pnpm exec eslint`(고친 `.mjs` 넷) 0, `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 13(모두 이 변경 밖), `node tools/ci/observability-config.mjs --check` 통과.
- Docker 잠금(`w2-mesh`) 안에서 `docker build -f services/evidence-collector/Dockerfile .`·`docker build -f services/alert-issue-relay/Dockerfile .` 둘 다 성공(만든 이미지는 지움).
- 돌리지 않음: kind 시험(`ci-kind` MK-*, 메시 없는 판 차이 0이라 영향 없음으로 봄), `node --test "tools/ci/*.test.mjs"` 전체.

남은 것(감독에게):

- proto 파일 주석이 낡았다: identity.proto `ReverificationCheckService`·`MemberCodeService` 머리 '부르는 쪽' 줄, ticket.proto `TicketService` 머리 '부르는 쪽' 줄. 고치면 계약 생성물(`gen`)이 따라야 해 이 묶음에서 하지 않았다.
- core-svc export의 `AdminAccountService.GetAdminAccount`(위 '열지 않는 것')는 정본 결정이 먼저다.
- purchase-svc 릴레이(`relay-app.ts:251`)도 `TicketTransferService`를 부른다. 릴레이 신원은 원천에 없다(W12-mesh RV-04와 같은 몫).

게이트: `node --test deploy/platform/mesh/test/*.test.mjs tools/ci/mesh-policies.test.mjs tools/ci/bat450b-contract.test.mjs tools/ci/dockerignore-context.test.mjs` 실패 0, `--check` exit 0, 생성물 diff가 위 표의 웨이포인트 경로뿐(메시 없는 판 차이 0), 고친 `.mjs` eslint, `python tools/doc-check/check_all.py` 새 오류 0, Docker 잠금 안에서 `docker build -f services/evidence-collector/Dockerfile`.
