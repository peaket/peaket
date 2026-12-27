// 명단 내려받기 파일(CSV·XLSX)을 행 묶음마다 이어 쓴다(예매자 명단·굿즈 배송 명단, FR-024·027·064, J-T26 ②).
// 한 번에 만들면 50만 행에서 이벤트 루프가 몇 초씩 멈추고 힙이 넘친다. 그래서 묶음마다 바이트로 바꿔 힙 밖에 두고,
// XLSX는 Node 내장 압축(libuv 스레드)으로 줄인다. 수식으로 읽힐 첫 글자를 막는 규칙은 두 형식이 같다(guidelines §9).
import { constants, crc32, createDeflateRaw, type Deflate, type DeflateRaw } from 'node:zlib';

/** 원천에서 한 번에 읽어 파일에 쓰는 행 수(docs/features/settlement.md §9) */
export const EXPORT_PAGE_ROWS = 1_000;
/** 내려받기 하나의 행 상한 [가정](docs/features/settlement.md §9) */
export const MAX_EXPORT_ROWS = 500_000;

export const CSV_CONTENT_TYPE = 'text/csv; charset=utf-8';
export const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** 다 만든 파일. 바이트 조각을 차례로 보내면 파일 하나다 */
export interface ExportFile {
  readonly chunks: readonly Uint8Array[];
  readonly contentType: string;
  readonly filename: string;
}

export interface ExportFileWriter {
  /** 앞 호출이 끝난 뒤에 부른다 */
  add(rows: readonly (readonly string[])[]): Promise<void>;
  finish(): Promise<readonly Uint8Array[]>;
}

/** `=`, `+`, `-`, `@`, 탭, 캐리지 리턴, 널로 시작하는 값은 표 계산 프로그램이 수식으로 읽을 수 있어 작은따옴표를 붙인다 */
export const safeCell = (value: string): string => (/^[=+\-@\t\r\0]/.test(value) ? `'${value}` : value);

/** BOM은 엑셀이 한글을 바로 읽게 한다. 줄은 CRLF로 끝내고, 머리 줄을 뺀 칸은 모두 따옴표로 감싼다 */
export function csvWriter(header: readonly string[]): ExportFileWriter {
  const chunks: Uint8Array[] = [Buffer.from(`\uFEFF${header.join(',')}\r\n`, 'utf8')];
  const line = (cells: readonly string[]): string => `${cells.map((v) => `"${safeCell(v).replaceAll('"', '""')}"`).join(',')}\r\n`;
  return {
    add: async (rows) => {
      if (rows.length > 0) chunks.push(Buffer.from(rows.map(line).join(''), 'utf8'));
    },
    finish: async () => chunks,
  };
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const SHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

const xmlEscape = (v: string): string => v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** 시트 한 장짜리 XLSX. 외부 라이브러리를 더하지 않으려고 최소 형식을 직접 쓴다. 칸은 모두 글자(inlineStr)다 */
export function xlsxWriter(sheetName: string, header: readonly string[]): ExportFileWriter {
  const sheet = new DeflatedEntry('xl/worksheets/sheet1.xml');
  let rowNumber = 0;
  const rowXml = (cells: readonly string[]): string => {
    rowNumber += 1;
    // 열은 26개를 넘지 않는다(A~Z)
    return `<row r="${rowNumber}">${cells.map((v, c) => `<c r="${String.fromCharCode(65 + c)}${rowNumber}" t="inlineStr"><is><t>${xmlEscape(safeCell(v))}</t></is></c>`).join('')}</row>`;
  };
  let opening = `${XML_HEAD}<worksheet xmlns="${MAIN}"><sheetData>${rowXml(header)}`;
  const write = async (xml: string): Promise<void> => {
    const text = opening + xml;
    opening = '';
    await sheet.write(Buffer.from(text, 'utf8'));
  };
  return {
    add: (rows) => write(rows.map(rowXml).join('')),
    finish: async () => {
      await write('</sheetData></worksheet>');
      const parts: [name: string, xml: string][] = [
        [
          '[Content_Types].xml',
          `${XML_HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${SHEET_TYPE}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${SHEET_TYPE}.worksheet+xml"/></Types>`,
        ],
        ['_rels/.rels', `${XML_HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
        ['xl/workbook.xml', `${XML_HEAD}<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets><sheet name="${xmlEscape(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
        ['xl/_rels/workbook.xml.rels', `${XML_HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
      ];
      const entries = parts.map(([name]) => new DeflatedEntry(name));
      for (const [i, [, xml]] of parts.entries()) await entries[i]!.write(Buffer.from(xml, 'utf8'));
      return zipOf([...entries, sheet]);
    },
  };
}

/** 받은 바이트를 바로 압축해 원문을 쥐지 않는다. 압축은 Node 내장이라 이벤트 루프 밖에서 돈다 */
export class Compressor {
  size = 0;
  readonly #chunks: Buffer[] = [];
  readonly #ended: Promise<void>;

  constructor(private readonly stream: DeflateRaw | Deflate) {
    stream.on('data', (c: Buffer) => this.#chunks.push(c));
    this.#ended = new Promise((resolve, reject) => {
      stream.once('end', resolve).once('error', reject);
    });
    // write가 먼저 같은 오류로 던진다. close를 부르기 전의 거절이 처리되지 않은 것으로 남지 않게 한다
    this.#ended.catch(() => undefined);
  }

  write(data: Buffer): Promise<void> {
    this.size += data.length;
    return new Promise((resolve, reject) => {
      this.stream.write(data, (err) => (err ? reject(err) : resolve()));
    });
  }

  async close(): Promise<readonly Buffer[]> {
    this.stream.end();
    await this.#ended;
    return this.#chunks;
  }
}

/** 파일이 커서 압축률보다 속도를 고른다 */
export const FAST_COMPRESSION = { level: constants.Z_BEST_SPEED } as const;

/** ZIP에 담을 파일 하나 */
class DeflatedEntry {
  readonly name: Buffer;
  crc = 0;
  readonly #compressor = new Compressor(createDeflateRaw(FAST_COMPRESSION));

  constructor(name: string) {
    this.name = Buffer.from(name, 'utf8');
  }

  get size(): number {
    return this.#compressor.size;
  }

  write(data: Buffer): Promise<void> {
    this.crc = crc32(data, this.crc);
    return this.#compressor.write(data);
  }

  close(): Promise<readonly Buffer[]> {
    return this.#compressor.close();
  }
}

/** 압축 방식 8(deflate) */
const DEFLATED = 8;

async function zipOf(entries: readonly DeflatedEntry[]): Promise<readonly Uint8Array[]> {
  const out: Uint8Array[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const body = await e.close();
    const packed = body.reduce((sum, c) => sum + c.length, 0);
    // 파일 머리와 중앙 목록이 함께 쓰는 칸: 필요한 판, 표시, 방식, 시각, 날짜, CRC, 압축 크기, 원래 크기, 이름 길이, 추가 칸 길이
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(DEFLATED, 4);
    shared.writeUInt32LE(e.crc, 10);
    shared.writeUInt32LE(packed, 14);
    shared.writeUInt32LE(e.size, 18);
    shared.writeUInt16LE(e.name.length, 22);
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), shared, e.name]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), shared, tail, e.name);
    out.push(local, ...body);
    offset += local.length + packed;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  out.push(directory, end);
  return out;
}
