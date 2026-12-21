# Vitest: 스냅샷(TA-V13)

스냅샷은 결과물을 파일로 저장해 두고 다음 실행과 비교하는 방식이다. 2026-11-19 기준 이 저장소의 Vitest 스냅샷은 0건이다. **새로 들일 때는 아래를 지킨다.** 리뷰되지 않는 스냅샷 차이는 "지금 결과"를 정답으로 굳힌다. 예시의 이름은 설명용이다.

## 의미 단언을 스냅샷으로 대신하기

```ts
// 나쁨: 수백 줄짜리 응답 전체를 저장한다. 틀린 값이 처음부터 들어가도 그대로 정답이 된다
test('주문 응답', async () => {
  expect(await getOrder('o1')).toMatchSnapshot();
});
```

```ts
// 좋음: 판정 기준에 있는 칸을 정본 값으로 단언한다
test('O-T05 ① 결제 대기 주문은 남은 시간과 합계를 돌려준다', async () => {
  const o = await getOrder('o1');
  expect(o).toMatchObject({ status: 'PENDING_PAYMENT', remainingSec: 600, total: 22_000 });
});
```

## 비결정 값이 든 스냅샷

```ts
// 나쁨: 시각·UUID가 들어가 매번 달라진다. 그러면 사람들이 습관적으로 -u를 누른다
expect(createEvent()).toMatchSnapshot();
```

```ts
// 좋음: 바뀌는 칸은 모양만 보고, 나머지만 작은 인라인 스냅샷으로
expect(createEvent()).toMatchInlineSnapshot(
  { id: expect.any(String), createdAt: expect.any(String) },
  `
  {
    "createdAt": Any<String>,
    "id": Any<String>,
    "status": "DRAFT",
  }
`,
);
```

## 스냅샷을 써도 되는 곳

- 사람이 읽어 확인할 수 있는 작은 출력(오류 메시지 한 줄, 작은 직렬화 결과).
- 정본 문구와 대조하는 출력.

## 지킬 것

- `-u`(스냅샷 갱신)로 실패를 지우지 않는다. 갱신은 차이를 읽고 정본과 맞다고 판단했을 때만, 계획 파일에 까닭을 적고 한다.
- 스냅샷 파일(`.snap`)이 50줄을 넘으면 의미 단언으로 바꾼다.
- 쓰이지 않는 스냅샷이 남으면 지운다(`vitest run -u`는 남은 것도 지우므로, 지울 것만 확인한 뒤).
