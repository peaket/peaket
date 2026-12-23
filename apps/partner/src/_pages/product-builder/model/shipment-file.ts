// 송장 파일을 보내기 전에 읽는다(SCR-023, openapi createPartnerMerchShipmentImport). 서버가 같은 규칙으로 다시 본다.
// 엑셀이 한글 윈도우에서 저장한 파일(CP949)은 서버가 받지 않으므로 여기서 UTF-8로 바꾼다.
import type { MerchOrderItem, ShipmentImportResult } from '@/shared/api/partner-live';
import { isAnswerLost, isForbidden, isProblem, isStillProcessing } from '../../../shared/api/problem.ts';

export const SHIPMENT_FILE_HEAD = 'itemId,carrier,trackingNo';
/** 화면이 주는 양식의 머리 줄. 끝의 주문 번호는 사람이 알아보는 칸이고 서버는 읽지 않는다(ADR-0531) */
const TEMPLATE_HEAD = `${SHIPMENT_FILE_HEAD},orderNumber`;
export const SHIPMENT_ROWS_MAX = 5000;
const SHIPMENT_FILE_MAX_BYTES = 5 * 1024 * 1024;

const TOO_LARGE = '파일이 5MB를 넘습니다. 여러 파일로 나눠 올려 주세요.';
const TOO_MANY_ROWS = '송장이 5,000행을 넘습니다. 여러 파일로 나눠 올려 주세요.';
const WRONG_HEAD = `파일의 머리 줄(첫 줄)이 ${SHIPMENT_FILE_HEAD}가 아닙니다. 양식을 내려받아 그 머리 줄을 그대로 써 주세요.`;
const EMPTY = '파일이 비어 있습니다. 머리 줄 아래에 송장을 한 줄에 하나씩 적어 주세요.';
const NOTHING_WRITTEN = '송장을 적은 줄이 없습니다. 보낸 주문의 줄에 택배사 코드와 송장 번호를 적어 주세요.';
const UNREADABLE = '파일의 글자를 읽을 수 없습니다. 엑셀에서 "CSV UTF-8(쉼표로 분리)"로 다시 저장해 주세요.';
const WORKBOOK = '엑셀 통합 문서(xlsx)는 읽을 수 없습니다. 엑셀에서 "CSV UTF-8(쉼표로 분리)"로 다시 저장해 주세요.';

export type ShipmentFile = { ok: true; text: string; rowCount: number } | { ok: false; reason: string };

const refuse = (reason: string): ShipmentFile => ({ ok: false, reason });

/** 압축 파일의 첫 네 바이트(xlsx는 압축 파일이다) */
const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;

/** UTF-8로 읽히지 않을 때만 CP949로 읽는다. 어느 쪽도 아니면 null */
function decode(bytes: Uint8Array): string | null {
  for (const encoding of ['utf-8', 'euc-kr']) {
    try {
      const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
      return text.includes('\0') ? null : text;
    } catch {
      // 다음 글자 표로 읽어 본다
    }
  }
  return null;
}

/** 양식에서 택배사와 송장 번호가 모두 빈 줄. 아직 보내지 않은 주문이라 서버도 건너뛴다 */
function isNotShippedYet(line: string): boolean {
  const cells = line.split(',').map((cell) => cell.trim());
  return cells.length === 4 && cells[1] === '' && cells[2] === '';
}

export async function readShipmentFile(file: Blob): Promise<ShipmentFile> {
  if (file.size > SHIPMENT_FILE_MAX_BYTES) return refuse(TOO_LARGE);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isZip(bytes)) return refuse(WORKBOOK);
  const text = decode(bytes);
  if (text === null) return refuse(UNREADABLE);
  if (text.trim() === '') return refuse(EMPTY);
  const [head = '', ...lines] = text.split('\n');
  const headCells = head.split(',').map((cell) => cell.trim()).join(',');
  const isTemplate = headCells === TEMPLATE_HEAD;
  if (!isTemplate && headCells !== SHIPMENT_FILE_HEAD) return refuse(WRONG_HEAD);
  const written = lines.filter((line) => line.trim() !== '');
  if (written.length === 0) return refuse(EMPTY);
  const rowCount = isTemplate ? written.filter((line) => !isNotShippedYet(line)).length : written.length;
  if (rowCount === 0) return refuse(NOTHING_WRITTEN);
  if (rowCount > SHIPMENT_ROWS_MAX) return refuse(TOO_MANY_ROWS);
  // 한글은 CP949에서 두 바이트, UTF-8에서 세 바이트라 바꾸면서 커진다
  if (new TextEncoder().encode(text).length > SHIPMENT_FILE_MAX_BYTES) return refuse(TOO_LARGE);
  return { ok: true, text, rowCount };
}

/** 양식에 채울 주문: 아직 보내지 않은 택배 */
export const awaitingShipment = (items: readonly MerchOrderItem[]) => items.filter((item) => item.fulfillment === 'DELIVERY' && item.status === 'READY');

/** 항목 번호와 주문 번호를 채운 양식. 받는 분의 정보는 넣지 않는다 */
export function shipmentTemplate(items: readonly MerchOrderItem[]): string {
  const rows = items.map((item) => `${plainCell(item.itemId)},,,${plainCell(item.orderNumber)}`);
  return [TEMPLATE_HEAD, ...rows, ''].join('\r\n');
}

/** 칸을 가르는 글자를 빼고, 표 계산 프로그램이 수식으로 읽을 첫 글자를 막는다 */
function plainCell(value: string): string {
  const text = value.replace(/[",\r\n]/g, ' ');
  return /^[=+\-@\t]/.test(text) ? `'${text}` : text;
}

/** 보낼 파일. 서버는 내용만 보므로 사람이 지은 파일 이름은 싣지 않는다 */
export const shipmentUpload = (text: string) => new File([text], 'shipments.csv', { type: 'text/csv' });

const ROW_FAILURES: Record<string, string> = {
  INVALID_FORMAT: '꼴이 맞지 않습니다. 항목 번호, 택배사 코드, 송장 번호를 확인해 주세요',
  NOT_FOUND: '없는 항목입니다. 양식을 새로 내려받아 항목 번호를 견줘 주세요',
  STATE_CONFLICT: '송장을 넣을 수 없는 상태입니다. 택배이면서 배송 준비나 배송 중일 때만 됩니다',
  DUPLICATE_IN_FILE: '파일 안에 같은 항목이 겹칩니다. 앞의 줄만 처리하고 이 줄은 건너뛰었습니다',
};

export function rowFailureText({ reason }: ShipmentImportResult['failedRows'][number]): string {
  return ROW_FAILURES[reason] ?? '등록할 수 없는 줄입니다';
}

/** 서버가 파일을 물리친 까닭. 서버의 글을 그대로 보이지 않고 우리 글로 고른다 */
function refusedFileText(detail = ''): string {
  if (detail.includes('머리 줄')) return WRONG_HEAD;
  if (detail.includes('5000')) return TOO_MANY_ROWS;
  if (detail.includes('UTF-8')) return UNREADABLE;
  return '파일의 꼴이 맞지 않습니다. 양식을 내려받아 다시 적어 주세요.';
}

export function importFailureText(e: unknown): string {
  if (isStillProcessing(e)) return '앞서 보낸 같은 파일을 아직 처리하고 있습니다. 잠시 뒤 다시 눌러 주세요.';
  if (isAnswerLost(e)) return '결과를 받지 못했습니다. 이미 등록됐을 수 있습니다. 같은 파일을 그대로 다시 보내면 두 번 등록되지 않고 결과를 받습니다.';
  if (isForbidden(e)) return '송장을 등록할 권한이 없습니다. 파트너 관리자에게 물어봐 주세요.';
  if (isProblem(e) && e.status === 413) return TOO_LARGE;
  return refusedFileText(isProblem(e) ? e.detail : undefined);
}
