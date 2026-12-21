# Playwright: 기다리기(TA-P03~P06)

Playwright는 동작 전에 스스로 기다리고(누를 수 있을 때까지), `expect(locator)` 단언은 조건이 맞을 때까지 다시 확인한다. 고정 대기는 이 설계를 끈다. 2026-11-19 조사에서 고정 대기 26줄(대기실 다중 탭 한 파일에 15건, 최대 16초)과 `networkidle` 22줄이 있었다. 같은 파일에 더 나은 `expect.poll`이 이미 26곳 있다. 예시의 화면 이름은 설명용이다.

## TA-P03 `waitForTimeout`과 `networkidle`

```js
// 나쁨: 빠른 날엔 6초를 버리고, 느린 날엔 6초로 모자라 실패한다
await page.goto('/queue', { waitUntil: 'networkidle' }); // 실시간 연결(웹소켓·폴링)이 있으면 영영 안 끝나거나 너무 일찍 끝난다
await page.getByRole('button', { name: '대기열 들어가기' }).click();
await page.waitForTimeout(6_000);
expect(await page.getByRole('status').textContent()).toContain('번째');
```

```js
// 좋음: 기다릴 조건을 적는다
await page.goto('/queue');
await page.getByRole('button', { name: '대기열 들어가기' }).click();
await expect(page.getByRole('status')).toHaveText(/\d[\d,]*번째/);
```

특정 응답이 오기를 기다려야 하면 그 응답을 기다린다.

```js
const entered = page.waitForResponse((r) => r.url().endsWith('/v1/queue/enter') && r.status() === 200);
await page.getByRole('button', { name: '대기열 들어가기' }).click();
await entered;
```

화면 밖 값이 바뀌기를 기다리면 `expect.poll`을 쓴다.

```js
await expect.poll(() => page.evaluate(() => navigator.locks.query().then((q) => q.held.length))).toBe(1);
```

조건이 정말 없는 경우(CSS 애니메이션이 끝나야 캡처할 수 있는 경우)만 표기를 단다. 그래도 애니메이션은 설정의 `reducedMotion: 'reduce'`나 스크린숏의 `animations: 'disabled'`로 먼저 끈다.

```js
// fixed-wait: 서드파티 지도 타일 페이드인에 끝 신호가 없다 HOT-357
await page.waitForTimeout(300);
```

## TA-P04 수동 단언과 자체 폴링

```js
// 나쁨: isVisible()은 그 순간 한 번만 본다. 렌더가 조금 늦으면 false
expect(await page.getByRole('dialog').isVisible()).toBe(true);

// 나쁨: 손으로 만든 폴링
for (let i = 0; i < 20; i++) {
  if (await page.getByText('완료').count()) break;
  await page.waitForTimeout(500);
}
```

```js
// 좋음: 다시 확인하는 단언
await expect(page.getByRole('dialog', { name: '결제 확인' })).toBeVisible();
await expect(page.getByText('예매 완료')).toBeVisible({ timeout: 10_000 }); // 그 단언에만 한도
```

여러 단계를 묶어 다시 시도해야 하면 `expect(async () => { ... }).toPass()`를 쓴다.

## TA-P05 실제 시간을 좁게 단언하기

```js
// 나쁨: 탭을 숨기고 16초를 기다린 뒤, 신호가 1초 안에 왔는지 벽시계로 본다(tabs.spec.mjs의 모양)
await hide(page);
const hiddenAt = Date.now();
await page.waitForTimeout(16_000);
expect(firstPingAt - hiddenAt).toBeLessThan(1_000);
```

```js
// 좋음: 페이지 시계를 가짜로 바꾸고 시간을 앞당긴다
await page.clock.install({ time: new Date('2026-12-01T10:00:00+09:00') });
await page.goto('/queue');
await hide(page);
await page.clock.runFor(15_000); // 숨긴 뒤 15초(정본의 값)
await expect(page.getByRole('status')).toHaveText('잠시 자리를 비우셨어요');
```

`page.clock`은 페이지 안의 `Date`·타이머만 바꾼다. 서버 쪽 시간 한도는 서버 시험이나 통합 시험에서 가짜 시계로 본다.

## TA-P06 `force`, `await` 누락, `pause`

```js
// 나쁨
await page.getByRole('button', { name: '결제하기' }).click({ force: true }); // 가려지거나 꺼진 버튼도 누른다. 사용자는 못 누른다
page.getByRole('button', { name: '다음' }).click();                          // await 없음: 다음 줄이 먼저 돈다
expect(page.getByRole('heading')).toHaveText('좌석 선택');                     // await 없는 단언은 아무것도 확인하지 않는다
await page.pause();                                                          // CI에서 멈춘다
```

```js
// 좋음
await expect(page.getByRole('button', { name: '결제하기' })).toBeEnabled();
await page.getByRole('button', { name: '결제하기' }).click();
await page.getByRole('button', { name: '다음' }).click();
await expect(page.getByRole('heading')).toHaveText('좌석 선택');
```

`force`가 필요해 보이면 그 자체가 화면 결함(겹친 요소, 꺼진 버튼)일 수 있다. 시험으로 덮지 말고 계획 파일에 적는다.
