# k6: 부하 모델(TA-K01)

k6 시나리오는 `loadtest/scenarios/*.js`에 있고 `loadtest/run.mjs`가 돌린다. k6 스크립트는 자바스크립트라 타입 검사가 없고 린트 범위 밖이다. 이 저장소는 이미 도착률 실행기(open model)를 쓴다. 새 시나리오도 그 모양(`openPhases`, `baseOptions`)을 따른다.

> 용어
> - **가상 사용자(VU)**: 사람 한 명이 아니라 스크립트를 되풀이해 도는 작업 칸.
> - **도착률**: 1초에 새로 시작하는 작업 수. 실제 손님은 서버가 느려져도 계속 온다.
> - **닫힌 모델**: VU 수를 고정해 앞 요청이 끝나야 다음 요청을 보내는 방식. 서버가 느려지면 부하가 스스로 줄어 "버틴 것처럼" 보인다.

## 닫힌 모델로 도착률 흉내

```js
// 나쁨: VU 2,000개를 고정했다. 응답이 1초에서 3초로 느려지면 실제 요청률은 2,000/s에서 약 667/s로 떨어진다.
// 결과는 "2,000명이 와도 버텼다"로 잘못 읽힌다
export const options = {
  scenarios: { hold: { executor: 'constant-vus', vus: 2000, duration: '5m' } },
};
```

```js
// 좋음: 도착률을 고정한다. 서버가 느려지면 VU가 더 필요해지고, 모자라면 dropped_iterations로 드러난다
export const options = {
  scenarios: {
    hold: {
      executor: 'constant-arrival-rate',
      rate: 2000,
      timeUnit: '1s',
      duration: '5m',
      preAllocatedVUs: 500, // 미리 띄워 두는 작업 칸. 모자라면 maxVUs까지 늘린다
      maxVUs: 3000,
      exec: 'hold',
    },
  },
};
```

이 저장소에서는 예열·본구간을 함께 만드는 `openPhases(...)`와 공통 기준선을 붙이는 `baseOptions(...)`를 쓴다(`scenarios/v1-seat-hold.js`).

## `rps` 옵션

```js
// 나쁨: 전역 rps는 요청을 늦춰 보낼 뿐 도착률을 정하지 않는다. 막힌 요청 시간은 결과 지표에 섞인다
export const options = { vus: 1000, duration: '5m', rps: 2000 };
```

도착률은 실행기(`*-arrival-rate`)로만 정한다.

## "VU 수 = 동시 접속자"로 읽기

VU 500개로 2,000/s를 냈다고 "동시 접속 500명"이 아니다. 100만 동시 접속처럼 연결 수 자체가 목표면, 연결을 유지하는 시나리오(실시간 게이트웨이 `gw.js`)에서 열린 연결 수를 따로 잰다. 요청률 목표와 연결 수 목표를 한 지표로 섞지 않는다.
