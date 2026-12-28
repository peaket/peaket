// 공연장·아티스트 기본 목록(seed/catalog-directory)과 좌석맵 템플릿이 어긋나지 않는가, 파트너가 흔히 치는 말로 찾히는가(FR-022, ADR-0609).
// DB에 넣는 일은 test-int/catalog-directory-deploy.int.test.ts가 본다.
import { searchNames } from '@peaket/search-normalize';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { StaticTemplateCatalog } from '../src/modules/catalog/adapters/static-template-catalog.js';
import { assertTemplatesHavePlaces, CATALOG_DIRECTORY_DIR, loadCatalogDirectory, type PlaceEntry } from '../src/seed/catalog-directory.js';
import { SEATMAP_TEMPLATE_DIR } from '../src/seed/seatmap-templates.js';

const { places, artists } = loadCatalogDirectory(CATALOG_DIRECTORY_DIR);
const venueTemplates = StaticTemplateCatalog.load(SEATMAP_TEMPLATE_DIR)
  .definitions()
  .filter((t) => t.venueName !== null);
const findPlace = (q: string) => searchNames(places.map((p) => ({ ...p, id: p.key })), q).map((m) => m.item.name);
const findArtist = (q: string) => searchNames(artists.map((a) => ({ ...a, id: a.wikidata })), q).map((m) => m.item.name);

describe('FR-022 공연장 목록과 실제 공연장 템플릿', () => {
  test('CD-01 ① 실제 공연장 템플릿 9종은 같은 이름의 공연장이 목록에 있다', () => {
    const linked = places.filter((p) => p.template !== undefined).map((p) => [p.template, p.name]);
    expect(linked).toHaveLength(9);
    expect(Object.fromEntries(linked)).toEqual(Object.fromEntries(venueTemplates.map((t) => [t.code, t.venueName])));
  });

  test('CD-01 ② 템플릿만 있고 공연장이 없거나, 없는 템플릿을 가리키면 던진다', () => {
    const place = (key: string, template: string): PlaceEntry => ({ key, name: key, address: '주소', region: '서울', aliases: [], template, source: 'https://example.com/' });
    expect(() => assertTemplatesHavePlaces([place('a', 'A')], ['A', 'B'])).toThrow('좌석맵 템플릿은 있는데 places.json에 없는 공연장: B');
    expect(() => assertTemplatesHavePlaces([place('a', 'A'), place('b', 'OLD')], ['A'])).toThrow('없는 템플릿을 가리킨다: OLD');
    expect(() => assertTemplatesHavePlaces([place('a', 'A'), place('b', 'A')], ['A'])).toThrow('같은 템플릿 코드: A');
  });
});

describe('FR-022 흔히 치는 말로 찾기', () => {
  test.each([
    ['올림픽체조경기장', 'KSPO DOME(올림픽체조경기장)'],
    ['체조경기장', 'KSPO DOME(올림픽체조경기장)'],
    ['kspo', 'KSPO DOME(올림픽체조경기장)'],
    ['고척돔', '고척스카이돔'],
    ['티켓링크 라이브', '올림픽공원 핸드볼경기장'],
    ['올림픽홀', '올림픽공원 올림픽홀'],
    ['평화의전당', '경희대학교 평화의전당'],
    ['예스24', 'YES24 라이브홀'],
    ['신한카드홀', '블루스퀘어 우리은행홀'],
  ])('CD-02 ① 공연장 %s → %s', (q, name) => {
    expect(findPlace(q)).toContain(name);
  });

  test.each([
    ['iu', '아이유'],
    ['ㅇㅇㅇ', '아이유'],
    ['방탄', '방탄소년단'],
    ['G-DRAGON', '지드래곤'],
    ['lim young-woong', '임영웅'],
    ['조성진', '조성진'],
  ])('CD-02 ② 아티스트 %s → %s', (q, name) => {
    expect(findArtist(q)).toContain(name);
  });
});

describe('FR-022 목록 파일 검사', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const place = { key: 'a', name: '가 극장', address: '주소', region: '서울', source: 'https://example.com/' };
  const artist = { wikidata: 'Q1', name: '가수' };
  function load(files: { places?: object[]; artists?: object[] }) {
    const dir = mkdtempSync(join(tmpdir(), 'peaket-directory-'));
    dirs.push(dir);
    writeFileSync(join(dir, 'places.json'), JSON.stringify(files.places ?? [place]));
    writeFileSync(join(dir, 'artists.json'), JSON.stringify(files.artists ?? [artist]));
    return loadCatalogDirectory(dir);
  }

  test('CD-03 ① 맞는 파일은 다른 이름을 빈 목록으로 채워 읽는다', () => {
    expect(load({})).toEqual({ places: [{ ...place, aliases: [] }], artists: [{ ...artist, aliases: [] }] });
  });

  test('CD-03 ② 이름표·이름·위키데이터 번호가 겹치거나 모르는 칸이 있으면 던진다', () => {
    expect(() => load({ places: [place, { ...place, name: '나 극장' }] })).toThrow('같은 공연장 이름표: a');
    expect(() => load({ places: [place, { ...place, key: 'b', name: '가극장' }] })).toThrow('같은 공연장 이름: 가극장');
    expect(() => load({ artists: [artist, { ...artist, name: '다른 가수' }] })).toThrow('같은 위키데이터 번호: Q1');
    expect(() => load({ artists: [{ ...artist, birthDate: '2000-01-01' }] })).toThrow(/birthDate/);
  });
});
