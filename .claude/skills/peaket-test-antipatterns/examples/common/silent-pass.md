# 공통: 조용한 통과(TA-C05·C06)

## TA-C05 0개 실행과 영구 skip

시험이 하나도 돌지 않아도 끝 코드 0이면 CI는 초록이다. 이 저장소의 Vitest는 `passWithNoTests: false`로 막혀 있지만, Playwright의 제목 `grep` 프로젝트(`playwright.reflow.config.mjs`)와 데이터로 시험을 만드는 반복문은 막혀 있지 않다.

```js
// 나쁨: 자료가 비면 test.each가 0개를 만들고 조용히 끝난다
const cases = loadCases('fixtures/seat-rules.json'); // 파일 경로가 바뀌면 []
test.each(cases)('$name', ({ input, expected }) => {
  expect(judge(input)).toBe(expected);
});
```

```js
// 좋음: 자료 수를 먼저 못 박는다(tools/web-checks/ds/stories.mjs의 "이야기 0개면 throw"와 같은 생각)
const cases = loadCases('fixtures/seat-rules.json');
test('S-T50 자료 표가 비지 않았다', () => {
  expect(cases.length).toBe(12); // 정본 표의 행 수
});
test.each(cases)('S-T50 ① $name', ({ input, expected }) => {
  expect(judge(input)).toBe(expected);
});
```

영구 `skip`은 아무도 다시 켜지 않는다.

```ts
// 나쁨
test.skip('환불 경쟁', async () => { /* ... */ });
```

```ts
// 좋음(조건부일 때만): 까닭·기한·ID를 단다. 기한이 지나면 지우거나 다시 정한다
// skip-until: 2026-12-15 webkit은 Web Locks 미지원(HOT-348) HOT-348
test.skip(browserName === 'webkit', 'webkit Web Locks 미지원');
```

할 수 없는 시험은 skip으로 남기지 말고, 정본 §8.6 완성 장부의 '미검증'으로 사유와 함께 적는다.

## TA-C06 재시도·시간 한도로 덮기

재시도로 통과한 시험을 '통과'로 세면 경쟁 조건(동시에 돌 때만 나는 결함)이 제도적으로 숨는다. 시간 한도를 올리는 것은 처방이 아니라 증상의 기록이다(`packages/contracts/vitest.config.mjs`의 혼자 0.4초 → CI 5.5초 → 한도 30초).

```ts
// 나쁨
test('대기열 진입', { retry: 3, timeout: 30_000 }, async () => { /* ... */ });
```

```ts
// 좋음: 느린 원인(실제 대기, 공유 포트, 다른 시험의 찌꺼기)을 찾아 없앤다
test('Q-T05 ① 진입 요청은 순번을 돌려준다', async () => {
  const q = harness({ sleep: recordOnly }); // 실제로 쉬지 않는다
  await expect(q.enter('u1')).resolves.toStrictEqual({ position: 1 });
});
```

정말로 환경 흔들림이 피할 수 없는 잡(대기실·reflow)은 **설정에서** `retries: 1`만, 그 잡에만 준다. 시험 담당이 시험 하나에 `retry`를 달지 않는다. 결과 보고서의 `flaky` 수를 계획 파일에 적는다.
