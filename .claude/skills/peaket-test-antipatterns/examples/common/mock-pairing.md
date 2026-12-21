# 공통: 가짜 부품과 짝(TA-C08~C10)

규칙과 목록은 [../../mock-policy.md](../../mock-policy.md)에 있다. 여기는 코드 모양만 보여 준다. 예시의 이름은 설명용이다.

## TA-C08 업무 로직을 가짜로 바꾸기

```ts
// 나쁨: 시험 대상(예매 유스케이스)이 부르는 좌석 홀드 규칙을 가짜로 바꿨다.
// holdSeats의 규칙(한 사람 4석, 이미 잡힌 좌석 거부)이 틀려도 이 시험은 통과한다
vi.mock('../src/modules/inventory/domain/hold-rules.js', () => ({
  canHold: vi.fn(() => true),
}));

test('예매하면 주문이 생긴다', async () => {
  const order = await placeOrder(deps, { userId: 'u1', seatIds: ['A-1', 'A-2', 'A-3', 'A-4', 'A-5'] });
  expect(order.status).toBe('PENDING'); // 5석인데도 통과
});
```

```ts
// 좋음: 규칙은 진짜를 돌리고, 아래 저장소 포트만 짝 가짜(memory-*)로 바꾼다
test('POL-012 ① 한 사람이 5석을 고르면 주문을 만들지 않고 SEAT_LIMIT로 거부한다', async () => {
  const deps = { seats: new MemorySeatStore(), orders: new MemoryOrderStore(), now: () => T0 };
  await expect(
    placeOrder(deps, { userId: 'u1', seatIds: ['A-1', 'A-2', 'A-3', 'A-4', 'A-5'] }),
  ).rejects.toMatchObject({ code: 'SEAT_LIMIT' });
  expect(await deps.orders.countByUser('u1')).toBe(0);
});
```

## TA-C09 짝 없는 손수 만든 가짜

```ts
// 나쁨: 시험 파일 안에서 결제사 응답을 지어냈다. 실제 결제사 계약(필드 이름, 상태 값)과 다를 수 있다
const pg = { confirm: async () => ({ status: 'DONE', amount: 10000 }) } as unknown as PgGateway;
```

```ts
// 좋음: 정본의 대역 결제사(services/pg-simulator)를 쓰고, 어댑터는 진짜를 쓴다
const sim = await startPgSimulator({ scenario: 'approve' }); // 통합 시험(test-int/)
const pg = new TossGateway({ baseUrl: sim.url, secretKey: sim.testKey });
```

단위 시험에서 포트 가짜가 필요하면, 포트를 구현한 가짜를 **하나만** 두고 계약 시험으로 진짜와 묶는다.

```ts
// 짝 가짜: 포트를 implements한다. 포트가 바뀌면 컴파일 오류가 난다
export class MemorySeatStore implements SeatStore {
  #holds = new Map<string, Hold>();
  async hold(seatId: string, userId: string, ttlSec: number): Promise<HoldResult> { /* ... */ }
  async release(seatId: string): Promise<void> { /* ... */ }
  async holderOf(seatId: string): Promise<string | null> { /* ... */ }
}
```

```ts
// 계약 시험: 같은 기대를 진짜와 가짜 둘 다에 돌린다(행동 짝)
// test/seat-store.contract.ts — 시험 묶음을 만드는 함수
export function seatStoreContract(name: string, make: () => Promise<SeatStore>) {
  describe(`${name}: SeatStore 계약`, () => {
    test('S-T23 ① 빈 좌석은 잡히고 잡은 사람이 기록된다', async () => {
      const s = await make();
      await expect(s.hold('A-1', 'u1', 600)).resolves.toStrictEqual({ ok: true, ttlSec: 600 });
      expect(await s.holderOf('A-1')).toBe('u1');
    });
    test('S-T23 ② 이미 잡힌 좌석은 거부된다', async () => {
      const s = await make();
      await s.hold('A-1', 'u1', 600);
      await expect(s.hold('A-1', 'u2', 600)).resolves.toStrictEqual({ ok: false, reason: 'TAKEN' });
    });
  });
}

// test/seat-store.memory.test.ts(단위)
seatStoreContract('memory', async () => new MemorySeatStore());

// test-int/seat-store.valkey.int.test.ts(통합, 실제 Valkey)
seatStoreContract('valkey', async () => new ValkeySeatStore(await freshValkey()));
```

가짜만 통과하고 진짜가 실패하면 가짜가 틀린 것이다. 가짜를 진짜에 맞춘다.

## TA-C10 가짜가 준 답을 그대로 단언하기

```ts
// 나쁨: 가짜가 1,000을 돌려주게 하고 1,000이 나왔는지 본다. 제품 코드는 한 줄도 시험되지 않았다
const price = vi.fn<typeof getPrice>().mockResolvedValue(1_000);
expect(await price('A-1')).toBe(1_000);
```

```ts
// 좋음: 가짜는 입력(공연 가격표)만 주고, 진짜 로직이 만든 결과(할인·수수료가 붙은 합계)를 단언한다
const catalog = new MemoryCatalogRepository();
await catalog.put(eventFixture({ id: 'e1', basePrice: 10_000 }));
const quote = await quoteOrder({ catalog }, { eventId: 'e1', qty: 2, coupon: 'WELCOME10' });
expect(quote).toStrictEqual({ subtotal: 20_000, discount: 2_000, fee: 2_000, total: 20_000 });
```

## 허용되는 통과 감시

진짜를 그대로 부르면서 횟수만 세는 것은 괜찮다. 타입이 진짜와 묶여 있어야 한다.

```ts
vi.mock(import('@peaket/shuffle'), async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, merkleRoot: vi.fn(real.merkleRoot) };
});

test('ADM-T07 ① 같은 묶음은 머클 뿌리를 한 번만 계산한다', async () => {
  await publishTwice();
  expect(vi.mocked(merkleRoot)).toHaveBeenCalledTimes(1);
});
```

호출 횟수 단언은 그 횟수 자체가 정본의 요구(한 번만 발행, 중복 호출 금지)일 때만 쓴다. 내부 구현의 호출 순서를 단언하지 않는다(TA-V11).
