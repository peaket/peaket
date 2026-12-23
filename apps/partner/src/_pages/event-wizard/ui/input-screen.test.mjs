// SCR-021 등록·고치기 화면의 주소 찾기, 아티스트 더하기, 러닝타임 칸을 눌러 본다(ADR-0507, 계획 WI-03·WI-04·WI-06·WI-08).
// 고친 값이 저장할 값(등록은 임시저장, 고치기는 PATCH 본문)에 닿는지까지 본다. 실제 카카오 검색이 파트너 CSP 아래에서 열리는지는 화면 검사가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ARTISTS, BOTH, buttonNear, buttonsIn, byId, isOff, key, ok, postcode, press, status, type, valueOf } from './wizard.test.screen.mjs';

const ROAD = '서울 강남구 테헤란로 1';
const addressField = (s) => {
  const found = s.all((n) => n.tag === 'input' && /주소/.test(`${n.getAttribute('aria-label') ?? ''} ${n.getAttribute('placeholder') ?? ''}`));
  assert.equal(found.length, 1, `주소 칸이 하나가 아니다(${found.length}개)`);
  return found[0];
};

for (const screen of BOTH) {
  const { ids } = screen;
  const startNewPlace = async (t) => {
    const s = await screen.open(t, { place: null });
    await press(s, '직접 입력하기');
    await type(s, ids.place, '새 홀');
    return Object.assign(s, { kakao: postcode(s) });
  };

  test(`WI-03 ⑤_WI-04 ⑤ ${screen.name}: [주소 찾기]를 누른 뒤에만 검색을 싣고 화면 안에 펼치며, 고른 주소가 칸과 저장할 값에 들어가고 이름은 남는다`, async (t) => {
    const s = await startNewPlace(t);
    assert.equal(s.kakao.scripts().length, 0, '누르기 전에 외부 스크립트를 실었다');
    await press(s, '주소 찾기');
    assert.equal(s.kakao.scripts().length, 1);
    await s.kakao.arrive();
    assert.equal(s.kakao.embeds.length, 1);
    const { el } = s.kakao.embeds[0];
    assert.ok(s.all((n) => n === el).length === 1, '펼친 자리가 화면에 없다');
    // 검색을 펼친 채로 이름을 고쳐도 고른 주소가 옛 이름을 되살리지 않는다
    await type(s, ids.place, '새 홀 본관');
    await s.kakao.choose(ROAD);
    assert.equal(addressField(s).value, ROAD);
    assert.equal(valueOf(s, ids.place), '새 홀 본관');
    assert.deepEqual((await screen.saved(s)).newPlace, { name: '새 홀 본관', address: ROAD });
  });

  test(`WI-03 ⑥ ${screen.name}: 다시 찾으면 새로 고른 주소로 바뀐다`, async (t) => {
    const s = await startNewPlace(t);
    await press(s, '주소 찾기');
    await s.kakao.arrive();
    await s.kakao.choose(ROAD);
    await press(s, '주소 찾기');
    assert.equal(s.kakao.embeds.length, 2);
    await s.kakao.choose('부산 해운대구 센텀남로 1');
    assert.deepEqual((await screen.saved(s)).newPlace, { name: '새 홀', address: '부산 해운대구 센텀남로 1' });
  });

  test(`WI-03 ⑦ ${screen.name}: 검색을 싣지 못하면 까닭과 [다시 시도]를 보이고 적은 값이 남으며, 다시 시도하면 이어진다`, async (t) => {
    const s = await startNewPlace(t);
    await type(s, ids.title, '적던 제목');
    await press(s, '주소 찾기');
    await s.kakao.fail();
    assert.match(s.alerts(), /주소 검색/);
    assert.deepEqual([valueOf(s, ids.title), valueOf(s, ids.place), addressField(s).value], ['적던 제목', '새 홀', '']);
    await press(s, '다시 시도');
    assert.equal(s.kakao.scripts().length, 2);
    await s.kakao.arrive();
    assert.doesNotMatch(s.alerts(), /주소 검색/);
    await s.kakao.choose(ROAD);
    assert.deepEqual((await screen.saved(s)).newPlace, { name: '새 홀', address: ROAD });
  });

  const artists = async (s) => (await screen.saved(s)).artists;
  const adders = [
    ['Enter', (s) => key(s, ids.artists, 'Enter')],
    ['[더하기]', (s) => s.click(buttonNear(s, ids.artists, '더하기'))],
  ];

  test(`WI-06 ③ ${screen.name}: 이름을 적고 Enter나 [더하기]를 누르면 직접 적은 아티스트로 더해지고 칸이 비며, 빈칸과 겹친 이름은 더하지 않는다`, async (t) => {
    const s = await screen.open(t);
    for (const [i, [how, add]] of adders.entries()) {
      await type(s, ids.artists, ` 새 이름${i} `);
      await add(s);
      assert.equal(valueOf(s, ids.artists), '', how);
      for (const again of ['   ', `새 이름${i}`]) {
        await type(s, ids.artists, again);
        await add(s);
      }
    }
    assert.deepEqual(await artists(s), [{ artistId: 'a1' }, { name: '새 이름0' }, { name: '새 이름1' }]);
  });

  test(`WI-06 ④ ${screen.name}: 한글 조합을 끝내는 Enter로는 더하지 않는다`, async (t) => {
    const s = await screen.open(t);
    await type(s, ids.artists, '새 이름');
    await key(s, ids.artists, 'Enter', { composing: true });
    assert.equal(valueOf(s, ids.artists), '새 이름');
    assert.deepEqual(await artists(s), [{ artistId: 'a1' }]);
  });

  test(`WI-06 ⑤ ${screen.name}: 후보를 방향키로 고르고 Enter를 누르면 등록된 아티스트로 더해지고, 고르지 않은 Enter는 적은 이름을 더한다`, async (t) => {
    const s = await screen.open(t, { routes: { [ARTISTS]: ok({ items: [{ artistId: 'a9', name: '겨울 가수' }] }) } });
    const suggest = async () => {
      await type(s, ids.artists, '겨울');
      await s.until(() => s.all((n) => n.getAttribute('role') === 'option').length === 1, '후보');
    };
    await suggest();
    await key(s, ids.artists, 'ArrowDown');
    await key(s, ids.artists, 'Enter');
    assert.deepEqual(await artists(s), [{ artistId: 'a1' }, { artistId: 'a9' }]);
    await suggest();
    await key(s, ids.artists, 'Enter');
    assert.deepEqual(await artists(s), [{ artistId: 'a1' }, { artistId: 'a9' }, { name: '겨울' }]);
  });

  test(`WI-06 ⑥ ${screen.name}: 후보를 불러오지 못해도 적은 이름은 더해진다`, async (t) => {
    const s = await screen.open(t, { routes: { [ARTISTS]: status(500) } });
    await type(s, ids.artists, '새 이름');
    await s.until(() => /찾지 못했습니다/.test(s.text()), '찾기 실패 안내');
    await key(s, ids.artists, 'Enter');
    assert.deepEqual(await artists(s), [{ artistId: 'a1' }, { name: '새 이름' }]);
  });

  test(`WI-06 ⑦ ${screen.name}: 100자 이름도 적을 수 있고, 후보를 찾는 글은 계약의 50자까지만 보낸다`, async (t) => {
    const s = await screen.open(t, { routes: { [ARTISTS]: ok({ items: [] }) } });
    const long = '가'.repeat(100);
    const max = byId(s, ids.artists).getAttribute('maxLength');
    assert.ok(max === null || Number(max) >= 100, `${max}자까지만 적을 수 있다`);
    await type(s, ids.artists, long);
    await s.until(() => s.server.count(...ARTISTS.split(' ')) > 0, '후보 찾기');
    const [call] = s.server.calls.filter((c) => `${c.method} ${c.path}` === ARTISTS);
    assert.equal(new URLSearchParams(call.query).get('q'), '가'.repeat(50));
    await key(s, ids.artists, 'Enter');
    assert.deepEqual(await artists(s), [{ artistId: 'a1' }, { name: long }]);
  });

  test(`WI-06 ⑧ ${screen.name}: 20명째까지 더하고, 그 뒤에는 Enter로도 더하지 않는다`, async (t) => {
    const s = await screen.open(t, { artists: Array.from({ length: 19 }, (_, i) => ({ name: `이름${i}` })) });
    assert.equal(isOff(buttonNear(s, ids.artists, '더하기')), false);
    for (const name of ['스무째', '스물한째']) {
      await type(s, ids.artists, name);
      await key(s, ids.artists, 'Enter');
    }
    assert.equal(isOff(buttonNear(s, ids.artists, '더하기')), true);
    const all = await artists(s);
    assert.deepEqual([all.length, all.at(-1)], [20, { name: '스무째' }]);
  });

  test(`WI-07 ⑧ ${screen.name}: 관람 연령을 고르면 그 글자가 저장할 값에 들어간다`, async (t) => {
    const s = await screen.open(t);
    for (const text of ['만 12세 이상', '전체 관람가']) {
      const [option] = s.all((n) => n.tag === 'option' && n.children.join('') === text);
      assert.ok(option, `관람 연령 목록에 '${text}'이(가) 없다`);
      await s.change(option.closest('select'), option.getAttribute('value') ?? text);
      assert.equal((await screen.saved(s)).ageRating, text);
    }
  });

  test(`WI-08 ③ ${screen.name}: 러닝타임에 숫자가 아닌 글은 들어가지 않는다`, async (t) => {
    const s = await screen.open(t);
    for (const text of ['12a', '두 시간', '1e2', '-5', '1.5', '90분']) {
      await type(s, ids.running, text);
      assert.match(valueOf(s, ids.running), /^\d*$/, `'${text}'`);
    }
    await type(s, ids.running, '150');
    assert.equal((await screen.saved(s)).runningMinutes, 150);
  });

  test(`WI-03 ⑧ ${screen.name}: [목록에서 찾기]로 돌아가면 직접 입력 칸이 사라지고 공연장 찾기 칸이 나온다`, async (t) => {
    const s = await startNewPlace(t);
    await press(s, '목록에서 찾기');
    assert.equal(buttonsIn(s.tree(), '주소 찾기').length, 0);
    assert.equal(byId(s, ids.place).getAttribute('role'), 'combobox');
  });
}
