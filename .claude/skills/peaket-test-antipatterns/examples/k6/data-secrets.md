# k6: 데이터와 비밀(TA-K08)

## 비밀을 코드·로그·결과물에 남기기

```js
// 나쁨: 키를 코드에 적고, 헤더를 통째로 찍는다. 결과물(로그·요약)이 저장소나 아티팩트로 퍼진다
const SECRET = 'sk_test_2f9c...';
export function pay() {
  const r = http.post(url, body, { headers: { Authorization: `Bearer ${SECRET}` } });
  console.log(JSON.stringify(r.request.headers));
}
```

```js
// 좋음: 비밀은 실행 도구가 환경 변수로 최소한만 넣는다. 로그에는 상태·경로만
const CLIENT_KEY = __ENV.CLIENT_KEY; // 이 저장소는 envStr('CLIENT_KEY')로 읽는다
export function pay() {
  const r = http.post(url, body, { headers: { Authorization: `Bearer ${CLIENT_KEY}` }, tags: { route: 'pay' } });
  if (r.status !== 200) console.warn(`pay ${r.status}`);
}
```

- `--http-debug`를 켜지 않는다. 이 저장소의 k6 1.4.2는 그 출력에서 `Authorization`·`Cookie`를 가리지 못한다.
- 결과물에 64자리 공유 비밀·JWT·쿠키·`sim_sk_`·PEM이 없는지 이 저장소의 e2e가 훑는다(`loadtest/e2e/v0-rehearsal.e2e.mjs`). 새 결과물 파일을 더하면 그 검사 범위에 드는지 확인한다.
- 비밀 이름(`*_SECRET*`, `*_KEY*`, `*_TOKEN*`)을 새 실행 환경 파일에 더하는 일은 실행 도구 변경이다. 시험 담당이 하지 않고 계획 파일에 적는다.

## 모두 같은 사용자·같은 좌석

```js
// 나쁨: 모든 VU가 같은 사용자·같은 좌석. 실제로는 없는 락 경합, 실제보다 좋은 캐시 적중이 나온다
export function hold() {
  http.post(`${BASE}/v1/holds`, JSON.stringify({ seatId: 'A-1' }), { headers: auth('user-1') });
}
```

```js
// 좋음: 사용자·좌석을 실행 전체에서 겹치지 않게 나눈다. 정본 시나리오의 분포(인기 구역 쏠림 등)를 시드로 재현한다
import exec from 'k6/execution';
export function hold() {
  const i = MINE_FROM + (exec.scenario.iterationInTest % MINE);
  http.post(`${BASE}/v1/holds`, JSON.stringify({ seatId: seatFor(i) }), { headers: v1Headers(RUN_TAG, i, { json: true }), tags: { route: 'hold' } });
}
```

같은 좌석 경합 자체가 시험 대상(같은 좌석에 몰리는 오픈 순간)이면, 그 의도를 시나리오 이름과 주석에 적는다.

## 실행 사이 데이터 오염

앞 실행이 남긴 홀드·주문·대기열이 다음 실행의 결과를 바꾼다. 실행마다 고유 표지(`RUN_TAG`·`run_id`)로 데이터를 나누고, 끝나면 그 표지의 데이터만 정리한다(`teardown()` 또는 실행 도구의 정리 단계). 공연·회차 ID도 실행마다 새로 만든다.
