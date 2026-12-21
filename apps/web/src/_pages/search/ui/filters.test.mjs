// SCR-003 필터 UI: 아티스트 묶음 제거, 공연장 찾기 대화상자, 지난 공연 제외 스위치, 카드형 선택지를 소스로 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const filters = read('./Filters.tsx');
const results = read('./SearchResults.tsx');
const sort = read('./SortSelect.tsx');

test('SCR-003 필터 패널·시트에 아티스트 묶음을 두지 않는다', () => {
  assert.doesNotMatch(filters, /type Group = [^;]*artist/);
  assert.doesNotMatch(filters, /case 'artist'/);
  assert.doesNotMatch(filters, /artistName/);
  assert.doesNotMatch(results, /artistName: state\.view\.artistName/);
});

test('SCR-003 공연장은 체크 목록 대신 [공연장 찾기] 대화상자에서 검색·선택한다', () => {
  assert.doesNotMatch(filters, /togglePlace/);
  assert.match(filters, /공연장 찾기/);
  assert.match(filters, /function VenueFinderDialog/);
  assert.match(filters, /<Dialog/);
  assert.match(filters, /role="option"/);
  assert.match(filters, /aria-multiselectable="true"/);
  assert.match(filters, /<PicturePoster src=\{place\.imageUrl\}/);
  assert.match(filters, /venueImageOf\(place\.name\)/);
  assert.match(filters, /getSearchSuggestions/);
});

test('SCR-003 지난 공연은 제외 스위치로 바꾸고 기본은 제외다', () => {
  assert.match(filters, /label="지난 공연 제외"/);
  assert.match(filters, /checked=\{!f\.includePast\}/);
  assert.match(filters, /includePast: !checked/);
  assert.doesNotMatch(filters, /지난 공연 포함/);
});

test('SCR-003 정렬 선택지는 즉시 바뀌고, 결과를 바꿀 때 이전 결과를 둔 채 새 결과를 기다린다', () => {
  assert.match(sort, /pending \?\? actual/);
  assert.match(sort, /setPending\(next\)/);
  assert.match(results, /const wait = previous \? 0 :/);
  assert.match(results, /kind: 'ready', view: state\.previous\.view/);
});

test('SCR-003 필터 선택지와 정렬은 카드형 선택지·목록 상자(MenuSelect)를 쓴다', () => {
  assert.match(filters, /function Choice\(/);
  assert.match(filters, /focus-within:outline/);
  assert.match(filters, /bg-\(--primary-subtle\)/);
  assert.match(sort, /MenuSelect/);
  assert.match(sort, /hideLabel/);
});
