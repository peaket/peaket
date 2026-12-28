// 송장을 파일로 여러 건 등록하기(SCR-023 [배송·반품 처리], d5 §6.6, openapi createPartnerMerchShipmentImport). 계획 FEAT-partner-merch-screens-2026-12-23 MS-01~MS-04, 택배사 파일은 MS-26~MS-28(ADR-0649).
// MS-01~MS-04는 항목 번호로 적은 옛 파일로 본다. 두 파일은 같은 길로 보낸다.
// 콘솔의 /products?tab=ship을 실제로 연다. 서버 대역은 파일을 core-svc parseShipmentCsv와 같은 규칙으로 읽어 줄마다 판정한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, offline, ok, status } from '../../shared/lib/render.test.harness.mjs';
import { everSaid, says } from '../../shared/lib/render.test.auth.mjs';
import { choose, inMain, select, waitAlert } from '../../shared/lib/render.test.event.mjs';
import {
  AGAIN, alertsShown, badFile, button, buttons, complaint, cp949, csv, distinctKeys, FORBIDDEN, fileOf, HEAD, IMPORT, IN_PROGRESS, isOff, itemId, itemOf, ITEMS, keysOf, listed, lost, LOSSES, nameOf, openMerch, orderNumber, PREVIEW, pickupItem, range, RAW, ready, sentFiles, squash, textOf, thing, TOO_LARGE, xlsx,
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
const callsOfPreview = (s) => s.server.count(...PREVIEW.split(' '));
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
  ['③', '주문 번호가 없으면', '항목,택배사,송장번호\n1,CJ,6880-0000-0001', /주문 번호가 없습니다.*M으로 시작하는 13자리/],
  ['④', '항목 번호 파일의 머리 줄이 다르면', `carrier,itemId,trackingNo\nCJ,${itemId(1)},${NO(1)}`, /주문 번호가 없습니다/],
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

test('MS-01 ⑪ 양식에는 지금 목록의 배송 준비 중인 택배가 주문마다 한 줄로 채워지고, 받는 분의 정보는 없다', async (t) => {
  const items = [itemOf(1), itemOf(11, { orderNumber: orderNumber(1), quantity: 2 }), itemOf(2, { status: 'SHIPPED', trackingCarrier: 'CJ', trackingNo: NO(2) }), pickupItem(3), itemOf(4, { productName: '=1+1,"x"' })];
  const s = await openFile(t, { items });
  await s.click(button(s, /양식/));
  const text = (await s.downloads[0].text()).replace(/^\uFEFF/, '');
  assert.equal(text, ['주문번호,상품,택배사,운송장번호', `"${orderNumber(1)}","${thing(1)} · 1개 / ${thing(11)} · 2개",,`, `"${orderNumber(4)}","'=1+1,""x"" · 1개",,`, ''].join('\r\n'));
  assert.doesNotMatch(text, /김|010/);
});

test('MS-01 ⑪-2 내려받은 양식에서 보낸 주문의 줄만 적어 올리면 그 주문만 등록되고, 비워 둔 줄은 건너뛴다', async (t) => {
  const s = await openFile(t);
  await s.click(button(s, /양식/));
  const filled = (await s.downloads[0].text()).replace(`"${thing(2)} · 1개",,`, `"${thing(2)} · 1개",한진택배,${NO(2)}`);
  await pick(s, filled);
  assert.match(s.shownText(), /등록할 수 있는 송장 1건/);
  assert.match(s.shownText(), /비어 건너뛰는 줄이 4개/);
  await send(s);
  await says(s, RESULT, '결과');
  assert.match(squash(s.shownText()), /전체 1건 · 반영 1건 · 실패 0건/);
  assert.deepEqual(s.db.items.map((x) => x.trackingNo), [null, NO(2), null, null, null]);
});

test('MS-01 ⑪-3 양식을 채우지 않고 올리면 보내지 않고 송장을 적으라고 한다', async (t) => {
  const s = await openFile(t);
  await s.click(button(s, /양식/));
  await pick(s, await s.downloads[0].text());
  await choose(s, select(s, '이 파일의 택배사'), 'CJ대한통운');
  assert.match(complaint(s), /송장을 적은 줄이 없습니다/);
  assert.equal(imports(s), 0);
});

test('MS-01 ⑫ 주문 번호를 파일에 넣는 길과 받는 택배사를 보이고, 받는 분의 정보를 보내지 않는다고 알린다', async (t) => {
  const words = (await openFile(t)).shownText();
  assert.match(words, /배송 명단의 주문번호 칸을 택배사 프로그램에/);
  assert.match(words, /이름과 주소는 보내지 않습니다/);
  for (const name of ['CJ대한통운', '한진택배', '롯데택배', '로젠택배', '우체국택배']) assert.ok(words.includes(name), name);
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

/* ---------- MS-26 택배사 파일 ---------- */

/** 택배사 프로그램이 돌려준 표의 꼴: 제목 줄이 있고, 받는 분의 정보가 함께 들었다 */
const COURIER_HEAD = ['No', '집하일자', '운송장번호', '운송장출력횟수', '받는분', '받는분주소', '고객주문번호', '택배사'];
const courierRow = (n, over = {}) => {
  const { tracking = NO(n), order = orderNumber(n), carrier = 'CJ대한통운' } = over;
  return [n, '2026-12-28', tracking, 1, `김강민${n}`, `서울 중구 세종대로 ${n}`, order, carrier];
};
const courierFile = (...rows) => xlsx([['출고 내역'], [], COURIER_HEAD, ...rows]);
const asCsv = (rows) => rows.map((r) => r.map((c) => `"${c}"`).join(',')).join('\r\n');
const ORDER_HEAD = 'orderNumber,carrier,trackingNo';
const shownRow = (s, line) => {
  const [found] = inMain(s, (n) => n.tag === 'tr' && new RegExp(`(^|\\D)${line}(, \\d+)*번째 줄`).test(textOf(n)));
  assert.ok(found, `${line}번째 줄이 없다: ${s.shownText()}`);
  return squash(textOf(found));
};

for (const [n, what, file] of [
  ['①', '엑셀 파일', () => courierFile(courierRow(1), courierRow(2))],
  ['②', '숫자로 저장된 운송장 번호', () => courierFile(courierRow(1, { tracking: Number(NO(1)) }), courierRow(2, { tracking: Number(NO(2)) }))],
  ['③', 'CP949로 저장된 CSV', () => fileOf(cp949(asCsv([COURIER_HEAD, courierRow(1), courierRow(2)])))],
  ['④', '줄표가 든 번호와 엑셀용 표시', () => fileOf(asCsv([COURIER_HEAD]) + `\r\n1,,="6880-0000-0001",1,,,${orderNumber(1)},CJ\r\n2,,'${NO(2)},1,,,${orderNumber(2).toLowerCase()},대한통운`)],
  ['⑤', '두 번째 시트에 든 표', () => xlsx([['안내'], ['문의 1588-0000']], [COURIER_HEAD, courierRow(1), courierRow(2)])],
]) {
  test(`MS-26 ${n} ${what}: 고치지 않고 올리면 열을 알아보고, 세 칸만 보낸다`, async (t) => {
    const s = await openFile(t);
    await pick(s, file());
    assert.equal(complaint(s), '');
    assert.match(s.shownText(), /등록할 수 있는 송장 2건/);
    assert.equal(imports(s), 0, '확인만 했는데 등록했다');
    await send(s);
    await says(s, RESULT, '결과');
    assert.deepEqual(await sentFiles(s), [[ORDER_HEAD, `${orderNumber(1)},CJ,${NO(1)}`, `${orderNumber(2)},CJ,${NO(2)}`].join('\n')]);
    assert.deepEqual(s.db.items.map((x) => x.trackingNo), [NO(1), NO(2), null, null, null]);
  });
}

test('MS-26 ⑥ 받는 분의 이름과 주소는 미리 보기에도 등록에도 나가지 않는다', async (t) => {
  const s = await openFile(t);
  await pick(s, courierFile(courierRow(1)));
  await send(s);
  await says(s, RESULT, '결과');
  const uploads = s.server.calls.filter((c) => c.method === 'POST');
  assert.equal(uploads.length, 2);
  for (const c of uploads) assert.doesNotMatch(new TextDecoder().decode(await new Response(c.body).arrayBuffer()), /김강민|세종대로|송장\.xlsx/);
});

test('MS-26 ⑦ 상품마다 한 줄인 파일은 주문 하나로 묶고, 한 칸에 주문이 여럿이면 나눈다. 여러 주문이 함께 쓰는 송장은 알린다', async (t) => {
  const s = await openFile(t);
  await pick(s, courierFile(courierRow(1), courierRow(1), courierRow(2, { order: `${orderNumber(2)}, ${orderNumber(3)}` })));
  assert.match(s.shownText(), /등록할 수 있는 송장 3건/);
  assert.match(s.shownText(), new RegExp(`주문 여러 건이 묶인 것이 1개 있습니다.*${NO(2)}`));
  await send(s);
  await says(s, RESULT, '결과');
  assert.deepEqual(s.db.items.map((x) => x.trackingNo), [NO(1), NO(2), NO(2), null, null]);
});

/* ---------- MS-27 열을 알아보지 못함 ---------- */

test('MS-27 ① 운송장 번호 열을 알아보지 못하면 보내지 않고, 사람이 고르면 이어서 확인한다', async (t) => {
  const s = await openFile(t);
  await pick(s, xlsx([['주문', '번호1', '번호2'], [orderNumber(1), '1234', NO(1)]]));
  assert.match(complaint(s), /운송장 번호가 어느 열인지/);
  assert.equal(callsOfPreview(s), 0);
  await choose(s, select(s, '이 파일의 택배사'), '로젠택배');
  await choose(s, select(s, '운송장 번호 열'), 'C열 · 번호2');
  await says(s, '등록할 수 있는 송장 1건');
  assert.equal(complaint(s), '');
  await send(s);
  await says(s, RESULT, '결과');
  assert.deepEqual(await sentFiles(s), [`${ORDER_HEAD}\n${orderNumber(1)},LOGEN,${NO(1)}`]);
});

test('MS-27 ② 머리글이 없는 파일은 엑셀의 열 글자로 고른다', async (t) => {
  const s = await openFile(t);
  await pick(s, `${orderNumber(1)},${NO(1)}\n${orderNumber(2)},${NO(2)}`);
  await choose(s, select(s, '운송장 번호 열'), 'B열');
  await choose(s, select(s, '이 파일의 택배사'), 'CJ대한통운');
  await says(s, '등록할 수 있는 송장 2건');
});

test('MS-27 ③ 운송장 번호로 보이는 열이 둘이면 대신 고르지 않는다. 원송장과 반품 송장은 세지 않는다', async (t) => {
  const s = await openFile(t);
  await pick(s, xlsx([['주문번호', '송장번호', '운송장번호'], [orderNumber(1), NO(1), NO(2)]]));
  assert.match(complaint(s), /운송장 번호가 어느 열인지/);
  await s.attach(fileInput(s), xlsx([['주문번호', '원송장번호', '반품송장번호', '송장 번호(필수)', '택배사'], [orderNumber(1), NO(7), NO(8), NO(1), '한진']]));
  await says(s, '등록할 수 있는 송장 1건');
  assert.equal(select(s, '운송장 번호 열').value, '3');
});

test('MS-27 ④ 택배사 열이 없으면 이 파일의 택배사를 고르게 하고, 고르기 전에는 보내지 않는다', async (t) => {
  const s = await openFile(t);
  await pick(s, xlsx([['주문번호', '운송장번호'], [orderNumber(1), NO(1)]]));
  assert.match(complaint(s), /택배사를 골라 주세요/);
  assert.equal(callsOfPreview(s), 0);
  await choose(s, select(s, '이 파일의 택배사'), '우체국택배');
  await says(s, '등록할 수 있는 송장 1건');
});

/* ---------- MS-28 보내기 전에 보이는 것 ---------- */

test('MS-28 ① 맞는 건수와 안 맞는 줄의 까닭을 엑셀의 줄 번호로 보이고, 맞는 것만 등록한다', async (t) => {
  const items = [itemOf(1), itemOf(2, { status: 'SHIPPED', trackingCarrier: 'CJ', trackingNo: NO(90) }), itemOf(3, { status: 'CANCELLED' }), itemOf(4), itemOf(5)];
  const s = await openFile(t, { items });
  // 표는 4번째 줄부터다(제목, 빈 줄, 머리글 다음)
  await pick(s, courierFile(
    courierRow(1),
    courierRow(2),
    courierRow(3),
    courierRow(77),
    courierRow(4, { tracking: '6.88E+11' }),
    courierRow(5),
    courierRow(5, { tracking: NO(55) }),
    courierRow(6, { order: '' }),
    courierRow(7, { carrier: '바람택배' }),
    courierRow(8, { tracking: orderNumber(8) }),
  ));
  assert.match(s.shownText(), /등록할 수 있는 송장 1건/);
  assert.match(s.shownText(), /안 맞는 것이 8건/);
  for (const [line, words] of [
    [5, /이미 다른 송장으로 보낸/], [6, /넣을 수 없는 상태/], [7, /없는 주문/], [8, /엑셀이 송장 번호를 6\.88E\+11처럼 줄여/],
    [9, /송장이 둘 이상/], [11, /주문 번호가 없습니다/], [12, /모르는 택배사입니다\(바람택배\)/], [13, /송장 번호의 꼴이 아닙니다/],
  ]) assert.match(shownRow(s, line), words, `${line}번째 줄`);
  assert.match(shownRow(s, 9), /9, 10번째 줄/);
  assert.doesNotMatch(s.shownText(), RAW);
  assert.deepEqual(s.db.items.map((x) => x.version), [3, 3, 3, 3, 3], '확인만 했는데 바뀌었다');
  await send(s);
  await says(s, /전체 9건 · 반영 1건 · 실패 8건/, '결과');
  assert.match(shownRow(s, 5), /이미 다른 송장으로 보낸/);
  assert.deepEqual(s.db.items.map((x) => x.trackingNo), [NO(1), NO(90), null, null, null]);
});

test('MS-28 ② 맞는 것이 하나도 없으면 등록할 수 없다고 알리고 버튼을 열지 않는다', async (t) => {
  const s = await openFile(t);
  await pick(s, courierFile(courierRow(77)));
  await waitAlert(s, /등록할 수 있는 송장이 없습니다/);
  assert.equal(isOff(button(s, SEND)), true);
});

test('MS-28 ③ 미리 확인하지 못하면 등록을 열지 않고, 다시 확인하면 이어진다', async (t) => {
  const s = await openFile(t);
  s.server.routes[PREVIEW] = offline;
  await pick(s, courierFile(courierRow(1)));
  await waitAlert(s, /아직 아무것도 등록하지 않았습니다/);
  assert.equal(isOff(button(s, SEND)), true);
  s.server.routes[PREVIEW] = s.real[PREVIEW];
  await s.click(button(s, '다시 확인하기'));
  await says(s, '등록할 수 있는 송장 1건');
  assert.equal(alertsShown(s), '');
  assert.equal(isOff(button(s, SEND)), false);
});

test('MS-28 ④ 열을 바꾼 뒤 늦게 온 앞의 답은 버린다', async (t) => {
  const s = await openFile(t);
  const slow = held(s.real[PREVIEW]);
  s.server.routes[PREVIEW] = slow;
  await s.attach(fileInput(s), xlsx([['주문번호', '송장번호', '메모', '택배사'], [orderNumber(1), NO(1), '없음', 'CJ']]));
  await says(s, '확인하는 중');
  await choose(s, select(s, '운송장 번호 열'), '메모');
  slow.release();
  await s.settle();
  assert.match(shownRow(s, 2), /송장 번호의 꼴이 아닙니다\(없음\)/);
  assert.equal(isOff(button(s, SEND)), true, '앞의 답으로 등록이 열렸다');
});

for (const [n, what, bytes] of [
  ['⑤', '옛 엑셀(xls)이나 암호가 걸린 파일', [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]],
  ['⑥', '속이 웹 문서인 xls', [...Buffer.from('<html><table><tr><td>주문번호</td></tr></table></html>')]],
]) {
  test(`MS-28 ${n} ${what}: xlsx로 다시 저장하라고 한다`, async (t) => {
    const s = await openFile(t);
    await pick(s, fileOf(new Uint8Array(bytes), '송장.xls'));
    assert.match(complaint(s), /xlsx\)"로 다시 저장/);
  });
}
