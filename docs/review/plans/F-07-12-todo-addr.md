# 기능 계획: F-07-12-todo-addr(파트너 홈 할 일 카드 원천 주소, SCR-062)

- **무엇**: [F-07-12-todo](F-07-12-todo.md)의 후속 고침이다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: 가지 `fix/f-07-12-todo-addr-2026-12-22`, 기준 `develop` = `e232fa90f`. 소유자 지시 "이어받아 마무리"(2026-12-22).
- **등급**: B [가정]. 읽기 전용 숫자의 연결 설정이고 돈·좌석·대기 순번을 바꾸지 않는다.
- **차례**: 계획 → 시험 → 시험 리뷰 → 구현 → 기록(ADR-0372).

## 1. 문제

| # | 지금 | 뜻 |
| --- | --- | --- |
| G-1 | `partnerTodoSourcesFromEnv`(core-svc `catalog/adapters/grpc-partner-todo-sources.ts`)는 주소 셋 가운데 하나라도 없으면 원천을 아예 만들지 않아 세 칸이 모두 `null`이다 | ADR-0506 결정 3("원천 하나가 실패하면 그 칸만 `null`")과 어긋난다 |
| G-2 | `tools/local/dev-stack.mjs`의 core-svc 환경에 `PEAKET_TICKET_GRPC_URL`이 없다 | G-1 때문에 로컬 개발 스택에서 세 칸이 모두 '확인할 수 없음'이다 |
| G-3 | `deploy/workloads/core-svc/values.yaml`에 원천 주소 셋이 없다 | 배포하면 세 칸이 비고, 필수인 `PEAKET_IDENTITY_GRPC_URL`이 없어 core-svc가 시작하지 못한다 |

## 2. 수용 기준

| ID | 기준 |
| --- | --- |
| AD-01 | 주소 셋이 모두 있으면 `sources`가 있고 `missing`은 빈 배열이다. 세 원천을 실제로 부른다 |
| AD-02 | 주소가 하나나 둘 없으면 `sources`가 있고 `missing`은 없는 환경 값 이름만 담는다. 있는 원천은 값을 돌려주고, 없는 원천의 메서드는 네트워크를 부르지 않고 `code = UNAVAILABLE`인 오류로 거부한다. 빈 문자열은 없는 것으로 본다 |
| AD-03 | AD-02의 `sources`를 조립한 `GET /v1/partner/todo-summary`는 200이고 주소 없는 원천의 칸만 `null`이다. 지표는 그 원천만 `result="error"`다 |
| AD-04 | 셋 다 없으면 `sources`가 없고 `missing`은 이름 셋이다(세 칸 `null`, 지표 없음. 지금과 같다) |
| AD-05 | `sources.close()`는 주소가 없는 원천이 있어도 던지지 않는다 |
| AD-06 | `deploy/workloads/core-svc/values.yaml`의 서비스 환경 값이 `PEAKET_IDENTITY_GRPC_URL: identity-svc-grpc:50051`, `PEAKET_PAYMENT_GRPC_ADDR: payment-svc-grpc:50051`, `PEAKET_TICKET_GRPC_URL: ticket-svc-grpc:50052`다. 포트는 메시 원천 `deploy/platform/mesh/port-allow.yaml`과 같다. ② 기본 값 위에 로컬 데모 값을 겹쳐 렌더하면 core-svc 서비스에 세 이름이 한 번씩만 있고 값은 데모 주소다(RV-01) |

## 3. 공개 인터페이스

`partnerTodoSourcesFromEnv(env, profile) → { sources?: PartnerTodoSources & { close(): void }; missing: string[] }`. `missing`은 늘 배열이다.
주소 모양이 틀린 값(`host:port` 아님)은 지금처럼 시작할 때 던진다.

## 4. 이번에 하는 것

| # | 일 | 자리 |
| --- | --- | --- |
| I-1 | 칸마다 비우기, 시작 경고에 비는 원천 이름 | core-svc `grpc-partner-todo-sources.ts`, `main.ts` |
| I-2 | 개발 스택 core-svc에 ticket 주소 | `tools/local/dev-stack.mjs` |
| I-3 | 배포 값 셋. 로컬 데모 값은 같은 이름 셋(`PEAKET_IDENTITY_GRPC_URL`·`PEAKET_PAYMENT_GRPC_ADDR`·`PEAKET_TICKET_GRPC_URL`)을 최상위 `env`에서 `service.env`로 옮긴다(최상위에 두면 기본 값이 이겨 메시 없는 로컬에서 주소가 풀리지 않는다, RV-01) | `deploy/workloads/core-svc/values.yaml`, `deploy/envs/local/demo/core-svc.yaml` |

I-2는 시험 없음: 실행 스크립트 안의 환경 값이라 글 대조 시험은 구현을 베낄 뿐이다. 스택 값으로 화면을 띄워 확인한다.

## 5. 시험 자리

| 기준 | 자리 |
| --- | --- |
| AD-01·02·05 | core-svc `test-int/`(실제 gRPC 서버를 연다. Docker 없음) |
| AD-02(거부)·03·04 | core-svc `test/`(단위). 포트를 여는 경우는 `test-int/` |
| AD-06 | `deploy/workloads/test/workloads.test.mjs` |

## 실패 확인

구현 전 트리(`fff0187c2` + 이 시험)에서 2026-12-22에 돌렸다.

| 명령 | 시험 | 실패 | 까닭 |
| --- | --- | --- | --- |
| `pnpm --filter @peaket/core-svc exec vitest run test/partner-todo-sources-env.test.ts` | 11 | 8 | AD-02 ①~⑦은 주소가 하나만 빠져도 `sources`가 없다(G-1). ⑧은 다른 주소가 빠지면 모양이 틀린 주소를 보지 않고 돌아간다 |
| `pnpm --filter @peaket/core-svc test:integration test-int/partner-todo-sources-env.int.test.ts`(Docker 없음) | 20 | 19 | AD-01 ①은 세 원천의 값은 받지만 `missing`이 빈 배열이 아니라 `undefined`다. AD-02 ⑨~⑭·AD-03 ①~⑥·AD-05 ①~⑥은 `sources`가 없다(G-1) |
| `node --test deploy/workloads/test/workloads.test.mjs` | 23 | 1 | AD-06 ①: `service.env`에 원천 주소 셋이 없다(G-3). 기존 22개는 통과 |

- **이미 통과하는 회귀 시험 넷**: AD-04 ①②③(셋 다 없으면 지금과 같다)과 AD-05 ⓪(주소가 모두 있을 때의 `close()`). 지금 동작을 지키려고 둔다.
- **맞는 구현에서 통과하는지**: 저장소 밖 임시 Vitest 설정이 어댑터 원본을 메모리에서만 바꾼 참고 구현으로 core-svc 시험 31개가 모두 통과했다. AD-06은 아래 RV-01 줄에서 보았다. 제품 코드는 고치지 않았다.
- **틀린 구현을 잡는지**: 주소가 없을 때 닫힌 포트로 실제로 잇는 구현은 AD-02 ①~⑥에서 실패했다('네트워크를 부르지 않고'를 `setImmediate`보다 먼저 거부하는지로 본다).
- **RV-01로 더한 AD-06 ②**(2026-12-22): 지금은 기본 값에 원천 주소가 없어 통과한다(`workloads.test.mjs` 24개 중 ① 하나만 실패). 저장소 밖 `deploy/` 사본으로 기본 값에만 셋을 넣으면 ①은 통과하고 ②는 이름마다 값이 둘 나와 실패한다. 데모 값 셋을 `service.env`로 옮긴 사본(I-3)에서는 ①·②가 모두 통과한다.
- 타입 검사: `pnpm --filter @peaket/core-svc typecheck` 통과(새 시험 둘 포함).
- `missing`의 이름 차례는 계획에 없어 정렬해서 견준다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | aaba4ad4-9f50-482c-a36c-4319902924c4 | claude-opus-5-6 | 2026-12-22T06:45+09:00 | 2026-12-22T06:50+09:00 |
| test | a6227e67528fcdf0f | claude-opus-5-6 | 2026-12-22T06:50+09:00 | 2026-12-22T06:56+09:00 |
| review | af81736ddd400f7d6 | claude-opus-5-6 | 2026-12-22T06:58+09:00 | 2026-12-22T07:15+09:00 |
| test | a6227e67528fcdf0f | claude-opus-5-6 | 2026-12-22T07:17+09:00 | 2026-12-22T07:19+09:00 |
| review | af81736ddd400f7d6 | claude-opus-5-6 | 2026-12-22T07:20+09:00 | 2026-12-22T07:27+09:00 |
| impl | a0124ad64692d3442 | claude-opus-5-6 | 2026-12-22T07:27+09:00 | 2026-12-22T07:37+09:00 |

## 리뷰

### 시험 리뷰

- **본 것**: 커밋 `8d58c0116`(시험 셋), 계획 전체, ADR-0506, 메시 원천 `deploy/platform/mesh/port-allow.yaml`, 시험 안티패턴 지침, 지금 어댑터·집계·`main.ts`, 로컬 데모 값. 2026-12-22에 돌렸다.

#### AD 덮개

| AD | 시험 | 판정 |
| --- | --- | --- |
| AD-01 | 통합 ① | 덮음. 값 셋과 서버마다 호출 한 번, `missing`이 빈 배열인지 본다 |
| AD-02 | 단위 ①~⑧, 통합 ⑨~⑭ | 덮음. 하나·둘 빠진 여섯 경우 모두 이름·코드·있는 원천의 값을 본다. 빈 문자열은 ticket 하나로만 본다 |
| AD-03 | 통합 ①~⑥ | 덮음. 응답 본문 전체와 지표 표본 전체를 견준다. 칸 값이 2·1·3이라 뒤바뀌면 걸린다 |
| AD-04 | 단위 ①~③ | 덮음(지금도 통과하는 회귀 시험) |
| AD-05 | 통합 ⓪~⑥ | 덮음. 던지지 않는 것과 있는 원천이 실제로 닫히는 것을 함께 본다 |
| AD-06 | `workloads.test.mjs` AD-06 ① | 글자 그대로는 덮음. 같은 값이 로컬 데모를 깨는 것은 못 잡는다(RV-01) |

- **'네트워크를 부르지 않음'을 `setImmediate` 차례로 보는 것 — 받아들임.** 이미 거부된 약속은 마이크로태스크에서 끝나 `setImmediate`보다 늘 먼저다. 시간 길이가 아니라 이벤트 루프의 차례라 기계가 느려도 뒤집히지 않는다. 변이 여덟을 함께 돌려 몰린 상태에서도 참고 구현은 통과했다. 거부를 타이머나 `setImmediate`로 일부러 늦추는 구현만 부당하게 막는데, 그럴 까닭이 없다.
- **가짜 부품**: 문제 없음. 원천 셋은 진짜 처리기와 메모리 저장소이고 호출 수만 앞에서 센다. 업무 로직을 바꾼 곳은 없다. `as unknown as`에는 `type-escape` 표기가 있다.

#### 틀린 구현을 잡는지

어댑터 원본을 메모리에서만 바꾸는 저장소 밖 설정으로 core-svc 시험 31개를 돌렸다(Vitest 변환 캐시를 끔. 켜 두면 앞 변이의 결과가 다시 쓰인다).

| 구현 | 결과 |
| --- | --- |
| 맞는 참고 구현 | 31 통과 |
| 주소가 없으면 닫힌 포트로 잇는다 | 6 실패(AD-02 ①~⑥) |
| 거부 코드가 `UNKNOWN`이다 | 13 실패(AD-02) |
| `close()`가 없는 원천에서 던진다 | 25 실패(AD-02·03·05. 뒷정리의 `close()`도 던진다) |
| `close()`가 ticket을 닫지 않는다 | 4 실패(AD-05) |
| 셋 다 없어도 `sources`를 만든다 | 3 실패(AD-04) |
| 주소가 빠졌을 때 틀린 모양의 주소를 없는 것으로 넘긴다 | 1 실패(AD-02 ⑧) |
| 주소가 다 있으면 `missing`이 `undefined`다 | 1 실패(AD-01) |

AD-06은 저장소 밖 사본의 `core-svc/values.yaml`에 값 셋을 넣어 끝까지 통과하는 것을 보았다(`workloads.test.mjs` 23, `mesh-policies.test.mjs` 30 모두 통과).

#### 지적

| 번호 | 심각도 | 무엇 | 근거 | 판정 |
| --- | --- | --- | --- | --- |
| RV-01 | 중간 | **계획 I-3대로 구현하면 로컬 데모의 core-svc 원천 주소가 틀어지는데 모든 시험이 통과한다.** 데모는 `deploy/workloads/core-svc/values.yaml` 위에 데모 값을 겹친다. 데모 값은 같은 이름 셋을 최상위 `env`에 두고, 기본 값은 `service.env`에 들어간다. 렌더하면 이름마다 둘이 나오고 뒤에 오는 `service.env`(`identity-svc-grpc:50051` 등)가 이긴다. 메시 없는 로컬에는 그 Service가 없다. 할 일 카드뿐 아니라 core-svc가 identity·payment·ticket gRPC를 쓰는 다른 경로도 끊긴다. 데모·차트 시험의 결과는 값을 넣기 전후가 같아 이것을 잡지 못한다 | `deploy/envs/local/demo/core-svc.yaml:22·27·47`, 겹치는 자리 `tools/local/cluster.mjs`의 '워크로드' 단계, 같은 함정을 적은 `deploy/envs/local/demo/ops-svc.yaml:27~31`. `helm template`으로 재현 | **고쳐야 고정 가능.** 기본 값과 데모 값을 겹쳐 렌더한 core-svc에서 세 이름이 한 번씩만 나오고 데모 주소인지 보는 시험(AD-06 ②)을 더한다. 계획 I-3에는 데모 값 셋을 `service.env`로 옮기는 일을 더한다 |
| RV-02 | 중간(배포, 시험 밖) | 짧은 이름 `payment-svc-grpc`·`ticket-svc-grpc`는 core 네임스페이스의 파드에서 풀리지 않는다. 두 Service는 `purchase`·`ticket` 네임스페이스에 있고 `deploy/`에 DNS 검색 설정이 없다. 그래서 AD-06을 지켜도 운영에서는 정산 이의·이상 표시 칸이 빈다. ops-svc·purchase-svc의 `queue-svc-grpc:50051`도 같은 꼴이라 이번에 생긴 문제가 아니다. 클러스터에서 확인하지는 않았다 | `deploy/platform/mesh/policies.yaml`의 `payment-svc-grpc`(namespace purchase), 짧은 꼴만 받는 MS-11(`mesh-policies.test.mjs:989`), 전체 이름을 쓰는 예 `deploy/jobs/access-review.yaml:102` | 고정을 막지 않음. AD-06은 정본(ADR-0285 결정 5, MS-11)의 꼴을 따랐다. 주소 꼴은 메시 쪽에서 따로 정하고, G-3이 다 풀렸다고 적지 않는다 |
| RV-03 | 낮음(구현 때 볼 것) | `missing`이 늘 배열이 되면 `main.ts`의 `if (partnerTodo.missing)`이 늘 참이라 주소가 다 있어도 이름 없는 경고가 나온다. 시험은 `main.ts`를 보지 않는다 | `services/core-svc/src/main.ts:222` | 고정을 막지 않음. 구현이 길이로 가른다(I-1) |

#### 실패 확인 대조

| 명령 | 계획 | 다시 돌림 | 까닭 |
| --- | --- | --- | --- |
| core 단위 | 11 가운데 8 실패 | 같음 | 같다: '원천이 조립되지 않았다' 7, ⑧은 던지지 않음 |
| core 통합 | 20 가운데 19 실패 | 같음 | 같다: AD-01은 `missing`이 `undefined`, 나머지 18은 조립되지 않음 |
| 배포 값 | 23 가운데 1 실패 | 같음 | 같다: AD-06 ①만 실패 |

#### 판정

- **고정 안 함.** RV-01을 고친 뒤 더한 시험만 다시 보고 고정한다.
- core-svc 시험 둘과 AD-06 ①은 고칠 것이 없다.

#### 다시 보기(2026-12-22, `5ba3c11e4`)

RV-01을 고친 커밋만 보았다. 저장소 밖 `deploy/` 사본의 값을 바꿔 가며 AD-06을 돌렸다.

| 값 | ① | ② |
| --- | --- | --- |
| 구현 전 그대로 | 실패 | 통과(회귀 시험. 계획의 글과 같다) |
| 기본 값에만 셋을 넣음(RV-01의 틀린 구현) | 통과 | **실패**(이름마다 값이 둘) |
| 기본 값 + 데모 값 셋을 `service.env`로 옮김(I-3) | 통과 | **통과**(파일 전체 24개 통과) |
| 데모 값을 둘만 옮김 | 통과 | 실패 |
| 데모 값 셋을 지우기만 함 | 통과 | 실패(메시 주소가 남음) |

- **기존 단언**: 약해지지 않았다. 시험 파일은 28줄을 더하기만 했고 지우거나 고친 줄이 없다. core-svc 시험 둘은 그대로다.
- **계획**: AD-06 ②와 I-3이 RV-01의 판정과 맞다. **RV-01은 닫는다.** RV-02·RV-03은 그대로 열려 있고 고정을 막지 않는다.
- **판정: 고정한다.** 고정 대상은 `5ba3c11e4`의 아래 파일이다.
  - `services/core-svc/test/partner-todo-sources-env.test.ts`
  - `services/core-svc/test-int/partner-todo-sources-env.int.test.ts`
  - `deploy/workloads/test/workloads.test.mjs`(AD-06 ①·②)
