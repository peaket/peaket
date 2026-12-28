#!/usr/bin/env node
// 좌석맵 가져오기를 손으로 확인할 파일을 만든다(ADR-0638). 저장소에는 이 스크립트와 기대 결과(expected.json)만 두고 파일은 만들어 쓴다.
// 쓰는 법: node tools/local/seatmap-samples/generate.mjs [폴더]   (기본 .cache/seatmap-samples)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HEADER = 'section,row,number,x,y,tier,wheelchair,gate,shape';
const TIERS = [
  { tierId: 'R', name: 'R석', price: 130_000 },
  { tierId: 'S', name: 'S석', price: 90_000 },
];

/** 가로 columns석, 세로 rows열을 채운 네모 구역 */
function section(name, tierId, [x, y], rows, columns, gate) {
  const [width, height] = [columns * 50 + 100, rows * 90 + 100];
  const seats = Array.from({ length: rows * columns }, (_, i) => {
    const [r, c] = [Math.floor(i / columns), i % columns];
    return { row: String(r + 1), number: c + 1, x: x + 75 + c * 50, y: y + 75 + r * 90 };
  });
  return { name, tierId, gate, seats, points: [[x, y], [x + width, y], [x + width, y + height], [x, y + height]] };
}

/** 구역 셋, 420석의 작은 공연장 */
export function smallHall() {
  return {
    canvas: { width: 3200, height: 2600 },
    stage: [[900, 100], [2300, 100], [2300, 500], [900, 500]],
    sections: [section('가구역', 'R', [200, 700], 10, 12, '동문'), section('나구역', 'R', [1000, 700], 10, 18, '동문'), section('다구역', 'S', [2050, 700], 10, 12, '서문')],
  };
}

const pointsText = (points) => points.map((p) => p.join(',')).join(' ');

export function toSvg(hall, extra = '') {
  const areas = hall.sections.map((s) => `  <polygon data-section="${s.name}" points="${pointsText(s.points)}" fill="#dbeafe"/>`);
  const seats = hall.sections.flatMap((s) => s.seats.map((x) => `  <circle cx="${x.x}" cy="${x.y}" r="20" data-section="${s.name}" data-row="${x.row}" data-number="${x.number}" data-tier="${s.tierId}" data-gate="${s.gate}"/>`));
  return [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${hall.canvas.width} ${hall.canvas.height}">`, `  <polygon data-kind="stage" data-section="무대" points="${pointsText(hall.stage)}" fill="#cbd5e1"/>`, ...areas, ...seats, ...(extra ? [extra] : []), '</svg>', ''].join('\n');
}

export function toCsv(hall) {
  const lines = hall.sections.flatMap((s) => s.seats.map((x, i) => [s.name, x.row, x.number, x.x, x.y, s.tierId, '', s.gate, i === 0 ? `"${s.points.map((p) => p.join(' ')).join(';')}"` : ''].join(',')));
  return `${[HEADER, ...lines].join('\r\n')}\r\n`;
}

export function toJson(hall) {
  const layout = {
    layoutVersion: 0,
    priceTiers: TIERS,
    canvas: hall.canvas,
    stage: [{ kind: 'POLYGON', points: hall.stage, name: '무대' }],
    sections: hall.sections.map((s, i) => ({
      sectionId: `s${i + 1}`,
      name: s.name,
      tierId: s.tierId,
      gateZone: s.gate,
      shape: { kind: 'POLYGON', points: s.points },
      seats: s.seats.map((x, n) => ({ seatId: `s${i + 1}-${n + 1}`, ...x })),
    })),
  };
  return `${JSON.stringify(layout, null, 1)}\n`;
}

const change = (hall, edit) => {
  const copy = structuredClone(hall);
  edit(copy);
  return copy;
};

/** 파일 이름 → 내용. 이름의 앞 두 자리는 expected.json의 차례와 같다 */
export function samples() {
  const hall = smallHall();
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
  return {
    '01-ok-small-hall.svg': toSvg(hall),
    '02-ok-small-hall.json': toJson(hall),
    '03-ok-small-hall.csv': toCsv(hall),
    '04-ok-no-seats.svg': toSvg(change(hall, (h) => h.sections.forEach((s) => (s.seats = [])))),
    '05-ok-few-overlaps.csv': toCsv(change(hall, (h) => Object.assign(h.sections[0].seats[1], { x: h.sections[0].seats[0].x, y: h.sections[0].seats[0].y }))),
    '11-bad-script.svg': toSvg(hall, '  <script>alert(1)</script>'),
    '12-bad-onclick.svg': toSvg(hall).replace('<polygon data-section="가구역"', '<polygon onclick="alert(1)" data-section="가구역"'),
    '13-bad-doctype.svg': `<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>\n${toSvg(hall)}`,
    '14-bad-png-renamed.svg': PNG,
    '15-bad-zipped.json': gzipSync(toJson(hall)),
    '16-bad-icon.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path id="home" d="M3 12L12 3L21 12L21 21L3 21Z"/></svg>\n',
    '17-bad-other-json.json': '{"name":"좌석맵이 아닌 JSON","items":[1,2,3]}\n',
    '18-bad-header.csv': toCsv(hall).replace(HEADER, '구역,열,번호,x,y,등급,휠체어,게이트,도형'),
    '19-bad-duplicate-seat.csv': toCsv(change(hall, (h) => (h.sections[0].seats[1].number = 1))),
    '20-bad-coordinate.csv': toCsv(hall).replace('가구역,1,2,325,', '가구역,1,2,삼백,'),
    '21-bad-unknown-section.csv': `${toCsv(hall)}라구역,1,1,100,100,R,,,\r\n`,
    '22-bad-seats-outside.json': toJson(change(hall, (h) => h.sections.forEach((s) => s.seats.forEach((x) => (x.y = 2_550))))),
    '23-bad-out-of-canvas.json': toJson(change(hall, (h) => (h.sections[2].seats[0].x = 9_999))),
    '24-bad-proto-key.json': toJson(hall).replace('"layoutVersion": 0', '"__proto__": {"admin": true}, "layoutVersion": 0'),
    '25-bad-too-large.csv': Buffer.concat([Buffer.from(toCsv(hall)), Buffer.alloc(10 * 1024 * 1024, 0x0a)]),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = resolve(process.argv[2] ?? fileURLToPath(new URL('../../../.cache/seatmap-samples', import.meta.url)));
  mkdirSync(dir, { recursive: true });
  const expected = JSON.parse(readFileSync(new URL('./expected.json', import.meta.url), 'utf8'));
  for (const [name, content] of Object.entries(samples())) {
    writeFileSync(join(dir, name), content);
    console.log(`${name.padEnd(32)} ${expected[name].see}`);
  }
  console.log(`\n${dir}에 만들었습니다. 파트너 웹의 좌석맵 [가져오기]에서 하나씩 골라 오른쪽 설명대로 되는지 보세요.`);
}
