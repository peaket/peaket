// 등록 전 초안에서 템플릿으로 시작하기(ADR-0607 결정 7). 서버가 배포하는 템플릿 파일으로 본다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { sectionSeatsAt, templateAt } from './template-target.ts';

const DIR = new URL('../../../../../../services/core-svc/seed/seatmap-templates/', import.meta.url);
const templates = readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(new URL(f, DIR), 'utf8')));
/** 서버가 주는 꼴: 기본 좌석 수를 구역 비율로 나눈 배치 */
const served = (t) => ({ canvas: t.canvas, sections: t.sections.map((s) => ({ sectionId: s.sectionId, shape: s.shape, fillRule: { ...s.fillRule, targetCount: s.defaultCapacity }, seats: [] })) });

test('ADR-0607 PD-22 모든 템플릿에서 목표 좌석 수를 빠짐없이 나누고, 도형과 다른 채우기 값은 그대로다', () => {
  assert.equal(templates.length, 19);
  for (const t of templates) {
    const layout = served(t);
    for (const target of [t.sections.length, 777, 12_345]) {
      if (target < t.sections.length) continue;
      const made = templateAt(layout, target);
      assert.equal(made.sections.reduce((n, s) => n + s.fillRule.targetCount, 0), target, t.code);
      assert.ok(made.sections.every((s) => s.fillRule.targetCount >= 1));
      assert.deepEqual(made.sections.map((s) => s.shape), layout.sections.map((s) => s.shape));
    }
    assert.equal(templateAt(layout, t.sections.length - 1), undefined);
  }
});

test('SCR-022-template-sections 목표를 나눈 구역별 좌석 수와 등급을 주고, 나눌 수 없는 목표면 주지 않는다', () => {
  const layout = {
    priceTiers: [{ tierId: 'r', name: 'R석' }],
    sections: [{ sectionId: '1', name: 'A구역', tierId: 'r', fillRule: { targetCount: 300 } }, { sectionId: '2', name: 'B구역', fillRule: { targetCount: 100 } }],
  };
  assert.deepEqual(sectionSeatsAt(layout, 800), [
    { sectionId: '1', name: 'A구역', tier: 'R석', seats: 600 },
    { sectionId: '2', name: 'B구역', tier: null, seats: 200 },
  ]);
  assert.equal(sectionSeatsAt(layout, 1), null);
});
