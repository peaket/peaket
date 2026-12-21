# k6: VU 실행 모델·시드·sleep(TA-K02~K04)

k6는 VU마다 스크립트 사본을 따로 만든다. **VU끼리 변수를 나눠 쓰지 않는다.** `setup()`이 돌려준 값도 VU마다 복사본이다. 분산 실행(발생기 여럿)이면 `setup()`이 발생기마다 돈다(이 저장소의 BAT-025 결함이 그것이었다).

## TA-K02 init 단계의 무거운 준비, VU 공유 상태 가정

```js
// 나쁨: 맨 위(init)에서 큰 파일을 읽고 가공한다. VU가 1,000개면 1,000번 읽고 메모리도 1,000배.
// counter는 VU마다 따로라 "전체에서 몇 번째"가 아니다
const users = JSON.parse(open('./users.json')).map((u) => ({ ...u, token: sign(u) }));
let counter = 0;
export function hold() {
  const me = users[counter++ % users.length]; // VU마다 0부터 → 모든 VU가 같은 사용자를 쓴다
}
```

```js
// 좋음: SharedArray는 한 번 읽어 모든 VU가 읽기 전용으로 나눠 본다.
// 사용자 몫은 실행 전체에서 겹치지 않는 번호로 고른다
import { SharedArray } from 'k6/data';
import exec from 'k6/execution';

const users = new SharedArray('users', () => JSON.parse(open('./users.json')));

export function hold() {
  const i = exec.scenario.iterationInTest; // 시나리오 전체에서 겹치지 않는 반복 번호
  const me = users[i % users.length];
  /* ... */
}
```

발생기를 나누면 사용자 몫도 나눈다. 이 저장소는 `segmentUsers(USERS, __ENV.K6_EXECUTION_SEGMENT)`로 이 발생기의 몫 `[MINE_FROM, MINE_TO)`를 구하고, 몫이 비면 `setup()`에서 멈춘다(`scenarios/v1-seat-hold.js`). 새 시나리오도 그 모양을 따른다.

## TA-K03 시드 없는 난수

2026-11-19 조사에서 `Math.random()` 13곳, 시드 입력이 없다. `docs/devops.md`는 고정 시드를 요구한다. 시드가 없으면 같은 실행을 다시 만들 수 없어 "느려졌다"가 코드 탓인지 좌석 분포 탓인지 가릴 수 없다.

```js
// 나쁨
export function hold() {
  const seat = seats[Math.floor(Math.random() * seats.length)];
}
```

```js
// 좋음: init 또는 VU 진입점에서 시드를 건다(setup() 안에서 걸면 VU의 Math.random에 먹지 않는다).
// 시드는 결과(run.json·notes)에 남긴다
import { randomSeed } from 'k6';

const SEED = Number(__ENV.SEED ?? 20261201);
randomSeed(SEED);

export function hold() {
  const seat = seats[Math.floor(Math.random() * seats.length)];
}
```

시드를 바꾸면 좌석 분포가 바뀌므로 이전 기준선과 견줄 때는 같은 시드를 쓴다.

## TA-K04 sleep 오용

```js
// 나쁨: 준비가 끝났는지 모르니 2초씩 쉬며 다시 묻는다. 쉬는 시간이 반복 시간에 섞이고, 도착률 실행기에서는 VU만 더 잡아먹는다
for (let k = 0; k < 10; k++) {
  const r = http.get(`${BASE}/v1/queues/${EVENT}/me`);
  if (r.json('state') === 'ADMITTED') break;
  sleep(2);
}
```

```js
// 좋음: 의도한 대기(사람이 좌석을 쥐고 있는 시간)만 sleep으로 두고 주석에 정본 근거를 적는다.
// 준비 대기는 setup()에서 끝내거나, 다시 묻는 횟수·까닭을 지표로 남긴다
import { Counter } from 'k6/metrics';
const prepRetries = new Counter('prep_retries');

export function hold() {
  const r = holdSeat();
  sleep(HOLD_KEEP_S); // 홀드 유지: 사용자가 좌석을 쥐고 결제 화면에 머무는 시간(정본 시나리오 값)
  release(r);
}
```

도착률 실행기에서 반복 끝의 `sleep`은 부하를 낮추지 않고 VU만 묶는다. 넣지 않는다.
