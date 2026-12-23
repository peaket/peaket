// 송장을 파일로 여러 건 등록하기(SCR-023 [배송·반품 처리], d5 §6.6, openapi createPartnerMerchShipmentImport). 계획 FEAT-partner-merch-screens-2026-12-23 MS-01~MS-04.
// 콘솔의 /products?tab=ship을 실제로 연다. 서버 대역은 파일을 core-svc parseShipmentCsv와 같은 규칙으로 읽어 줄마다 판정한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, offline, ok, status } from '../../shared/lib/render.test.harness.mjs';
import { everSaid, says } from '../../shared/lib/render.test.auth.mjs';
import { inMain, waitAlert } from '../../shared/lib/render.test.event.mjs';
import {
  AGAIN, alertsShown, badFile, button, buttons, complaint, cp949, csv, distinctKeys, FORBIDDEN, fileOf, HEAD, IMPORT, IN_PROGRESS, isOff, itemId, itemOf, ITEMS, keysOf, listed, lost, LOSSES, nameOf, openMerch, orderNumber, pickupItem, range, RAW, ready, sentFiles, squash, textOf, TOO_LARGE,
} from '../../shared/lib/render.test.merch.mjs';

const OPEN = '파일로 여러 건 등록';
const SEND = '파일 등록하기';
const NO = (n) => `6880${String(n).padStart(8, '0')}`;
const row = (n, carrier = 'CJ', tracking = NO(n)) => `${itemId(n)},${carrier},${tracking}`;
const GOOD = csv(row(1), row(2), row(3));

const files = (s) => inMain(s, (n) => n.tag === 'input' && n.getAttribute('type') === 'file');
const fileInput = (s) => {
  assert.equal(files(s).length, 1, '파일 칸이 하나가 아니다');
  return files(s)[0];
};
async function openFile(t, options = {}) {
  const s = await openMerch(t, 'ship', { items: range(5, itemOf), ...options });
  await ready(s);
  if (files(s).length === 0) await s.click(button(s, OPEN));
  return s;
}
async function pick(s, file) {
  await s.attach(fileInput(s), typeof file === 'string' ? fileOf(file) : file);
  // 큰 파일은 읽는 데 몇 차례가 걸린다
  await s.until(() => complaint(s) !== '' || (buttons(s, SEND).length > 0 && !isOff(button(s, SEND))), '파일 읽기');
}
const imports = (s) => keysOf(s, IMPORT).length;
const send = (s) => s.click(button(s, SEND));
const RESULT = /전체\D{0,8}\d/;
/** 같은 파일을 다시 보낸다. 고른 파일이 남아 있으면 누르기만 하고, 비웠으면 다시 고른다 */
async function resend(s, file) {
  const [again] = buttons(s, SEND);
  if (!again || isOff(again)) await pick(s, file);
  await send(s);
}

/* ---------- MS-01 보내기 전에 ---------- */

test('MS-01 ① 파일을 고르면 건수를 보이고, 누르기 전에는 보내지 않는다. 누르면 그 파일을 한 번 보낸다', async (t) => {
  const s = await openFile(t);
  await pick(s, GOOD);
  assert.match(s.shownText(), /(^|\D)3(건|행|줄)/);
  assert.equal(imports(s), 0, '고르기만 했는데 보냈다');
  await send(s);
  await says(s, RESULT, '결과');
  assert.deepEqual(await sentFiles(s), [GOOD]);
  assert.deepEqual(s.db.items.slice(0, 4).map((x) => x.trackingNo), [NO(1), NO(2), NO(3), null]);
});

test('MS-01 ② 서버가 받는 꼴은 막지 않는다: BOM, CRLF, 빈 줄, 칸 둘레의 빈칸, 5,000행', async (t) => {
  const many = csv(...range(5000, (n) => row(n)), '', '');
  for (const [what, text, count] of [
    ['엑셀의 UTF-8(BOM·CRLF)', `\uFEFF${GOOD.replaceAll('\n', '\r\n')}\r\n`, /(^|\D)3(건|행|줄)/],
    ['빈 줄', csv(row(1), '', row(2), ''), /(^|\D)2(건|행|줄)/],
    ['빈칸', `itemId, carrier ,trackingNo\n${itemId(1)} , CJ, ${NO(1)}`, /(^|\D)1(건|행|줄)/],
    ['5,000행', many, /5,?000(건|행|줄)/],
  ]) {
    await t.test(what, async (t2) => {
      const s = await openFile(t2);
      await pick(s, text);
      assert.equal(complaint(s), '');
      assert.match(s.shownText(), count);
      await send(s);
      await says(s, RESULT, '결과');
      assert.equal((await sentFiles(s))[0].replace(/^\uFEFF/, ''), text.replace(/^\uFEFF/, ''));
    });
  }
});

const LIMIT = 5 * 1024 * 1024;
for (const [n, what, content, words] of [
  ['③', '머리 줄이 다르면', '항목,택배사,송장번호\n1,CJ,6880-0000-0001', /머리 줄/],
  ['④', '머리 줄의 차례가 다르면', `carrier,itemId,trackingNo\nCJ,${itemId(1)},${NO(1)}`, /머리 줄/],
  ['⑤', '머리 줄이 없으면', `${row(1)}\n${row(2)}`, /머리 줄/],
  ['⑥', '빈 파일이면', '', /비어|비었|없/],
  ['⑦', '머리 줄뿐이면', `${HEAD}\n\n`, /비어|비었|없/],
  ['⑧', '5,000행을 넘으면', csv(...range(5001, (i) => row(i))), /5,?000/],
  ['⑨', '5MB를 넘으면', csv(row(1), 'x'.repeat(LIMIT)), /5\s?MB/i],
]) {
  test(`MS-01 ${n} ${what} 보내지 않고 까닭을 보인다 [ASVS v5.0.0-5.2.1]`, async (t) => {
    const s = await openFile(t);
    await pick(s, fileOf(content));
    assert.match(complaint(s), words);
    const [go] = buttons(s, SEND);
    if (go) await s.click(go);
    assert.equal(imports(s), 0);
    // 맞는 파일로 바꾸면 까닭이 사라지고 보낼 수 있다
    await s.attach(fileInput(s), fileOf(GOOD));
    await s.until(() => buttons(s, SEND).length > 0 && !isOff(button(s, SEND)) && complaint(s) === '', '맞는 파일');
    await send(s);
    await says(s, RESULT, '결과');
    assert.deepEqual(await sentFiles(s), [GOOD]);
  });
}

test('MS-01 ⑩ 파일을 고르지 않으면 보내지 않는다', async (t) => {
  const s = await openFile(t);
  const [go] = buttons(s, SEND);
  if (go) await s.click(go);
  assert.equal(imports(s), 0);
});

test('MS-01 ⑪ 양식에는 지금 목록의 배송 준비 중인 택배가 항목 번호와 주문 번호로 채워지고, 받는 분의 정보는 없다', async (t) => {
  const items = [itemOf(1), itemOf(2, { status: 'SHIPPED', trackingCarrier: 'CJ', trackingNo: NO(2) }), pickupItem(3), itemOf(4, { orderNumber: '=1+1,"x"' })];
  const s = await openFile(t, { items });
  await s.click(button(s, /양식/));
  const text = await s.downloads[0].text();
  assert.equal(text, [`${HEAD},orderNumber`, `${itemId(1)},,,${orderNumber(1)}`, `${itemId(4)},,,'=1+1  x `, ''].join('\r\n'));
  assert.doesNotMatch(text, /김|010/);
});

test('MS-01 ⑪-2 내려받은 양식에서 보낸 주문의 줄만 적어 올리면 그 주문만 등록되고, 비워 둔 줄은 건너뛴다', async (t) => {
  const s = await openFile(t);
  await s.click(button(s, /양식/));
  const filled = (await s.downloads[0].text()).replace(`${itemId(2)},,,`, `${itemId(2)},CJ,${NO(2)},`);
  await pick(s, filled);
  assert.match(s.shownText(), /(^|\D)1(건|행|줄)/);
  await send(s);
  await says(s, RESULT, '결과');
  assert.match(squash(s.shownText()), /전체 1건 · 반영 1건 · 실패 0건/);
  assert.deepEqual(s.db.items.map((x) => x.trackingNo), [null, NO(2), null, null, null]);
});

test('MS-01 ⑪-3 양식을 채우지 않고 올리면 보내지 않고 송장을 적으라고 한다', async (t) => {
  const s = await openFile(t);
  await s.click(button(s, /양식/));
  await pick(s, await s.downloads[0].text());
  assert.match(complaint(s), /송장을 적은 줄이 없습니다/);
  assert.equal(imports(s), 0);
});

test('MS-01 ⑫ 항목 번호가 배송 명단에 있다는 것과 택배사 코드 목록을 보인다', async (t) => {
  const s = await openFile(t);
  const words = s.shownText();
  assert.match(words, /항목 번호[^.]*배송 명단|배송 명단[^.]*항목 번호/);
  for (const [code, name] of [['CJ', 'CJ대한통운'], ['HANJIN', '한진택배'], ['LOTTE', '롯데택배'], ['LOGEN', '로젠택배'], ['POST', '우체국택배']]) {
    assert.ok(inMain(s, (n) => n.tag !== 'option' && textOf(n).includes(code) && textOf(n).includes(name) && textOf(n).length < 200).length > 0, `${name}의 코드 ${code}가 없다`);
  }
});

test('MS-01 ⑬ 먼저 고른 파일이 늦게 읽혀도 뒤에 고른 파일을 덮지 않는다', async (t) => {
  let release;
  const gate = new Promise((r) => (release = r));
  class SlowFile extends File {
    async arrayBuffer() {
      await gate;
      return super.arrayBuffer();
    }
    async text() {
      await gate;
      return super.text();
    }
  }
  const s = await openFile(t);
  await s.attach(fileInput(s), new SlowFile([csv(row(1), row(2))], '앞.csv', { type: 'text/csv' }));
  await pick(s, GOOD);
  release();
  await s.settle();
  await send(s);
  await says(s, RESULT, '결과');
  assert.deepEqual(await sentFiles(s), [GOOD]);
});

/* ---------- MS-02 글자 ---------- */

test('MS-02 ① 엑셀이 저장한 한글 파일(CP949)을 UTF-8로 바꿔 보낸다', async (t) => {
  const text = csv(row(1), row(2, '한진택배')).replaceAll('\n', '\r\n');
  const s = await openFile(t);
  await pick(s, fileOf(cp949(text)));
  assert.equal(complaint(s), '');
  await send(s);
  await says(s, RESULT, '결과');
  assert.equal((await sentFiles(s))[0].replace(/^\uFEFF/, ''), text);
});

test('MS-02 ② UTF-8 한글 파일을 CP949로 잘못 읽지 않는다', async (t) => {
  const text = csv(row(1), row(2, '한진택배'));
  const s = await openFile(t);
  await pick(s, text);
  await send(s);
  await says(s, RESULT, '결과');
  assert.deepEqual(await sentFiles(s), [text]);
});

for (const [n, what, bytes] of [
  ['③', '글자가 깨진 파일', [...Buffer.from(`${HEAD}\n`), 0xc7, 0x20, 0xff, 0x0a]],
  ['④', '엑셀 통합 문서(xlsx)', [0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00, 0xff, 0xfe, 0x00]],
  ['⑤', 'UTF-16 파일', [0xff, 0xfe, ...Buffer.from(GOOD, 'utf16le')]],
]) {
  test(`MS-02 ${n} ${what}: 읽을 수 없다는 까닭을 보이고 보내지 않는다`, async (t) => {
    const s = await openFile(t);
    await pick(s, fileOf(new Uint8Array(bytes)));
    assert.match(complaint(s), /읽을 수 없|읽지 못|글자|인코딩/);
    const [go] = buttons(s, SEND);
    if (go) await s.click(go);
    assert.equal(imports(s), 0);
  });
}

/* ---------- MS-03 결과 ---------- */

const REASONS = { format: /꼴|형식/, missing: /없는|찾을 수 없/, state: /상태/, twice: /겹|중복/ };
/** 이 줄 번호를 적은 가장 작은 자리의 글. 항목 번호 안의 숫자는 줄 번호로 보지 않는다 */
function failure(s, line) {
  const bare = (n) => textOf(n).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ' # ');
  const found = inMain(s, (n) => ['tr', 'li'].includes(n.tag) && new RegExp(`(^|\\D)${line}(\\D|$)`).test(bare(n)) && Object.values(REASONS).some((r) => r.test(textOf(n))));
  assert.ok(found.length > 0, `${line}번째 줄의 실패가 없다: ${s.shownText()}`);
  return squash(textOf(found[0]));
}

test('MS-03 ① 전체·반영·실패 건수와, 실패한 줄마다 줄 번호·항목 번호·사람 말로 된 까닭을 보인다', async (t) => {
  // 2 반영, 3 꼴이 틀림(송장 번호), 4 빈 줄, 5 없는 항목, 6 배송 완료, 7 겹침, 8 항목 번호가 아님
  const text = csv(row(1), row(2, 'CJ', '12'), '', row(77), row(5), row(1, 'CJ', NO(9)), `모르는 번호,CJ,${NO(8)}`);
  const s = await openFile(t, { items: [...range(4, itemOf), itemOf(5, { status: 'DELIVERED' })] });
  await pick(s, text);
  await send(s);
  await says(s, RESULT, '결과');
  const words = s.shownText();
  assert.match(words, /전체\D{0,8}6/);
  assert.match(words, /반영\D{0,8}1/);
  assert.match(words, /실패\D{0,8}5/);
  for (const [line, id, why] of [[3, itemId(2), 'format'], [5, itemId(77), 'missing'], [6, itemId(5), 'state'], [7, itemId(1), 'twice'], [8, null, 'format']]) {
    const said = failure(s, line);
    assert.match(said, REASONS[why], `${line}번째 줄의 까닭`);
    if (id) assert.ok(said.includes(id), `${line}번째 줄에 파일에서 찾을 항목 번호가 온전히 없다: ${said}`);
  }
  assert.match(words, /실패한 (줄|행)만[^.]*다시/);
  assert.doesNotMatch(words, RAW);
});

test('MS-03 ⑤ 실패한 줄이 많아도 모두 볼 수 있다(접어 두거나 내려받게 해도 된다)', async (t) => {
  const missing = range(60, (n) => n + 100);
  const s = await openFile(t);
  await pick(s, csv(row(1), ...missing.map((n) => row(n))));
  await send(s);
  await says(s, /실패\D{0,8}60/, '결과');
  const unseen = () => missing.filter((n) => !s.shownText().includes(itemId(n)));
  for (let i = 0; unseen().length > 0 && i < 10; i += 1) {
    const [more] = buttons(s, /모두 보|펼치|더 보기/);
    if (!more) break;
    await s.click(more);
  }
  if (unseen().length > 0) {
    const [save] = buttons(s, /실패.*내려받|내려받.*실패/);
    assert.ok(save, `실패한 줄 ${unseen().length}개를 볼 길이 없다`);
    await s.click(save);
    const text = await s.downloads.at(-1).text();
    assert.deepEqual(missing.filter((n) => !text.includes(itemId(n))), []);
  }
});

test('MS-03 ② 모두 반영되면 실패 목록과 다시 올리라는 안내가 없다', async (t) => {
  const s = await openFile(t);
  await pick(s, GOOD);
  await send(s);
  await says(s, RESULT, '결과');
  assert.match(s.shownText(), /반영\D{0,8}3/);
  assert.doesNotMatch(s.shownText(), /실패한 (줄|행)만[^.]*다시/);
  assert.equal(alertsShown(s), '');
});

test('MS-03 ③ 반영이 있으면 목록을 다시 읽고, 결과는 그 뒤에도 남는다', async (t) => {
  const s = await openFile(t);
  await pick(s, csv(row(1), row(77)));
  const before = keysOf(s, ITEMS).length;
  await send(s);
  await s.until(() => keysOf(s, ITEMS).length > before && s.shownText().includes(NO(1)), '새 목록');
  await s.settle();
  assert.match(s.shownText(), /반영\D{0,8}1/);
  assert.match(failure(s, 3), REASONS.missing);
});

test('MS-03 ④ 반영은 됐는데 목록을 다시 읽지 못하면, 결과는 남고 목록에만 실패를 보인다', async (t) => {
  const s = await openFile(t);
  await pick(s, GOOD);
  s.server.routes[ITEMS] = status(500);
  await send(s);
  await s.until(() => alertsShown(s) !== '' && RESULT.test(s.shownText()), '결과와 목록 실패');
  assert.match(s.shownText(), /반영\D{0,8}3/);
  assert.doesNotMatch(s.shownText(), /(파일|송장)[^.]{0,12}(등록|올리|보내)지 못했/);
  s.server.routes[ITEMS] = s.real[ITEMS];
  await s.click(buttons(s, AGAIN).find((b) => /불러오|읽/.test(nameOf(b))) ?? buttons(s, AGAIN)[0]);
  await s.until(() => listed(s).length === 5 && alertsShown(s) === '', '목록');
  assert.equal(imports(s), 1, '목록을 다시 읽으려다 파일을 또 보냈다');
});

/* ---------- MS-04 실패 ---------- */

for (const [n, what, answer, words] of [
  ['①', '422 머리 줄', badFile('머리 줄이 itemId,carrier,trackingNo가 아닙니다'), /머리 줄/],
  ['②', '422 행 수', badFile('5000행을 넘습니다'), /5,?000\s?행/],
  ['③', '413', TOO_LARGE, /5\s?MB|너무 (큽|크|커)/i],
  ['④', '409 처리 중', IN_PROGRESS, /처리/],
  ['⑤', '500', status(500), AGAIN],
  ['⑥', '연결 실패', offline, AGAIN],
  ['⑦', '403', FORBIDDEN, /권한|관리자|할 수 없/],
]) {
  test(`MS-04 ${n} ${what}: 까닭을 알리고 반영됐다고 하지 않으며, 다시 보낼 수 있다`, async (t) => {
    const s = await openFile(t, { routes: { [IMPORT]: answer } });
    await pick(s, GOOD);
    await send(s);
    await waitAlert(s, words, what);
    assert.doesNotMatch(s.shownText(), RESULT);
    assert.doesNotMatch(alertsShown(s), RAW);
    // 고치고 나면 그 자리에서 다시 보낼 수 있다
    s.server.routes[IMPORT] = s.real[IMPORT];
    await resend(s, GOOD);
    await says(s, RESULT, '결과');
    assert.equal(alertsShown(s), '');
  });
}

for (const [i, [what, broken]] of LOSSES.entries()) {
  const n = ['⑧', '⑨', '⑮'][i];
  test(`MS-04 ${n} 서버는 처리했는데 ${what} 답을 잃으면, 같은 파일을 다시 보낼 때 같은 멱등 키를 써서 처음 결과를 받는다`, async (t) => {
    const s = await openFile(t);
    s.server.routes[IMPORT] = broken(s.real[IMPORT]);
    await pick(s, GOOD);
    await send(s);
    await waitAlert(s, AGAIN, '답을 잃음');
    s.server.routes[IMPORT] = s.real[IMPORT];
    await resend(s, GOOD);
    await says(s, RESULT, '결과');
    assert.match(s.shownText(), /반영\D{0,8}3/);
    assert.equal(distinctKeys(s, IMPORT).length, 1, '다시 보내며 새 키를 만들었다');
    assert.deepEqual(s.db.items.slice(0, 3).map((x) => x.version), [4, 4, 4], '두 번 반영됐다');
  });
}

test('MS-04 ⑩ 같은 파일을 새로 골라도 같은 멱등 키를 쓴다', async (t) => {
  const s = await openFile(t);
  s.server.routes[IMPORT] = lost(s.real[IMPORT]);
  await pick(s, GOOD);
  await send(s);
  await waitAlert(s, AGAIN, '답을 잃음');
  s.server.routes[IMPORT] = s.real[IMPORT];
  await pick(s, GOOD);
  await send(s);
  await says(s, RESULT, '결과');
  assert.equal(distinctKeys(s, IMPORT).length, 1);
});

test('MS-04 ⑪ 다른 파일이면 새 키다. 이름·크기·고친 때가 같고 내용만 달라도 그렇다', async (t) => {
  const other = csv(row(1, 'CJ', NO(7)), row(2), row(3));
  assert.equal(other.length, GOOD.length);
  const s = await openFile(t);
  s.server.routes[IMPORT] = lost(s.real[IMPORT]);
  await pick(s, GOOD);
  await send(s);
  await waitAlert(s, AGAIN, '답을 잃음');
  s.server.routes[IMPORT] = s.real[IMPORT];
  await pick(s, other);
  await send(s);
  await says(s, RESULT, '결과');
  assert.equal(distinctKeys(s, IMPORT).length, 2);
  assert.equal(s.db.items[0].trackingNo, NO(7));
});

test('MS-04 ⑫ 결과를 받은 뒤 같은 파일을 다시 보내면 새 키다. 옛 결과를 지금 것처럼 보이지 않는다', async (t) => {
  const s = await openFile(t, { items: [itemOf(1), itemOf(2, { status: 'LOCKED' })] });
  const text = csv(row(1), row(2));
  await pick(s, text);
  await send(s);
  await says(s, /실패\D{0,8}1/, '결과');
  s.db.items[1].status = 'READY';
  await pick(s, text);
  await send(s);
  await says(s, /반영\D{0,8}2/, '새 결과');
  assert.equal(distinctKeys(s, IMPORT).length, 2);
});

test('MS-04 ⑬ 두 번 눌러도 한 번만 간다', async (t) => {
  const s = await openFile(t);
  const answer = held(s.real[IMPORT]);
  s.server.routes[IMPORT] = answer;
  await pick(s, GOOD);
  const go = button(s, SEND);
  await Promise.all([s.click(go), s.click(go)]);
  for (const b of buttons(s, /파일 등록/)) await s.click(b);
  assert.equal(imports(s), 1);
  assert.equal(everSaid(s, '반영 '), false, '답이 오기 전에 결과를 말했다');
  answer.release();
  await says(s, RESULT, '결과');
  assert.equal(imports(s), 1);
});

test('MS-04 ⑭ 앞 파일의 결과가 뒤 파일의 실패 곁에 방금 것처럼 남지 않는다', async (t) => {
  const s = await openFile(t);
  await pick(s, csv(row(1), row(2)));
  await send(s);
  await says(s, RESULT, '앞 결과');
  s.server.routes[IMPORT] = status(500);
  await pick(s, csv(row(3), row(4)));
  await send(s);
  await waitAlert(s, AGAIN, '실패');
  assert.doesNotMatch(s.shownText(), RESULT);
});
