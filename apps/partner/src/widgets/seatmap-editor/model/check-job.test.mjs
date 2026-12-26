// 확인 거리 세기를 Worker로 옮긴 것(ADR-0608 '5만 석 측정'): 화면에서 세던 때와 답이 같다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSeatmap, gateZoneGapsOf } from '@peaket/validation/seatmap-checks';
import { runJob } from './worker-jobs.ts';
import { packSection } from './worker-protocol.ts';

test('FE-T33 SM-11 Worker가 센 확인 거리는 문서에서 바로 센 것과 같다: 겹침, 도형 밖, 게이트 없음', () => {
  const seat = (n, x, y, o = {}) => ({ seatId: `s${n}`, row: '1', number: n, x, y, ...o });
  const sections = [
    { sectionId: 'A', name: '가', shape: { kind: 'RECT', points: [[0, 0], [500, 0], [500, 300], [0, 300]] }, fillRule: { method: 'COUNT', seatSpacingCm: 60 }, seats: [seat(1, 50, 50), seat(2, 60, 50), seat(3, 900, 50, { wheelchair: true })] },
    { sectionId: 'B', name: '나', gateZone: 'G1', shape: { kind: 'RECT', points: [[600, 0], [900, 0], [900, 300], [600, 300]] }, seats: [seat(4, 650, 50)] },
  ];
  const { reply } = runJob({ id: 1, type: 'check', sections: sections.map(packSection) });
  assert.deepEqual(reply.result, { warnings: checkSeatmap({ sections }), gateGaps: gateZoneGapsOf(sections) });
  assert.ok(reply.result.warnings.some((w) => w.code === 'SEAT_OUTSIDE_SHAPE') && reply.result.gateGaps.length === 1);
});
