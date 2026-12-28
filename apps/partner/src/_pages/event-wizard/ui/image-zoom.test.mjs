// SCR-021 등록·고치기 화면에서 올린 그림을 누르면 크게 보기가 열린다(포스터·상세 이미지 모두). 닫기·넘기기·크기는 shared/ui/image-viewer.test.mjs가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameOf } from '../../../shared/lib/render.test.harness.mjs';
import { largestDerivative } from '../model/edit-images.ts';
import { flat, imageOf, openEdit, openNew, pick, png } from './wizard.test.screen.mjs';

const dialog = (s) => s.all((n) => n.getAttribute('aria-modal') === 'true')[0];
const opened = (s) => {
  const imgs = flat(dialog(s)).filter((n) => n.tag === 'img');
  assert.equal(imgs.length, 1);
  return imgs[0];
};

for (const [name, open] of [['등록', openNew], ['등록 정보 고치기', openEdit]]) {
  test(`FR-022 IV-04 ① ${name}: 고른 포스터와 상세 이미지를 누르면 그 그림이 크게 열리고, 닫으면 그 그림으로 초점이 돌아간다`, async (t) => {
    const s = await open(t);
    await pick(s, '포스터', png('p.png', 800, 1000));
    await pick(s, '상세 이미지', png('a.png', 800, 1000), png('b.png', 800, 1000));
    for (const [file, count] of [['p.png', null], ['b.png', '2 / 2']]) {
      const thumb = s.button(`${file} 크게 보기`);
      const src = flat(thumb).find((n) => n.tag === 'img').getAttribute('src');
      await s.click(thumb);
      assert.equal(opened(s).getAttribute('src'), src, file);
      assert.equal(flat(dialog(s)).filter((n) => n.getAttribute('role') === 'status').map(nameOf)[0] ?? null, count, file);
      await s.key('Escape');
      assert.equal(dialog(s), undefined);
      assert.equal(nameOf(s.focused()), `${file} 크게 보기`);
    }
  });
}

test('FR-022 IV-04 ② 등록 정보 고치기: 서버에 올라간 그림은 가장 넓은 파생본으로 크게 연다', async (t) => {
  const derivatives = (id) => ({ '320.avif': `https://img.peaket.example/${id}/320.avif`, '320.webp': `https://img.peaket.example/${id}/320.webp`, '960.webp': `https://img.peaket.example/${id}/960.webp`, '1280.webp': `https://img.peaket.example/${id}/1280.webp` });
  const s = await openEdit(t, { detail: { images: [{ ...imageOf('POSTER', 0), derivatives: derivatives('p') }, { ...imageOf('DETAIL', 0), derivatives: derivatives('d') }] } });
  await s.click(s.button('포스터 크게 보기'));
  assert.equal(opened(s).getAttribute('src'), 'https://img.peaket.example/p/1280.webp');
  await s.key('Escape');
  await s.click(s.button('상세 1 크게 보기'));
  assert.equal(opened(s).getAttribute('src'), 'https://img.peaket.example/d/1280.webp');
});

test('FR-022 IV-04 ③ 파생본이 없으면(비공개 자리) 크게 볼 주소도 없다', () => {
  assert.equal(largestDerivative({}), undefined);
  assert.equal(largestDerivative({ '640.webp': 'b', '1280.avif': 'x', '320.webp': 'a' }), 'b');
});
