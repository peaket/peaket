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
| AD-06 | `deploy/workloads/core-svc/values.yaml`의 서비스 환경 값이 `PEAKET_IDENTITY_GRPC_URL: identity-svc-grpc:50051`, `PEAKET_PAYMENT_GRPC_ADDR: payment-svc-grpc:50051`, `PEAKET_TICKET_GRPC_URL: ticket-svc-grpc:50052`다. 포트는 메시 원천 `deploy/platform/mesh/port-allow.yaml`과 같다 |

## 3. 공개 인터페이스

`partnerTodoSourcesFromEnv(env, profile) → { sources?: PartnerTodoSources & { close(): void }; missing: string[] }`. `missing`은 늘 배열이다.
주소 모양이 틀린 값(`host:port` 아님)은 지금처럼 시작할 때 던진다.

## 4. 이번에 하는 것

| # | 일 | 자리 |
| --- | --- | --- |
| I-1 | 칸마다 비우기, 시작 경고에 비는 원천 이름 | core-svc `grpc-partner-todo-sources.ts`, `main.ts` |
| I-2 | 개발 스택 core-svc에 ticket 주소 | `tools/local/dev-stack.mjs` |
| I-3 | 배포 값 셋 | `deploy/workloads/core-svc/values.yaml` |

I-2는 시험 없음: 실행 스크립트 안의 환경 값이라 글 대조 시험은 구현을 베낄 뿐이다. 스택 값으로 화면을 띄워 확인한다.

## 5. 시험 자리

| 기준 | 자리 |
| --- | --- |
| AD-01·02·05 | core-svc `test-int/`(실제 gRPC 서버를 연다. Docker 없음) |
| AD-02(거부)·03·04 | core-svc `test/`(단위). 포트를 여는 경우는 `test-int/` |
| AD-06 | `deploy/workloads/test/workloads.test.mjs` |

## 실패 확인

시험 담당이 적는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | aaba4ad4-9f50-482c-a36c-4319902924c4 | claude-opus-5-6 | 2026-12-22T06:45+09:00 | 2026-12-22T06:50+09:00 |

## 리뷰

리뷰 담당이 적는다.
