# Vitest: 비동기와 시간(TA-V04~V07)

예시의 이름은 설명용이다.

## TA-V04 고정 대기와 벽시계 단언

실제로 기다리는 시험은 빠른 날엔 시간을 버리고 느린 날엔 실패한다. 이 저장소에는 단위 시험이 6초를 실제로 기다리는 곳(`services/v0-monolith/test/gateway-regression.test.ts`)과 종료 시간을 좁은 범위로 단언하는 곳(`packages/platform/test/grpc-server.test.ts`)이 있다. 새 시험은 따라 하지 않는다.

```ts
// 나쁨: 6초를 진짜로 기다리고, 걸린 시간을 벽시계로 잰다
test('유휴 연결은 5초 뒤 닫힌다', async () => {
  const conn = await open();
  await new Promise((r) => setTimeout(r, 6_000));
  expect(conn.closed).toBe(true);

  const t = Date.now();
  await server.shutdown();
  expect(Date.now() - t).toBeLessThan(1_100);
});
```

```ts
// 좋음 1: 가짜 시계로 시간을 앞당긴다. 경계 직전과 경계를 본다
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
afterEach(() => { vi.useRealTimers(); });

test('GW-T04 ① 유휴 4,999ms에는 열려 있다', async () => {
  const conn = await open();
  await vi.advanceTimersByTimeAsync(4_999);
  expect(conn.closed).toBe(false);
});
test('GW-T04 ② 유휴 5,000ms에 닫힌다', async () => {
  const conn = await open();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(conn.closed).toBe(true);
});
```

```ts
// 좋음 2: 대기를 주입하고, 몇 ms를 기다리려 했는지만 기록한다(keyed-consumer.test.ts의 모양)
test('K-T09 ① 연결 오류면 200ms, 400ms로 늘려 다시 시도한다', async () => {
  const sleeps: number[] = [];
  const c = makeConsumer({ sleep: async (ms) => { sleeps.push(ms); }, failTimes: 2 });
  await c.run();
  expect(sleeps).toStrictEqual([200, 400]);
});
```

조건이 언젠가 참이 될 때까지 기다려야 하면 고정 대기 대신 `vi.waitFor`나 `expect.poll`을 쓴다.

```ts
await expect.poll(() => consumer.lag(), { timeout: 2_000 }).toBe(0);
```

## TA-V05 `await` 빠진 비동기 호출

Vitest 5는 `await` 없는 비동기 **단언**은 실패로 바꿨지만, `await` 없는 **일반 호출**은 그대로 둔다. 이 저장소에는 `no-floating-promises` 린트가 시험에 걸려 있지 않다.

```ts
// 나쁨: save가 끝나기 전에 단언이 돈다. 거부가 나도 시험은 이미 끝났다
test('저장', async () => {
  repo.save(order);
  expect(await repo.get(order.id)).toStrictEqual(order);
});
```

```ts
// 좋음
test('O-T02 ① 저장한 주문을 그대로 읽는다', async () => {
  await repo.save(order);
  await expect(repo.get(order.id)).resolves.toStrictEqual(order);
});
```

`forEach` 안의 `async` 콜백도 기다려지지 않는다. `for...of` + `await`이나 `await Promise.all(xs.map(...))`을 쓴다.

## TA-V06 가짜 시계 누수

```ts
// 나쁨: 시험 안에서 켜고 끄지 않는다. 같은 파일의 뒤 시험(실제 소켓을 쓰는)이 멈춘다
test('만료', async () => {
  vi.useFakeTimers();
  /* ... */
});
```

```ts
// 좋음: 켜고 끄는 짝을 beforeEach/afterEach에 둔다. 필요한 것만 가짜로(services/payment-svc/test/pg-channel-sync.test.ts)
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] }); });
afterEach(() => { vi.useRealTimers(); });
```

`toFake`를 좁히면 `queueMicrotask`·`nextTick`처럼 Promise 처리에 쓰는 것까지 멈추는 사고를 막는다.

## TA-V07 처리 안 된 거부, 열린 핸들

```ts
// 나쁨: 서버와 타이머를 닫지 않는다. 시험은 끝났는데 프로세스가 끝나지 않거나, 다음 파일에서 포트가 겹친다
test('응답', async () => {
  const srv = await startServer();
  /* ... */
});
```

```ts
// 좋음: 연 것은 그 시험에서 닫는다(onTestFinished는 그 시험이 끝나면 돈다)
test('H-T03 ① 상태 확인은 200을 돌려준다', async () => {
  const srv = await startServer();
  onTestFinished(() => srv.close());
  /* ... */
});
```

설정의 `dangerouslyIgnoreUnhandledErrors`로 처리 안 된 거부를 숨기지 않는다. 거부가 기대되는 동작이면 `rejects`로 단언한다.
