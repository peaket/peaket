// 접속기록에 남는 내려받기 사유는 사람이 적은 글이어야 한다(ADR-0520 결정 8, ASVS v5.0.0-16.2.1, SCR-023·027). 계획 FEAT-partner-event-truth-2026-12-23 ET-20.
// 두 화면은 콘솔에서 실제로 열어 누르고, 나머지는 소스에서 '사유'로 읽히는 칸의 처음 값을 찾는다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { isOff, ok } from '../shared/lib/render.test.harness.mjs';
import { alertsShown, button, buttons, dialog, field, fill, press } from '../shared/lib/render.test.auth.mjs';
import { DETAIL, detailOf, eventOf, openPage, PRODUCTION, R1 } from '../shared/lib/render.test.event.mjs';

const attendees = ok({ items: [], nextCursor: null, bookingCount: 3, ticketCount: 5, asOf: '2026-12-22T00:00:00.000Z' });
/** 판매를 시작한 회차. 시작하기 전에는 명단을 묻지 않는다(ADR-0640) */
const onSale = detailOf({ events: [eventOf(R1, '2027-02-06T09:00:00.000Z', { openAt: '2026-12-01T11:00:00.000Z', saleStatus: 'ON_SALE' })] });
const DOWNLOADS = [
  {
    n: '①', what: '배송 명단', opener: '배송 명단 내려받기',
    open: (t) => openPage(t, { pathname: '/products', file: 'products/page.tsx', search: '?tab=ship', routes: { 'GET /v1/partner/merch-order-items': ok({ items: [], nextCursor: null }) } }),
  },
  {
    n: '②', what: '예매자 명단', opener: '명단 내려받기',
    open: async (t) => {
      const s = await openPage(t, { pathname: `/events/${PRODUCTION}/settlement`, file: 'events/[id]/settlement/page.tsx', params: { id: PRODUCTION }, routes: { [DETAIL]: ok(onSale), [`GET /v1/partner/events/${R1}/attendees`]: attendees } });
      await s.until(() => s.all((n) => n.getAttribute('role') === 'tab').length > 0, '하위 탭');
      await press(s, '예매자 명단');
      return s;
    },
  },
];
const REASON = /사유/;

for (const { n, what, opener, open } of DOWNLOADS) {
  test(`ET-20 ${n} ${what} 내려받기: 사유 칸은 비어 있고 예시는 흐린 글이다. 적지 않으면 보내지 않고 까닭을 보인다 [ASVS v5.0.0-16.2.1]`, async (t) => {
    const s = await open(t);
    const openers = () => buttons(s, opener).filter((n) => n.tag === 'button');
    await s.until(() => openers().length === 1, `[${opener}]`);
    await s.click(openers()[0]);
    const reason = field(s, REASON, dialog(s));
    assert.equal(reason.value, '');
    assert.match(reason.getAttribute('placeholder') ?? '', /\S/);
    for (const blank of ['', '   ']) {
      await s.change(field(s, REASON, dialog(s)), blank);
      await fill(s, /비밀번호/, 'pw-for-test', dialog(s));
      await fill(s, /인증 앱 코드/, '123456', dialog(s));
      const go = button(s, '명단 내려받기', dialog(s));
      if (isOff(go)) {
        // 적을 때까지 꺼 두어도 된다. 그때는 버튼이나 사유 칸이 까닭을 가리켜야 한다
        assert.match([go, field(s, REASON, dialog(s))].map((x) => s.described(x)).join(' '), REASON, '말없이 꺼 두었다');
        continue;
      }
      await s.click(go);
      assert.match(alertsShown(s), REASON);
    }
    assert.deepEqual(s.server.writes(), [], '사유 없이 재인증이나 내려받기를 보냈다');
  });
}

/* ---------- 소스에서 찾기 ---------- */

const ts = createRequire(new URL('../../../../packages/config/package.json', import.meta.url))('typescript');
/** ?state= 시안만 그리는 파일. 보드의 예시 글이 채워져 있다 */
const PREVIEW_ONLY = new Set(['_pages/product-builder/ui/ShippingSection.tsx', '_pages/settlement/ui/RosterTab.tsx']);
const REASONISH = /reason|memo|justif|evidence|사유|근거/i;
/** 고르는 코드('GROSS_AMOUNT')는 글이 아니다 */
const isWriting = (text) => text.trim() !== '' && !/^[A-Z][A-Z0-9_]*$/.test(text);
const literal = (n) => (n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : n && ts.isTemplateExpression(n) ? n.getText() : undefined);

/** 처음 값이 채워진 사유 칸의 줄: useState('글')·useRef('글')의 이름, 폼 상태 객체의 칸 이름, 입력 칸의 value·defaultValue 글 */
function filledReasons(source) {
  const file = ts.createSourceFile('x.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = [];
  const hit = (n, text) => text !== undefined && isWriting(text) && found.push(file.getLineAndCharacterOfPosition(n.getStart(file)).line + 1);
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isCallExpression(n.initializer) && /(^|\.)use(State|Ref)$/.test(n.initializer.expression.getText(file))) {
      let init = n.initializer.arguments[0];
      if (init && ts.isArrowFunction(init)) init = init.body;
      while (init && ts.isParenthesizedExpression(init)) init = init.expression;
      const name = ts.isArrayBindingPattern(n.name) ? n.name.elements[0]?.getText(file) : n.name.getText(file);
      if (REASONISH.test(name ?? '')) hit(n, literal(init));
      if (init && ts.isObjectLiteralExpression(init)) for (const p of init.properties) if (ts.isPropertyAssignment(p) && REASONISH.test(p.name.getText(file))) hit(p, literal(p.initializer));
    }
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const attrs = Object.fromEntries(n.attributes.properties.filter(ts.isJsxAttribute).map((a) => [a.name.getText(file), a.initializer && ts.isJsxExpression(a.initializer) ? a.initializer.expression : a.initializer]));
      if (['id', 'name', 'label', 'aria-label'].some((k) => REASONISH.test(literal(attrs[k]) ?? ''))) for (const k of ['value', 'defaultValue']) hit(n, literal(attrs[k]));
    }
    ts.forEachChild(n, visit);
  };
  visit(file);
  return found;
}

test('ET-20 ③ 찾는 법이 채워 둔 사유만 잡고, 빈 칸·흐린 글·고르는 코드는 잡지 않는다', () => {
  for (const caught of ["const [reason, setReason] = useState('명단 대조')", "const [exportReason, set] = useState(() => '송장 출력')", "const [form, set] = useState({ reason: '대조', format: 'CSV' })", 'const x = <textarea id="dl-reason" defaultValue="대조" />', "const x = <TextArea label=\"사유 (필수)\" value={'대조'} />"]) assert.equal(filledReasons(caught).length, 1, caught);
  for (const passed of ["const [reason, setReason] = useState('')", "const [rejectReason, set] = useState('DAMAGED_BY_BUYER')", 'const x = <textarea id="dl-reason" placeholder="예: 명단 대조" />', "const [name, set] = useState('팬클럽 선예매')", 'const x = <textarea id="dl-reason" value={reason} />']) assert.deepEqual(filledReasons(passed), [], passed);
});

test('ET-20 ④ 실제 화면의 코드에 처음부터 채워 둔 사유가 없다(시안은 뺀다)', () => {
  const src = new URL('../', import.meta.url);
  const files = readdirSync(src, { recursive: true }).map((f) => String(f).replaceAll('\\', '/')).filter((f) => /\.tsx?$/.test(f));
  assert.ok(files.length > 100, `읽은 파일이 너무 적다(${files.length}개)`);
  const hits = files.flatMap((f) => filledReasons(readFileSync(new URL(f, src), 'utf8')).map((line) => `${f}:${line}`));
  assert.deepEqual(hits.filter((h) => !PREVIEW_ONLY.has(h.split(':')[0])), []);
});
