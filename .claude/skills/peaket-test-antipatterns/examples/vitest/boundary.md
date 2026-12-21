# Vitest: 단위·통합 경계(TA-V08·V09)

이 저장소의 폴더 약속: 단위 시험은 `test/`, 통합 시험은 `test-int/`(실제 Postgres·Valkey·Kafka, Docker가 없으면 건너뛰지 않고 실패), 시뮬은 `test-sim/`. 단위 시험은 빠르고 결정적이어야 한다. 예시의 이름은 설명용이다.

## TA-V08 단위 시험이 실제 포트·프로세스를 띄우기

2026-11-19 조사에서 단위 시험 39개 파일이 실제 서버를 띄우고(`createServer().listen`), 5개 파일이 자식 프로세스·빌드 도구를 돌린다. 전체를 돌리면 이것들이 겹쳐 느려지고, 느려지면 시간 단언이 흔들린다. 새 시험은 늘리지 않는다.

```ts
// 나쁨(test/ 안): 진짜 HTTP 서버를 열고 진짜 소켓으로 부른다
import { createServer } from 'node:http';
test('본문 한도', async () => {
  const srv = createServer(handler).listen(0);
  const port = (srv.address() as AddressInfo).port;
  const r = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', body: 'x'.repeat(2_000_000) });
  expect(r.status).toBe(413);
});
```

```ts
// 좋음 1(test/ 안): 처리기를 메모리 주입으로 부른다(Fastify의 inject는 소켓을 열지 않는다. services/core-svc/test/event-summary.http.test.ts의 svc.http.inject)
test('V-T20 ① 1MiB를 넘는 본문은 413으로 거부한다', async () => {
  const app = await buildApp({ bodyLimit: 1_048_576 });
  onTestFinished(() => app.close());
  const r = await app.inject({ method: 'POST', url: '/', payload: 'x'.repeat(1_048_577) });
  expect(r.statusCode).toBe(413);
});
```

```ts
// 좋음 2: 실제 소켓 동작(연결 재사용, 종료 순서)이 시험 대상이면 test-int/로 옮긴다
// test-int/gateway-keepalive.int.test.ts
```

정말로 단위 시험에서 실제 포트가 필요하면 표기를 단다.

```ts
// real-time: 운영체제 소켓 닫힘 순서는 메모리 주입으로 재현되지 않는다 GW-T04
```

## TA-V09 통합 시험의 공유 데이터

통합 설정 14개 중 `fileParallelism: false`는 하나뿐이다. 나머지는 파일이 병렬로 돌며 같은 DB를 쓸 수 있다. 직렬로 돌려도 앞 시험의 찌꺼기는 남는다.

```ts
// 나쁨: 고정 키를 쓰고 지우지 않는다. 다른 파일·다음 실행과 겹친다
test('홀드', async () => {
  await valkey.set('seat:A-1', 'u1');
  /* ... */
});
```

```ts
// 좋음: 실행마다 고유 이름공간을 쓰고, 그 이름공간만 지운다
const ns = `t:${crypto.randomUUID()}`;
afterAll(async () => { await deleteByPrefix(valkey, ns); });

test('S-T23 ① 홀드 키에 600초 수명이 붙는다', async () => {
  const store = new ValkeySeatStore(valkey, { prefix: ns });
  await store.hold('A-1', 'u1', 600);
  expect(await valkey.ttl(`${ns}:seat:A-1`)).toBe(600);
});
```

Postgres는 시험마다 고유 스키마나 고유 ID(공연·회차 ID)를 쓰고, 그 ID로 범위를 좁혀 단언한다(`count(*)` 전체 대신 `where event_id = $1`).
