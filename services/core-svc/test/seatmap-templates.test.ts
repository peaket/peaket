// 좌석맵 템플릿 정적 카탈로그·목표 좌석 수 배분 시험(ADR-0066, ADR-0264 결정 17).
import { describe, expect, test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { StaticTemplateCatalog } from '../src/modules/catalog/adapters/static-template-catalog.js';
import { SeatMapLayoutInput } from '@peaket/contracts/openapi/model';
import { splitCapacity } from '@peaket/validation/seatmap-checks';
import { summaryOf, templateLayout, variantProblem } from '../src/modules/catalog/domain/seatmap-templates.js';

const catalog = StaticTemplateCatalog.load(fileURLToPath(new URL('../seed/seatmap-templates/', import.meta.url)));

describe('S-T40 ① 템플릿 목록·하나', () => {
  test('목록은 공개된 템플릿 19종이고 코드·이름·변형·개략도 주소가 있다', () => {
    const items = catalog.list();
    expect(items).toHaveLength(19);
    expect(new Set(items.map((x) => x.code)).size).toBe(19);
    for (const x of items) {
      expect(x.name.length).toBeGreaterThan(0);
      expect(x.schematicUrl).toMatch(/^https:\/\/partner\.peaket\.example\/seatmap-templates\/[a-z-]+\.svg$/);
      expect(x.sectionCount).toBeGreaterThanOrEqual(4);
    }
  });

  test('하나는 도형·구역별 fillRule·등급 기본값을 주며 좌석 좌표가 없다', () => {
    const t = catalog.get(catalog.list()[0]!.templateId)!;
    expect(t.venueName).toBeNull();
    const layout = templateLayout(t, t.defaultCapacity)!;
    expect(layout.templateVenueId).toBe(t.templateId);
    expect(layout.sections.every((s) => (s.seats ?? []).length === 0)).toBe(true);
    expect(layout.sections.every((s) => typeof (s.fillRule as { targetCount?: unknown }).targetCount === 'number')).toBe(true);
    expect(layout.priceTiers?.map((x) => x.tierId)).toEqual(['R', 'S', 'A']);
    expect(summaryOf(t).sectionCount).toBe(t.sections.length);
  });
});

describe('ADR-0609 실제 공연장 템플릿', () => {
  const venues = catalog.definitions().filter((t) => t.venueName !== null);

  test('VT-02 공연장 9곳은 좌석 수 근거가 있고, 구역 이름이 겹치지 않으며, 구역 좌석 수의 합이 기본 좌석 수다', () => {
    expect(venues).toHaveLength(9);
    for (const t of venues) {
      expect(t.capacityNote, t.code).toMatch(/공개된/);
      expect(new Set(t.sections.map((s) => s.name)).size, t.code).toBe(t.sections.length);
      expect(t.sections.reduce((n, s) => n + s.defaultCapacity, 0), t.code).toBe(t.defaultCapacity);
    }
  });

  test('VT-03 모든 도형이 캔버스 안이고 구역마다 좌석이 보는 방향이 있다', () => {
    for (const t of venues)
      for (const s of [...t.stage.map((shape) => ({ name: '무대', shape, fillRule: { facingDeg: 0 } })), ...t.sections]) {
        expect(s.shape.points.every(([x, y]) => x >= 0 && y >= 0 && x <= t.canvas.width && y <= t.canvas.height), `${t.code} ${s.name}`).toBe(true);
        expect(s.fillRule.facingDeg, `${t.code} ${s.name}`).toEqual(expect.any(Number));
      }
  });
});

describe('S-T40 ⑥ 템플릿과 저장 계약', () => {
  test('모든 템플릿의 도형을 고치지 않고 저장 본문으로 보낼 수 있다', () => {
    for (const t of catalog.definitions()) {
      const sent = SeatMapLayoutInput.safeParse(templateLayout(t, t.defaultCapacity));
      expect(sent.error?.issues.slice(0, 3), t.code).toBeUndefined();
    }
  });
});

describe('S-T40 ② 목표 좌석 수 배분·변형', () => {
  test('구역별 목표 수 합은 목표와 같고 큰 구역이 더 많이 받는다', () => {
    const t = catalog.get(catalog.list()[0]!.templateId)!;
    for (const target of [1000, 1234, 12000]) {
      const split = splitCapacity(t.sections, target)!;
      expect([...split.values()].reduce((n, x) => n + x, 0)).toBe(target);
      const layout = templateLayout(t, target)!;
      const counts = layout.sections.map((s) => (s.fillRule as { targetCount: number }).targetCount);
      expect(counts.reduce((n, x) => n + x, 0)).toBe(target);
    }
    expect(splitCapacity(t.sections, t.sections.length - 1)).toBeUndefined();
  });

  test('나머지는 소수부가 큰 구역부터 준다', () => {
    const sections = [
      { sectionId: 'a', name: 'A', shape: { kind: 'POLYGON', points: [[0, 0], [1, 0], [1, 1]] }, fillRule: {}, defaultCapacity: 600 },
      { sectionId: 'b', name: 'B', shape: { kind: 'POLYGON', points: [[0, 0], [1, 0], [1, 1]] }, fillRule: {}, defaultCapacity: 400 },
    ] as const;
    const split = splitCapacity(sections as never, 1001)!;
    expect([...split.values()]).toEqual([600, 401]);
  });

  test('변형은 목록에 있는 키·형·범위만 받는다', () => {
    const t = catalog.list().find((x) => x.code === 'ARENA-END')!;
    const def = catalog.get(t.templateId)!;
    expect(variantProblem(def, { thrustCm: 0 })).toBeUndefined();
    expect(variantProblem(def, { nope: 1 })).toContain('VARIANT_UNKNOWN');
    expect(variantProblem(def, { thrustCm: -1 })).toContain('VARIANT_RANGE');
    expect(variantProblem(def, { thrustCm: 'x' as never })).toContain('VARIANT_RANGE');
  });
});
