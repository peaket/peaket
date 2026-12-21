# Playwright: 접근성 검사와 성능 측정(TA-P14·P15)

예시의 이름은 설명용이다.

## TA-P14 axe 자동 검사만 믿기

axe(접근성 자동 검사 도구)는 규칙 일부만 판정한다. 키보드 함정, 포커스 순서, 화면 낭독기가 읽는 차례는 판정하지 못한다. 이 저장소는 axe를 Chromium에서만 돌린다(`playwright.ds.config.mjs`의 의도).

```js
// 나쁨: 태그 없이 전체 규칙, 귀찮은 규칙은 끄고, 위반 배열을 통째로 스냅샷
const r = await new AxeBuilder({ page }).disableRules(['color-contrast', 'region']).analyze();
expect(r.violations).toMatchSnapshot();
```

```js
// 좋음: 정본의 기준(WCAG 2.1 AA) 태그로 좁히고, 위반은 0을 단언한다. 예외는 까닭과 ID를 적는다
await expect(page.getByRole('main')).toBeVisible(); // 검사 전에 화면이 다 그려졌는지
const r = await new AxeBuilder({ page })
  .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
  // color-contrast: 브랜드 그라데이션 위 흰 글은 디자인 정본 예외(A11Y-T09)
  .exclude('[data-brand-hero]')
  .analyze();
expect(r.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toStrictEqual([]);
```

키보드 동작은 따로 시험한다.

```js
test('A11Y-T03 ① Tab으로 좌석 선택 → 결제 버튼까지 간다', async ({ page }) => {
  await page.goto('/events/e1/seats');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: /좌석$/ }).first()).toBeFocused();
  // ... 정본의 포커스 순서대로
});
```

(여기 `first()`는 "첫 포커스가 좌석 버튼 중 하나"를 보는 것이라 엄격 모드를 덮는 용도가 아니다.)

화면 낭독기·실기기 판정은 정본 장부의 '사람 확인'이다. 자동 시험으로 대신 통과시키지 않는다.

## TA-P15 성능 점수 한 번 측정

```js
// 나쁨: 랩 점수를 한 번 재서 기준과 견준다. 측정 잡에 trace까지 켜 숫자가 오염된다
use: { trace: 'on' },
const score = await lighthouse(url);
expect(score.performance).toBeGreaterThan(0.9);
```

```js
// 좋음: 여러 번 재 중앙값을 쓰고, 날짜가 다른 절대값 대신 같은 실행의 이전 기준과 견준다. 측정 잡은 trace를 끈다
use: { trace: 'off' },
const runs = [];
for (let i = 0; i < 5; i++) runs.push(await measureLcp(page, url));
const median = runs.sort((a, b) => a - b)[2];
expect(median).toBeLessThanOrEqual(baseline.lcpMs * 1.05);
```

첫 JS 예산처럼 결정적인 값(바이트 수)은 한 번 재도 된다(`tools/web-checks/budgets/js.spec.mjs`). 시간처럼 흔들리는 값만 여러 번 잰다.
