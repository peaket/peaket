// 에디터의 자동 배정 차례(ADR-0608 결정 4). 서버가 배포하는 템플릿 10종으로도 본다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { docFromLayout, saveBody } from './doc.ts';
import { autoOrderOf, focusOf } from './auto-order.ts';
import { fillSection } from './fill.ts';
import { createEditorStore, focusCmd, updateStageCmd } from './store.ts';

const DIR = new URL('../../../../../../services/core-svc/seed/seatmap-templates/', import.meta.url);
const templates = readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(new URL(f, DIR), 'utf8')));
/** 템플릿의 기본 규칙으로 좌석까지 채운 배치 */
const filled = (t) =>
  docFromLayout({
    canvas: t.canvas,
    stage: t.stage,
    sections: t.sections.map((s) => ({
      sectionId: s.sectionId, name: s.name ?? s.sectionId, shape: s.shape, tierId: 'R',
      seats: fillSection(s.shape.points, { ...s.fillRule, method: 'COUNT', targetCount: Math.max(1, s.defaultCapacity) }, t.stage, t.canvas).seats.map((x, i) => ({ ...x, seatId: `${s.sectionId}-${i}` })),
    })),
  });

test('ADR-0608 AO-10 템플릿 10종에서 가장 먼저 나가는 좌석은 전체보다 무대에 훨씬 가깝고, 같은 배치는 늘 같은 차례다', () => {
  assert.equal(templates.length, 10);
  for (const t of templates) {
    const doc = filled(t);
    const levels = autoOrderOf(doc);
    const focus = focusOf(doc);
    const seats = doc.order.flatMap((id) => doc.sections[id].seats);
    const mean = (list) => list.reduce((n, x) => n + Math.hypot(x.x - focus.x, x.y - focus.y), 0) / list.length;
    const at = (level) => seats.filter((x) => levels.get(x.seatId) === level);
    assert.equal(levels.size, seats.length, t.code);
    assert.ok(mean(at(0)) < 0.75 * mean(seats), `${t.code} 먼저 ${Math.round(mean(at(0)))} 전체 ${Math.round(mean(seats))}`);
    for (let level = 1; level < 5; level += 1) assert.ok(mean(at(level)) > mean(at(level - 1)), `${t.code} ${level}`);
    assert.deepEqual(autoOrderOf(doc), levels);
  }
});

test('ADR-0608 AO-11 기준점을 옮기면 그쪽부터 나가고, 되돌리면 무대를 따라간다. 옮긴 것만 저장 본문에 싣는다', () => {
  const doc = filled(templates[0]);
  const store = createEditorStore(doc, 1, false);
  const center = focusOf(doc);
  const s = () => store.getState();
  assert.equal('autoAssignFocus' in saveBody(s().doc, 1), false);
  s().exec(focusCmd(s().doc, { x: -50, y: 99.6 }));
  assert.deepEqual(saveBody(s().doc, 1).autoAssignFocus, { x: 0, y: 100 });
  assert.notDeepEqual(autoOrderOf(s().doc), autoOrderOf(doc));
  s().undo();
  assert.deepEqual(focusOf(s().doc), center);
  s().exec(focusCmd(s().doc, { x: 10, y: 10 }));
  s().exec(focusCmd(s().doc, null));
  const [stage] = s().doc.stage;
  s().exec(updateStageCmd(s().doc, 0, { ...stage, points: stage.points.map(([x, y]) => [x + 100, y]) }));
  if (doc.stage.length === 1) assert.deepEqual(focusOf(s().doc), { x: center.x + 100, y: center.y });
});

test('ADR-0608 AO-12 서버가 돌려준 기준점이 무대의 무게중심이면 옮긴 것으로 보지 않는다', () => {
  const layout = { canvas: { width: 1000, height: 1000 }, stage: [{ kind: 'RECT', points: [[0, 0], [200, 0], [200, 100], [0, 100]] }], sections: [] };
  assert.equal(docFromLayout({ ...layout, autoAssignFocus: { x: 100, y: 50 } }).autoAssignFocus, undefined);
  assert.deepEqual(docFromLayout({ ...layout, autoAssignFocus: { x: 101, y: 50 } }).autoAssignFocus, { x: 101, y: 50 });
  assert.equal(autoOrderOf(docFromLayout({ ...layout, stage: [] })).size, 0);
});
