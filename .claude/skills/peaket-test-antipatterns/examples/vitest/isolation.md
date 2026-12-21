# Vitest: 격리(TA-V01~V03)

Vitest는 **파일끼리만** 격리한다. 한 파일 안의 시험은 모듈 상태와 전역 객체를 나눠 쓰고, DB·포트·임시 폴더는 아무도 격리해 주지 않는다. 그래서 격리 위반은 "혼자 돌리면 통과, 같이 돌리면 실패"로 나타난다. 예시의 이름은 설명용이다.

## TA-V01 파일 스코프 가변 상태, `beforeAll` 픽스처 변경

```ts
// 나쁨: 모듈 수준 let과 beforeAll로 만든 저장소를 시험들이 함께 바꾼다.
// 두 번째 시험은 첫 번째 시험이 남긴 홀드 때문에 통과하거나 실패한다
let store: MemorySeatStore;
beforeAll(() => { store = new MemorySeatStore(); });

test('잡는다', async () => { await store.hold('A-1', 'u1', 600); /* ... */ });
test('빈 좌석 수', async () => { expect(await store.freeCount()).toBe(99); });
```

```ts
// 좋음: 만드는 함수(harness)로 시험마다 새로 만든다(packages/platform/test/keyed-consumer.test.ts의 모양)
function harness(o: { seats?: number } = {}) {
  const store = new MemorySeatStore({ seats: o.seats ?? 100 });
  return { store };
}

test('S-T23 ① 잡으면 빈 좌석이 하나 준다', async () => {
  const { store } = harness();
  await store.hold('A-1', 'u1', 600);
  expect(await store.freeCount()).toBe(99);
});
```

`beforeAll`은 비싸고 **바뀌지 않는** 자원(컨테이너 연결, 읽기 전용 자료)에만 쓴다. 시험 순서 의존을 찾으려면 `vitest run --sequence.shuffle --sequence.seed=<고정값>`으로 돌려 본다.

## TA-V02 환경 변수·전역 오염

```ts
// 나쁨: 되돌리지 않는다. 같은 파일의 뒤 시험이 운영 모드로 돈다
test('운영 모드에서는 디버그 헤더를 끈다', () => {
  process.env.NODE_ENV = 'production';
  globalThis.fetch = vi.fn() as any;
  /* ... */
});
```

```ts
// 좋음: stub 도구로 바꾸고 afterEach에서 모두 되돌린다
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('V-T08 ① 운영 모드에서는 디버그 헤더를 끈다', () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubGlobal('fetch', vi.fn<typeof fetch>());
  /* ... */
});
```

## TA-V03 실제 시계·난수·로케일

```ts
// 나쁨: 오늘 날짜·실제 난수에 따라 결과가 바뀐다. 자정이나 월말에만 실패한다
test('예매 마감', () => {
  const sale = makeSale({ closesAt: new Date(Date.now() + 1000) });
  expect(isOpen(sale)).toBe(true);
  expect(pickWinner(['a', 'b', 'c'])).toBeDefined();
});
```

```ts
// 좋음: 시각과 난수를 주입한다. 경계 직전과 경계를 둘 다 본다
const T0 = Date.parse('2026-12-01T10:00:00+09:00');

test('S-T31 ① 마감 1ms 전에는 열려 있다', () => {
  const sale = makeSale({ closesAt: T0 });
  expect(isOpen(sale, { now: () => T0 - 1 })).toBe(true);
});
test('S-T31 ② 마감 시각 정각에는 닫혀 있다', () => {
  const sale = makeSale({ closesAt: T0 });
  expect(isOpen(sale, { now: () => T0 })).toBe(false);
});
test('Q-T12 ① 같은 시드면 같은 당첨자를 고른다', () => {
  expect(pickWinner(['a', 'b', 'c'], { seed: 42 })).toBe(pickWinner(['a', 'b', 'c'], { seed: 42 }));
});
```

글자 정렬·날짜 형식은 로케일과 시간대를 명시한다(`Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul' })`). CI 컴퓨터의 기본 시간대는 UTC일 수 있다.
