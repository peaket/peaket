// F-06-5 ⑭ 세부 8 SCR-045 문의 기록 패널과 배선(2026-12-04 kind 확인 결함 K4, 계획 F-06-5 '남은 몫 2026-12-04').
// 정본: d5 §7.6 '[우·문의] 문의 기록(시간 순)'·'문의 답변' 상태 행, openapi CsCaseDetail.messages(getOpsCase가 싣는다, 새 생성 호출 없음),
// docs/features/transfer-refund.md §11 R-T51 ⑥(서버 글은 글자 노드로만), docs/security/data-classification.md '고객 문의' 행(브라우저 저장소에 두지 않는다).
// 패널은 props만으로 그리는 서버 그리기로 보고(record = model/inquiry-record.ts inquiryRecordOf의 결과, onReload = 상세 다시 읽기),
// 연결 화면이 getOpsCase 응답에서 기록을 읽어 패널에 넘기고 [다시 불러오기]가 loadDetail을 부르는지는 소스로 본다.
// 구현 전 트리에는 InquiryRecordPanel.tsx가 없어 가져오기부터 실패한다.
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textOf } from '../../dashboard/ui/live/live.test.html.mjs';
import { pageSource } from '../../../shared/lib/test-page-source.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { InquiryRecordPanel } = await import('./InquiryRecordPanel.tsx');

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const noop = () => undefined;
const render = (record) => renderToString(createElement(InquiryRecordPanel, { record, onReload: noop }));
const buttons = (html) => [...html.matchAll(/<button(\s[^>]*)?>([\s\S]*?)<\/button>/g)].map((m) => ({ attrs: m[1] ?? '', text: textOf(m[2]) }));

const READY = {
  state: 'ready',
  messages: [
    { id: 'msg-1', author: '팬', kindLabel: '문의', body: '환불은 [은행] (계좌번호 가림) 계좌로 받고 싶습니다. <img src=x onerror=alert(1)>', at: '11. 20. 23:30' },
    { id: 'msg-2', author: '피켓 고객센터', kindLabel: '진행 경과', body: '판매자에게 확인 중입니다.', at: '11. 21. 10:00' },
    { id: 'msg-3', author: '피켓 고객센터', kindLabel: '답변', body: '환급을 요청했습니다.', at: '11. 23. 12:15' },
  ],
};

test('F-06-5 ⑭ 세부 8 기록이 있으면 문의 기록 제목 아래 줄마다 작성자·종류·본문·시각을 시간 순 글자로 그리고, 본문의 꺾쇠는 이스케이프한다', () => {
  const html = render(READY);
  const text = textOf(html);
  assert.match(text, /문의 기록/);
  for (const m of READY.messages) for (const v of [m.author, m.kindLabel, m.body, m.at]) assert.ok(text.includes(v), `${m.id} ${v}`);
  // 시간 순(받은 차례) 그대로
  assert.ok(text.indexOf('환불은') < text.indexOf('판매자에게') && text.indexOf('판매자에게') < text.indexOf('환급을'), '차례가 바뀌었다');
  // 서버 글은 글자 노드로만 그린다(꺾쇠가 요소가 되지 않는다)
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.deepEqual(buttons(html).filter((b) => /다시 불러오기/.test(b.text)), []);
});

test('F-06-5 ⑭ 세부 8 기록을 못 읽었으면 불러오지 못했다는 글과 [다시 불러오기]를, 기록이 없으면 없다는 글만, 문의 건이 아니면 아무것도 그리지 않는다', () => {
  const failed = render({ state: 'unavailable' });
  assert.match(textOf(failed), /문의 기록을 불러오지 못했습니다/);
  const reload = buttons(failed).filter((b) => /다시 불러오기/.test(b.text));
  assert.equal(reload.length, 1);
  assert.doesNotMatch(reload[0].attrs, /\bdisabled\b/);

  const empty = render({ state: 'ready', messages: [] });
  assert.match(textOf(empty), /문의 기록이 없습니다/);
  assert.doesNotMatch(textOf(empty), /불러오지 못했습니다/);
  assert.deepEqual(buttons(empty), []);

  assert.equal(render({ state: 'none' }), '');
});

test('F-06-5 ⑭ 세부 8 연결 화면은 getOpsCase 응답에서 inquiryRecordOf로 기록을 읽어 패널에 넘기고, [다시 불러오기]는 loadDetail을 부르며, 새 생성 호출·브라우저 저장소·innerHTML을 쓰지 않는다', () => {
  const connected = pageSource(new URL('../', import.meta.url));
  const panel = read('./InquiryRecordPanel.tsx');
  const queries = read('../model/case-queries.ts');
  assert.match(queries, /import \{[^}]*\binquiryRecordOf\b[^}]*\} from '\.\/inquiry-record'/);
  assert.match(connected, /import \{[^}]*\bInquiryRecordPanel\b[^}]*\} from '\.\/InquiryRecordPanel'/);
  // 상세를 읽는 질의(caseQuery)가 같은 응답 본문으로 기록을 읽는다(따로 부르지 않는다). [다시 불러오기](loadDetail)는 그 질의를 다시 읽는다
  assert.match(queries, /ops\.getOpsCase\(/);
  assert.match(queries, /record: inquiryRecordOf\(body, inquiryKindOf\(c\)\)/);
  assert.match(queries, /select: caseDetailOf/);
  assert.match(connected, /const loadDetail = async \(\) => \{[\s\S]{0,200}caseChanged\(client, caseId\)/);
  assert.match(queries, /caseChanged[\s\S]{0,200}invalidateQueries\(\{ queryKey: caseKey\(caseId\) \}\)/);
  // 패널: record와 onReload(→ loadDetail)
  const at = connected.indexOf('<InquiryRecordPanel');
  assert.ok(at >= 0, '패널을 그리지 않는다');
  const tag = connected.slice(at, connected.indexOf('/>', at));
  assert.match(tag, /\brecord=\{/);
  assert.match(tag, /\bonReload=\{reload\}/);
  // 패널은 props로만 그린다(호출·저장소·innerHTML 없음)
  assert.doesNotMatch(panel, /@peaket\/api-client|\bfetch\s*\(|ensureConsoleApi/);
  for (const src of [panel, connected]) {
    assert.doesNotMatch(src, /dangerouslySetInnerHTML/);
    assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB/);
  }
});
