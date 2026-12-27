// 좌석맵 시작 화면의 카드 셋과 파일 가져오기(SCR-022, d5 §6.5, ADR-0613). 에디터의 캔버스(Konva)는 이 도우미가 그리지 못해 시작 화면만 연다.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createElement } from 'react';
import { ok, open, textOf } from '../../shared/lib/render.test.harness.mjs';
import { alertsShown, button, contractOf, fields, press, says } from '../../shared/lib/render.test.auth.mjs';
import { asked, PRODUCTION } from '../../shared/lib/render.test.event.mjs';
import { consoleServer } from '../../shared/lib/render.test.console.mjs';

const IMPORT = `POST /v1/partner/productions/${PRODUCTION}/seatmap-imports`;
const DRAFT_IMPORT = 'POST /v1/partner/seatmap-imports';
const LAYOUT = { canvas: { width: 100, height: 100 }, sections: [{ sectionId: '1', name: 'A', shape: { kind: 'POLYGON', points: [[0, 0], [90, 0], [90, 90]] }, seats: [] }] };
const RESULT = { ok: true, layout: LAYOUT, errors: [], warnings: [] };
const JSON_FILE = () => new File([JSON.stringify(LAYOUT)], 'mine.json');
const SVG_FILE = () => new File(['<svg><rect id="A" width="9" height="9"/></svg>'], 'mine.svg');

async function openStart(t, { productionId = PRODUCTION, result = RESULT } = {}) {
  let store;
  let started = 0;
  const s = await open(t, {
    pathname: `/events/${PRODUCTION}/seatmap`,
    server: consoleServer({ [IMPORT]: ok(result), [DRAFT_IMPORT]: ok(result) }),
    screen: async (load) => {
      const { createEditorStore } = await load('widgets/seatmap-editor/model/store.ts');
      const { emptyDoc } = await load('widgets/seatmap-editor/model/doc.ts');
      const { StartCards } = await load('widgets/seatmap-editor/ui/StartCards.tsx');
      store = createEditorStore(emptyDoc(), 0, false);
      return createElement('main', null, createElement(StartCards, { store, productionId, onStarted: () => started++ }));
    },
  });
  return { s, store, started: () => started };
}
const fileField = (s) => s.all((n) => n.id === 'import-file')[0];
const formatField = (s, name) => fields(s, name).find((n) => n.getAttribute('type') === 'radio');
const isSendOff = (s) => button(s, '가져오기').props.disabled === true;
const sent = (s) => asked(s, IMPORT) + asked(s, DRAFT_IMPORT);

test('FE-T46 ⑧ 시작 카드 셋은 누를 수 있는 커서이고, 같은 크기의 장식 그림이 글 아래에 있다', async (t) => {
  const { s } = await openStart(t);
  const cards = s.shown((n) => n.tag === 'button');
  assert.deepEqual(cards.map((c) => /^(빈 캔버스에서 그리기|템플릿으로 시작|파일 가져오기)/.exec(textOf(c))?.[1]), ['빈 캔버스에서 그리기', '템플릿으로 시작', '파일 가져오기']);
  const pictures = cards.map((card) => {
    assert.match(card.getAttribute('class'), /\bcursor-pointer\b/);
    const images = s.shown((n) => n.tag === 'img' && card.contains(n));
    assert.equal(images.length, 1);
    assert.equal(images[0].getAttribute('alt'), '', '뜻은 글이 전하므로 낭독기는 그림을 건너뛴다');
    return images[0].getAttribute('src');
  });
  assert.equal(new Set(pictures).size, 3);
  const boxes = pictures.map((src) => {
    const file = new URL(`../../../public${src}`, import.meta.url);
    assert.ok(existsSync(file), src);
    return /viewBox="([^"]+)"/.exec(readFileSync(file, 'utf8'))[1];
  });
  assert.equal(new Set(boxes).size, 1, `그림의 비율이 다르다: ${boxes}`);
});

test('FE-T46 ⑧ 파일 고르기 창은 고른 형식의 확장자만 보이고, 맞는 파일만 보내 에디터에 올린다', async (t) => {
  (await contractOf('SeatMapImportResult')).parse(RESULT);
  const { s, store, started } = await openStart(t);
  await press(s, /^파일 가져오기/);
  for (const [name, accept] of [['SVG', '.svg'], ['CSV', '.csv'], ['JSON', '.json']]) {
    await s.check(formatField(s, name));
    assert.equal(fileField(s).getAttribute('accept'), accept);
  }
  assert.equal(isSendOff(s), true, '파일을 고르기 전이다');
  await s.attach(fileField(s), JSON_FILE());
  await s.until(() => !isSendOff(s), '보낼 수 있음');
  assert.equal(alertsShown(s), '');
  await says(s, 'mine.json');
  await press(s, '가져오기');
  await says(s, '파일을 읽었습니다');
  assert.equal(asked(s, IMPORT), 1);
  await press(s, '에디터에 올리기');
  assert.deepEqual(store.getState().doc.order.length, 1);
  assert.equal(started(), 1);
});

test('FE-T46 ⑧ 창에서 모든 파일을 골라 넣어도 맞지 않는 파일은 까닭을 보이고 비우며 요청이 나가지 않는다 [ASVS v5.0.0-5.2.2]', async (t) => {
  // 등록 전 초안도 같은 대화상자다
  for (const productionId of [PRODUCTION, null]) {
    await t.test(productionId ? '등록한 공연' : '등록 전 초안', async (t2) => {
      const { s } = await openStart(t2, { productionId });
      await press(s, /^파일 가져오기/);
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      for (const [file, words] of [
        [SVG_FILE(), /JSON 형식은 \.json 파일만/],
        [new File([png], 'photo.json'), /글자를 읽을 수 없는/],
        [new File(['%PDF-1.7'], 'plan.json'), /좌석맵 JSON 파일이 아닙니다/],
        [new File([], 'empty.json'), /빈 파일입니다/],
        [new File([new Uint8Array([0x50, 0x4b, 3, 4])], 'zip.json'), /압축 파일은 받지 않습니다/],
        [new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.json'), /10MB까지/],
      ]) {
        // 앞에 고른 맞는 파일이 남아 대신 나가지 않는지도 본다
        await s.attach(fileField(s), JSON_FILE());
        await s.until(() => !isSendOff(s) && alertsShown(s) === '', '맞는 파일');
        await s.attach(fileField(s), file);
        await s.until(() => words.test(alertsShown(s)), `${file.name}의 까닭`);
        assert.equal(isSendOff(s), true, file.name);
        assert.equal(s.shownText().includes('mine.json'), false, '앞에 고른 파일이 남았다');
      }
      assert.equal(sent(s), 0);
      await s.attach(fileField(s), JSON_FILE());
      await s.until(() => !isSendOff(s), '보낼 수 있음');
      await press(s, '가져오기');
      await says(s, '파일을 읽었습니다');
      assert.equal(asked(s, productionId ? IMPORT : DRAFT_IMPORT), 1);
      assert.equal(sent(s), 1);
    });
  }
});

test('FE-T46 ⑧ 끌어 놓은 파일도 같은 검사를 지나고, 여러 개를 놓으면 받지 않는다', async (t) => {
  const { s } = await openStart(t);
  await press(s, /^파일 가져오기/);
  const zone = s.shown((n) => n.props.onDrop !== undefined)[0];
  const drop = async (...files) => {
    zone.props.onDrop({ preventDefault() {}, dataTransfer: { files } });
    await s.settle();
  };
  await drop(SVG_FILE());
  await s.until(() => /JSON 형식은 \.json 파일만/.test(alertsShown(s)), '까닭');
  await drop(JSON_FILE(), JSON_FILE());
  await s.until(() => /하나만/.test(alertsShown(s)), '여러 개');
  assert.equal(isSendOff(s), true);
  await drop(JSON_FILE());
  await s.until(() => !isSendOff(s), '보낼 수 있음');
  assert.equal(alertsShown(s), '');
  assert.equal(sent(s), 0);
});

test('FE-T46 ⑧ 형식을 바꾸면 고른 파일과 앞의 결과가 남지 않는다', async (t) => {
  const { s } = await openStart(t);
  await press(s, /^파일 가져오기/);
  await s.check(formatField(s, 'SVG'));
  await s.attach(fileField(s), SVG_FILE());
  await s.until(() => !isSendOff(s), '보낼 수 있음');
  await s.check(formatField(s, 'JSON'));
  assert.equal(isSendOff(s), true, 'SVG 파일을 JSON으로 보낼 수 있다');
  assert.equal(s.shownText().includes('mine.svg'), false);
  // 고른 직후(살피는 사이)에 바꿔도 앞 파일이 뒤늦게 들어오지 않는다
  const slow = SVG_FILE();
  const gate = Promise.withResolvers();
  slow.arrayBuffer = () => gate.promise;
  await s.check(formatField(s, 'SVG'));
  await s.attach(fileField(s), slow);
  await s.check(formatField(s, 'CSV'));
  gate.resolve(await SVG_FILE().arrayBuffer());
  await s.settle();
  assert.equal(isSendOff(s), true);
  assert.equal(alertsShown(s), '');
  assert.equal(sent(s), 0);
});

test('FE-T46 ⑧ 구역이 없는 그림 SVG는 서버의 까닭을 보이고 에디터에 올리지 않는다', async (t) => {
  const { s, started } = await openStart(t, { result: { ok: false, errors: [{ line: 0, field: 'sections', code: 'NO_SECTIONS' }], warnings: [] } });
  await press(s, /^파일 가져오기/);
  await s.check(formatField(s, 'SVG'));
  await s.attach(fileField(s), new File(['<svg><circle r="3"/></svg>'], 'logo.svg'));
  await s.until(() => !isSendOff(s), '보낼 수 있음');
  await press(s, '가져오기');
  await says(s, '구역이 하나도 없습니다');
  assert.equal(s.buttons('에디터에 올리기').length, 0);
  assert.equal(isSendOff(s), true, '고칠 곳이 있는 파일을 그대로 다시 보낼 수 있다');
  assert.equal(started(), 0);
});
