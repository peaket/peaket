// 공연 이미지 규칙(ADR-0257). HTTP도 MSW도 모른다. 가짜 API가 결함을 숨기지 않게 실서버(core-svc production-images)의 차례와 답을 따른다
import { randomUUID } from 'node:crypto';
import { imageKindOf } from '../shared/image.ts';
import { reject } from '../shared/rejection.ts';

export type ImageKind = 'POSTER' | 'DETAIL';
export type ImageRow = { imageId: string; kind: ImageKind; alt: string; order: number; width: number; height: number; version: number };
export type Upload = { kind: ImageKind; alt: string; order: number | undefined; file: File };
export type ImageChange = { alt?: string; order?: number };

const MAX_DETAILS = 10;
const MAX_ALT_LENGTH = 300;
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const DERIVATIVE_NAMES = [320, 640, 960, 1280].flatMap((width) => [`${width}.avif`, `${width}.webp`]);
const KIND_BY_TYPE: Record<string, string> = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' };
const KIND_BY_EXTENSION: Record<string, string> = { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', webp: 'webp' };
/** 옵션 partnerImage가 다음 올리기에 내는 실패 */
const FORCED_FAILURES: Record<string, (kind: ImageKind) => never> = {
  type: () => reject('image-type-unsupported'),
  spec: (kind) => reject('image-spec-invalid', { reason: kind === 'POSTER' ? 'POSTER_SPEC' : 'DETAIL_SPEC' }),
  unavailable: () => reject('image-processing-unavailable'),
  limit: () => reject('image-limit-exceeded'),
};

/** 계약 ProductionImage. 기준 주소는 실서버처럼 경로 없는 출처 + /production/{imageId}다 */
export function productionImage(origin: string, row: ImageRow) {
  const url = `${new URL(origin).origin}/production/${row.imageId}`;
  const { imageId, kind, alt, order, width, height, version } = row;
  return { imageId, kind, alt, order, width, height, version, url, derivatives: Object.fromEntries(DERIVATIVE_NAMES.map((name) => [name, `${url}/${name}`])) };
}

/** 공연 하나의 이미지: 포스터 하나와 상세 열 장까지 */
export function createProductionImages() {
  let poster: ImageRow | undefined;
  let details: ImageRow[] = [];

  /** 상세 이미지를 새 차례로 둔다. 자리가 바뀐 다른 행은 판도 올린다 */
  function reorder(next: ImageRow[], moved?: ImageRow) {
    details = next;
    details.forEach((row, order) => {
      if (row.order !== order && row !== moved) row.version += 1;
      row.order = order;
    });
  }
  const insertAt = (rows: ImageRow[], row: ImageRow, order: number) => rows.toSpliced(Math.min(order, rows.length), 0, row);

  return {
    find: (imageId: string) => [poster, ...details].find((row) => row?.imageId === imageId) ?? reject('not-found'),

    async add({ kind, alt, order, file }: Upload, mode: string): Promise<ImageRow> {
      if (file.size > IMAGE_MAX_BYTES) reject('image-too-large');
      if (!isAltText(alt)) reject('image-spec-invalid', { reason: 'ALT_INVALID' });
      const bytes = Buffer.from(await file.arrayBuffer());
      assertFileType(file, bytes);
      if (kind === 'DETAIL' && details.length >= MAX_DETAILS) reject('image-limit-exceeded');
      FORCED_FAILURES[mode]?.(kind);

      const row: ImageRow = { imageId: randomUUID(), kind, alt, order: 0, version: 1, ...pixelSize(bytes) };
      if (kind === 'POSTER') poster = row;
      else {
        details = insertAt(details, row, order ?? details.length);
        // 새로 끼우며 밀린 행은 판을 올리지 않는다(실서버와 같다)
        details.forEach((detail, i) => (detail.order = i));
      }
      return row;
    },

    /** 바뀐 것이 없으면 판을 올리지 않는다 */
    change(row: ImageRow, { alt, order }: ImageChange): ImageRow {
      const altChanged = alt !== undefined && alt !== row.alt;
      const orderBefore = row.order;
      if (altChanged) row.alt = alt;
      if (row.kind === 'DETAIL' && order !== undefined && order !== row.order) reorder(insertAt(details.filter((detail) => detail !== row), row, order), row);
      if (altChanged || row.order !== orderBefore) row.version += 1;
      return row;
    },

    remove(row: ImageRow) {
      if (row.kind === 'POSTER') reject('poster-not-deletable');
      reorder(details.filter((detail) => detail !== row));
    },
  };
}

/** 1~300자, NUL과 짝 없는 대리 문자 없음 */
function isAltText(alt: string) {
  const length = [...alt].length;
  return length >= 1 && length <= MAX_ALT_LENGTH && !alt.includes('\u0000') && !/\p{Cs}/u.test(alt);
}

/** 파일 앞부분·Content-Type·확장자가 모두 같은 종류여야 한다 */
function assertFileType(file: File, bytes: Buffer) {
  const kind = imageKindOf(bytes);
  const declared = KIND_BY_TYPE[file.type.split(';')[0]!.trim().toLowerCase()];
  const extension = KIND_BY_EXTENSION[/\.([^.]*)$/.exec(file.name)?.[1]?.toLowerCase() ?? ''];
  if (kind === undefined || kind !== declared || kind !== extension) reject('image-type-unsupported');
}

/** 폭·높이는 PNG 머리(IHDR)에서 읽고, 없으면 1200×1600으로 본다 */
function pixelSize(bytes: Buffer) {
  const isPng = bytes.length >= 24 && bytes[0] === 0x89 && bytes.toString('latin1', 12, 16) === 'IHDR';
  return isPng ? { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) } : { width: 1200, height: 1600 };
}
