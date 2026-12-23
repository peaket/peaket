// F-07-9 SCR-024 실제 API 판매 정책의 휴대폰 배치(I-01, AC-02). d5 §3.9: 표는 카드 목록으로 바꾸고,
// 규칙 편집·저장·JSON 보기·시뮬레이션·명단 올리기는 태블릿·데스크톱에서만 한다.
// 화면을 실제로 그려 폭을 가르는 클래스(max-md:hidden, md:hidden)로 본다. 파일이 어떻게 나뉘었는지는 보지 않는다(FEAT-partner-event-truth-2026-12-23 §6).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flat, held, nameOf, status } from '../../../shared/lib/render.test.harness.mjs';
import { inMain, NOT_FOUND, POLICY } from '../../../shared/lib/render.test.event.mjs';
import { button, buttons, form, lists, NO_SAND, openPolicy, PRESALE, RAW, ready, says, simulation, textOf } from '../../../shared/lib/render.test.policy.mjs';

const inside = (node, cls) => {
  for (let n = node; n; n = n.parent) if ((n.getAttribute('class') ?? '').split(/\s+/).includes(cls)) return true;
  return false;
};
const bigOnly = (n) => inside(n, 'max-md:hidden');
const open = async (t, o = {}) => {
  const s = await openPolicy(t, { rules: [PRESALE, NO_SAND], ...o });
  await ready(s);
  return s;
};

test('AC-02 데스크톱 규칙 표는 휴대폰에서 숨고, 휴대폰에는 이름·조건 요약·상태가 든 카드 목록이 따로 있다', async (t) => {
  const s = await open(t);
  const tables = inMain(s, (n) => n.tag === 'table');
  assert.ok(tables.length > 0 && tables.every(bigOnly), '규칙 표가 휴대폰에서 숨지 않는다');
  for (const [rule, summary] of [[PRESALE, /1인 2매/], [NO_SAND, /\S/]]) {
    const cards = inMain(s, (n) => n.tag === 'li' && inside(n, 'md:hidden') && !bigOnly(n) && textOf(n).includes(rule.name));
    assert.equal(cards.length, 1, `'${rule.name}' 카드가 없다`);
    assert.match(textOf(cards[0]).replace(rule.name, '').replace('초안', ''), summary);
    assert.doesNotMatch(textOf(cards[0]), RAW);
    assert.match(textOf(cards[0]), /초안/);
  }
});

test('AC-02 규칙 편집·저장·지우기·JSON 보기·시뮬레이션·명단 올리기·새 규칙은 휴대폰에 남기지 않고, 안내 카드가 그 자리를 대신한다', async (t) => {
  const s = await open(t);
  for (const name of ['새 규칙', /규칙에 넣기/, '판매 정책 저장', 'JSON 보기', '명단 올리기']) for (const b of buttons(s, name)) assert.ok(bigOnly(b), `[${nameOf(b)}]이(가) 휴대폰에서 숨지 않는다`);
  assert.ok(bigOnly(button(s, 'JSON 보기')));
  assert.ok(bigOnly(form(s)) && bigOnly(simulation(s)));
  for (const n of inMain(s, (x) => x.tag === 'input')) assert.ok(bigOnly(n), `칸 ${n.id}이(가) 휴대폰에서 숨지 않는다`);
  const ruleDeletes = inMain(s, (n) => n.tag === 'button' && /지우기/.test(nameOf(n)) && !lists(s).contains(n));
  assert.ok(ruleDeletes.length > 0 && ruleDeletes.every(bigOnly));
  const notice = inMain(s, (n) => textOf(n) === '규칙 편집과 시뮬레이션은 태블릿이나 데스크톱에서 합니다');
  assert.ok(notice.length > 0 && !notice.some(bigOnly));
  assert.equal(flat(lists(s)).filter((n) => n.getAttribute('type') === 'file').length, 1);
});

test('AC-02 불러오기·404·오류 상태는 폭과 무관하게 글로 남는다', async (t) => {
  for (const [answer, words] of [[held(status(500)), /불러오는 중/], [NOT_FOUND, /공연을 찾을 수 없습니다/], [status(500), /불러오지 못했습니다|읽지 못했습니다/]]) {
    await t.test(String(words), async (t2) => {
      const s = await openPolicy(t2, { routes: { [POLICY]: answer } });
      await says(s, words);
      const [at] = inMain(s, (n) => words.test(textOf(n))).sort((a, b) => textOf(a).length - textOf(b).length);
      assert.ok(!bigOnly(at));
    });
  }
});
