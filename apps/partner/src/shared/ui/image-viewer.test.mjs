// 전체 화면 겹(FullScreenViewer)과 이미지 크게 보기(ImageViewer). 닫는 길 셋과 초점, 넘기기, 크기 바꾸기를 실제로 눌러 본다.
// 공연 등록·등록 정보 고치기의 그림이 이 보기를 여는지는 _pages/event-wizard/ui/image-zoom.test.mjs가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameOf, open, serverOf } from '../lib/render.test.harness.mjs';
import { createElement as h, useState } from 'react';

const IMAGES = [
  { src: 'blob:a', name: '상세 1', alt: '첫 장' },
  { src: 'blob:b', name: '상세 2', alt: '둘째 장' },
  { src: 'blob:c', name: '상세 3', alt: '' },
];

/** 단추 하나로 보기를 여는 화면. start번째 그림부터 연다 */
async function openScreen(t, { images = IMAGES, start = 0 } = {}) {
  return open(t, {
    pathname: '/events/new',
    server: serverOf({}),
    screen: async (load) => {
      const { ImageViewer } = await load('shared/ui/ImageViewer.tsx');
      function Screen() {
        const [isOpen, setIsOpen] = useState(false);
        return h('div', null, h('button', { type: 'button', onClick: () => setIsOpen(true) }, '그림'), isOpen ? h(ImageViewer, { images, startIndex: start, onClose: () => setIsOpen(false) }) : null);
      }
      return h(Screen);
    },
  });
}
const dialogs = (s) => s.all((n) => n.getAttribute('aria-modal') === 'true');
const shownImage = (s) => s.all((n) => n.tag === 'img')[0];
const scrollArea = (s) => s.all((n) => n.getAttribute('role') === 'region')[0];

test('FR-022 IV-01 ① [닫기]·Esc·그림 바깥 누르기로 닫히고, 초점은 연 단추로 돌아간다. 그림을 누르면 닫히지 않는다', async (t) => {
  const s = await openScreen(t);
  const closers = { 닫기: () => s.click(s.button('닫기')), Esc: () => s.key('Escape'), 바깥: () => s.click(scrollArea(s)) };
  for (const [how, close] of Object.entries(closers)) {
    await s.click(s.button('그림'));
    assert.equal(dialogs(s).length, 1, how);
    assert.equal(nameOf(s.focused()), '닫기', `${how}: 연 뒤 초점이 보기 안에 없다`);
    await s.click(shownImage(s));
    assert.equal(dialogs(s).length, 1, '그림을 눌렀는데 닫혔다');
    await close();
    assert.equal(dialogs(s).length, 0, `${how}(으)로 닫히지 않는다`);
    assert.equal(nameOf(s.focused()), '그림', `${how}: 초점이 연 단추로 돌아오지 않았다`);
  }
});

test('FR-022 IV-01 ② Tab과 Shift+Tab은 보기 안에서 돈다', async (t) => {
  const s = await openScreen(t);
  await s.click(s.button('그림'));
  scrollArea(s).focus();
  await s.key('Tab');
  assert.equal(nameOf(s.focused()), '이전');
  await s.key('Tab', { shiftKey: true });
  assert.equal(nameOf(s.focused()), '확대한 이미지');
});

test('FR-022 IV-02 ① 여러 장이면 연 그림부터 단추와 좌우 화살표로 넘기고, 양 끝에서 멈춘다', async (t) => {
  const s = await openScreen(t, { start: 1 });
  await s.click(s.button('그림'));
  const now = () => [shownImage(s).getAttribute('src'), s.all((n) => n.getAttribute('role') === 'status').map(nameOf)[0]];
  assert.deepEqual(now(), ['blob:b', '2 / 3']);
  await s.click(s.button('다음'));
  assert.deepEqual(now(), ['blob:c', '3 / 3']);
  assert.equal(shownImage(s).getAttribute('alt'), '상세 3', '대체 텍스트를 아직 적지 않은 그림은 이름으로 읽는다');
  assert.equal(s.button('다음').getAttribute('aria-disabled'), 'true');
  await s.click(s.button('다음'));
  await s.key('ArrowRight');
  assert.deepEqual(now(), ['blob:c', '3 / 3']);
  await s.key('ArrowLeft');
  await s.key('ArrowLeft');
  await s.key('ArrowLeft');
  assert.deepEqual(now(), ['blob:a', '1 / 3']);
});

test('FR-022 IV-02 ② 한 장이면 넘기는 단추가 없다', async (t) => {
  const s = await openScreen(t, { images: IMAGES.slice(0, 1) });
  await s.click(s.button('그림'));
  assert.deepEqual([...s.buttons('이전'), ...s.buttons('다음')], []);
});

test('FR-022 IV-03 화면 맞춤으로 열고 원래 크기와 바꾼다. 세로로 긴 그림은 원래 크기로 열리고, 넘기면 다시 맞춘다', async (t) => {
  const s = await openScreen(t);
  await s.click(s.button('그림'));
  const load = async (naturalWidth, naturalHeight) => {
    shownImage(s).props.onLoad({ currentTarget: { naturalWidth, naturalHeight } });
    await s.settle();
  };
  await load(1000, 1400);
  assert.equal(shownImage(s).props.style.maxHeight, '100%');
  await s.click(s.button('원래 크기'));
  assert.equal(shownImage(s).props.style.maxHeight, undefined);
  await s.click(s.button('화면 맞춤'));
  assert.equal(shownImage(s).props.style.maxHeight, '100%');
  await s.click(s.button('다음'));
  await load(860, 6000);
  assert.equal(shownImage(s).props.style.maxHeight, undefined, '긴 그림이 화면에 맞춰 줄었다');
  await s.click(s.button('다음'));
  assert.equal(shownImage(s).props.style.maxHeight, '100%');
});
