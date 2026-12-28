// 가져오기 대화상자 시험(ADR-0264 결정 9, d5 §6.5 '가져오기 결과'). 앞 검사 경계(10MB 정확히·1바이트 넘음, gzip·zip)와 결과 표·문구,
// 반영은 문서 바꾸기 명령 하나라 되돌릴 수 있고 모르는 등급은 가격이 빈 등급으로 더해 저장을 막는다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { docFromLayout, emptyDoc, saveBlockers } from './doc.ts';
import { exportFile } from './export.ts';
import { IMPORT_MAX_BYTES, importFailureText, importFileName, importFileProblem, importView, isCompressed, precheck, TOO_LARGE_TEXT } from './import-check.ts';
import { withImportedTiers } from './price-tiers.ts';
import { addShapeCmd, createEditorStore, replaceCmd } from './store.ts';

const head = (...b) => new Uint8Array(b);

test('FE-T46 ⑧ 가져오기 대화상자: 행 오류 표, SVG_IGNORED 이름은 글자, 10MB·압축 파일은 보내지 않음, JSON은 확인 뒤 명령 하나 [ASVS v5.0.0-1.2.1] [ASVS v5.0.0-3.2.2]', () => {
  // 10MB(10,485,760바이트) 정확히는 보내고 1바이트 넘으면 서버 413과 같은 문구
  assert.equal(IMPORT_MAX_BYTES, 10_485_760);
  assert.equal(precheck(10_485_760, head(0x73)), null);
  assert.equal(precheck(10_485_761, head(0x73)), TOO_LARGE_TEXT);
  assert.equal(importFailureText(413, 'seatmap-import-too-large'), TOO_LARGE_TEXT);
  // 압축 앞부분(gzip 1F 8B, zip 50 4B 03 04)은 크기와 상관없이 보내지 않는다. 한 바이트 다른 것은 보낸다
  assert.equal(precheck(6, head(0x1f, 0x8b, 8, 0)), TOO_LARGE_TEXT);
  assert.equal(precheck(6, head(0x50, 0x4b, 0x03, 0x04)), TOO_LARGE_TEXT);
  assert.deepEqual([isCompressed(head(0x1f, 0x8c)), isCompressed(head(0x50, 0x4b, 0x03, 0x05)), isCompressed(head(0x1f))], [false, false, false]);
  assert.equal(precheck(0, head()), '빈 파일입니다');
  assert.deepEqual(['SVG', 'JSON', 'CSV'].map(importFileName), ['seatmap.svg', 'seatmap.json', 'seatmap.csv']);

  // 행 오류: 줄·칸·쉬운 문구의 표이고 반영하지 않는다(ok 거짓). 서버가 준 1,000개까지
  const rows = importView({ ok: false, errors: [{ line: 5, field: 'x', code: 'COORD_INVALID' }, { line: 4, field: 'number', code: 'NUMBER_INVALID' }, { line: 9, field: 'q', code: 'NEW_CODE' }], warnings: [] });
  assert.equal(rows.ok, false);
  assert.deepEqual(rows.rows, [
    { line: 5, field: 'x', text: '좌표가 숫자가 아닙니다' },
    { line: 4, field: 'number', text: '좌석 번호는 1 이상 숫자 8자리까지입니다' },
    { line: 9, field: 'q', text: '값이 올바르지 않습니다(NEW_CODE)' },
  ]);
  const many = importView({ ok: false, errors: Array.from({ length: 1_001 }, (_, i) => ({ line: i + 2, field: 'x', code: 'COORD_INVALID' })) });
  assert.deepEqual([many.rows.length, many.errorCount], [1_000, 1_001]);
  // SVG_IGNORED는 이름만 글자로(값·주소는 없다). '<script>'처럼 꺾쇠가 든 이름도 글자 그대로 둔다(화면은 텍스트 노드로만 넣는다)
  const svg = importView({ ok: true, layout: { canvas: { width: 10, height: 10 }, sections: [] }, warnings: [{ code: 'SVG_IGNORED', ignored: ['script', 'image', '<b onclick=x>'] }, { code: 'W1', seatIds: [] }] });
  assert.equal(svg.ok, true);
  assert.equal(svg.ignoredText, '읽지 않고 넘긴 요소: script, image, <b onclick=x>');
  assert.equal(importView({ ok: true, warnings: [] }).ignoredText, null);
  for (const [status, type] of [[422, 'seatmap-import-rejected'], [429, 'server-busy'], [503, 'seatmap-worker-unavailable'], [404, 'not-found']]) assert.ok(importFailureText(status, type).length > 0);
  assert.equal(importFailureText(404, 'not-found'), '공연을 찾을 수 없습니다');
  // 끈 기능은 '잠시 뒤 다시'라고 하지 않는다(D25-6)
  assert.match(importFailureText(409, 'feature-off'), /아직 열지 않은 기능/);
  assert.doesNotMatch(importFailureText(409, 'feature-off'), /잠시/);

  // 정상 JSON: 지금 배치가 있으면 확인을 묻고(화면), 반영은 문서 바꾸기 명령 하나 → 되돌리면 앞 문서
  const st = createEditorStore(emptyDoc(), 4, false, { idPrefix: 'i' });
  const s = st.getState;
  s().exec(addShapeCmd(s().doc, 'section', { kind: 'POLYGON', points: [[0, 0], [100, 0], [100, 100]] }, 's1'));
  const before = structuredClone(s().doc);
  const imported = docFromLayout({ canvas: { width: 2000, height: 1500 }, sections: [{ sectionId: '1', name: 'A', shape: { kind: 'POLYGON', points: [[0, 0], [1000, 0], [1000, 1000]] }, seats: [{ seatId: '1-1-1', row: '1', number: 1, x: 10, y: 10, tierId: 'VIP' }] }] });
  const next = { ...imported, priceTiers: withImportedTiers(imported, s().doc.priceTiers) };
  assert.deepEqual(next.priceTiers, [{ tierId: 'VIP', name: 'VIP', price: null }]);
  assert.equal(s().exec(replaceCmd(s().doc, next)), true);
  assert.equal(s().doc.order.length, 1);
  assert.equal(s().past.length, 2);
  // 가격을 채우기 전에는 저장하지 않는다
  assert.deepEqual(saveBlockers(s().doc), ['가격을 채우지 않은 등급이 있습니다. 등급과 가격에서 가격을 넣어 주세요']);
  s().undo();
  assert.deepEqual(s().doc, before);
});

test('내보낸 JSON을 다시 가져오면 그 파일의 가격 등급 가격을 지키고, 없는 등급만 빈 가격으로 더한다(ADR-0264 결정 9)', () => {
  const imported = docFromLayout({
    canvas: { width: 2000, height: 1500 },
    priceTiers: [{ tierId: 'R', name: 'R석', price: 150000 }],
    sections: [
      { sectionId: '1', name: 'A', shape: { kind: 'POLYGON', points: [[0, 0], [1000, 0], [1000, 1000]] }, seats: [{ seatId: '1-1-1', row: '1', number: 1, x: 10, y: 10, tierId: 'S' }] },
    ],
  });
  const tiers = withImportedTiers(imported, [{ tierId: 'A', name: 'A석', price: 70000 }]);
  assert.deepEqual(tiers, [
    { tierId: 'A', name: 'A석', price: 70000 },
    { tierId: 'R', name: 'R석', price: 150000 },
    { tierId: 'S', name: 'S', price: null },
  ]);
});

const DOC = docFromLayout({
  canvas: { width: 2000, height: 1500 },
  priceTiers: [{ tierId: 'R', name: 'R석', price: 150000 }],
  sections: [{ sectionId: '1', name: '가구역', shape: { kind: 'POLYGON', points: [[0, 0], [1000, 0], [1000, 1000]] }, tierId: 'R', seats: [{ seatId: '1-1-1', row: '1', number: 1, x: 10, y: 10 }] }],
});
const exported = (format) => exportFile(DOC, format, '0190f3a1-7c2e-7a00-8000-00000000a001', 1).text;
const FORMATS = ['SVG', 'JSON', 'CSV'];
const PNG = head(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d);
const PDF = '%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n';
const HTML = '<!-- 저장한 쪽 --><html><body><svg></svg></body></html>';
const problem = (format, name, ...parts) => importFileProblem(format, new File(parts, name));

test('FE-T46 ⑧ 형식마다 에디터에서 내보낸 파일은 확장자 대문자·BOM이 있어도 가져올 수 있다', async () => {
  for (const format of FORMATS) {
    const text = exported(format);
    for (const name of [`seatmap.${format.toLowerCase()}`, `공연장 최종.v2.${format}`]) {
      assert.equal(await problem(format, name, text), null, name);
      assert.equal(await problem(format, name, '\ufeff', text), null, `BOM ${name}`);
    }
  }
  // 서버 해석기가 읽는 다른 꼴: XML 선언·주석 뒤의 svg, 머리 칸을 따옴표로 감싼 CSV, LF 줄바꿈
  assert.equal(await problem('SVG', 'a.svg', '<?xml version="1.0" encoding="UTF-8"?>\n<!-- 그린 도구 -->\n', exported('SVG')), null);
  assert.equal(await problem('SVG', 'a.svg', '<svg>\n</svg>'), null);
  assert.equal(await problem('CSV', 'a.csv', '"section","row","number","x","y","tier","wheelchair","gate","shape"\nA,1,1,1,1,,,,"0 0;9 0;9 9"\n'), null);
});

test('FE-T46 ⑧ 확장자가 고른 형식과 다르면 내용이 맞아도 가져올 수 없다 [ASVS v5.0.0-5.2.2]', async () => {
  for (const format of FORMATS) {
    const right = format.toLowerCase();
    for (const name of [...FORMATS.map((f) => f.toLowerCase()).filter((e) => e !== right).map((e) => `seatmap.${e}`), 'seatmap.txt', 'seatmap', `${right}`, `seatmap.${right}.txt`]) {
      assert.equal(await problem(format, name, exported(format)), `${format} 형식은 .${right} 파일만 가져올 수 있습니다. 형식이나 파일을 바꿔 주세요`, name);
    }
  }
});

test('FE-T46 ⑧ 확장자만 바꾼 파일과 형식이 다른 내용은 까닭을 보이고 가져올 수 없다 [ASVS v5.0.0-5.2.2]', async () => {
  const wrong = { SVG: /^SVG 파일이 아닙니다/, JSON: /^좌석맵 JSON 파일이 아닙니다/, CSV: /^좌석맵 CSV 파일이 아닙니다. 첫 줄의 칸이 차례대로 section, row, number, x, y, tier, wheelchair, gate, shape이어야/ };
  for (const format of FORMATS) {
    const name = `seatmap.${format.toLowerCase()}`;
    assert.match(await problem(format, name, PNG), /^글자를 읽을 수 없는 파일입니다/, `PNG를 ${name}로`);
    for (const other of [PDF, HTML, '그냥 글', ' \n', ...FORMATS.filter((f) => f !== format).map(exported)]) assert.match(await problem(format, name, other), wrong[format], `${name}: ${other.slice(0, 20)}`);
  }
  // 같은 형식이지만 좌석맵이 아니다
  for (const text of ['{}', '[]', 'null', '"글"', '{"canvas":{"width":1,"height":1}}', exported('JSON').slice(0, -20)]) assert.match(await problem('JSON', 'a.json', text), wrong.JSON, text.slice(0, 40));
  for (const text of ['이름,전화\n가,1\n', exported('CSV').replaceAll(',', ';'), '"section,row,number,x,y,tier,wheelchair,gate,shape"\n']) assert.match(await problem('CSV', 'a.csv', text), wrong.CSV, text.slice(0, 40));
  for (const text of ['<svgx></svgx>', '<!-- 닫지 않은 주석 <svg></svg>', '<SVG></SVG>']) assert.match(await problem('SVG', 'a.svg', text), wrong.SVG, text);
  // 엑셀이 한글 완성형(CP949)으로 저장한 CSV: 머리는 맞지만 '가'가 B0 A1이다
  assert.match(await problem('CSV', 'a.csv', 'section,row,number,x,y,tier,wheelchair,gate,shape\r\n', head(0xb0, 0xa1), ',1,1,1,1,,,,\r\n'), /UTF-8로 저장/);
  assert.match(await problem('SVG', 'a.svg', '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">', exported('SVG')), /DOCTYPE/);
});

test('FE-T46 ⑧ 빈 파일·압축 파일·10MB 넘는 파일은 확장자가 맞아도 가져올 수 없고, 읽지 못한 파일은 다시 고르게 한다', async () => {
  for (const format of FORMATS) {
    const name = `seatmap.${format.toLowerCase()}`;
    assert.equal(await problem(format, name), '빈 파일입니다');
    assert.equal(await problem(format, name, head(0x1f, 0x8b, 8, 0)), TOO_LARGE_TEXT);
    assert.equal(await problem(format, name, head(0x50, 0x4b, 3, 4)), TOO_LARGE_TEXT);
  }
  const csv = exported('CSV');
  const fill = (size) => csv + '\n'.repeat(size - new TextEncoder().encode(csv).length);
  assert.equal(await problem('CSV', 'a.csv', fill(10_485_760)), null);
  assert.equal(await problem('CSV', 'a.csv', fill(10_485_761)), TOO_LARGE_TEXT);
  // 고른 뒤 지우거나 고친 파일은 브라우저가 읽기를 거절한다
  const gone = Object.assign(new File([csv], 'a.csv'), { arrayBuffer: () => Promise.reject(new DOMException('', 'NotReadableError')) });
  assert.match(await importFileProblem('CSV', gone), /다시 골라 주세요/);
});

test('ADR-0638 실행될 수 있는 내용이 든 SVG는 보내지 않고, 서버가 준 까닭은 쉬운 말로 바꾼다 [ASVS v5.0.0-1.3.4]', async () => {
  const drawing = '<polygon data-section="A" points="0,0 900,0 900,900"/>';
  for (const active of ['<script>alert(1)</script>', '<svg:script/>', '<foreignObject/>', '<rect onclick="x()"/>', "<g\n onload = 'x()'/>"]) {
    assert.match(await problem('SVG', 'a.svg', `<svg>${drawing}${active}</svg>`), /실행될 수 있는 내용이 든 SVG/, active);
  }
  // 이름에 비슷한 글자가 든 것은 그대로 받는다
  assert.equal(await problem('SVG', 'a.svg', '<svg><polygon data-section="onclick=석 script" points="0,0 900,0 900,900"/></svg>'), null);
  assert.match(importFailureText(422, 'seatmap-import-rejected', 'ACTIVE_CONTENT'), /실행될 수 있는 내용/);
  assert.match(importFailureText(422, 'seatmap-import-rejected', 'TOO_MANY_SEATS'), /5만 석/);
});

test('ADR-0638 읽은 배치의 크기와 올린 뒤 고칠 것을 알린다', () => {
  const layout = {
    canvas: { width: 2000, height: 1500 },
    stage: [],
    priceTiers: [{ tierId: 'R', name: 'R석', price: 150000 }],
    sections: [
      { sectionId: '1', name: 'A', tierId: 'R', shape: { kind: 'POLYGON', points: [[0, 0], [1000, 0], [1000, 1000]] }, seats: [{ seatId: '1', row: '1', number: 1, x: 900, y: 10 }, { seatId: '2', row: '1', number: 2, x: 950, y: 10, tierId: 'S' }] },
      { sectionId: '2', name: 'B', shape: { kind: 'POLYGON', points: [[1000, 0], [2000, 0], [2000, 1000]] }, seats: [] },
    ],
  };
  const view = importView({ ok: true, layout, warnings: [{ code: 'SEAT_OVERLAP', seatCount: 2 }, { code: 'W1', seatCount: 0 }] });
  assert.deepEqual(view.summary, { sections: 2, seats: 2, tiers: 2 });
  assert.deepEqual(view.cautions.map((t) => t.split('.')[0]), ['무대가 없습니다', '좌석이 없는 구역이 1개입니다', '가격이 없는 등급이 1개입니다', '서로 겹친 좌석이 2석입니다']);
});

test('ADR-0638 손으로 확인할 파일 가운데 고르자마자 막는 것과 서버까지 보내는 것이 적어 둔 대로다', async () => {
  const folder = new URL('../../../../../../tools/local/seatmap-samples/', import.meta.url);
  const { samples } = await import(new URL('generate.mjs', folder));
  const expected = JSON.parse(await readFile(new URL('expected.json', folder), 'utf8'));
  for (const [name, content] of Object.entries(samples())) {
    const why = await problem(name.split('.').pop().toUpperCase(), name, content);
    assert.equal(why !== null, expected[name].blockedInBrowser === true, `${name}: ${why}`);
  }
});
