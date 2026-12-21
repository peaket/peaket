# Vitest: 모킹 도구 쓰는 법(TA-V10~V12)

무엇을 가짜로 바꿔도 되는지는 [../../mock-policy.md](../../mock-policy.md)가 정한다. 여기는 Vitest 도구를 잘못 쓰는 모양이다. 예시의 이름은 설명용이다.

## TA-V10 `vi.mock` 남용과 호이스팅 오해

`vi.mock`은 파일 맨 위로 끌어올려져(호이스팅) **import보다 먼저** 실행된다. 그래서 팩토리 안에서 바깥 변수를 쓰면 아직 만들어지지 않은 값을 읽는다.

```ts
// 나쁨: 협력자를 모두 가짜로 바꿨다. 남는 진짜 코드가 거의 없다.
// 게다가 팩토리가 바깥 변수 calls를 읽는데, 호이스팅 때문에 그때는 아직 없다
const calls: string[] = [];
vi.mock('../src/modules/booking/application/place-order.js', () => ({ placeOrder: vi.fn() }));
vi.mock('../src/modules/inventory/domain/hold-rules.js', () => ({ canHold: () => true }));
vi.mock('../src/adapters/db/orders.js', () => ({ save: (o: unknown) => calls.push('save') }));
```

```ts
// 좋음: 경계(외부 SDK)만 가짜로. 팩토리가 쓰는 값은 vi.hoisted로 함께 끌어올린다
const s3 = vi.hoisted(() => ({ sent: [] as unknown[] }));
vi.mock(import('@aws-sdk/client-s3'), async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    S3Client: class extends real.S3Client {
      override send = (async (cmd: unknown) => { s3.sent.push(cmd); return {}; }) as real.S3Client['send'];
    },
  };
});
```

`vi.doMock`은 끌어올려지지 않고 **그 뒤의 동적 import에만** 먹는다. 이미 import한 모듈에는 효과가 없다.

```ts
// 나쁨: 위에서 이미 import한 모듈은 바뀌지 않는다
import { readConfig } from '../src/config.js';
vi.doMock('../src/config.js', () => ({ readConfig: () => ({ mode: 'demo' }) }));
```

```ts
// 좋음: doMock 뒤에 동적으로 import한다(또는 설정을 인자로 주입한다 — 이쪽이 낫다)
vi.doMock(import('../src/config.js'), () => ({ readConfig: () => ({ mode: 'demo' as const }) }));
const { start } = await import('../src/start.js');
```

`clearMocks`(호출 기록만 지움)와 `restoreMocks`(원래 구현으로 되돌림)는 다르다. 시험마다 구현을 바꿨다면 `afterEach(() => vi.restoreAllMocks())`가 필요하다.

## TA-V11 내부 호출 순서·횟수 단언

```ts
// 나쁨: 내부에서 무엇을 어떤 순서로 불렀는지 본다. 결과가 같은 리팩터링에도 깨지고, 결과가 틀려도 순서만 맞으면 통과한다
expect(repo.lock.mock.invocationCallOrder[0]).toBeLessThan(repo.save.mock.invocationCallOrder[0]);
expect(repo.save).toHaveBeenCalledTimes(1);
```

```ts
// 좋음: 바깥에서 보이는 결과를 단언한다. 동시성 요구면 실제로 겹쳐 돌려 본다
test('S-T27 ① 같은 좌석을 두 사람이 동시에 잡으면 한 사람만 성공한다', async () => {
  const store = new MemorySeatStore();
  const rs = await Promise.all([holdSeat(store, 'A-1', 'u1'), holdSeat(store, 'A-1', 'u2')]);
  expect(rs.filter((r) => r.ok)).toHaveLength(1);
  expect(await store.holderOf('A-1')).toBe(rs.find((r) => r.ok)!.holder);
});
```

호출 횟수가 정본의 요구(외부 발송은 한 번만, 결제사 호출은 멱등 키로 한 번)일 때만 횟수를 단언한다.

## TA-V12 ESM export에 `vi.spyOn`

ESM 모듈의 export는 읽기 전용 연결이라, 같은 모듈 안에서 부르는 함수는 `vi.spyOn(모듈, '이름')`으로 바뀌지 않는다. 시험은 감시가 안 걸린 줄 모르고 "한 번도 안 불렸다"로 통과하거나 실패한다.

```ts
// 나쁨
import * as clock from '../src/clock.js';
vi.spyOn(clock, 'now').mockReturnValue(T0); // 같은 모듈 안의 호출에는 먹지 않는다
```

```ts
// 좋음 1: 주입(가장 좋다)
const svc = makeService({ now: () => T0 });

// 좋음 2: 모듈 단위로 바꾸되 타입을 묶는다
vi.mock(import('../src/clock.js'), async (importOriginal) => ({ ...(await importOriginal()), now: () => T0 }));
```
