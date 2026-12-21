# 공통: 타입 탈출(TA-C07)

예시의 함수·모듈 이름은 설명용이다. 실제 이름은 그 묶음의 코드를 본다.

타입 검사는 "가짜가 진짜와 같은 모양인가"를 공짜로 확인해 주는 유일한 자동 장치다. `as unknown as`, `as any`, 타입 인자 없는 `vi.fn()`, `@ts-expect-error`는 그 장치를 끈다. 진짜 포트에 메서드가 늘거나 인자 모양이 바뀌어도 가짜는 옛 모양 그대로 컴파일되고, 시험은 옛 계약으로 통과한다.

## 부분 객체를 강제로 끼우기

```ts
// 나쁨: 포트에 메서드가 셋인데 하나만 만들고 형 변환으로 끼웠다.
// 진짜 SaleStore.get이 Promise<Sale | null>로 바뀌어도 이 가짜는 계속 컴파일된다
const store = { get: vi.fn().mockResolvedValue({ id: 's1' }) } as unknown as SaleStore;
```

```ts
// 좋음 1: 이미 있는 짝 가짜 어댑터를 쓴다
import { MemorySaleStore } from '../src/modules/catalog/adapters/memory-sale-store.js';
const store = new MemorySaleStore();
await store.put(saleFixture({ id: 's1' }));
```

```ts
// 좋음 2: 시험에만 필요한 작은 가짜는 satisfies로 포트 전체를 채운다.
// 포트에 메서드가 늘면 여기서 컴파일 오류가 난다
const store = {
  get: async (id) => (id === 's1' ? saleFixture({ id }) : null),
  put: async () => {},
  list: async () => [],
} satisfies SaleStore;
```

## 타입 없는 `vi.fn()`

```ts
// 나쁨: 반환형이 any라 무엇을 돌려줘도 컴파일된다
const sendMail = vi.fn();
sendMail.mockResolvedValue('ok'); // 진짜는 Promise<{ messageId: string }>
```

```ts
// 좋음: 진짜 함수 타입에 묶는다
import type { sendMail as SendMail } from '../src/modules/notify/application/notification-sender.js';
const sendMail = vi.fn<typeof SendMail>();
sendMail.mockResolvedValue({ messageId: 'm-1' }); // 모양이 다르면 컴파일 오류
```

이미 `vi.mock`한 모듈의 함수는 `vi.mocked(fn)`으로 타입을 되찾는다.

## 타입이 풀린 `vi.mock` 팩토리

```ts
// 나쁨: Record<string, unknown>으로 받아 팩토리의 반환 모양을 아무도 검사하지 않는다
vi.mock('../src/modules/booking/index.js', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  return { ...real, PaymentResults: FakePaymentResults };
});
```

```ts
// 좋음: import() 꼴로 쓰면 importOriginal과 반환 모양이 진짜 모듈 타입으로 묶인다
vi.mock(import('../src/modules/booking/index.js'), async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, PaymentResults: FakePaymentResults satisfies typeof real.PaymentResults };
});
```

(같은 서비스의 다른 모듈 공개 면을 가짜로 바꾸는 것 자체가 mock-policy.md 2절의 금지다. 위 예는 타입 묶는 법만 보여 준다.)

## `page.evaluate`의 any(Playwright)

```js
// 나쁨: 반환값이 any이고, 내부 전역을 단언해 사용자 관점과도 멀다
const n = await page.evaluate(() => window.__queueState.position);
expect(n).toBeTruthy();
```

```js
// 좋음: 사용자가 보는 것을 단언한다
await expect(page.getByRole('status', { name: '내 순번' })).toHaveText('1,204번째');
```

## 예외

정말로 형 변환이 필요한 자리(예: 일부러 잘못된 입력을 넣어 거부를 보는 시험)는 표기를 단다.

```ts
// type-escape: 계약 밖 입력(숫자 대신 글자)을 넣어 400을 보는 시험 V-T31
const bad = { qty: 'two' } as unknown as OrderRequest;
```
