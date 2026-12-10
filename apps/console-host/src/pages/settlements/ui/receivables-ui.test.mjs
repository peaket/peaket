// J-T32 ⑤·⑥·⑧ SCR-049 미수금 표·확인 대화상자 시험(F-07-15-scr049, d5 §7.10·§3.9, settlement §7·§13, ADR-0448).
// 부품은 props만으로 서버 그리기한다(ReceivableTable은 useLayout을 안에서 쓰지 않고 layout을 받는다).
// 구현 전에는 ReceivableTable.tsx·ReceivableActionDialog.tsx가 없어 가져오기부터 실패한다(계획 §4.3).
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { elements, textOf } from '../../dashboard/ui/live/live.test.html.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');

const noop = () => undefined;
const NOW = new Date('2026-12-09T00:00:00.000Z');
const PAST = '2026-11-01T00:00:00.000Z';
const DUE_SOON = '2026-12-01T00:00:00.000Z';
const PHONE_TEXT = '이 작업은 태블릿이나 데스크톱에서 합니다. 휴대폰에서는 볼 수만 있습니다';
const ACTION_LABELS = ['보증으로 충당', '청구', '회수 기록', '손실 처리'];
// 원인 칸은 원시 enum이 아니라 settlement §7의 원인을 쉬운 한국어로 보인다(계획 §3.2).
const CAUSE_LABELS = {
  REFUND_AFTER_PAYOUT: '지급 뒤 환불',
  CHARGEBACK: '카드 이의제기',
  COMPENSATION_ADVANCE: '배상금 미리 지급',
  NEGATIVE_STATEMENT: '음수 정산서',
};

const row = (over = {}) => ({
  receivableId: 'rec-1',
  promoterId: 'promoter-1',
  pg: 'TOSS',
  cause: 'REFUND_AFTER_PAYOUT',
  amount: 500_000,
  remaining: 445_000,
  status: 'OPEN',
  createdAt: PAST,
  ...over,
});

const won = (n) => `₩${n.toLocaleString('ko-KR')}`;

const attrsOf = (raw) => Object.fromEntries([...raw.matchAll(/([^\s"'>/=]+)(?:="([^"]*)")?/g)].map((a) => [a[1], a[2] ?? '']));

/** 보이는 단추(여는 태그 속성 + 글) */
const buttons = (html) =>
  [...html.matchAll(/<button(\s[^>]*)?>([\s\S]*?)<\/button>/g)].map((m) => ({ attrs: attrsOf(m[1] ?? ''), text: textOf(m[2]) }));

const isDisabled = (button) => 'disabled' in button.attrs || button.attrs['aria-disabled'] === 'true';

/** 표의 머리 칸 글 */
const headerCells = (html) => [...html.matchAll(/<th(\s[^>]*)?>([\s\S]*?)<\/th>/g)].map((m) => textOf(m[2]));

/** 표의 본문 줄마다 칸 글(머리 줄은 <td>가 없어 빠진다) */
const bodyCells = (html) =>
  [...html.matchAll(/<tr(\s[^>]*)?>([\s\S]*?)<\/tr>/g)]
    .map((m) => [...m[2].matchAll(/<td(\s[^>]*)?>([\s\S]*?)<\/td>/g)].map((c) => textOf(c[2])))
    .filter((cells) => cells.length > 0);

async function renderTable(props) {
  const { ReceivableTable } = await import('./ReceivableTable.tsx');
  return renderToString(
    createElement(ReceivableTable, { role: 'commander', layout: 'desktop', now: NOW, onAction: noop, rows: [], ...props }),
  );
}

async function renderDialog(kind, over = {}) {
  const { ReceivableActionDialog } = await import('./ReceivableActionDialog.tsx');
  return renderToString(
    createElement(ReceivableActionDialog, {
      action: { kind, label: ACTION_LABELS[['GUARANTEE', 'BILLING', 'COLLECTION', 'WRITE_OFF'].indexOf(kind)], disabled: false, reason: null, dueAt: null },
      row: row(over),
      error: null,
      busy: false,
      onClose: noop,
      onReauth: noop,
      onFormChange: noop,
    }),
  );
}

test('J-T32 ⑤ 미수금 표는 원인·파트너·발생일·남은 금액·단계·동작 여섯 칸과 받은 줄을 모두 그린다', async () => {
  const causes = ['REFUND_AFTER_PAYOUT', 'CHARGEBACK', 'COMPENSATION_ADVANCE', 'NEGATIVE_STATEMENT'];
  const rows = Array.from({ length: 9 }, (_, i) =>
    row({
      receivableId: `rec-${i + 1}`,
      promoterId: `promoter-${String(i + 1).padStart(2, '0')}`,
      cause: causes[i % causes.length],
      amount: 500_000 + i * 1_000,
      remaining: 100_000 + i * 1_000,
      status: i < 2 ? 'OPEN' : i < 4 ? 'BILLED' : 'CLOSED',
      createdAt: `2026-12-0${i + 1}T03:00:00.000Z`,
    }),
  );
  const html = await renderTable({ rows });

  assert.deepEqual(headerCells(html), ['원인', '파트너', '발생일', '남은 금액', '단계', '동작'], '여섯 칸 머리가 d5 §7.10과 다르다');
  const cells = bodyCells(html);
  assert.equal(cells.length, 9, '받은 9줄을 모두 그리지 않았다(8줄 자르기 없음)');
  for (const [i, line] of cells.entries()) {
    const cause = causes[i % causes.length];
    assert.equal(line.length, 6, `${i + 1}번째 줄의 칸 수가 여섯이 아니다`);
    assert.equal(line[0], CAUSE_LABELS[cause], `${i + 1}번째 줄의 원인이 한국어 라벨이 아니다(${cause})`);
    assert.notEqual(line[0].trim(), '', `${i + 1}번째 줄의 원인 칸이 비어 있다`);
    assert.equal(line[1], `promoter-${String(i + 1).padStart(2, '0')}`, `${i + 1}번째 줄의 파트너가 다르다`);
    assert.ok(line[3].includes(won(100_000 + i * 1_000)), `${i + 1}번째 줄의 남은 금액이 다르다`);
    // 발생일은 KST 날짜다(2026-12-01T03:00Z → 12월 1일).
    assert.match(line[2], new RegExp(`2026[^\\d]{1,3}12[^\\d]{1,3}${i + 1}`), `${i + 1}번째 줄의 발생일이 KST 날짜가 아니다`);
  }
  // 원인 칸에는 원시 enum이 아니라 한국어 라벨만 보인다.
  const text = textOf(html);
  for (const cause of causes) {
    assert.equal(text.includes(cause), false, `원인 칸에 원시 enum ${cause}가 보인다`);
  }
  assert.ok(text.includes('음수 정산서'), '원인 한국어 라벨이 보이지 않는다');
  // 9번째 줄의 고유 글자가 보인다.
  assert.ok(text.includes('promoter-09'));
  assert.ok(text.includes(won(108_000)));

  // 모르는 값·빈 값도 원인 칸을 비우지 않고 '그 밖의 원인'으로 보인다(계획 §3.2 receivableCauseLabel, RV-06).
  const unknown = await renderTable({
    rows: [
      row({ cause: 'SOMETHING_NEW' }),
      row({ receivableId: 'rec-2', promoterId: 'promoter-02', cause: '' }),
      row({ receivableId: 'rec-3', promoterId: 'promoter-03', cause: undefined }),
    ],
  });
  const unknownCells = bodyCells(unknown);
  assert.equal(unknownCells.length, 3, '모르는 값·빈 값 원인 줄을 모두 그리지 않았다');
  for (const [i, line] of unknownCells.entries()) {
    assert.equal(line[0], '그 밖의 원인', `${i + 1}번째 모르는/빈 원인 줄이 '그 밖의 원인'이 아니다`);
    assert.notEqual(line[0].trim(), '', `${i + 1}번째 모르는/빈 원인 줄의 원인 칸이 비어 있다`);
  }
  const unknownText = textOf(unknown);
  assert.equal(unknownText.includes('SOMETHING_NEW'), false, '모르는 원인이 원시 enum으로 보인다');
  assert.equal(unknownText.includes('undefined'), false, "원인 칸에 'undefined'가 보인다");
});

test('J-T32 ⑤ 미수금 표는 OPEN에 보증으로 충당·청구를, BILLED에 회수 기록·손실 처리를 차례대로 그리고 유예 전·권한 밖 단추는 비활성과 이유를 보인다', async () => {
  const open = await renderTable({ rows: [row({ status: 'OPEN', createdAt: PAST })] });
  const openButtons = buttons(open);
  assert.deepEqual(openButtons.map((b) => b.text), ['보증으로 충당', '청구'], 'OPEN 동작의 차례가 상계 → 보증 → 청구와 다르다');
  for (const button of openButtons) assert.equal(isDisabled(button), false, `OPEN ${button.text}가 막혀 있다`);

  const billed = await renderTable({ rows: [row({ status: 'BILLED', createdAt: PAST })] });
  const billedButtons = buttons(billed);
  assert.deepEqual(billedButtons.map((b) => b.text), ['회수 기록', '손실 처리'], 'BILLED 동작의 차례가 다르다');
  for (const button of billedButtons) assert.equal(isDisabled(button), false, `BILLED ${button.text}가 막혀 있다`);

  // 유예 전(발생 30일 전) OPEN 단추는 막고 청구할 수 있는 날을 보인다.
  const notDue = await renderTable({ rows: [row({ status: 'OPEN', createdAt: DUE_SOON })] });
  const notDueText = textOf(notDue);
  const notDueButtons = buttons(notDue);
  assert.deepEqual(notDueButtons.map((b) => b.text), ['보증으로 충당', '청구']);
  for (const button of notDueButtons) assert.equal(isDisabled(button), true, `유예 전 ${button.text}가 켜져 있다`);
  assert.match(notDueText, /발생 30일이 지난 .+부터 할 수 있습니다/, '청구할 수 있는 날 안내가 없다');
  assert.match(notDueText, /2026[^\d]{1,3}12[^\d]{1,3}31/, '유예가 끝나는 날(발생 30일 뒤)이 틀리다');

  // 권한 밖(viewer) 네 단추는 숨기지 않고 막으며 이유를 보인다.
  const viewer = await renderTable({ role: 'viewer', rows: [row({ status: 'BILLED', createdAt: PAST })] });
  const viewerButtons = buttons(viewer);
  assert.deepEqual(viewerButtons.map((b) => b.text), ['회수 기록', '손실 처리'], 'viewer에게 네 단추를 숨겼다');
  for (const button of viewerButtons) assert.equal(isDisabled(button), true, `viewer ${button.text}가 켜져 있다`);
  assert.ok(textOf(viewer).includes('미수금 보증 충당·청구·회수·손실은 commander가 합니다'));

  // 끝난 미수금은 동작 칸이 빈 값이고 단추가 없다.
  const ended = await renderTable({ rows: [row({ status: 'CLOSED' }), row({ receivableId: 'rec-2', promoterId: 'promoter-2', status: 'WRITTEN_OFF' })] });
  assert.equal(buttons(ended).length, 0, '끝난 미수금에 동작 단추가 있다');
  for (const line of bodyCells(ended)) {
    assert.equal(line[5], '', '끝난 미수금의 동작 칸이 비어 있지 않다');
  }
});

test('J-T32 ⑥ 확인 대화상자는 파트너·원인·남은 금액·사유를, 회수면 금액 칸을, 손실이면 danger 문구를 보인다', async () => {
  for (const kind of ['GUARANTEE', 'BILLING', 'COLLECTION', 'WRITE_OFF']) {
    const html = await renderDialog(kind);
    const text = textOf(html);
    assert.ok(text.includes('promoter-1'), `${kind} 대화상자에 파트너가 없다`);
    assert.ok(text.includes(CAUSE_LABELS.REFUND_AFTER_PAYOUT), `${kind} 대화상자에 원인이 한국어 라벨로 없다`);
    assert.equal(text.includes('REFUND_AFTER_PAYOUT'), false, `${kind} 대화상자에 원시 원인 enum이 보인다`);
    assert.ok(text.includes(won(445_000)), `${kind} 대화상자에 남은 금액이 없다`);
    assert.ok(text.includes('사유'), `${kind} 대화상자에 사유 칸이 없다`);
    assert.ok(text.includes('팬 개인정보를 적지 마세요'), `${kind} 대화상자에 개인정보 금지 글이 없다`);
    assert.ok(text.includes('재인증하고 실행'), `${kind} 대화상자에 [재인증하고 실행]이 없다`);
    assert.equal(elements(html, 'textarea').length, 1, `${kind} 대화상자의 사유 칸이 하나가 아니다`);

    if (kind === 'COLLECTION') {
      assert.ok(text.includes('회수 금액'), '회수 대화상자에 금액 칸 이름이 없다');
      assert.ok(elements(html, 'input').length >= 1, '회수 대화상자에 금액 입력 칸이 없다');
    } else {
      assert.equal(text.includes('회수 금액'), false, `${kind} 대화상자에 회수 금액 칸이 있다`);
      assert.equal(elements(html, 'input').length, 0, `${kind} 대화상자에 금액 입력 칸이 있다`);
    }

    if (kind === 'WRITE_OFF') {
      assert.ok(text.includes('손실 처리는 되돌리지 않습니다'), '손실 대화상자에 되돌리지 않는다는 글이 없다');
      assert.match(html, /danger/, '손실 대화상자가 danger 꼴이 아니다');
    }
  }

  // 모르는 원인도 표와 같은 fallback 라벨을 쓴다(계획 §3.2, RV-06).
  for (const cause of ['SOMETHING_NEW', '']) {
    const html = await renderDialog('BILLING', { cause });
    const text = textOf(html);
    assert.ok(text.includes('그 밖의 원인'), `모르는/빈 원인(${JSON.stringify(cause)}) 대화상자에 '그 밖의 원인'이 없다`);
    assert.equal(text.includes('SOMETHING_NEW'), false, '모르는 원인 대화상자에 원시 enum이 보인다');
  }
});

test('J-T32 ⑧ 휴대폰 폭에서는 네 단추가 없고 미수금 표는 읽기만 한다', async () => {
  const rows = [row({ status: 'OPEN', createdAt: PAST }), row({ receivableId: 'rec-2', promoterId: 'promoter-2', status: 'OPEN', remaining: 123_000 })];
  const phone = await renderTable({ layout: 'phone', rows });
  const phoneText = textOf(phone);
  const phoneButtons = buttons(phone);
  // d5 §3.9: 범위 밖 동작 단추만 두지 않는다. 안내 카드의 [링크 복사]는 그대로 둔다.
  const actionButtons = phoneButtons.filter((button) => ACTION_LABELS.some((label) => button.text.includes(label)));
  assert.deepEqual(actionButtons.map((button) => button.text), [], '휴대폰 미수금 표에 동작 단추가 있다');
  assert.match(phone, /role="note"/, '휴대폰 범위 밖 안내 카드가 없다');
  assert.ok(phoneText.includes(PHONE_TEXT), '휴대폰에 태블릿·데스크톱 안내 글이 없다');
  const copyButtons = phoneButtons.filter((button) => button.text.trim() === '링크 복사');
  assert.ok(copyButtons.length >= 1, '휴대폰 범위 밖 안내 카드에 [링크 복사]가 없다');
  assert.equal(phoneButtons.length, copyButtons.length, '휴대폰 미수금 영역에 동작 단추가 아닌 단추가 남아 있다');
  assert.ok(phoneText.includes('promoter-1'));
  assert.ok(phoneText.includes('promoter-2'));
  assert.ok(phoneText.includes(won(445_000)));
  assert.ok(phoneText.includes(won(123_000)));

  // 태블릿·데스크톱에서는 같은 줄에 단추가 있다(휴대폰만 읽기 전용).
  const desktop = await renderTable({ layout: 'desktop', rows });
  assert.ok(buttons(desktop).length >= 2, '데스크톱에 동작 단추가 없다');
  assert.equal(textOf(desktop).includes(PHONE_TEXT), false, '데스크톱에 휴대폰 안내 글이 있다');
});

test('F07C ⑦ 미수금 표는 nextCursor가 있을 때 [더 보기]를 보이고 휴대폰에서도 읽기만 한다', async () => {
  const rows = [row({ status: 'OPEN', createdAt: PAST })];

  // nextCursor가 있으면 [더 보기]가 보이고 누를 수 있다.
  const more = await renderTable({ rows, nextCursor: 'c2', onMore: noop });
  const moreButton = buttons(more).find((button) => button.text.trim() === '더 보기');
  assert.ok(moreButton, 'nextCursor가 있는데 [더 보기]가 없다');
  assert.equal(isDisabled(moreButton), false, '[더 보기]가 막혀 있다');
  assert.equal(bodyCells(more).length, 1, '[더 보기]를 더하며 받은 줄을 바꿨다');
  assert.ok(textOf(more).includes('promoter-1'));

  // nextCursor가 null이거나 없으면 [더 보기]가 없다(끝은 nextCursor null로만 판정한다).
  for (const nextCursor of [null, undefined, '']) {
    const end = await renderTable({ rows, nextCursor, onMore: noop });
    assert.equal(buttons(end).some((button) => button.text.trim() === '더 보기'), false, `nextCursor=${String(nextCursor)}인데 [더 보기]가 있다`);
  }

  // 휴대폰에서도 [더 보기]는 읽기라 남고, 동작 단추 네 개만 없다(d5 §3.9).
  const phone = await renderTable({ layout: 'phone', rows, nextCursor: 'c2', onMore: noop });
  const phoneButtons = buttons(phone);
  assert.ok(phoneButtons.some((button) => button.text.trim() === '더 보기'), '휴대폰에서 [더 보기]가 사라졌다');
  const actionButtons = phoneButtons.filter((button) => ACTION_LABELS.some((label) => button.text.includes(label)));
  assert.deepEqual(actionButtons.map((button) => button.text), [], '휴대폰 미수금 표에 동작 단추가 있다');
  assert.ok(phoneButtons.some((button) => button.text.trim() === '링크 복사'), '휴대폰 범위 밖 안내 카드에 [링크 복사]가 없다');
  assert.ok(textOf(phone).includes(PHONE_TEXT));
});

test('F07P ⑥ 미수금 표·확인 대화상자는 파트너 이름을 보이고 없으면 ID를 보인다', async () => {
  // 9줄 가운데 5번째만 이름이 없다. 표는 이름을, 없으면 promoterId를 보인다(계획 §3.4).
  const rows = Array.from({ length: 9 }, (_, i) =>
    row({
      receivableId: `rec-${i + 1}`,
      promoterId: `promoter-${String(i + 1).padStart(2, '0')}`,
      promoterName: i === 4 ? null : `공연사 ${i + 1}`,
      amount: 500_000 + i * 1_000,
      remaining: 100_000 + i * 1_000,
      status: i < 2 ? 'OPEN' : i < 4 ? 'BILLED' : 'CLOSED',
      createdAt: `2026-12-${String(i + 1).padStart(2, '0')}T03:00:00.000Z`,
    }),
  );
  const html = await renderTable({ rows });

  // 기존 여섯 칸 머리와 9줄 그리기는 그대로다.
  assert.deepEqual(headerCells(html), ['원인', '파트너', '발생일', '남은 금액', '단계', '동작'], '여섯 칸 머리가 d5 §7.10과 다르다');
  const cells = bodyCells(html);
  assert.equal(cells.length, 9, '받은 9줄을 모두 그리지 않았다');
  for (const [i, line] of cells.entries()) {
    assert.equal(line.length, 6, `${i + 1}번째 줄의 칸 수가 여섯이 아니다`);
    const expected = i === 4 ? `promoter-${String(i + 1).padStart(2, '0')}` : `공연사 ${i + 1}`;
    assert.equal(line[1], expected, `${i + 1}번째 줄의 파트너 칸이 이름/ID 대체 규칙과 다르다`);
  }

  const text = textOf(html);
  assert.ok(text.includes('공연사 1'), '이름이 있는 줄에 파트너 이름이 보이지 않는다');
  assert.ok(text.includes('공연사 9'), '마지막 줄에 파트너 이름이 보이지 않는다');
  assert.ok(text.includes('promoter-05'), '이름이 null인 줄에 promoterId가 보이지 않는다');
  assert.equal(text.includes('promoter-01'), false, '이름이 있는 줄에 promoterId를 함께 보인다');
  assert.equal(text.includes('undefined'), false, "파트너 칸에 'undefined'가 보인다");
  assert.equal(text.includes('null'), false, "파트너 칸에 'null' 글자가 보인다");

  // 동작 단추 차례는 이름과 무관하게 그대로다.
  const open = await renderTable({ rows: [row({ promoterName: '피켓 공연', status: 'OPEN', createdAt: PAST })] });
  assert.deepEqual(buttons(open).map((b) => b.text), ['보증으로 충당', '청구'], 'OPEN 동작의 차례가 바뀌었다');
  const billed = await renderTable({ rows: [row({ promoterName: '피켓 공연', status: 'BILLED', createdAt: PAST })] });
  assert.deepEqual(buttons(billed).map((b) => b.text), ['회수 기록', '손실 처리'], 'BILLED 동작의 차례가 바뀌었다');

  // 확인 대화상자 네 동작도 같은 규칙이다. 이름이 있으면 이름, null이면 promoterId다.
  for (const kind of ['GUARANTEE', 'BILLING', 'COLLECTION', 'WRITE_OFF']) {
    const namedHtml = await renderDialog(kind, { promoterName: '피켓 공연' });
    const namedText = textOf(namedHtml);
    assert.ok(namedText.includes('피켓 공연'), `${kind} 대화상자에 파트너 이름이 없다`);
    assert.equal(namedText.includes('promoter-1'), false, `${kind} 대화상자가 이름 대신 promoterId를 보인다`);
    assert.ok(namedText.includes('재인증하고 실행'), `${kind} 대화상자에 [재인증하고 실행]이 없다`);
    assert.equal(namedText.includes('undefined'), false, `${kind} 대화상자에 'undefined'가 보인다`);
    assert.equal(namedText.includes('null'), false, `${kind} 대화상자에 'null' 글자가 보인다`);
    if (kind === 'COLLECTION') {
      assert.ok(namedText.includes('회수 금액'), '회수 대화상자에 금액 칸 이름이 없다');
      assert.ok(elements(namedHtml, 'input').length >= 1, '회수 대화상자에 금액 입력 칸이 없다');
    } else {
      assert.equal(namedText.includes('회수 금액'), false, `${kind} 대화상자에 회수 금액 칸이 있다`);
      assert.equal(elements(namedHtml, 'input').length, 0, `${kind} 대화상자에 금액 입력 칸이 있다`);
    }
    if (kind === 'WRITE_OFF') {
      assert.ok(namedText.includes('손실 처리는 되돌리지 않습니다'), '손실 대화상자에 되돌리지 않는다는 글이 없다');
      assert.match(namedHtml, /danger/, '손실 대화상자가 danger 꼴이 아니다');
    }

    const fallbackHtml = await renderDialog(kind, { promoterName: null });
    const fallbackText = textOf(fallbackHtml);
    assert.ok(fallbackText.includes('promoter-1'), `${kind} 대화상자에 이름이 없을 때 promoterId가 없다`);
    assert.equal(fallbackText.includes('undefined'), false, `${kind} 대화상자에 'undefined'가 보인다`);
    assert.equal(fallbackText.includes('null'), false, `${kind} 대화상자에 'null' 글자가 보인다`);
  }

  // 휴대폰은 읽기 전용 그대로이고 이름도 보인다.
  const phone = await renderTable({ layout: 'phone', rows });
  const actionButtons = buttons(phone).filter((button) => ACTION_LABELS.some((label) => button.text.includes(label)));
  assert.deepEqual(actionButtons.map((button) => button.text), [], '휴대폰 미수금 표에 동작 단추가 있다');
  assert.ok(textOf(phone).includes('공연사 1'), '휴대폰 미수금 표에 파트너 이름이 보이지 않는다');
  assert.ok(textOf(phone).includes('promoter-05'), '휴대폰 미수금 표에 이름이 없을 때 promoterId가 보이지 않는다');
});
