// 택배사 파일에서 주문 번호·운송장 번호·택배사 열을 찾고, 서버에 보낼 세 칸짜리 CSV로 옮긴다(SCR-023, ADR-0649).
// 받는 분의 이름·연락처·주소가 든 다른 열은 읽지 않고 보내지도 않는다.
import { CARRIERS } from './shipping-live.ts';
import { isTrackingNo, plainTrackingNo } from './scan-desk.ts';
import type { Table } from './shipment-table.ts';

export const ORDER_FILE_HEAD = 'orderNumber,carrier,trackingNo';

/** 합포장이면 한 칸에 주문 번호가 여럿 들기도 한다 */
const ORDER_NUMBERS = /(?<![0-9A-Z])M[0-9A-F]{12}(?![0-9A-Z])/gi;
/** 엑셀이 긴 숫자를 줄여 적은 꼴(6.88E+11). 원래 번호를 되살릴 수 없다 */
const SHORTENED_NUMBER = /^\d(\.\d+)?E\+\d+$/i;

export interface ShipmentColumns {
  order: number;
  tracking: number | null;
  carrier: number | null;
}

export interface CourierSheet {
  table: Table;
  /** 머리글 줄. 머리글이 없는 파일이면 -1 */
  headRow: number;
  /** 고르기 칸에 보일 열 이름(엑셀의 글자와 머리글) */
  columnNames: readonly string[];
  /** 알아본 열. 못 알아본 것은 null이고 사람이 고른다 */
  guessed: ShipmentColumns;
}

const orderNumbersOf = (cell: string | undefined): string[] => [...new Set((cell ?? '').toUpperCase().match(ORDER_NUMBERS) ?? [])];

/** 주문 번호가 든 표를 찾아 열을 알아본다. 어느 표에도 주문 번호가 없으면 null */
export function readCourierSheet(sheets: readonly Table[]): CourierSheet | null {
  for (const table of sheets) {
    const firstDataRow = table.findIndex((row) => row.some((cell) => orderNumbersOf(cell).length > 0));
    if (firstDataRow >= 0) return sheetOf(table, firstDataRow);
  }
  return null;
}

function sheetOf(table: Table, firstDataRow: number): CourierSheet {
  const headRow = table.slice(0, firstDataRow).findLastIndex((row) => row.some((cell) => cell !== ''));
  const heads = table[headRow] ?? [];
  const data = table.slice(firstDataRow);
  const width = Math.max(heads.length, ...data.map((row) => row.length));
  const columns = Array.from({ length: width }, (_, i) => i);
  const headOf = (column: number) => heads[column] ?? '';
  return {
    table,
    headRow,
    columnNames: columns.map((i) => `${columnLetter(i)}열${headOf(i) === '' ? '' : ` · ${headOf(i)}`}`),
    guessed: {
      order: mostOf(columns, (i) => data.filter((row) => orderNumbersOf(row[i]).length > 0).length),
      tracking: trackingColumn(columns, headOf),
      carrier: columns.find((i) => isCarrierHead(headOf(i)) && data.some((row) => carrierCode(row[i] ?? '') !== null)) ?? null,
    },
  };
}

const mostOf = (columns: readonly number[], score: (column: number) => number): number => columns.reduce((best, i) => (score(i) > score(best) ? i : best), 0);

/** 0 → A, 25 → Z, 26 → AA */
function columnLetter(index: number): string {
  const last = String.fromCharCode(65 + (index % 26));
  return index < 26 ? last : columnLetter(Math.floor(index / 26) - 1) + last;
}

const plainHead = (head: string) => head.replace(/[\s()[\]_.·/-]/g, '').toLowerCase();

/** 이름이 꼭 맞는 열이 있으면 그것을, 비슷한 열이 하나뿐이면 그것을 쓴다. 여럿이면 사람이 고른다 */
function trackingColumn(columns: readonly number[], headOf: (column: number) => string): number | null {
  const exact = columns.filter((i) => /^(운송장|송장|등기|화물)(번호|no)$/.test(plainHead(headOf(i))));
  if (exact.length > 0) return exact.length === 1 ? exact[0]! : null;
  const similar = columns.filter((i) => isTrackingHead(plainHead(headOf(i))));
  return similar.length === 1 ? similar[0]! : null;
}

/** 원송장·반품 송장의 번호와, 송장의 상태·수량·출력일 같은 열은 아니다 */
const isTrackingHead = (head: string) =>
  /운송장|송장|등기번호|tracking|waybill|invoice/.test(head) && !/원운송장|원송장|반품|회수|상태|수량|매수|일자|일시|날짜|출력|타입|유형|구분|메모|메세지|메시지/.test(head);

const isCarrierHead = (head: string) => /^(택배사|택배회사|배송사|배송업체|운송사)(명|코드)?$|^(carrier|courier)(name|code)?$/.test(plainHead(head));

const CARRIER_WORDS: readonly [RegExp, string][] = [
  [/대한통운|^cj/, 'CJ'],
  [/한진|^hanjin/, 'HANJIN'],
  [/롯데|현대택배|^lotte/, 'LOTTE'],
  [/로젠|^logen/, 'LOGEN'],
  [/우체국|우정|^post$|^epost/, 'POST'],
];

/** 파일에 적힌 택배사 이름을 우리 코드로 바꾼다. 모르는 이름이면 null */
export function carrierCode(text: string): string | null {
  const known = CARRIERS.find((c) => c.code === text.trim().toUpperCase());
  if (known) return known.code;
  const plain = plainHead(text);
  return CARRIER_WORDS.find(([words]) => words.test(plain))?.[1] ?? null;
}

/** 등록하지 못하는 줄. lines는 엑셀에서 보는 줄 번호다 */
export interface RowProblem {
  lines: readonly number[];
  /** 주문 번호나 항목 번호. 읽지 못했으면 null */
  name: string | null;
  text: string;
}

interface OrderShipment {
  orderNumber: string;
  carrier: string;
  trackingNo: string;
  lines: number[];
}

export interface CourierPlan {
  shipments: readonly OrderShipment[];
  problems: readonly RowProblem[];
  /** 송장이 아직 비어 있어 건너뛴 줄 수 */
  blankCount: number;
  /** 주문 여러 건이 함께 쓰는 송장. 한 상자에 함께 보낸 것으로 본다 */
  sharedTrackingNos: readonly string[];
}

/** 표의 줄을 주문마다의 송장으로 묶는다. fileCarrier는 택배사 칸이 없거나 빈 줄에 쓴다 */
export function planCourierSheet({ table, headRow }: Pick<CourierSheet, 'table' | 'headRow'>, columns: ShipmentColumns & { tracking: number }, fileCarrier: string): CourierPlan {
  const byOrder = new Map<string, OrderShipment[]>();
  const problems: RowProblem[] = [];
  let blankCount = 0;
  for (const [i, row] of table.entries()) {
    if (i <= headRow) continue;
    const line = i + 1;
    const orderNumbers = orderNumbersOf(row[columns.order]);
    const written = row[columns.tracking] ?? '';
    if (written === '') {
      if (orderNumbers.length > 0) blankCount += 1;
      continue;
    }
    if (orderNumbers.length === 0) {
      problems.push({ lines: [line], name: null, text: '주문 번호가 없습니다. 주문 번호는 M으로 시작하는 13자리입니다' });
      continue;
    }
    const read = readShipment(written, columns.carrier === null ? '' : (row[columns.carrier] ?? ''), fileCarrier);
    for (const orderNumber of orderNumbers) {
      if ('problem' in read) problems.push({ lines: [line], name: orderNumber, text: read.problem });
      else byOrder.set(orderNumber, joinSameBox(byOrder.get(orderNumber) ?? [], { orderNumber, ...read, lines: [line] }));
    }
  }
  const shipments: OrderShipment[] = [];
  for (const [orderNumber, boxes] of byOrder) {
    if (boxes.length === 1) shipments.push(boxes[0]!);
    else problems.push({ lines: boxes.flatMap((b) => b.lines), name: orderNumber, text: '한 주문에 송장이 둘 이상입니다. 어느 상품이 어느 상자인지 파일로는 알 수 없으니 [ 바코드로 등록 ]에서 상자마다 나눠 등록해 주세요' });
  }
  return { shipments, problems: problems.sort((a, b) => a.lines[0]! - b.lines[0]!), blankCount, sharedTrackingNos: sharedOf(shipments) };
}

function readShipment(written: string, writtenCarrier: string, fileCarrier: string): Pick<OrderShipment, 'carrier' | 'trackingNo'> | { problem: string } {
  if (SHORTENED_NUMBER.test(written)) return { problem: `엑셀이 송장 번호를 ${written}처럼 줄여 적어 원래 번호를 알 수 없습니다. 택배사에서 받은 파일을 그대로 올려 주세요` };
  const trackingNo = plainTrackingNo(written);
  if (!isTrackingNo(trackingNo)) return { problem: `송장 번호의 꼴이 아닙니다(${written.slice(0, 30)}). 영문과 숫자 8~30자입니다` };
  const carrier = writtenCarrier === '' ? fileCarrier : carrierCode(writtenCarrier);
  if (carrier === null || carrier === '') return { problem: writtenCarrier === '' ? '택배사가 비어 있습니다' : `모르는 택배사입니다(${writtenCarrier.slice(0, 30)})` };
  return { carrier, trackingNo };
}

/** 택배사 파일은 상품마다 한 줄이기도 하다. 같은 송장이면 한 상자로 묶는다 */
function joinSameBox(boxes: OrderShipment[], next: OrderShipment): OrderShipment[] {
  const same = boxes.find((b) => b.trackingNo === next.trackingNo && b.carrier === next.carrier);
  if (same === undefined) return [...boxes, next];
  same.lines.push(...next.lines);
  return boxes;
}

function sharedOf(shipments: readonly OrderShipment[]): string[] {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const { trackingNo } of shipments) (seen.has(trackingNo) ? shared : seen).add(trackingNo);
  return [...shared];
}

export const courierCsv = (shipments: readonly OrderShipment[]): string => [ORDER_FILE_HEAD, ...shipments.map((s) => `${s.orderNumber},${s.carrier},${s.trackingNo}`)].join('\n');
