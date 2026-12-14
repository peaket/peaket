// 전체 이동 판정의 배선(계획 docs/review/plans/FIX-demo-findings-2026-12-14.md §2 '시험 리뷰 뒤의 결정' 1·2·§4 T7). 판정이 맞아도 화면에 걸리지 않으면 본인확인 창이 다시 막힌다.
// 화면 파일은 node --test로 그리지 못해 원본을 읽어 본다(_pages/seats/model/storage.test.mjs와 같은 방식). 실제 동작은 브라우저 확인(T6)이 본다.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

/** 주석을 뺀 원본(설명 글의 이름에 속지 않게) */
function code(rel) {
  const url = new URL(rel, import.meta.url);
  assert.ok(existsSync(url), `${rel} 파일이 없다`);
  return readFileSync(url, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
}
/** openHref(…) 호출을 괄호 짝에 맞춰 떼어 낸다: 부른 글들과 나머지 원본 */
function splitOpenHref(src) {
  const calls = [];
  let rest = '';
  let i = 0;
  for (;;) {
    const at = src.indexOf('openHref(', i);
    if (at < 0) return { calls, rest: rest + src.slice(i) };
    let depth = 0;
    let end = at + 'openHref'.length;
    do {
      if (src[end] === '(') depth += 1;
      if (src[end] === ')') depth -= 1;
      end += 1;
    } while (depth > 0 && end < src.length);
    calls.push(src.slice(at, end));
    rest += src.slice(i, at);
    i = end;
  }
}

for (const [n, file, own, other] of [
  ['⑦', './CachedRootLayout.tsx', 'cached', 'request'],
  ['⑧', './RequestRootLayout.tsx', 'request', 'cached'],
]) {
  test(`[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ${n} ${file.slice(2)}은 자기 묶음의 규칙 navigationRules('${own}')을 DocumentNavigation에 넘긴다`, () => {
    const src = code(file);
    const attrs = /<DocumentNavigation\b([^>]*)>/.exec(src)?.[1];
    assert.ok(attrs !== undefined, '<DocumentNavigation>을 그리지 않는다');
    // 속성에 바로 쓰거나, 파일에서 이름을 붙인 값을 넘긴다
    const named = new RegExp(`const (\\w+)[^=\\n]*= navigationRules\\('${own}'\\)`).exec(src)?.[1];
    assert.ok(attrs.includes(`navigationRules('${own}')`) || (named !== undefined && new RegExp(`\\{${named}\\}`).test(attrs)), `넘기는 속성: ${attrs}`);
    assert.ok(!src.includes(`navigationRules('${other}')`), '다른 묶음의 규칙을 쓴다');
  });
}

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ⑨ DocumentNavigation은 처음 연 문서를 기억하고, 캡처 단계의 클릭을 기억한 문서로 판정해 문서를 새로 연다(스스로 옮기는 링크는 속성으로 알아본다)', () => {
  const src = code('./DocumentNavigation.tsx');
  assert.match(src, /^['"]use client['"]/m);
  assert.match(src, /\brememberDocument\(/);
  assert.match(src, /addEventListener\(\s*'click'/);
  assert.match(src, /capture: true|,\s*true\s*\)/, '캡처 단계여야 Next Link보다 먼저 본다');
  assert.match(src, /\.preventDefault\(\)/);
  assert.match(src, /\brememberedHref\(/, '판정을 부른다');
  assert.match(src, /\blocation\.assign\(/, '막은 클릭 대신 문서를 새로 연다');
  // 누른 a의 속성으로 selfNavigates를 채운다(RV-08: 채우지 않으면 알림함의 읽음 처리를 건너뛴다)
  assert.match(src, /\bselfNavigates\b/);
  assert.match(src, /data-self-navigate/);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ⑩ 검색 자동완성(AppShell onNavigate)은 openHref를 거치고 router.push를 바로 부르지 않는다', () => {
  const src = code('../../widgets/app-shell/AppShell.tsx');
  const from = src.indexOf('onNavigate={');
  const to = src.indexOf('onLogout=', from);
  assert.ok(from >= 0 && to > from, 'onNavigate 자리를 찾지 못했다');
  const { calls, rest } = splitOpenHref(src.slice(from, to));
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^openHref\(\s*href\s*,/);
  assert.match(calls[0], /router\.push\b/, '권한이 더 필요하지 않으면 클라이언트 이동이다');
  assert.doesNotMatch(rest, /router\.(push|replace)\b/);
  assert.match(rest, /suggestSource\.selected\(href\)/, '고른 사건은 그대로 센다');
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ⑪ 알림함은 두 곳(읽은 알림, 읽음으로 바꾼 뒤) 모두 openHref를 거치고 router.push를 바로 부르지 않는다', () => {
  const { calls, rest } = splitOpenHref(code('../../_pages/notifications/ui/NotificationsLive.tsx'));
  assert.equal(calls.length, 2);
  for (const c of calls) {
    assert.match(c, /^openHref\(\s*item\.href\s*,/);
    assert.match(c, /router\.push\b/);
  }
  assert.doesNotMatch(rest, /router\.(push|replace)\b/);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ⑭ 알림 항목 링크는 화면이 이동을 맡을 때(onOpen)만 data-self-navigate를 단다(가로채기가 읽음 처리를 건너뛰지 않게, RV-08)', () => {
  const src = code('../../_pages/notifications/ui/NotificationRows.tsx');
  assert.equal(src.split('data-self-navigate').length - 1, 1, '속성은 한 곳에만 단다');
  const link = src.slice(src.indexOf('<a\n'), src.indexOf('</a>'));
  // onOpen이 없으면 속성 자체가 없어야 한다. data-*에 false를 주면 React가 "false"라는 값으로 그려 속성이 남으므로 undefined만 받는다
  assert.match(link, /\bdata-self-navigate=\{\s*onOpen\s*\?\s*(?:''|""|'true'|"true"|true)\s*:\s*undefined\s*\}/);
});

/** src의 open 자리(여는 괄호)에서 짝이 맞는 닫는 괄호까지 */
function balanced(src, open) {
  const pair = { '(': ')', '{': '}' };
  const close = pair[src[open]];
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === src[open]) depth += 1;
    if (src[i] === close && (depth -= 1) === 0) return src.slice(open, i + 1);
  }
  return assert.fail('괄호 짝이 맞지 않는다');
}
/** lacksNeeds(location.href)면 location.reload()를 부르는 글(if문이나 &&) */
const RELOADS = /(?<!!\s*)\blacksNeeds\(\s*(?:window\.)?location\.href\s*\)\s*(?:\)\s*\{?|&&)\s*(?:window\.)?location\.reload\(\)/;

/** DocumentNavigation의 popstate 처리기 글과 그 이름(따로 이름을 붙였을 때) */
function popstateHandler(src) {
  const at = /addEventListener\(\s*'popstate'\s*,\s*/.exec(src);
  assert.ok(at, "window의 'popstate'를 듣지 않는다");
  const rest = src.slice(at.index + at[0].length);
  const name = /^(\w+)\s*[,)]/.exec(rest)?.[1];
  if (!name) return { name: undefined, body: balanced(src, at.index + 'addEventListener'.length) };
  const def = new RegExp(`(?:const ${name}\\s*=|function ${name}\\b)`).exec(src);
  assert.ok(def, `popstate 처리기 ${name}의 정의가 없다`);
  const arrow = src.indexOf('=>', def.index);
  const brace = src.indexOf('{', def.index);
  // 한 줄 화살표 함수면 그 문장까지, 아니면 본문 괄호까지
  const end = src.indexOf(';', def.index);
  return { name, body: arrow >= 0 && (brace < 0 || end < brace) ? src.slice(def.index, end + 1) : balanced(src, brace) };
}

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ⑱ 뒤로·앞으로 가기(popstate)로 온 화면에 권한이 모자라면 문서를 다시 읽는다(RV-07)', () => {
  const src = code('./DocumentNavigation.tsx');
  assert.match(src, /import \{[^}]*\blacksNeeds\b[^}]*\} from '@\/shared\/lib\/document-navigator'/);
  assert.match(popstateHandler(src).body, RELOADS);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ⑲ 판정 코드를 받은 직후에도 지금 주소를 한 번 본다(받기 전에 뒤로 간 경우). 문서를 기억한 다음이다', () => {
  const src = code('./DocumentNavigation.tsx');
  const { name, body } = popstateHandler(src);
  // 처리기 글(정의·등록)을 뺀 나머지에서, 같은 처리기를 부르거나 같은 판정을 직접 한다
  const rest = src.replace(body, (m) => ' '.repeat(m.length));
  const direct = RELOADS.exec(rest)?.index ?? -1;
  const called = name ? (new RegExp(`(?<!function )\\b${name}\\(\\s*\\)`).exec(rest)?.index ?? -1) : -1;
  const check = Math.max(direct, called);
  assert.ok(check >= 0, '코드를 받은 직후의 확인이 없다');
  const remembered = /\brememberDocument\(/.exec(rest)?.index ?? -1;
  assert.ok(remembered >= 0 && remembered < check, '문서를 기억하기 전에는 판정이 늘 false다');
});
