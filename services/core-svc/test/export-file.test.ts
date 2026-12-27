// 명단 내려받기 파일 쓰기(J-T26 ②, FR-024·027·064). 파일은 묶음마다 이어 써도 한 번에 쓴 것과 같아야 하고,
// XLSX는 이 코드와 상관없는 규칙(ZIP 목록·CRC·압축 풀기)으로 다시 읽어 확인한다.
import { crc32, inflateRawSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { csvWriter, xlsxWriter } from '../src/modules/shop/index.js';

/** ZIP의 중앙 목록을 따라 파일마다 풀고 CRC와 크기를 대조한다 */
function unzip(zip: Buffer): Map<string, string> {
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  const files = new Map<string, string>();
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50);
    const nameLength = zip.readUInt16LE(at + 28);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const local = zip.readUInt32LE(at + 42);
    expect(zip.readUInt32LE(local)).toBe(0x04034b50);
    const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = inflateRawSync(zip.subarray(from, from + zip.readUInt32LE(at + 20)));
    expect(data.length).toBe(zip.readUInt32LE(at + 24));
    expect(crc32(data)).toBe(zip.readUInt32LE(at + 16));
    files.set(name, data.toString('utf8'));
    at += 46 + nameLength;
  }
  expect(at).toBe(end);
  return files;
}

describe('명단 내려받기 파일', () => {
  test('J-T26 ② CSV는 묶음을 나눠 써도 줄이 이어지고 수식과 따옴표를 막는다', async () => {
    const w = csvWriter(['이름', '좌석']);
    await w.add([['김민수', 'A-1'], ['=cmd|calc', '"특"석']]);
    await w.add([]);
    await w.add([['\0=1', '@A1']]);
    expect(Buffer.concat(await w.finish()).toString('utf8')).toBe('\uFEFF이름,좌석\r\n"김민수","A-1"\r\n"\'=cmd|calc","""특""석"\r\n"\'\0=1","\'@A1"\r\n');
  });

  test('J-T26 ② XLSX는 묶음을 나눠 써도 행 번호가 이어지는 시트 한 장이다', async () => {
    const w = xlsxWriter('명단 & 표', ['이름', '좌석']);
    await w.add([['김민수', 'A-1']]);
    await w.add([['=1+1', '<b>"&']]);
    const files = unzip(Buffer.concat(await w.finish()));
    expect([...files.keys()].sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
    expect(files.get('xl/workbook.xml')).toContain('name="명단 &amp; 표"');
    const cell = (ref: string, v: string) => `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
    expect(files.get('xl/worksheets/sheet1.xml')).toContain(
      `<sheetData><row r="1">${cell('A1', '이름')}${cell('B1', '좌석')}</row><row r="2">${cell('A2', '김민수')}${cell('B2', 'A-1')}</row><row r="3">${cell('A3', "'=1+1")}${cell('B3', '&lt;b&gt;&quot;&amp;')}</row></sheetData></worksheet>`,
    );
  });

  test('J-T26 ② 행이 없으면 머리 줄만 있다', async () => {
    expect(Buffer.concat(await csvWriter(['이름']).finish()).toString('utf8')).toBe('\uFEFF이름\r\n');
    expect(unzip(Buffer.concat(await xlsxWriter('명단', ['이름']).finish())).get('xl/worksheets/sheet1.xml')).toContain('<sheetData><row r="1">');
  });
});
