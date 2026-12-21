# k6: 발생기 유효성(TA-K07)

부하 발생기(k6를 돌리는 컴퓨터·파드)가 모자라거나 포화되면, 서버 탓이 아닌 지연이 결과에 섞인다(거짓 병목). 이 저장소는 이미 k6 문서보다 엄격한 무효 규칙이 있다: `dropped_iterations`가 1 이상이거나 발생기 CPU 80%·메모리 90%를 넘으면 그 실행은 무효(`valid: false`). 새 시나리오는 이 규칙을 끄거나 우회하지 않는다.

## `dropped_iterations` 무시

`dropped_iterations`는 도착률 실행기가 VU가 모자라 시작하지 못한 반복 수다. 0이 아니면 정해 둔 도착률을 실제로 내지 못한 것이다.

```js
// 나쁨: VU를 너무 적게 잡고, 놓친 반복을 보지 않는다. "2,000/s에서 p95 100ms"라고 적지만 실제로는 1,400/s였다
scenarios: { hold: { executor: 'constant-arrival-rate', rate: 2000, timeUnit: '1s', duration: '5m', preAllocatedVUs: 50, maxVUs: 100 } },
```

```js
// 좋음: 필요한 VU를 어림해 잡고(요청률 × 응답 시간 × 여유), 놓친 반복은 구간마다 남긴다(baseOptions가 붙인다).
// 2,000/s × 0.15s ≈ 300 → 여유를 두고 500, 최대 3,000
scenarios: { hold: { executor: 'constant-arrival-rate', rate: 2000, timeUnit: '1s', duration: '5m', preAllocatedVUs: 500, maxVUs: 3000 } },
```

결과를 적을 때는 **목표 도착률과 실제로 낸 도착률을 함께** 적는다. 실제/목표가 0.95보다 작으면 그 실행으로 결론을 내지 않는다.

## 놓친 시점의 뜻

초반에 놓친 반복은 대개 발생기 부족이고, 후반에 놓친 반복은 서버가 느려져 VU가 묶인 것일 수 있다. 둘은 다른 신호다. 무효가 나면 언제 놓쳤는지(구간별 `dropped_iterations{scenario:…}`)를 함께 적는다.

## 발생기와 서버를 같은 노드에

발생기와 시험 대상 서버가 같은 노드(컴퓨터)에서 돌면 서로 CPU를 빼앗는다. 노드를 나누는 것은 실행 도구(`loadtest/run.mjs`)의 몫이다. 새 시나리오가 노드 배치를 바꾸지 않는다.
