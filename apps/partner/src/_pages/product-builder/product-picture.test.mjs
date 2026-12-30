// 상품 사진(SCR-023, ADR-0674 결정 9, openapi putPartnerProductImage·deletePartnerProductImage). 콘솔의 /products/[id]를 실제로 연다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { offline, status } from '../../shared/lib/render.test.harness.mjs';
import { inMain } from '../../shared/lib/render.test.event.mjs';
import { fill } from '../../shared/lib/render.test.auth.mjs';
import { button, buttons, callsOf, DELETE_PICTURE, field, formOf, LOADING, openMerch, productId, productOf, PUT_PICTURE, UPDATE } from '../../shared/lib/render.test.merch.mjs';
import { pictureIssue } from './model/product-picture.ts';

const ID = productId(1);
const ALT = /^사진 설명/;
const NAME = /^상품명/;

/** 앞부분만 진짜인 PNG */
function png(width, height, name = 'lightstick.png') {
  const bytes = new Uint8Array(64);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return new File([bytes], name, { type: 'image/png' });
}
async function openEdit(t, over = {}) {
  const s = await openMerch(t, ID, { products: [productOf(1, { version: 1, ...over })] });
  await s.until(() => s.shownText().includes('상품 고치기') && !LOADING.test(s.shownText()), '고치기 화면');
  return s;
}
const attach = (s, file) => s.attach(inMain(s, (n) => n.tag === 'input' && n.getAttribute('type') === 'file')[0], file);
async function upload(s, alt = '파란 불이 켜진 응원봉') {
  await attach(s, png(1200, 1200));
  await s.until(() => s.shownText().includes('lightstick.png'), '고른 파일');
  await fill(s, ALT, alt);
  await s.click(button(s, '사진 올리기'));
}
const patches = (s) => callsOf(s, UPDATE(ID)).map((c) => ({ ifMatch: c.headers['if-match'], ...JSON.parse(c.body) }));

test('V-T46 ADR-0674 ① 사진을 올리면 적던 폼 값은 그대로 있고, 이어서 저장해도 새 판과 새 사진으로 나간다', async (t) => {
  const s = await openEdit(t);
  await fill(s, NAME, '고치던 이름');
  await upload(s);
  await s.until(() => s.shownText().includes('사진을 올렸습니다'), '올린 뒤');
  const [sent] = callsOf(s, PUT_PICTURE(ID));
  assert.equal(sent.headers['if-match'], '"1"');
  assert.equal(sent.headers['x-requested-with'], 'peaket-partner');
  assert.equal((await formOf(sent)).get('alt'), '파란 불이 켜진 응원봉');
  assert.equal(field(s, NAME).value, '고치던 이름');
  const [img] = inMain(s, (n) => n.tag === 'img' && n.getAttribute('width') === '160');
  assert.equal(img.getAttribute('src'), 'https://img.peaket.example/production/picture-1/320.webp');

  await s.click(button(s, '고치기 저장'));
  await s.until(() => patches(s).length === 1, '저장');
  assert.equal(patches(s)[0].ifMatch, '"2"');
  assert.equal(patches(s)[0].attributes.imageUrl, 'https://img.peaket.example/production/picture-1');
});

test('V-T46 ADR-0674 ② 사진을 지우면 사진 없음으로 돌아가고 [사진 지우기]가 없어진다', async (t) => {
  const imageUrl = 'https://img.peaket.example/production/old';
  const s = await openEdit(t, { imageUrl, attributes: { imageUrl, imageAlt: '옛 사진' } });
  await s.click(button(s, '사진 지우기'));
  await s.until(() => s.shownText().includes('사진 없음'), '지운 뒤');
  assert.equal(callsOf(s, DELETE_PICTURE(ID)).length, 1);
  assert.equal(buttons(s, '사진 지우기').length, 0);
});

test('V-T46 ADR-0674 ③ 작은 사진과 설명 없는 사진은 보내지 않고 까닭을 알린다', async (t) => {
  const s = await openEdit(t);
  await attach(s, png(799, 1200));
  await s.until(() => s.shownText().includes('가로 800px 이상인 사진을 골라 주세요'), '크기 안내');
  assert.equal(buttons(s, '사진 올리기').length, 0);
  await upload(s, ' ');
  await s.until(() => s.shownText().includes('사진 설명을 적어 주세요'), '설명 안내');
  assert.equal(callsOf(s, PUT_PICTURE(ID)).length, 0);
});

test('V-T46 ADR-0674 ④ 서버는 올렸는데 답을 잃으면 지금 상품을 읽어 올린 것으로 보인다', async (t) => {
  const s = await openEdit(t);
  const real = s.real[PUT_PICTURE(ID)];
  s.server.routes[PUT_PICTURE(ID)] = async (req) => {
    await real(req);
    return offline(req);
  };
  await upload(s);
  await s.until(() => s.shownText().includes('사진을 올렸습니다'), '올린 뒤');
});

test('V-T46 ADR-0674 ⑤ 거절되면 고른 파일과 설명을 남기고 까닭을 알린다', async (t) => {
  const s = await openEdit(t);
  for (const [answer, said] of [
    [status(412, 'precondition-failed'), '다른 곳에서 이 상품을 먼저 고쳤습니다'],
    [status(503, 'image-processing-unavailable'), '사진을 잠시 확인할 수 없습니다'],
    [status(409, 'feature-off'), '아직 열지 않은 기능입니다'],
  ]) {
    s.server.routes[PUT_PICTURE(ID)] = answer;
    await upload(s);
    await s.until(() => s.shownText().includes(said), said);
    assert.equal(field(s, ALT).value, '파란 불이 켜진 응원봉');
  }
});

test('V-T46 ADR-0674 ⑥ 새 상품 화면에는 사진 칸 대신 저장한 뒤 올린다는 안내가 있다', async (t) => {
  const s = await openMerch(t, 'new');
  assert.match(s.shownText(), /상품 사진은 저장한 뒤 고치기 화면에서 올립니다/);
  assert.equal(inMain(s, (n) => n.tag === 'input' && n.getAttribute('type') === 'file').length, 0);
});

test('V-T46 ADR-0674 ⑦ 형식과 이름이 다르면 거절한다', () => {
  assert.notEqual(pictureIssue({ head: new TextEncoder().encode('GIF89a..........'), type: 'image/png', name: 'a.png', size: 100 }), null);
});
