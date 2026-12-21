import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createKakaoPostcodeLoader, KAKAO_POSTCODE_SCRIPT_URL, postcodePartsOf } from './postcode.ts';

function fakeBrowser() {
  const scripts = [];
  const doc = {
    createElement() {
      return { dataset: {}, onload: null, onerror: null, removed: false, remove() { this.removed = true; } };
    },
    head: {
      appendChild(script) {
        scripts.push(script);
      },
    },
  };
  const win = { kakao: undefined };
  return { doc, win, scripts };
}

test('ADR-0494 ① 카카오 우편번호 결과는 사용자가 고른 도로명·지번 주소와 5자리 우편번호를 배송지 칸에 맞춘다', () => {
  assert.deepEqual(
    postcodePartsOf({ zonecode: '06236', roadAddress: '서울 강남구 테헤란로 1', jibunAddress: '서울 강남구 역삼동 1', userSelectedType: 'R' }),
    { postalCode: '06236', address: '서울 강남구 테헤란로 1' },
  );
  assert.deepEqual(
    postcodePartsOf({ zonecode: '06236', roadAddress: '서울 강남구 테헤란로 1', jibunAddress: '서울 강남구 역삼동 1', userSelectedType: 'J' }),
    { postalCode: '06236', address: '서울 강남구 역삼동 1' },
  );
  assert.deepEqual(postcodePartsOf({ zonecode: '06236', address: '서울 강남구 테헤란로 1' }), { postalCode: '06236', address: '서울 강남구 테헤란로 1' });
});

test('ADR-0494 ② 주소 찾기를 누르면 공식 스크립트를 한 번만 싣고, 준비한 Postcode로 팝업을 하나만 연다', async () => {
  const { doc, win, scripts } = fakeBrowser();
  const loader = createKakaoPostcodeLoader(doc, win);
  let opened = null;
  const first = loader.load();
  const second = loader.load();
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].src, KAKAO_POSTCODE_SCRIPT_URL);
  assert.equal(scripts[0].dataset.peaketPostcode, '');
  let onComplete = null;
  class Postcode {
    constructor(options) {
      onComplete = options.oncomplete;
    }
    open(options) {
      opened = options;
    }
  }
  win.kakao = { Postcode };
  scripts[0].onload();
  assert.equal(await first, Postcode);
  assert.equal(await second, Postcode);

  const parts = [];
  await loader.open((p) => parts.push(p));
  assert.deepEqual(opened, { popupKey: 'peaket-postcode', popupTitle: '우편번호 검색' });
  assert.equal(scripts.length, 1, '스크립트를 다시 싣지 않는다');
  onComplete({ zonecode: '06236', roadAddress: '서울 강남구 테헤란로 1', jibunAddress: '서울 강남구 역삼동 1', userSelectedType: 'R' });
  assert.deepEqual(parts, [{ postalCode: '06236', address: '서울 강남구 테헤란로 1' }]);
});

test('ADR-0494 ③ 스크립트를 못 받으면 안내용으로 거절하고, 다음에 누르면 새로 싣는다', async () => {
  const { doc, win, scripts } = fakeBrowser();
  const loader = createKakaoPostcodeLoader(doc, win);
  const first = loader.load();
  scripts[0].onerror();
  await assert.rejects(first, /kakao-postcode-unavailable/);
  assert.equal(scripts[0].removed, true);
  const again = loader.load();
  assert.equal(scripts.length, 2, '실패 뒤에는 다시 싣는다');
  class Postcode {}
  win.kakao = { Postcode };
  scripts[1].onload();
  assert.equal(await again, Postcode);
});

test('ADR-0494 ④·ADR-0499 주문서의 [주소 찾기]는 카카오 로더를 부르고, 우편번호·주소 칸은 검색을 못 불러올 때만 직접 입력이 열리며, 고르고 창이 닫히면 상세 주소로 초점을 옮긴다', () => {
  const live = readFileSync(new URL('../ui/ShopCheckoutLive.tsx', import.meta.url), 'utf8');
  assert.match(live, /kakaoPostcode\(\)\.open\(/);
  assert.match(live, /onClick=\{\(\) => void searchAddress\(\)\}/);
  assert.match(live, /aria-busy=\{postcodeLoading \|\| undefined\}/);
  // 우편번호·주소: 검색 실패(postcodeFailed) 전에는 읽기 전용이고 누르면 검색을 연다
  for (const id of ['shop-ad-zip', 'shop-ad-street']) {
    assert.match(live, new RegExp(`id="${id}"[\\s\\S]{0,400}readOnly=\\{!postcodeFailed\\}`), `${id} 읽기 전용`);
    assert.match(live, new RegExp(`id="${id}"[\\s\\S]{0,500}onClick=\\{postcodeFailed \\? undefined : \\(\\) => void searchAddress\\(\\)\\}`), `${id} 누르면 검색`);
    assert.match(live, new RegExp(`id="${id}"[\\s\\S]{0,800}tabIndex=\\{postcodeFailed \\? undefined : -1\\}`), `${id} 탭 차례에서 뺀다`);
    assert.match(live, new RegExp(`id="${id}"[\\s\\S]{0,900}onMouseDown=\\{postcodeFailed \\? undefined : \\(e\\) => e\\.preventDefault\\(\\)\\}`), `${id} 눌러도 초점이 가지 않는다`);
  }
  // 상세 주소 초점은 팝업이 닫힌 뒤(onPicked)에 창을 앞으로 가져와 옮긴다
  assert.match(live, /window\.focus\(\);[\s\S]{0,80}detailRef\.current\?\.focus\(\)/);
});

test('ADR-0499 ③ 주소를 고르고 검색 창이 닫혔을 때(COMPLETE_CLOSE)만 onPicked를 부르고, 그냥 닫으면(FORCE_CLOSE) 부르지 않는다', async () => {
  const { doc, win } = fakeBrowser();
  let onClose = null;
  win.kakao = {
    Postcode: class {
      constructor(options) {
        onClose = options.onclose;
      }
      open() {}
    },
  };
  const loader = createKakaoPostcodeLoader(doc, win);
  let picked = 0;
  await loader.open(() => undefined, () => (picked += 1));
  onClose('FORCE_CLOSE');
  assert.equal(picked, 0, '고르지 않고 닫으면 초점을 옮기지 않는다');
  onClose('COMPLETE_CLOSE');
  assert.equal(picked, 1);
});
