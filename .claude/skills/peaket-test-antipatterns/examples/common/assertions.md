# 공통: 단언(TA-C01~C04)

예시의 함수·모듈 이름은 설명용이다. 실제 이름은 그 묶음의 코드와 정본을 본다.

## TA-C01 얕은 단언

'뭔가 돌아왔다'만 보면 값이 틀려도 통과한다. 정본 §8.6 '자주 놓친 결함'의 첫 줄(Lua·저장소 응답은 정확한 값까지)과 같은 문제다.

```ts
// 나쁨: 홀드가 "성공"했다는 것만 본다. 남은 시간이 0이어도, 다른 좌석을 잡아도 통과한다
test('S-T23 ① 좌석을 잡는다', async () => {
  const r = await holdSeat(store, { seatId: 'A-1', userId: 'u1' });
  expect(r).toBeDefined();
  expect(r.ok).toBeTruthy();
});
```

```ts
// 좋음: 정본의 판정 기준대로 결과의 모든 칸을 본다
test('S-T23 ① 빈 좌석을 잡으면 그 좌석이 그 사용자 이름으로 600초 홀드된다', async () => {
  const r = await holdSeat(store, { seatId: 'A-1', userId: 'u1' });
  expect(r).toStrictEqual({ ok: true, seatId: 'A-1', holder: 'u1', ttlSec: 600 });
  expect(await store.holderOf('A-1')).toBe('u1');
});
```

`toStrictEqual`은 남는 칸(`undefined` 칸 포함)까지 견준다. 일부 칸만 보고 싶으면 `toMatchObject`를 쓰되, 판정 기준에 있는 칸은 빠짐없이 적는다.

## TA-C02 구현을 옮긴 기대값

기대값을 코드와 같은 식으로 계산하거나 코드의 상수를 가져오면, 식이나 상수가 틀려도 시험이 같이 틀려 통과한다.

```ts
// 나쁨: 코드의 상수와 계산식을 그대로 가져왔다
import { HOLD_TTL_SEC, FEE_RATE } from '../src/modules/booking/domain/constants.js';
test('수수료', () => {
  expect(fee(10_000)).toBe(Math.floor(10_000 * FEE_RATE));
  expect(hold().ttlSec).toBe(HOLD_TTL_SEC);
});
```

```ts
// 좋음: 정본에 적힌 값을 그대로 적는다. 시험 값은 상수와 겹치지 않게 고른다
test('POL-031 ② 1만 원 표의 예매 수수료는 1,000원이다', () => {
  expect(fee(10_000)).toBe(1_000);
});
test('S-T23 ① 홀드 시간은 600초다', () => {
  expect(hold().ttlSec).toBe(600);
});
```

기간·한도 시험은 경계 직전(한도 − 1)과 경계(한도)를 둘 다 둔다. 판 번호처럼 글자로 견줄 위험이 있는 값은 두 자리(9 → 10)를 넣는다.

## TA-C03 조건부·삼켜진 단언

`if` 안에서만 단언하면 조건이 거짓일 때 단언이 하나도 돌지 않고 통과한다. `try/catch`로 거부를 받으면 거부가 안 나도 통과한다.

```ts
// 나쁨
test('만료된 토큰은 거부한다', async () => {
  try {
    await verify(expiredToken);
  } catch (e) {
    expect((e as Error).message).toContain('expired');
  }
});

test('목록', async () => {
  const items = await list();
  if (items.length > 0) expect(items[0].status).toBe('OPEN');
});
```

```ts
// 좋음
test('V-T12 ③ 만료된 토큰은 TOKEN_EXPIRED로 거부한다', async () => {
  await expect(verify(expiredToken)).rejects.toMatchObject({ code: 'TOKEN_EXPIRED' });
});

test('S-T40 ① 판매 중인 공연만 목록에 나온다', async () => {
  const items = await list();
  expect(items.map((i) => i.status)).toStrictEqual(['OPEN', 'OPEN']);
});
```

콜백 안에서 단언해야 하면 `expect.assertions(n)`으로 단언 수를 못 박는다.

## TA-C04 무의미한 시험

자문한다: **"이 시험이 실패하려면 제품 코드에 어떤 버그가 있어야 하나?"** 답이 없으면 지운다.

```ts
// 나쁨: 프레임워크(zod)가 동작하는지, getter가 값을 돌려주는지 본다
test('스키마가 객체다', () => {
  expect(typeof OrderSchema.parse).toBe('function');
});
test('getId', () => {
  expect(new Order({ id: 'o1' }).id).toBe('o1');
});
```

```ts
// 좋음: 우리 규칙(정본)이 스키마에 들어갔는지 본다
test('FR-073 ① 수량이 0이면 주문 요청을 거부한다', () => {
  expect(OrderSchema.safeParse({ seatIds: [], qty: 0 }).success).toBe(false);
});
```
