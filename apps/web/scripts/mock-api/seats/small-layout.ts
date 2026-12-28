/**
 * 좌석맵 자리 파일(openapi getEventSeatmapLayout 200, ADR-0216 결정 7). 대기실의 좌석 자원 미리 받기를 보려는 작은 판(구역 하나, 8석)이다.
 * 실제 좌석맵(파트너가 게시한 배치)은 좌석 화면을 잇는 HOT-350이 낸다
 */
export function smallLayout() {
  const xs = [350, 450, 550, 650];
  return {
    format: 'peaket.seatmap.columns.v1',
    layoutVersion: 1,
    canvas: { minX: 0, minY: 0, width: 1000, height: 800 },
    stage: [{ kind: 'RECT', points: [[300, 50], [700, 50], [700, 150], [300, 150]], name: '무대' }],
    tiers: ['tier-r', 'tier-s'],
    seatCount: 8,
    sections: [
      {
        sectionId: 'A',
        name: 'A구역',
        shape: { kind: 'RECT', points: [[300, 300], [700, 300], [700, 600], [300, 600]] },
        label: { x: 500, y: 280 },
        seatIndexRange: { from: 0, to: 7 },
        seats: {
          seatId: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `A-${n <= 4 ? 1 : 2}-${((n - 1) % 4) + 1}`),
          row: ['1', '1', '1', '1', '2', '2', '2', '2'],
          number: ['1', '2', '3', '4', '1', '2', '3', '4'],
          x: [...xs, ...xs],
          y: [400, 400, 400, 400, 500, 500, 500, 500],
          tier: [0, 0, 0, 0, 1, 1, 1, 1],
          flags: [0, 0, 0, 1, 0, 0, 0, 0],
        },
      },
    ],
  };
}
