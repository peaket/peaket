// 송장 파일을 읽어 서버에 보낼 CSV로 만들고, 서버의 줄마다의 답을 파일의 줄로 되돌린다(SCR-023, openapi createPartnerMerchShipmentImport, ADR-0649).
// 파일은 둘이다: 택배사가 준 파일(주문 번호)과, 항목 번호로 적은 파일(2026-12-28 전의 양식). 뒤의 것은 적힌 그대로 보낸다.
import type { MerchOrderItem, ShipmentImportResult } from '@/shared/api/partner-live';
import { isAnswerLost, isForbidden, isProblem, isStillProcessing } from '../../../shared/api/problem.ts';
import { courierCsv, planCourierSheet, readCourierSheet, type CourierSheet, type RowProblem, type ShipmentColumns } from './shipment-columns.ts';
import { readTableFile, TOO_LARGE, UNREADABLE } from './shipment-table.ts';
import { itemText } from './shipping-live.ts';

const ITEM_FILE_HEAD = 'itemId,carrier,trackingNo';
/** 2026-12-28 전의 화면 양식. 끝의 주문 번호는 사람이 알아보는 칸이고 서버는 읽지 않는다(ADR-0531) */
const ITEM_TEMPLATE_HEAD = `${ITEM_FILE_HEAD},orderNumber`;
export const SHIPMENT_ROWS_MAX = 5000;

const TOO_MANY_ROWS = '송장이 5,000건을 넘습니다. 여러 파일로 나눠 올려 주세요.';
const EMPTY = '파일이 비어 있습니다. 송장을 적은 파일인지 확인해 주세요.';
const NO_ORDER_NUMBER = '파일에 주문 번호가 없습니다. 주문 번호는 M으로 시작하는 13자리입니다. 배송 명단의 주문번호 칸을 택배사 프로그램에 함께 넣었는지 확인해 주세요.';
const NOTHING_WRITTEN = '송장을 적은 줄이 없습니다. 보낸 주문의 줄에 송장 번호를 적어 주세요.';

export type ShipmentFile = { ok: true; kind: 'courier'; sheet: CourierSheet } | { ok: true; kind: 'items'; upload: ShipmentUpload } | { ok: false; reason: string };

/** 서버에 보낼 것과, 보내지 않고 사람에게 알릴 것 */
export interface ShipmentUpload {
  text: string;
  count: number;
  /** 파일만 보고 아는 문제. 보내지 않는다 */
  problems: readonly RowProblem[];
  blankCount: number;
  sharedTrackingNos: readonly string[];
  /** 서버가 말한 줄 번호가 가리키는 파일의 줄 */
  linesOf: (row: number) => readonly number[];
}

export type Uploadable = { ok: true; upload: ShipmentUpload } | { ok: false; reason: string };

const refuse = (reason: string) => ({ ok: false, reason }) as const;

export async function readShipmentFile(file: Blob): Promise<ShipmentFile> {
  const read = await readTableFile(file);
  if (!read.ok) return read;
  if (read.sheets.every((table) => table.every((row) => row.every((cell) => cell === '')))) return refuse(EMPTY);
  if (read.kind === 'csv') {
    const head = read.sheets[0]?.[0]?.join(',');
    if (head === ITEM_FILE_HEAD || head === ITEM_TEMPLATE_HEAD) return readItemFile(read.text, head === ITEM_TEMPLATE_HEAD);
  }
  const sheet = readCourierSheet(read.sheets);
  return sheet === null ? refuse(NO_ORDER_NUMBER) : { ok: true, kind: 'courier', sheet };
}

function readItemFile(text: string, isTemplate: boolean): ShipmentFile {
  const written = text.split('\n').slice(1).filter((line) => line.trim() !== '');
  if (written.length === 0) return refuse(EMPTY);
  const blankCount = isTemplate ? written.filter(isNotShippedYet).length : 0;
  const checked = checkCount({ text, count: written.length - blankCount, problems: [], blankCount, sharedTrackingNos: [], linesOf: (row) => [row] });
  if (!checked.ok) return checked;
  // 한글은 CP949에서 두 바이트, UTF-8에서 세 바이트라 바꾸면서 커진다
  return new Blob([text]).size > 5 * 1024 * 1024 ? refuse(TOO_LARGE) : { ok: true, kind: 'items', upload: checked.upload };
}

/** 양식에서 택배사와 송장 번호가 모두 빈 줄. 아직 보내지 않은 주문이라 서버도 건너뛴다 */
function isNotShippedYet(line: string): boolean {
  const cells = line.split(',').map((cell) => cell.trim());
  return cells.length === 4 && cells[1] === '' && cells[2] === '';
}

function checkCount(upload: ShipmentUpload): Uploadable {
  if (upload.count > SHIPMENT_ROWS_MAX) return refuse(TOO_MANY_ROWS);
  return upload.count === 0 && upload.problems.length === 0 ? refuse(NOTHING_WRITTEN) : { ok: true, upload };
}

/** 택배사 파일에서 고른 열로 보낼 것을 만든다. 운송장 번호 열이나 택배사를 아직 모르면 무엇을 고를지 알린다 */
export function courierUpload(sheet: CourierSheet, columns: ShipmentColumns, fileCarrier: string): Uploadable {
  const { tracking, carrier } = columns;
  if (tracking === null) return refuse('운송장 번호가 어느 열인지 알 수 없습니다. 아래에서 골라 주세요.');
  if (carrier === null && fileCarrier === '') return refuse('파일에 택배사 열이 없습니다. 아래에서 택배사를 골라 주세요.');
  const { shipments, problems, blankCount, sharedTrackingNos } = planCourierSheet(sheet, { ...columns, tracking }, fileCarrier);
  // 서버는 머리 줄을 1번으로 센다
  return checkCount({ text: courierCsv(shipments), count: shipments.length, problems, blankCount, sharedTrackingNos, linesOf: (row) => shipments[row - 2]?.lines ?? [row] });
}

/** 양식에 채울 주문: 아직 보내지 않은 택배 */
export const awaitingShipment = (items: readonly MerchOrderItem[]) => items.filter((item) => item.fulfillment === 'DELIVERY' && item.status === 'READY');

/** 주문 번호와 상품을 채운 양식. 받는 분의 정보는 넣지 않는다. BOM은 엑셀이 한글을 바로 읽게 한다 */
export function shipmentTemplate(items: readonly MerchOrderItem[]): string {
  const products = new Map<string, string[]>();
  for (const item of items) products.set(item.orderNumber, [...(products.get(item.orderNumber) ?? []), itemText(item)]);
  const rows = [...products].map(([orderNumber, texts]) => `${quoted(orderNumber)},${quoted(texts.join(' / '))},,`);
  return `\uFEFF${['주문번호,상품,택배사,운송장번호', ...rows, ''].join('\r\n')}`;
}

/** 표 계산 프로그램이 수식으로 읽을 첫 글자를 막는다 */
const quoted = (value: string) => `"${(/^[=+\-@\t]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;

/** 보낼 파일. 서버는 내용만 보므로 사람이 지은 파일 이름은 싣지 않는다 */
export const shipmentUploadFile = (text: string) => new File([text], 'shipments.csv', { type: 'text/csv' });

const ROW_FAILURES: Record<string, string> = {
  INVALID_FORMAT: '꼴이 맞지 않습니다. 번호와 택배사를 확인해 주세요',
  NOT_FOUND: '없는 주문입니다. 우리 상품의 주문인지, 번호가 맞는지 확인해 주세요',
  STATE_CONFLICT: '송장을 넣을 수 없는 상태입니다. 택배이면서 배송이 끝나지 않은 주문만 됩니다',
  DUPLICATE_IN_FILE: '파일 안에 같은 번호가 겹칩니다. 앞의 줄만 처리하고 이 줄은 건너뜁니다',
  ALREADY_SHIPPED: '이미 다른 송장으로 보낸 주문입니다. 바꾸려면 [ 바코드로 등록 ]이나 아래 한 건 등록에서 고쳐 주세요',
};

/** 파일만 보고 안 문제와 서버가 안 된다고 한 줄을 파일의 줄 차례로 모은다 */
export function problemsOf(upload: ShipmentUpload, { failedRows }: ShipmentImportResult): RowProblem[] {
  const refused = failedRows.map(({ row, orderNumber, itemId, reason }) => ({ lines: upload.linesOf(row), name: orderNumber ?? itemId ?? null, text: ROW_FAILURES[reason] ?? '등록할 수 없는 줄입니다' }));
  return [...upload.problems, ...refused].sort((a, b) => a.lines[0]! - b.lines[0]!);
}

/** 서버가 파일을 물리친 까닭(확장 필드 reason)마다의 우리 글 */
const FILE_REFUSALS: Record<string, string> = {
  HEADER: '파일의 머리 줄(첫 줄)이 맞지 않습니다. 양식을 내려받아 다시 적어 주세요.',
  TOO_MANY_ROWS: '송장이 5,000행을 넘습니다. 여러 파일로 나눠 올려 주세요.',
  TOO_LARGE,
  ENCODING: UNREADABLE,
};
const refusedFileText = (reason: unknown): string =>
  (typeof reason === 'string' ? FILE_REFUSALS[reason] : undefined) ?? '파일의 꼴이 맞지 않습니다. 양식을 내려받아 다시 적어 주세요.';

export function previewFailureText(e: unknown): string {
  return isAnswerLost(e) ? '파일을 확인하지 못했습니다. 아직 아무것도 등록하지 않았습니다. 다시 확인해 주세요.' : importFailureText(e);
}

export function importFailureText(e: unknown): string {
  if (isStillProcessing(e)) return '앞서 보낸 같은 파일을 아직 처리하고 있습니다. 잠시 뒤 다시 눌러 주세요.';
  if (isAnswerLost(e)) return '결과를 받지 못했습니다. 이미 등록됐을 수 있습니다. 같은 파일을 그대로 다시 보내면 두 번 등록되지 않고 결과를 받습니다.';
  if (isForbidden(e)) return '송장을 등록할 권한이 없습니다. 파트너 관리자에게 물어봐 주세요.';
  if (isProblem(e) && e.status === 413) return TOO_LARGE;
  return refusedFileText(isProblem(e) ? e.extensions?.reason : undefined);
}
