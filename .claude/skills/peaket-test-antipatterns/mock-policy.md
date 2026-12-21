# 가짜 부품 정책: 허용 목록과 모킹 금지 목록

SKILL.md 원칙 2·3의 자세한 규칙이다. 가짜(모킹, `vi.mock`, `vi.fn`, 손수 만든 대역 객체, Playwright `page.route`)를 하나라도 쓰는 시험을 쓰기 전에 읽는다. 코드 예시는 [examples/common/mock-pairing.md](examples/common/mock-pairing.md)에 있다.

## 1. 왜 목록으로 관리하나

내부 업무 로직을 가짜로 바꾸면 시험은 가짜가 준 답만 확인하고 통과한다. 진짜 로직이 틀려도 초록불이다. 이를 그때그때 판단에 맡기면 "이번만"이 쌓인다. 그래서 바꿔도 되는 자리를 목록으로 정하고(허용 목록), 목록에 없으면 바꾸지 않는다(기본 거부). 새로 생긴 모듈은 목록에 적지 않아도 자동으로 보호된다.

## 2. 모킹 금지 목록(블랙리스트): 업무 로직이 사는 자리

아래 자리는 **시험 대상이든 협력자든 가짜로 바꾸지 않는다.** 진짜 코드를 돌리고, 그 아래의 저장소·외부 경계만 허용 목록의 방법으로 바꾼다.

| 자리 | 무엇이 사는가 |
|---|---|
| `services/*/src/modules/*/domain/**` | 업무 규칙, 상태 전이, 계산 |
| `services/*/src/modules/*/application/**` | 유스케이스(업무 흐름의 순서) |
| 같은 서비스 다른 모듈의 공개 면(`modules/*/index.ts`) | 서비스 안 업무 로직. 끊어야 하면 그 모듈이 내놓은 **포트**를 짝 가짜로 바꾼다 |
| `packages/seatmap`, `packages/shuffle`, `packages/validation`, `packages/search-normalize` | 좌석맵 계산, 순번 섞기·머클 뿌리, 입력 검증, 한글 찾기 정규화 |
| `packages/contracts` | API·이벤트 계약 스키마. 가짜로 바꾸면 계약 어긋남이 숨는다 |
| 좌석·대기열 Lua 스크립트 | 홀드·배정·입장 확정. 실제 Valkey(통합 시험)로 돌린다 |
| 정본 §8.6의 **A등급** 대상(돈·좌석·대기 순번의 핵심 로직과 그 복구) | 위 자리 밖에 있어도 금지 |

**통과 감시(spy-through)는 예외로 허용한다.** 진짜 함수를 그대로 부르면서 몇 번 불렸는지만 세는 감싸기다. 결과가 진짜 로직에서 나오므로 시험이 빠져나가지 않는다. 다만 타입이 진짜와 묶여 있어야 한다(`importOriginal<typeof import('…')>()`).

```ts
// 허용: 진짜 merkleRoot를 부르고 횟수만 센다(services/admission-ctrl/test/publish-once.test.ts의 모양)
vi.mock(import('@peaket/shuffle'), async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, merkleRoot: vi.fn(real.merkleRoot) };
});
```

진짜를 부르지 않고 값을 지어내 돌려주는 순간 통과 감시가 아니다(`mockReturnValue`, `mockResolvedValue`, 진짜를 안 부르는 `mockImplementation`).

## 3. 허용 목록(화이트리스트): 바꿔 끼워도 되는 경계

| 경계 | 바꾸는 법 | 짝의 근거 |
|---|---|---|
| 시간·대기·난수 | 생성자·함수 인자로 `now`·`sleep`·`random`을 주입하거나 `vi.useFakeTimers({ toFake: [...] })` | 진짜는 `Date.now`·`setTimeout`. 주입 타입이 같다 |
| 저장소 포트(DB·Valkey 어댑터) | 단위 시험에서 `adapters/memory-*.ts`(포트를 `implements`)를 쓴다 | 같은 포트 + 계약 시험(통합 시험에서 진짜 어댑터에도 돌린다) |
| 다른 서비스 호출(`adapters/http-*.ts`, gRPC 클라이언트) | 같은 포트를 구현한 가짜. 응답 모양은 `packages/contracts`의 스키마로 만든다 | 계약 스키마로 파싱이 통과해야 한다 |
| 외부 결제사 | `services/pg-simulator`(정본의 대역 결제사). 손수 만든 결제 응답을 쓰지 않는다 | 시뮬레이터가 실제 결제사 계약을 따른다 |
| 본인확인·사람 확인 | 정본의 모의 기관·시뮬레이터 | 정본 |
| 클라우드 SDK(`@aws-sdk/*` 등 제3자 라이브러리) | 타입 있는 `vi.mock(import('…'), …)` 또는 어댑터 포트 가짜 | SDK 타입 |
| 장애 주입(`node:worker_threads`, 연결 오류, 시간 초과) | 특정 실패를 내기 위한 가짜. 진짜 동작 경로는 다른 시험이 덮는다 | 실패 모양은 진짜가 내는 오류 코드와 같게(예 `ECONNREFUSED`) |
| Playwright의 제3자 도메인(분석·지도·광고 등) | `page.route`로 막거나 고정 응답 | 우리 서버 API는 이 목록에 없다 |

Playwright에서 **우리 서버 API를 `page.route`로 가짜 응답** 내는 시험은 화면 상태(빈 목록, 오류 화면)를 만들 때만 덧붙여 쓴다. 그 흐름의 실제 서버 연결 시험이 따로 있어야 한다(정본 §8.6 4의 4 "가짜 API로 끝내지 않는다").

## 4. 판단 순서

가짜를 쓰고 싶을 때 이 순서로 묻는다.

1. **바꾸려는 것이 2절 금지 목록에 있나?** 있으면 바꾸지 않는다. 진짜를 쓰고 그 아래 경계를 바꾼다. 통과 감시만 예외다.
2. **3절 허용 목록에 있나?** 없으면 바꾸지 않는다. 꼭 필요하면 아래 5절을 따른다.
3. **짝 가짜가 이미 있나?** `adapters/memory-*.ts`, `services/pg-simulator`, 기존 `harness()`를 먼저 찾는다(`grep -rn "implements <포트 이름>" services/<서비스>/src`). 있으면 그것을 쓴다.
4. **없으면 만든다.** 시험 파일 안에 부분 객체를 쓰지 말고, 포트를 `implements`한 가짜를 만든다. 계약 시험이 없으면 계획 파일에 적어 계약 시험(진짜·가짜 둘 다)을 둔다. 제품 코드(`src/`)에 새 가짜 어댑터를 두는 일은 구현 담당 몫이다(시험 담당은 `src/`를 고치지 않는다. 정본 §8.6 '역할 나누기'). 계획 파일 '시험 이의' 절이나 계획 담당에게 넘긴다.
5. **짝 조건 셋을 확인한다.** 타입 짝(`implements`·`satisfies`·`vi.fn<typeof f>()`), 행동 짝(계약 시험), 답의 출처(정본·진짜 응답).

## 5. 예외를 둘 때

금지 목록 경로를 꼭 가짜로 바꿔야 하면(예: 진짜로는 만들 수 없는 장애 순서), 그 `vi.mock` 바로 위에 단다.

```ts
// mock-exception: <왜 진짜로 안 되나> <묶음·결함 ID>
```

그리고 같은 동작을 진짜로 덮는 시험(통합 시험 등)의 이름을 주석에 함께 적는다. 덮는 시험이 없으면 예외가 아니라 빈칸이다.

## 6. 지금 저장소에서 다시 볼 자리(2026-11-21 확인)

새 시험이 따라 하지 않도록 적어 둔다. 이 시험들을 고칠 일이 생기면 그때 바로잡는다. 이 스킬만으로 다른 묶음의 시험을 고치지 않는다.

| 파일 | 모양 | 볼 점 |
|---|---|---|
| `services/purchase-svc/test/consumers.test.ts:35` | 같은 서비스 `booking` 모듈 공개 면을 `vi.mock`, `importOriginal<Record<string, unknown>>()` | 가짜 클래스는 포트를 `implements`해 좋지만, 팩토리 타입이 풀려 있다(TA-C07) |
| `services/ticket-svc/test/scanner-device-audit.test.ts:12` | `domain/` 파일을 `vi.mock` | 진짜를 감싼 통과 감시라 허용 범위다. 타입도 묶여 있다 |
| 시험 파일 220개의 `as unknown as` | 타입 탈출 | 새 시험에서는 쓰지 않는다(TA-C07) |
