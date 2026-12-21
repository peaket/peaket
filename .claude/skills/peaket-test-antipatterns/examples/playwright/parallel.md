# Playwright: 매트릭스와 병렬(TA-P16)

2026-11-19 기준 설정 11개 중 10개가 `workers: 1`이다. 대기실·시각 회귀처럼 Web Locks와 실제 시간을 다루는 시험은 직렬이 의도일 수 있다. 하지만 전부 직렬이면 병렬에서만 드러나는 데이터 충돌을 볼 기회가 없다. 예시의 이름은 설명용이다.

## 직렬화·시간 한도로 덮기

```js
// 나쁨: 병렬에서 가끔 실패하니 직렬로 바꾸고 시간 한도를 올렸다. 원인(같은 좌석·같은 계정)은 그대로다
export default defineConfig({ workers: 1, fullyParallel: false, timeout: 120_000 });
```

```js
// 좋음: 시험마다 고유 데이터를 쓰게 고친다(isolation.md). 정말 한 자원을 나눠 써야 하는 시험만 그 파일에서 직렬로
test.describe.configure({ mode: 'default' });
test('S-T23 ① 빈 좌석을 잡는다', async ({ page }, testInfo) => {
  const seat = `B-${testInfo.parallelIndex + 1}`;
  /* ... */
});
```

새 설정을 만들 때 `workers: 1`을 복사해 오지 않는다. 직렬이 필요하면 까닭을 주석에 적는다.

## 모든 시험 × 모든 브라우저

```js
// 나쁨: 모든 스펙을 3엔진 × 뷰포트 4개로 돌린다(12배)
projects: ['chromium', 'firefox', 'webkit'].flatMap((b) => [320, 768, 1024, 1440].map((w) => ({ name: `${b}-${w}`, use: { browserName: b, viewport: { width: w, height: 900 } } }))),
```

```js
// 좋음: 엔진 차이가 날 수 있는 대표 흐름만 3엔진, 폭은 리플로 묶음에서만
projects: [
  { name: 'chromium', use: { browserName: 'chromium' } },
  { name: 'firefox-core', use: { browserName: 'firefox' }, testMatch: /core\/.*\.spec\.mjs/ },
  { name: 'webkit-core', use: { browserName: 'webkit' }, testMatch: /core\/.*\.spec\.mjs/ },
],
```

## 로컬과 CI 설정 차이

`webServer.reuseExistingServer: !process.env.CI`는 로컬에서 낡은 서버를 다시 쓸 수 있다. 결과가 이상하면 서버를 끄고 다시 띄우거나, CI와 같은 컨테이너로 돌린다.
