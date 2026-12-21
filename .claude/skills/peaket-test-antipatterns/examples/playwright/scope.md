# Playwright: 시험 범위와 가짜 API(TA-P09·P10)

화면 시험은 느리고 흔들리기 쉽다. 규칙은 더 낮은 층(단위·통합)에서 훨씬 싸게 본다. 예시의 화면 이름은 설명용이다.

## TA-P09 규칙을 E2E로, 준비를 UI로, 외부 결제사 실제 호출

```js
// 나쁨: 입력 검증 규칙 열두 개를 브라우저로 하나씩 친다
for (const bad of ['', 'a', 'a@', '@b.c' /* ... */]) {
  test(`이메일 ${bad}`, async ({ page }) => {
    await page.goto('/signup');
    await page.getByLabel('이메일').fill(bad);
    await page.getByRole('button', { name: '가입' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
  });
}
```

```js
// 좋음: 규칙은 packages/validation 단위 시험에서 전부 보고, 화면은 "오류가 사용자에게 보인다" 하나만 본다
test('ID-T04 ① 잘못된 이메일이면 입력칸 아래에 오류가 보인다', async ({ page }) => {
  await page.goto('/signup');
  await page.getByLabel('이메일').fill('a@');
  await page.getByRole('button', { name: '가입' }).click();
  await expect(page.getByLabel('이메일')).toHaveAccessibleDescription('이메일 형식이 아니에요');
});
```

- 공연·회차·좌석 같은 앞 준비는 화면에서 클릭으로 만들지 않고 API나 시드로 만든다.
- 결제는 정본의 대역 결제사(`services/pg-simulator`)로 한다. 실제 결제사·본인확인기관 화면이 뜨면 시험을 멈추고 알린다.
- 시험 하나에 단언을 수십 개 넣지 않는다. 한 시험은 판정 기준 하나(①②③ 중 하나나 몇 개)를 본다.
- 시험 제목과 내용이 맞아야 한다. 장부와 대조가 제목의 ID로 찾는다(정본 §8.6 7).

## TA-P10 우리 API를 가짜 응답으로만 시험하고 끝내기

```js
// 나쁨: 화면이 부르는 우리 서버 API를 page.route로 지어냈다. 서버의 응답 모양이 바뀌어도, 서버가 틀려도 통과한다.
// 이 흐름의 시험이 이것뿐이면 "가짜 API로 끝내지 않는다"(정본 §8.6 4의 4)를 어긴다
await page.route('**/v1/orders', (r) => r.fulfill({ json: { id: 'o1', status: 'PAID' } }));
await page.goto('/checkout');
await page.getByRole('button', { name: '결제하기' }).click();
await expect(page.getByText('예매 완료')).toBeVisible();
```

```js
// 좋음: 화면 → 실제 서버 → 실제 저장소·대역 결제사로 잇는 시험을 둔다
test('PAY-T10 ① 결제를 마치면 주문이 결제 완료로 바뀌고 완료 화면이 보인다', async ({ page, request }) => {
  await page.goto('/checkout?hold=' + (await seedHold(request)).id);
  await page.getByRole('button', { name: '결제하기' }).click();
  await expect(page.getByText('예매 완료')).toBeVisible();
  const order = await (await request.get('/v1/orders/mine/latest')).json();
  expect(order.status).toBe('PAID');
});
```

가짜 응답은 **실제 서버로 만들기 어려운 화면 상태**(빈 목록, 서버 오류 화면, 아주 긴 이름)를 보일 때 덧붙여 쓴다. 그때도 응답 모양은 `packages/contracts`의 스키마로 만들어 계약과 짝을 맞춘다.

```js
import { OrderSchema, ErrorSchema } from '@peaket/contracts'; // 실제 스키마 이름은 contracts 패키지에서 찾는다
// 아주 긴 공연 이름 화면: 계약과 어긋나면 parse에서 실패한다
const longName = OrderSchema.parse({ /* 계약에 맞는 값, eventTitle만 200자 */ });
await page.route('**/v1/orders/o1', (r) => r.fulfill({ json: longName }));
// 서버 오류 화면: 오류 본문도 계약의 오류 모양으로
await page.route('**/v1/orders/o2', (r) => r.fulfill({ status: 503, json: ErrorSchema.parse({ code: 'UPSTREAM_UNAVAILABLE' }) }));
```

제3자 도메인(분석·지도·광고)은 막아도 된다(mock-policy.md 3절).
