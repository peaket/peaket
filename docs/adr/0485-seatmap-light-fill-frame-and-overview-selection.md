# ADR-0485: 좌석맵은 진한 테두리·연한 배경, 작은 좌석, 경기장 외곽 틀로 그리고 전체 보기에서도 고른다

- **상태**: 채택(2026-12-18, 로컬 데모 수동 검수).
- **관련**: [packages/seatmap/src/paint.ts](../../packages/seatmap/src/paint.ts), [packages/seatmap/src/engine.ts](../../packages/seatmap/src/engine.ts), [packages/seatmap/src/overview.ts](../../packages/seatmap/src/overview.ts), [packages/seatmap/src/worker.ts](../../packages/seatmap/src/worker.ts), [packages/ds/src/styles/kit.css](../../packages/ds/src/styles/kit.css), [apps/web/src/_pages/seats/ui/SeatsLive.tsx](../../apps/web/src/_pages/seats/ui/SeatsLive.tsx), [docs/frontend.md](../frontend.md) §5.2, [docs/design/d2-design-system.md](../design/d2-design-system.md) CMP-021, [docs/design/d5-screen-blueprint.md](../design/d5-screen-blueprint.md) §5.10, ADR-0236, ADR-0479, ADR-0482.
- **관련 ID**: FR-009, NFR-012, CMP-021, CMP-024, SCR-010, FE-T15.

## 맥락

- 좌석 상태를 상태 색으로 꽉 채우니 범례와 좌석맵이 진한 색 덩어리로 보였고, 좌석 원이 커서 구역 칸을 가득 채웠다.
- 전체 배치도에는 구역 사각형만 있고 경기장을 감싸는 바깥 틀이 없었다.
- 확대하지 않은 전체 보기에서는 좌석 hover·클릭이 되지 않고 구역을 눌러 확대해야만 좌석을 고를 수 있었다.

## 결정

1. **좌석은 진한 테두리와 연한 안쪽 배경으로 그린다.** 캔버스 좌석과 `SeatSwatch`·`SeatLegend`가 같은 규칙을 쓴다. 테두리는 상태 색을 바탕과 섞어 3:1 이상이 되게 하고, 안쪽 배경은 상태 색을 바탕색에 5~42% 섞은 연한 색이다. 무늬·체크·휠체어 표시는 테두리와 같은 진한 색으로 그린다. 최근 놓은 좌석은 연한 배경에 `available` 테두리만 둔다.
2. **좌석을 작게 줄인다.** 좌석 지름은 50cm 칸의 44%인 22cm(`SEAT_DIAMETER_CM`), 최대 확대 좌석은 30 CSS px(`MAX_SEAT_PX`)이다. 좌석이 24px 미만이면 구역 비트맵을 쓰고, 1.5px 미만이면 그리지 않는다.
3. **경기장 외곽 틀을 그린다.** 모든 구역·무대 도형을 감싸는 둥근 사각형을 연한 회색(`surface-basement`)으로 채우고 진한 회색(`border-input`) 2 CSS px 테두리로 긋는다. 위쪽은 구역 이름 글자가 테두리와 겹치지 않게 여백을 더 두고, 구역 이름은 라벨 좌표에서 왼쪽으로 밀지 않는다. 로딩 단계에도 같은 틀을 보인다.
4. **전체 보기에서도 hover·선택한다.** 스냅샷을 받은 뒤에는 단계와 관계없이 `selectable()`이 참이다. `overview`에서 좌석에 올리면 초점 표시를 그리고, 좌석을 누르면 확대하지 않고 그 좌석을 고른다. 좌석에서 먼 구역 빈 곳을 누르면 예전처럼 그 구역으로 확대한다. “구역을 확대하면 좌석을 고를 수 있습니다” 안내 문구는 쓰지 않는다.
5. **좌석 좌표·ID와 실시간 구독 규칙은 바꾸지 않는다.** 전체 보기는 5초 스냅샷, 좌석 단계는 보이는 구역 델타 구독을 유지한다.

## 버린 선택

- **상태 색 채움을 유지하고 테두리만 더한다**: 진한 색 덩어리 문제가 남는다.
- **좌석을 40cm(80%)로 두고 바깥 틀만 키운다**: 좌석 원이 구역을 가득 채워 조그맣게 보이지 않는다.
- **전체 보기 클릭을 구역 확대 전용으로 둔다**: 확대하지 않으면 좌석을 고를 수 없다는 문제가 남는다.

## 결과

- 좌석맵 시험은 새 좌석 크기·테두리/배경 대비·외곽 틀 색과 2px 두께·전체 보기 hover/선택을 본다.
- 디자인 시스템 시험은 `.seat` 계열이 진한 테두리와 연한 `color-mix` 배경을 쓰는지 본다.
- 브라우저 검사(`tools/web-checks/seatmap-pkg`)는 전체 보기에서 외곽 틀 배경·hover·클릭 선택을, 확대 뒤 좌석 안쪽 배경과 테두리 색을 본다.
