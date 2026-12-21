// 파트너 콘솔의 카카오 우편번호 검색(ADR-0507 결정 5, 계획 WI-03·WI-04). 브라우저 없이 가짜 document·window로 본다.
// 카카오 SDK는 외부 사업자 경계라 가짜로 둔다. 스크립트 주소는 docs/frontend.md의 외부 스크립트 표, 결과 칸 이름은 팬웹 postcode.ts(ADR-0494)와 같다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createKakaoPostcodeLoader } from './kakao-postcode.ts';

const SCRIPT = 'https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';
const PICKED = { zonecode: '06236', address: '서울 강남구 테헤란로 1', roadAddress: '서울 강남구 테헤란로 1', jibunAddress: '서울 강남구 역삼동 1' };

/** 머리(head)에 붙은 스크립트를 모은다. onload 속성과 addEventListener 어느 쪽으로 들어도 된다 */
function fakeBrowser() {
  const scripts = [];
  const doc = {
    createElement(tag) {
      const listeners = {};
      return {
        tag,
        dataset: {},
        setAttribute() {},
        addEventListener: (type, fn) => (listeners[type] ??= []).push(fn),
        removeEventListener() {},
        remove() {},
        fire(type) {
          this[`on${type}`]?.();
          for (const fn of listeners[type] ?? []) fn();
        },
      };
    },
    head: { appendChild: (s) => scripts.push(s), append: (s) => scripts.push(s) },
  };
  const win = {};
  const embeds = [];
  /** SDK가 실린 상태로 만든다 */
  const sdkReady = () => {
    win.kakao = {
      Postcode: class {
        constructor(options) {
          this.options = options;
        }
        embed(el) {
          embeds.push({ el, options: this.options });
        }
        open() {
          throw new Error('새 창을 열면 안 된다(COOP same-origin)');
        }
      },
    };
  };
  return { doc, win, scripts, embeds, sdkReady };
}
const handlers = (o = {}) => ({ onComplete: () => undefined, onClose: () => undefined, ...o });

test('WI-04 ① 누르기 전에는 스크립트가 없고, 누르면 공식 스크립트를 실은 뒤 준 자리에 펼친다(새 창을 열지 않는다)', async () => {
  const b = fakeBrowser();
  const loader = createKakaoPostcodeLoader(b.doc, b.win);
  assert.equal(b.scripts.length, 0);
  const el = { id: 'box' };
  const done = loader.embed(el, handlers());
  assert.deepEqual(b.scripts.map((s) => [s.tag, s.src]), [['script', SCRIPT]]);
  assert.equal(b.embeds.length, 0, '스크립트를 받기 전에는 펼치지 않는다');
  b.sdkReady();
  b.scripts[0].fire('load');
  await done;
  assert.equal(b.embeds.length, 1);
  assert.equal(b.embeds[0].el, el);
});

test('WI-04 ② 받는 동안 다시 누르거나 받은 뒤 다시 눌러도 스크립트는 한 번만 싣는다', async () => {
  const b = fakeBrowser();
  const loader = createKakaoPostcodeLoader(b.doc, b.win);
  const both = [loader.embed({ id: 1 }, handlers()), loader.embed({ id: 2 }, handlers())];
  assert.equal(b.scripts.length, 1);
  b.sdkReady();
  b.scripts[0].fire('load');
  await Promise.all(both);
  await loader.embed({ id: 3 }, handlers());
  assert.equal(b.scripts.length, 1);
  assert.equal(b.embeds.at(-1).el.id, 3);
});

test('WI-03 ① 고른 도로명 주소를, 지번을 골랐으면 지번 주소를 넘기고, 닫으면 알린다', async () => {
  const b = fakeBrowser();
  b.sdkReady();
  const loader = createKakaoPostcodeLoader(b.doc, b.win);
  const got = [];
  let closed = 0;
  await loader.embed({}, handlers({ onComplete: (parts) => got.push(parts), onClose: () => (closed += 1) }));
  assert.equal(b.scripts.length, 0, '이미 실렸으면 다시 싣지 않는다');
  const { options } = b.embeds[0];
  options.oncomplete({ ...PICKED, userSelectedType: 'R' });
  options.oncomplete({ ...PICKED, userSelectedType: 'J' });
  assert.deepEqual(got, [
    { postalCode: '06236', address: '서울 강남구 테헤란로 1' },
    { postalCode: '06236', address: '서울 강남구 역삼동 1' },
  ]);
  assert.equal(closed, 0);
  options.onclose('FORCE_CLOSE');
  assert.equal(closed, 1);
});

test('WI-03 ② 스크립트를 못 받거나 받았는데 쓸 수 없으면 거절하고, 다시 누르면 새로 싣는다', async () => {
  const b = fakeBrowser();
  const loader = createKakaoPostcodeLoader(b.doc, b.win);
  const failed = loader.embed({}, handlers());
  b.scripts[0].fire('error');
  await assert.rejects(failed);
  const empty = loader.embed({}, handlers());
  assert.equal(b.scripts.length, 2, '실패 뒤에는 다시 싣는다');
  b.scripts[1].fire('load'); // 응답은 왔지만 SDK가 없다
  await assert.rejects(empty);
  const again = loader.embed({}, handlers());
  assert.equal(b.scripts.length, 3);
  b.sdkReady();
  b.scripts[2].fire('load');
  await again;
  assert.equal(b.embeds.length, 1);
});
