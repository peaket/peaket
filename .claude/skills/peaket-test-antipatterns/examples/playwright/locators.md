# Playwright: 찾기와 단언 대상(TA-P01·P02)

Playwright 스펙은 `tools/web-checks/**/*.spec.mjs`에 있다. 자바스크립트라 타입 검사가 없고 뿌리 린트 밖이다. 아래 규칙은 자동으로 잡히지 않으니 스스로 지킨다. 이 저장소는 이미 `getByRole`이 중심이다(230회 대 `.locator(` 87회). 예시의 화면 이름은 설명용이다.

## TA-P01 깨지기 쉬운 선택자

```js
// 나쁨: DOM 구조에 묶였다. 감싸는 div 하나만 늘어도 깨지고, 목록 순서가 바뀌면 엉뚱한 좌석을 누른다
await page.locator('div.seat-grid > div:nth-child(3) > button').click();
await page.locator('//section[2]//button').click();
await page.getByRole('button').first().click(); // 엄격 모드 위반(여러 개)을 first()로 덮었다
```

```js
// 좋음: 사용자가 보는 역할과 이름으로 찾는다. 여러 개면 이름·글로 좁힌다
await page.getByRole('button', { name: 'A구역 3열 7번' }).click();
await page.getByRole('listitem').filter({ hasText: '12월 1일 19:00' }).getByRole('button', { name: '선택' }).click();
```

역할·이름으로 찾을 수 없는 요소(캔버스 좌석맵 등)만 `data-testid`를 쓴다. `data-testid`를 더하는 일은 화면 코드(`apps/`) 변경이므로 구현 담당 몫이다.

```js
await page.getByTestId('seatmap-canvas').click({ position: { x: 120, y: 80 } });
```

`getByText`는 문구가 바뀌면 깨지고 같은 글이 여러 곳에 있으면 엄격 모드에 걸린다. 버튼·링크·제목은 `getByRole(…, { name })`을 먼저 쓴다.

## TA-P02 CSS 클래스·내부 상태 단언

```js
// 나쁨: 디자인 클래스 이름과 내부 전역에 묶였다. 사용자에게 어떻게 보이는지는 확인하지 않는다
await expect(page.locator('.queue-panel')).toHaveClass(/is-active/);
const state = await page.evaluate(() => window.__queue.state);
expect(state).toBe('ADMITTED');
```

```js
// 좋음: 사용자가 보는 글·역할·상태로 단언한다
await expect(page.getByRole('status')).toHaveText('입장 차례입니다');
await expect(page.getByRole('button', { name: '좌석 선택하기' })).toBeEnabled();
```

내부 상태를 꼭 봐야 하는 시험(예: 여러 탭의 Web Locks 소유자)은 그 값이 화면에 드러나지 않는 까닭을 주석에 적고, `page.evaluate`의 반환값을 정확한 값으로 단언한다(`toBeTruthy` 금지, TA-C01).
