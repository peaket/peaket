// 연구 실버 원천의 조립과 좌석맵 판 읽기(LCH-330, ADR-0526). 실제 ClickHouse 왕복은 test-int/research-silver.int.test.ts가 본다.
import { describe, expect, test } from 'vitest';
import { ClickHouseResearchSilverSource, FileResearchSeatLayouts, UnavailableResearchSilverSource, parseResearchSeatLayout, researchSilverFromEnv } from '../src/modules/research-exports/index.js';

const FULL = {
  PEAKET_ENV: 'prod',
  PEAKET_RESEARCH_CLICKHOUSE_URL: 'http://clickhouse:8123',
  PEAKET_RESEARCH_CLICKHOUSE_PASSWORD: 'secret-value',
  PEAKET_SEATMAP_DIR: '/etc/peaket/seatmaps',
};
const schedule = { get: async () => undefined };

describe('LCH-330 연구 실버 원천 조립', () => {
  test('FX-T17 ④ [ASVS v5.0.0-13.2.2] 값이 다 있으면 켜고, 하나라도 빠지거나 조사 저장소 자격이 같은 파드에 있으면 닫는다', () => {
    expect(researchSilverFromEnv(FULL, { schedule }).silver).toBeInstanceOf(ClickHouseResearchSilverSource);
    const cases: [Record<string, string | undefined>, string][] = [
      [{ PEAKET_RESEARCH_CLICKHOUSE_URL: '' }, 'research-clickhouse-url-missing'],
      [{ PEAKET_RESEARCH_CLICKHOUSE_PASSWORD: undefined }, 'research-clickhouse-password-missing'],
      [{ PEAKET_SEATMAP_DIR: ' ' }, 'research-seatmap-dir-missing'],
      [{ PEAKET_INV_READER_PASSWORD: 'other' }, 'research-and-investigation-credentials-in-one-pod'],
      [{ PEAKET_RESEARCH_CLICKHOUSE_URL: 'not a url' }, 'research-clickhouse-url-invalid'],
    ];
    for (const [change, reason] of cases) {
      const out = researchSilverFromEnv({ ...FULL, ...change }, { schedule });
      expect(out.silver, reason).toBeInstanceOf(UnavailableResearchSilverSource);
      expect(out.warnings).toEqual([reason]);
    }
    // 한 프로세스로 돌리는 local에서는 두 자격이 함께 있어도 된다
    expect(researchSilverFromEnv({ ...FULL, PEAKET_ENV: 'local', PEAKET_INV_READER_PASSWORD: 'other' }, { schedule }).warnings).toEqual([]);
  });

  test('FX-T10 ⑮ 좌석 번호와 구역 번호는 판 파일의 색인과 구역 차례이고, 모양이 틀린 판과 UUID가 아닌 회차는 거절한다', async () => {
    const a = { sectionId: 'A', seatIndexRange: { from: 0, to: 9 }, seats: [{ seatId: 'x', index: 4 }] };
    const b = { sectionId: 'B', seatIndexRange: { from: 10, to: 19 }, seats: [{ seatId: 'y', index: 10 }] };
    // 좌석이 없는 구역(무대 등)도 차례에 든다
    const layout = parseResearchSeatLayout({ layout: { sections: [a, { sectionId: 'STAGE' }, b] } });
    expect(layout).toMatchObject({ seatCount: 20, sectionCount: 3 });
    expect(layout.seats.get('x')).toEqual({ index: 4, section: 0 });
    expect(layout.seats.get('y')).toEqual({ index: 10, section: 2 });

    const bad: unknown[] = [null, {}, { layout: { sections: [] } }, { layout: { sections: [{ sectionId: 'STAGE' }] } }, { layout: { sections: [{ ...a, seats: [{ seatId: 'x', index: 10 }] }] } }, { layout: { sections: [a, { ...b, seats: [{ seatId: 'x', index: 11 }] }] } }];
    for (const raw of bad) expect(() => parseResearchSeatLayout(raw), JSON.stringify(raw)).toThrow('research-layout-invalid');
    await expect(new FileResearchSeatLayouts('/etc').load('../passwd')).rejects.toThrow('research-layout-invalid');
  });
});
