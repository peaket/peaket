# k6: 지표 해석과 재현성(TA-K09·K10)

## TA-K09 클라이언트 지표만으로 병목 단정

`http_req_duration`은 k6 쪽에서 잰 값이다. DNS·TCP·TLS 연결 시간은 빠지고, 발생기 안의 대기가 섞일 수 있다. 서버 처리기 시간은 로드밸런서 앞의 줄 서기 시간을 뺀다. **재는 범위(경계)가 다른 두 지표를 견주지 않는다.**

```text
나쁨: "k6 p95가 300ms이니 홀드 처리기가 느리다" (서버 지표를 안 봄)
나쁨: "k6 p95 300ms, 서버 히스토그램 p95 40ms → 260ms는 네트워크" (경계가 달라 빼기가 성립하지 않음)
```

```text
좋음: 같은 시간 창의 서버 지표(처리기 히스토그램, CPU·포화·오류)를 함께 보고,
      k6의 http_req_waiting(첫 바이트까지)과 서버 처리기 시간을 짝지어 견준다.
      자원마다 활용률(U)·포화(S)·오류(E)를 다 본다(USE 방법). 활용률이 낮아도 대기열이 차면 병목이다.
```

이 저장소는 서버 히스토그램 대조를 이미 한다. 새 시나리오는 결과에 서버 지표 출처(`server_metrics_ref`처럼 어디서 가져왔는지)를 남긴다.

## TA-K10 예열·자동 확장·반복·날짜

```js
// 나쁨: 예열 없이 처음부터 재고, 한 번 돌린 숫자로 결론, 지난주 실행의 절대값과 견준다
scenarios: { hold: { executor: 'constant-arrival-rate', rate: 2000, timeUnit: '1s', duration: '3m', preAllocatedVUs: 500 } },
```

```js
// 좋음: 예열(phase:warm)과 본구간(phase:main)을 나누고 본구간만 판정한다(openPhases·baseOptions).
// 예열 꼬리가 본구간과 겹치지 않게 여유를 둔다(v1-seat-hold.js의 WARM_GRACE_S)
const holds = openPhases({ exec: 'hold', rate: RATE, warmS: WARM_S, mainS: MAIN_S, startS: 0, preVUs: PRE_VUS, maxVUs: MAX_VUS });
```

- **자동 확장(HPA)**: 파드 수가 늘어나는 동안 잰 값은 "몇 대로 버텼나"를 말하지 못한다. 확장이 끝나기를 기다리거나(`--settle`), 확장 자체를 시험하는 실행을 따로 둔다. 결과에 시작·끝의 파드 수를 적는다.
- **반복**: 성능은 분포다. 한 번으로 결론 내지 않는다. 비교는 3회 중앙값을 기본으로 한다.
- **날짜**: 날짜가 다른 실행의 절대값을 견주지 않는다. 같은 날 옛 코드와 새 코드를 번갈아 재는 A/A·A/B 상대 비교를 쓴다(야간 비교의 `max_ratio`, Lua 비교 `loadtest/micro/lua-compare.mjs`).
- **재현 정보**: 결과에 `run_id`, 시드, k6 버전, 이미지 다이제스트, 원본 표본(`records.ndjson`)과 집계(`summary.json`)를 함께 남긴다. 성능 장부(`docs/perf-ledger/runs/<ID>/`)의 형식을 따른다.
- **부하 모양**: 급증(spike)을 시험하려면 급증으로 건다. 완만하게 올리면 다른 시험이 된다. 오르내림을 여러 번 반복하는 계단은 결과를 읽기 어렵게 한다.
- **역할**: k6를 단위·E2E 시험 대신 쓰지 않는다. 기능이 맞는지는 Vitest·Playwright가 본다. k6의 `check()`는 부하 중 오류율을 세는 용도다.
