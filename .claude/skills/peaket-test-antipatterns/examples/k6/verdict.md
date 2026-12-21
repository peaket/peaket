# k6: 판정(TA-K05·K06)

k6에서 합격·불합격을 정하는 것은 **기준선(thresholds)뿐**이다. `check()`는 기록만 남기고 끝 코드를 바꾸지 않는다.

## 이 저장소의 사정을 먼저 안다

- Before 측정은 합격·불합격을 정하지 않는다는 문서 의도에 맞춰, 기준선이 전부 `count>=0`·`rate>=0`·`max>=0`(지표를 요약에 남기려는 필터)이다(`scenarios/common.js`의 `baseOptions`).
- `loadtest/run.mjs`는 k6 끝 코드 99(기준선 실패)를 **정상으로 취급한다**(`o.exit !== 0 && o.exit !== 99`만 실패).
- 결과 판정기(`loadtest/runner/results.mjs`)는 늘 `--verdict baseline`을 넘긴다.

그래서 **새 시나리오에 진짜 합격 기준을 넣어도 지금은 아무것도 막지 않는다.** 이 사실을 모르고 "기준선을 넣었으니 게이트다"라고 적으면 거짓 통과다. 기존 의도(`>=0`)를 깨지 말고, 아래 표기로 뜻을 밝힌다.

## TA-K05 기준선의 뜻을 밝히지 않기

```js
// 나쁨: 진짜 기준과 기록용 필터가 섞여 있고, 어느 것이 합격 기준인지 아무도 모른다.
// 이 rate<0.001은 실패해도 run.mjs가 99를 무시해 초록이다
options.thresholds = {
  'http_req_failed{route:hold}': ['rate<0.001'],
  'http_reqs{route:hold}': ['count>=0'],
};
check(res, { 'hold 200': (r) => r.status === 200 }); // 실패해도 끝 코드는 0
```

```js
// 좋음: 줄마다 뜻을 표기한다
options.thresholds = {
  // gate: NFR-003 홀드 실패율 0.1% 미만. run.mjs가 끝 코드 99를 무시하므로 결과 요약에서 따로 확인한다(계획 파일에 적음)
  'http_req_failed{route:hold}': ['rate<0.001'],
  // metric-only: 요약에 요청 수를 남기려는 필터
  'http_reqs{route:hold}': ['count>=0'],
  // gate: check 실패율도 기준선으로 묶는다(check만으로는 끝 코드가 바뀌지 않는다)
  checks: ['rate>0.999'],
};
```

`// gate`를 단 기준선이 있으면, 시험 담당은 **결과 요약(`summary.json`)에서 그 기준선이 통과했는지 직접 확인하고** 계획 파일 '시험 결과' 절에 적는다. `run.mjs`가 99를 실패로 바꾸는 일은 도구 변경이라 시험 담당 몫이 아니다(조사 보고서 우선순위 8). 주석과 코드가 다르면 안 된다(예: 주석은 `exec.test.abort`를 말하는데 코드는 `verdict:'empty'`만 남기는 `v1-search.js`).

빈 결과가 '통과'로 새지 않게 한다(정본 §8.6 '자주 놓친 결함': SKIPPED·0건).

```js
// gate: 검색 결과가 한 건도 없으면 측정이 무의미하다
'search_ok': ['count>0'],
```

## TA-K06 표본 수·통계·뭉치기

```js
// 나쁨: 평균만 보고, 다른 요청(가벼운 조회와 무거운 홀드)을 한 지표로 뭉쳤다. 같은 키를 두 번 적어 앞 것이 사라졌다
thresholds: {
  http_req_duration: ['avg<200'],
  http_req_duration: ['p(95)<300'],
}
```

```js
// 좋음: 경로 태그로 나누고 p95·p99를 함께 본다. 키는 한 번만
http.post(`${BASE}/v1/holds`, body, { tags: { route: 'hold' } });

thresholds: {
  // gate: 값은 정본에서 가져온다(예: NFR-003 홀드 p99.9 150ms. scenarios/common.js 주석 참고). 아래 숫자는 모양 예시다
  'http_req_duration{route:hold}': ['p(95)<100', 'p(99.9)<150'],
  'http_req_duration{route:search}': ['p(95)<300'], // gate: 정본의 검색 지연 목표
}
```

p99는 표본이 적으면 의미가 없다. 표본 300건의 p99는 "세 번째로 느린 요청"일 뿐이다. p99를 판정에 쓰려면 그 경로 요청 수가 충분한지(예: 1만 건 이상) 결과 요약의 `count`로 확인하고 적는다. p99.9는 10만 건 이상이 필요하다.
