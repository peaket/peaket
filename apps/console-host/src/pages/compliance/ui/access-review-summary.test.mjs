// SCR-032 접속기록 점검 탭의 '점검 보고 요약' 칸 시험(F-03-9, C-T60 ⑪~⑬, FR-064, internal-management-plan §4.3 1·§4.5 '보고',
// 계획 docs/review/plans/F-03-9.md §3.2·§4.1·§4.3·§5.3). 부품은 props만으로 그리는 서버 그리기로 본다(compliance-ui.test.mjs 꼴).
// 부품 계약(이 시험이 정한다): `connected/AccessReviewSummary.tsx`의 이름 붙은 내보내기 `AccessReviewSummary({ load })`,
//   load = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready', summary: <openapi AccessReviewSummary 응답 그대로> }.
// 칸 전체는 이름 붙은 영역(<section aria-label="점검 보고 요약"> 또는 같은 글의 제목을 aria-labelledby로 가리킴)이다(T2 ⑭가 이 이름으로 찾는다).
// 목록 셋은 이름 붙은 목록(<ul aria-label="규칙별"|"조치별"|"열린 건">)이고 줄마다 <li> 하나다. 배지는 콘솔 배지 꼴 <span class="badge …">다.
// 글(계획 §4.3 [가정]): 제목 '점검 보고 요약', 머리 '기준 … · 완료|진행 중', '이상 건 n건 · 종결 n건 · 열린 건 n건',
//   규칙별 줄 '<규칙 이름> … n건'(열린 건이 있으면 '열린 건 n건'도), 조치별 줄 '<조치 이름> … n건', 열린 건 줄 '<규칙 이름> · 탐지 시각',
//   자기 점검(시연)이 있으면 '자기 점검(시연) n건 — 다른 사람의 확인이 아니어서 견제로 세지 않습니다.'와 배지, demo면 배지 '데모 환경',
//   오류는 '점검 보고 요약을 불러오지 못했습니다.'
// 구현 전 트리에는 부품이 없어 가져오기부터 실패한다.
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageSource } from '../../../shared/lib/test-page-source.mjs';
import { textOf } from '../../dashboard/ui/live/live.test.html.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__SCANNER_ORIGIN__ = 'https://scanner.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { MemoryRouter } = await import('react-router');

const AT = '2026-11-27T05:00:00.000Z';
const DAY = 24 * 60 * 60_000;
const READ = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 태그 사이 빈칸 차이를 없앤 글(숫자를 <strong>으로 감싸도 같은 글로 본다) */
const squash = (s) => s.replace(/\s+/g, '');

async function draw(load) {
  const { AccessReviewSummary } = await import('./connected/AccessReviewSummary.tsx');
  return renderToString(createElement(MemoryRouter, { initialEntries: ['/compliance?tab=access-reviews'] }, createElement(AccessReviewSummary, { load })));
}
/** aria-label이 name인 <ul>의 <li> 글 목록. 목록이 없으면 null */
function listItems(html, name) {
  const m = new RegExp(`<ul[^>]*aria-label="${name}"[^>]*>([\\s\\S]*?)</ul>`).exec(html);
  if (!m) return null;
  return [...m[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((x) => textOf(x[1]));
}

/** 이름이 name인 영역: aria-label이 name인 <section>, 또는 aria-labelledby가 가리키는 요소의 글이 name인 <section> */
function hasRegion(html, name) {
  if (new RegExp(`<section[^>]*aria-label="${name}"`).test(html)) return true;
  const by = /<section[^>]*aria-labelledby="([^"]+)"/g;
  for (const m of html.matchAll(by)) {
    const el = new RegExp(`<([a-z0-9]+)[^>]*id="${m[1]}"[^>]*>([\\s\\S]*?)</\\1>`).exec(html);
    if (el && textOf(el[2]) === name) return true;
  }
  return false;
}
/** 글이 정확히 text인 배지 수(<span class="… badge …">) */
const badgeCount = (html, text) => [...html.matchAll(/<span[^>]*class="([^"]*)"[^>]*>([\s\S]*?)<\/span>/g)].filter((m) => /(^|\s)badge(\s|$)/.test(m[1]) && textOf(m[2]) === text).length;

const summary = (over = {}) => ({
  reviewId: '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f',
  period: '2026-11',
  windowFrom: new Date(Date.parse(AT) - 30 * DAY).toISOString(),
  windowTo: new Date(Date.parse(AT) - DAY).toISOString(),
  dueAt: new Date(Date.parse(AT) + 3 * DAY).toISOString(),
  completedAt: null,
  asOf: AT,
  demo: true,
  counts: { total: 3, closed: 2, open: 1, selfReviewDemo: 1 },
  byRule: [
    { rule: 'BULK_DOWNLOAD', total: 2, open: 1 },
    { rule: 'OFF_HOURS', total: 1, open: 0 },
  ],
  byAction: [
    { action: 'NONE', count: 1 },
    { action: 'REPORTED', count: 1 },
  ],
  openFindings: [{ findingId: '9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f', rule: 'BULK_DOWNLOAD', detectedAt: new Date(Date.parse(AT) - 3 * DAY).toISOString() }],
  ...over,
});

test('C-T60 ⑪ 점검 보고 요약 부품은 수·규칙별·조치별·열린 건을 글로 보이고, 자기 점검(시연) n건과 견제로 세지 않는다는 글을 보인다', async () => {
  const html = await draw({ kind: 'ready', summary: summary() });
  const text = textOf(html);
  assert.ok(text.includes('점검 보고 요약'), '제목');
  assert.ok(hasRegion(html, '점검 보고 요약'), "칸 전체가 이름 '점검 보고 요약'인 영역(<section>)이 아니다");
  assert.ok(text.includes('기준'), '기준 시각 머리');
  assert.ok(text.includes('진행 중'), '완료하지 않은 점검은 진행 중');
  assert.ok(squash(text).includes(squash('이상 건 3건 · 종결 2건 · 열린 건 1건')), `수 줄이 없다: ${text}`);

  const rules = listItems(html, '규칙별');
  assert.ok(rules, '규칙별 목록(<ul aria-label="규칙별">)이 없다');
  assert.equal(rules.length, 2);
  assert.ok(rules[0].includes('대량 다운로드') && squash(rules[0]).includes('2건') && squash(rules[0]).includes(squash('열린 건 1건')), `규칙별 첫 줄: ${rules[0]}`);
  assert.ok(rules[1].includes('근무 시간 밖') && squash(rules[1]).includes('1건') && !rules[1].includes('열린'), `규칙별 둘째 줄: ${rules[1]}`);

  const actions = listItems(html, '조치별');
  assert.ok(actions, '조치별 목록(<ul aria-label="조치별">)이 없다');
  assert.equal(actions.length, 2);
  assert.ok(actions[0].includes('조치 없음') && squash(actions[0]).includes('1건'), `조치별 첫 줄: ${actions[0]}`);
  assert.ok(actions[1].includes('보고') && squash(actions[1]).includes('1건'), `조치별 둘째 줄: ${actions[1]}`);

  const open = listItems(html, '열린 건');
  assert.ok(open, '열린 건 목록(<ul aria-label="열린 건">)이 없다');
  assert.equal(open.length, 1);
  assert.ok(open[0].includes('대량 다운로드'), `열린 건 줄: ${open[0]}`);

  for (const constant of ['BULK_DOWNLOAD', 'OFF_HOURS', 'REPORTED']) assert.equal(text.includes(constant), false, `영문 상수 ${constant}를 그리지 않는다`);
  assert.ok(squash(text).includes(squash('자기 점검(시연) 1건 — 다른 사람의 확인이 아니어서 견제로 세지 않습니다.')), `자기 점검(시연) 줄이 없다: ${text}`);
  assert.equal(badgeCount(html, '자기 점검(시연)'), 1, '자기 점검(시연) 배지');
  assert.equal(badgeCount(html, '데모 환경'), 1, 'demo면 데모 환경 배지');

  // 시연이 없고 운영이며 완료한 점검: 시연 줄·배지와 데모 배지가 없고 머리는 완료다
  const prod = textOf(
    await draw({
      kind: 'ready',
      summary: summary({ demo: false, completedAt: AT, counts: { total: 2, closed: 1, open: 1, selfReviewDemo: 0 }, byRule: [{ rule: 'OUTSIDE_IP', total: 2, open: 1 }], byAction: [{ action: 'INCIDENT', count: 1 }] }),
    }),
  );
  assert.equal(prod.includes('자기 점검(시연)'), false, '시연 0이면 시연 줄·배지가 없다');
  assert.equal(prod.includes('데모 환경'), false, '운영이면 데모 배지가 없다');
  assert.equal(prod.includes('진행 중'), false);
  assert.ok(prod.includes('완료'));
  assert.ok(squash(prod).includes(squash('이상 건 2건 · 종결 1건 · 열린 건 1건')), prod);
  assert.ok(prod.includes('허용 IP 밖') && prod.includes('보안 사고로 등록'), prod);
});

test('C-T60 ⑫ 읽는 중·오류를 보이고 HTML을 글자로만 남긴다', async () => {
  const loading = await draw({ kind: 'loading' });
  assert.match(loading, /role="status"/, '읽는 중은 role="status"');
  assert.equal(textOf(loading).includes('이상 건'), false, '읽는 중에는 수를 그리지 않는다');

  const error = await draw({ kind: 'error' });
  const alert = /<[^>]*role="alert"[^>]*>([\s\S]*?)<\/[a-z]+>/.exec(error);
  assert.ok(alert, '오류는 role="alert"');
  assert.ok(textOf(error).includes('점검 보고 요약을 불러오지 못했습니다.'), textOf(error));

  const evil = '<img src=x onerror=alert(1)>';
  const html = await draw({
    kind: 'ready',
    summary: summary({ period: evil, openFindings: [{ findingId: evil, rule: evil, detectedAt: AT }], byRule: [{ rule: evil, total: 1, open: 1 }] }),
  });
  assert.equal(html.includes('<img'), false, '값의 HTML을 태그로 그리지 않는다');
});

test('C-T60 ⑬ 연결 화면은 요약을 생성 함수로 읽고 완료·종결 뒤 다시 읽는다', () => {
  const page = pageSource(new URL('../', import.meta.url));
  const queries = READ('../model/compliance-queries.ts');
  assert.match(queries, /ops\.getOpsComplianceAccessReviewSummary\(reviewId/, '질의가 생성 함수 getOpsComplianceAccessReviewSummary를 부르지 않는다');
  assert.match(page, /useQuery\(\{ \.\.\.accessReviewSummaryQuery\(selectedId/, '연결 화면이 요약을 읽지 않는다');
  assert.match(page, /import\s*\{[^}]*\bAccessReviewSummary\b[^}]*\}\s*from\s*['"]\.\/connected\/AccessReviewSummary['"]/, 'AccessReviewSummary 부품을 가져오지 않는다');
  assert.match(page, /<AccessReviewSummary\b/, 'AccessReviewSummary를 그리지 않는다');
  // 완료·종결 뒤 다시 읽기: 쓰기(run)가 끝나면 상세와 함께 요약의 질의를 낡은 것으로 두어 다시 읽는다(요청 수는 compliance-reads.test.mjs)
  assert.match(page, /setNotice\(\{ tone: 'ok', text: okText \}\);[\s\S]{0,160}void reload\(\)/, '완료·종결 뒤 다시 읽지 않는다');
  assert.match(page, /await Promise\.all\(\[loadList\(\), loadDetail\(\)\]\)/, '다시 읽기가 상세(요약)를 빠뜨린다');
  assert.match(page, /const loadDetail = \(\) => complianceDetailChanged\(client\);/);
});
