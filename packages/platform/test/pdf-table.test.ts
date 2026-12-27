// 내려받는 명단 PDF(FR-027, J-T26). 만든 바이트를 다시 읽어 모든 줄이 종이 안에 있고 값이 글자로만 들어갔는지 본다.
// 실행: pnpm --filter @peaket/platform test test/pdf-table.test.ts
import { describe, expect, test } from 'vitest';
import { inflateSync } from 'node:zlib';
import { pdfTableWriter, type PdfColumn } from '../src/pdf-table.js';

interface Drawn {
  title: string;
  columns: readonly PdfColumn[];
  rows: readonly (readonly string[])[];
}
const pdfTable = async (t: Drawn, note?: string): Promise<Buffer> => {
  const writer = pdfTableWriter(t);
  await writer.add(t.rows);
  return Buffer.concat(await writer.finish(note));
};

/** 쪽마다 그린 글과 자리. 쪽의 내용은 압축한 표와 쪽 번호 둘이다 */
function read(pdf: Buffer): { x: number; y: number; text: string }[][] {
  const raw = pdf.toString('latin1');
  const streams = [...raw.matchAll(/\/Length (\d+)( \/Filter \/FlateDecode)? >>\nstream\n/g)].map((m) => {
    const bytes = pdf.subarray(m.index + m[0].length, m.index + m[0].length + Number(m[1]));
    return (m[2] ? inflateSync(bytes) : bytes).toString('latin1');
  });
  const pages = Array.from({ length: streams.length / 2 }, (_, i) => `${streams[i * 2]}\n${streams[i * 2 + 1]}`);
  return pages.map((page) =>
    [...page.matchAll(/([\d.]+) ([\d.]+) Td <([0-9a-f]*)> Tj/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), text: Buffer.from(m[3]!, 'hex').swap16().toString('utf16le') })),
  );
}
const columns = [
  { label: '예매자', weight: 1 },
  { label: '좌석', weight: 1 },
];

describe('pdfTableWriter', () => {
  test('여러 쪽으로 나뉘어도 모든 줄이 종이 안에 있고, 쪽마다 머리 줄과 쪽 번호가 있다', async () => {
    const pages = read(await pdfTable({ title: '명단', columns, rows: Array.from({ length: 300 }, (_, i) => [`관객${i}`, `A-${i}`]) }));
    expect(pages.length).toBeGreaterThan(5);
    const texts = pages.flat().map((t) => t.text);
    for (let i = 0; i < 300; i++) expect(texts.filter((t) => t === `관객${i}`)).toHaveLength(1);
    pages.forEach((page, i) => {
      expect(page.map((t) => t.text)).toEqual(expect.arrayContaining(['예매자', '좌석', `${i + 1} / ${pages.length}`]));
      for (const t of page) expect(t.y > 20 && t.y < 842 && t.x >= 40 && t.x < 555).toBe(true);
    });
  });

  test('칸보다 긴 값은 여러 줄로 나누고, 같은 글이 이어져도 겹쳐 그리지 않는다', async () => {
    const [page] = read(await pdfTable({ title: '명단', columns, rows: [['가'.repeat(100), 'A-1']] }));
    const lines = page!.filter((t) => /^가+$/.test(t.text));
    expect(lines.map((t) => t.text).join('')).toBe('가'.repeat(100));
    expect(new Set(lines.map((t) => t.y)).size).toBe(lines.length);
  });

  test('띄어쓰기가 있는 값은 낱말 사이에서 나눈다', async () => {
    const seats = 'R구역 1열 1번, R구역 1열 2번, R구역 1열 3번, R구역 1열 4번, R구역 1열 5번';
    const [page] = read(await pdfTable({ title: '명단', columns, rows: [['김민수', seats]] }));
    const lines = page!.filter((t) => /열/.test(t.text) && t.text !== '예매자').map((t) => t.text);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join('')).toBe(seats);
    for (const line of lines.slice(0, -1)) expect(line).toMatch(/ $/);
  });

  test('[ASVS v5.0.0-1.2.1] 괄호·역슬래시·PDF 명령이 든 값도 글자로만 들어가고, 글꼴에 없는 글자는 물음표다', async () => {
    const attack = ') Tj ET endstream \\ (';
    const pdf = await pdfTable({ title: '명단', columns: [{ label: '예매자', weight: 1 }], rows: [[attack], ['이름😀\n']] });
    expect(pdf.toString('latin1')).not.toContain(attack);
    expect(read(pdf).flat().map((t) => t.text)).toEqual(expect.arrayContaining([attack, '이름??']));
  });

  test('목차(xref)의 자리가 각 객체의 시작과 같다', async () => {
    const text = (await pdfTable({ title: '명단', columns, rows: [['김민수', 'A-1']] })).toString('latin1');
    const start = Number(/startxref\n(\d+)/.exec(text)![1]);
    const offsets = [...text.slice(start).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    offsets.forEach((at, i) => expect(text.slice(at, at + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    expect(offsets.length).toBeGreaterThan(0);
  });

  test('행을 나눠 넣어도 한 번에 넣은 것과 같은 파일이고, 설명 줄은 첫 쪽에만 있다', async () => {
    const rows = Array.from({ length: 95 }, (_, i) => [`관객${i}`, `A-${i}`]);
    const writer = pdfTableWriter({ title: '명단', columns });
    for (let i = 0; i < rows.length; i += 10) await writer.add(rows.slice(i, i + 10));
    const parts = Buffer.concat(await writer.finish('95건'));
    expect(parts.equals(await pdfTable({ title: '명단', columns, rows }, '95건'))).toBe(true);
    expect(read(parts).map((page) => page.some((t) => t.text === '95건'))).toEqual([true, ...Array(read(parts).length - 1).fill(false)]);
  });

  test('행이 없어도 머리 줄이 있는 한 쪽이다', async () => {
    const pages = read(await pdfTable({ title: '명단', columns, rows: [] }));
    expect(pages.map((page) => page.map((t) => t.text))).toEqual([['예매자', '좌석', '1 / 1', '명단']]);
  });
});
