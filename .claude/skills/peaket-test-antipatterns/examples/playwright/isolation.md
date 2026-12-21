# Playwright: 격리와 로그인(TA-P07·P08)

예시의 화면·계정 이름은 설명용이다. 시험 계정은 저장소의 시드 파일에 있는 것만 쓰고, 비밀번호를 스펙에 적지 않는다.

## TA-P07 `page` 공유와 순서 의존

```js
// 나쁨: 모듈 변수로 page를 나눠 쓰고, 앞 시험이 만든 상태에 뒤 시험이 기댄다
let page;
test.describe.configure({ mode: 'serial' });
test.beforeAll(async ({ browser }) => { page = await browser.newPage(); });

test('좌석을 고른다', async () => { await page.getByRole('button', { name: 'A-1' }).click(); });
test('결제한다', async () => { await page.getByRole('button', { name: '결제하기' }).click(); }); // 혼자 돌리면 실패
```

```js
// 좋음: 시험마다 픽스처의 새 page를 받고, 필요한 앞 상태는 API·시드로 만든다
test('PAY-T03 ① 고른 좌석으로 결제 화면에 들어간다', async ({ page, request }) => {
  const hold = await request.post('/v1/test-support/holds', { data: { seatId: uniqueSeat() } });
  await page.goto(`/checkout?hold=${(await hold.json()).id}`);
  await expect(page.getByRole('heading', { name: '결제' })).toBeVisible();
});
```

여러 탭·여러 사용자가 한 시나리오인 시험(대기실 다중 탭)은 한 시험 안에서 `context.newPage()`로 탭을 만든다. 시험을 나눠 `serial`로 잇지 않는다.

## TA-P08 매 시험 UI 로그인, 같은 계정·같은 좌석

```js
// 나쁨: 모든 시험이 로그인 화면을 지난다(느리고, 로그인 화면이 바뀌면 전부 깨진다).
// 모든 워커가 같은 계정·같은 좌석을 써 병렬로 돌면 서로 막는다
test.beforeEach(async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('이메일').fill('fan1@example.test');
  await page.getByLabel('비밀번호').fill('...');
  await page.getByRole('button', { name: '로그인' }).click();
});
test('A-1 홀드', async ({ page }) => { /* 늘 'A-1' */ });
```

```js
// 좋음: 로그인은 준비 프로젝트에서 한 번 하고 storageState로 넘긴다
// playwright.<묶음>.config.mjs
projects: [
  { name: 'setup', testMatch: /auth\.setup\.mjs/ },
  { name: 'chromium', use: { storageState: 'reports/.auth/fan.json' }, dependencies: ['setup'] },
],
```

```js
// 워커마다 다른 계정·좌석을 쓴다
test('S-T23 ① 빈 좌석을 잡는다', async ({ page }, testInfo) => {
  const seat = `A-${testInfo.parallelIndex + 1}`;
  await page.goto('/events/e1/seats');
  await page.getByRole('button', { name: `${seat} 좌석` }).click();
  await expect(page.getByRole('status')).toHaveText(`${seat} 좌석을 잡았어요`);
});
```

로그인 화면 자체를 시험하는 스펙만 UI로 로그인한다.
