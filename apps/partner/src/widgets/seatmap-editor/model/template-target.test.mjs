// 등록 전 초안에서 템플릿으로 시작하기(ADR-0607 결정 7). 서버가 배포하는 템플릿 파일 10종으로 본다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { templateAt } from './template-target.ts';

const DIR = new URL('../../../../../../services/core-svc/seed/seatmap-templates/', import.meta.url);
const templates = readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(new URL(f, DIR), 'utf8')));
/** 서버가 주는 꼴: 기본 좌석 수를 구역 비율로 나눈 배치 */
const served = (t) => ({ canvas: t.canvas, sections: t.sections.map((s) => ({ sectionId: s.sectionId, shape: s.shape, fillRule: { ...s.fillRule, targetCount: s.defaultCapacity }, seats: [] })) });

test('ADR-0607 PD-22 템플릿 10종에서 목표 좌석 수를 빠짐없이 나누고, 도형과 다른 채우기 값은 그대로다', () => {
  assert.equal(templates.length, 10);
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
