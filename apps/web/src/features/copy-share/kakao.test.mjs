// 카카오톡 공유의 SDK 싣기(ADR-0461 결정 7, d5 §5.2 ⑫).
// 키(NEXT_PUBLIC_KAKAO_JS_KEY)가 없으면 SDK를 싣지 않고 주소 복사로 가고, 키가 있으면 [카카오톡]을 누른 순간에만
// 버전 고정·SRI를 단 스크립트를 CSP가 허용한 출처(https://t1.kakaocdn.net)에서 한 번 받는다.
// 키는 모듈을 읽을 때 정해지므로 환경값을 바꾼 뒤 쿼리를 붙여 새로 읽는다. 브라우저 전역(document·window)은 시험마다 만들고 지운다.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const KEY_ENV = 'NEXT_PUBLIC_KAKAO_JS_KEY';
const before = process.env[KEY_ENV];
let fresh = 0;

/** 환경값 key로 kakao.ts를 새로 읽는다 */
async function loadWith(key) {
  if (key === undefined) delete process.env[KEY_ENV];
  else process.env[KEY_ENV] = key;
  fresh += 1;
  return import(`./kakao.ts?k=${fresh}`);
}

/** document.head에 붙는 스크립트를 모으는 가짜 문서와, 그 스크립트를 다 받았을 때 생기는 Kakao 가짜 */
function fakeBrowser() {
  const scripts = [];
  const sent = [];
  const inits = [];
  const kakao = {
    initialized: false,
    init(k) {
      inits.push(k);
      this.initialized = true;
    },
    isInitialized() {
      return this.initialized;
    },
    Share: { sendDefault: async (o) => void sent.push(o) },
  };
  globalThis.document = {
    createElement: (tag) => {
      assert.equal(tag, 'script');
      const s = { removed: false, remove: () => (s.removed = true) };
      return s;
    },
    head: { append: (s) => scripts.push(s) },
  };
  globalThis.window = {};
  return { scripts, sent, inits, kakao };
}

afterEach(() => {
  delete globalThis.document;
  delete globalThis.window;
  if (before === undefined) delete process.env[KEY_ENV];
  else process.env[KEY_ENV] = before;
});

test('SHARE-KAKAO ① 키가 없으면 카카오 공유를 쓸 수 없다고 답하고, 모듈을 읽는 것만으로는 SDK를 싣지 않는다', async () => {
  const b = fakeBrowser();
  for (const key of [undefined, '']) {
    const m = await loadWith(key);
    assert.equal(m.kakaoReady(), false, JSON.stringify(key));
  }
  const m = await loadWith('js-key-for-test');
  assert.equal(m.kakaoReady(), true);
  assert.deepEqual(b.scripts, [], '누르기 전에는 스크립트를 붙이지 않는다');
});

test('SHARE-KAKAO ② 키가 있으면 누른 순간 버전 고정·SRI 스크립트를 한 번만 받고 그 키로 초기화해 보낸다', async () => {
  const b = fakeBrowser();
  const m = await loadWith('js-key-for-test');
  const first = m.shareToKakao({ title: '공연', url: 'https://www.peaket.example/events/1' });
  assert.equal(b.scripts.length, 1);
  const [s] = b.scripts;
  const src = new URL(s.src);
  // CSP 변형 kakaoShare가 여는 출처(docs/frontend.md §5.14.1)
  assert.equal(src.origin, 'https://t1.kakaocdn.net');
  assert.match(src.pathname, /^\/kakao_js_sdk\/\d+\.\d+\.\d+\/kakao\.min\.js$/, '버전을 고정한다(latest 금지)');
  assert.match(s.integrity, /^sha(384|512)-[A-Za-z0-9+/]{40,}={0,2}$/);
  assert.equal(s.crossOrigin, 'anonymous', 'SRI는 CORS로 받아야 확인된다');
  window.Kakao = b.kakao;
  s.onload();
  await first;
  await m.shareToKakao({ title: '공연 2', url: 'https://www.peaket.example/events/2' });
  assert.equal(b.scripts.length, 1, '두 번째 공유는 다시 받지 않는다');
  assert.deepEqual(b.inits, ['js-key-for-test']);
  assert.deepEqual(
    b.sent.map((o) => [o.objectType, o.link?.webUrl]),
    [
      ['text', 'https://www.peaket.example/events/1'],
      ['text', 'https://www.peaket.example/events/2'],
    ],
  );
});

test('SHARE-KAKAO ③ SDK를 받지 못하면 거부하고 스크립트를 떼며, 다시 누르면 새로 받는다', async () => {
  const b = fakeBrowser();
  const m = await loadWith('js-key-for-test');
  const failed = m.shareToKakao({ title: '공연', url: 'https://www.peaket.example/events/1' });
  b.scripts[0].onerror();
  await assert.rejects(failed);
  assert.equal(b.scripts[0].removed, true);
  const again = m.shareToKakao({ title: '공연', url: 'https://www.peaket.example/events/1' });
  assert.equal(b.scripts.length, 2);
  window.Kakao = b.kakao;
  b.scripts[1].onload();
  await again;
  assert.equal(b.sent.length, 1);
});

test('SHARE-KAKAO ④ 공유 창은 키가 있을 때만 SDK를 부르고, 없거나 실패하면 주소 복사로 간다', () => {
  // 고르는 자리가 화면 부품(ShareDialog.tsx) 안이라 원문에서 [카카오톡] 처리 함수를 떼어 차례를 본다
  const src = readFileSync(new URL('./ShareDialog.tsx', import.meta.url), 'utf8');
  const body = /async function toKakao\(\) \{([\s\S]*?)\n  \}\n/.exec(src)?.[1];
  assert.ok(body, 'toKakao 처리 함수가 있다');
  const gate = body.indexOf('if (kakaoReady())');
  const call = body.indexOf('shareToKakao(');
  const fallback = body.indexOf('copyText(');
  assert.ok(gate >= 0 && call > gate, 'shareToKakao는 kakaoReady() 확인 안에서만 부른다');
  assert.equal(body.split('shareToKakao(').length, 2, 'SDK를 부르는 곳은 한 곳뿐이다');
  assert.ok(/catch\s*\{/.test(body.slice(call, fallback)), 'SDK 실패는 잡아서 복사로 넘긴다');
  assert.ok(fallback > call, '키가 없거나 실패하면 주소를 복사한다');
  assert.ok(src.includes('카카오톡 대화방에 붙여 넣어 주세요'), '복사로 갔다는 것을 알린다');
});
