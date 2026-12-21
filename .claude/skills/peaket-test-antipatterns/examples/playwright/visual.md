# Playwright: 시각 회귀(TA-P13)

시각 회귀는 화면을 그림으로 찍어 기준 이미지와 견주는 시험이다. 거짓 실패가 쏟아지면 사람들이 "이미지 다시 올리기"를 습관으로 삼고, 그 순간 검사가 죽는다. 이 저장소는 고정 컨테이너 이미지와 Linux OS 가드(`PEAKET_VISUAL_ANY_OS=1`은 연습만)를 둔다. 예시의 이름은 설명용이다.

## 다른 OS·동적 값·전체 페이지

```js
// 나쁨: 개발 PC(Windows)에서 기준 이미지를 만들고, 시계·남은 시간이 든 전체 페이지를 찍고, 차이 허용을 크게 줬다
await expect(page).toHaveScreenshot('queue.png', { fullPage: true, maxDiffPixels: 5_000 });
```

```js
// 좋음: 컨테이너 안에서 만들고, 시간을 고정하고, 바뀌는 부분은 가리고, 부품 단위로 찍는다
await page.clock.install({ time: new Date('2026-12-01T10:00:00+09:00') });
await page.goto('/queue?state=waiting');
await expect(page.getByRole('region', { name: '대기 안내' })).toHaveScreenshot('queue-panel-waiting.png', {
  animations: 'disabled',
  mask: [page.getByTestId('live-count')],
});
```

## 리뷰 없는 기준 갱신

- `--update-snapshots`로 실패를 지우지 않는다. 바뀐 그림을 열어 보고, 디자인 정본(`docs/design/`)과 맞다고 판단했을 때만 갱신하고 계획 파일에 까닭을 적는다.
- 새 기준 이미지만 만들 때는 `--update-snapshots=missing`(있는 것은 건드리지 않음)을 쓴다.
- 기준 이미지는 CI와 같은 컨테이너 이미지(`mcr.microsoft.com/playwright:v1.64.1-noble`)에서 만든다.

## 브라우저 범위

브라우저마다 기준 이미지가 따로 생긴다(2026-11-19 기준 chromium 178 + webkit 178장). 새 시각 시험은 대표 브라우저 하나로 찍고, 나머지 엔진은 기능 단언만 한다. 엔진별 그림이 정본의 요구일 때만 늘린다.

## CSS 클래스에 묶지 않기

시각 시험의 위치를 CSS 클래스로 찾으면(`.queue-panel__body`) 클래스 이름만 바꿔도 깨진다. 역할·이름으로 찾는다(locators.md).
