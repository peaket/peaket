// 공연 이미지 입력(SCR-021 1단계 CMP-069, d5 §6.4, ADR-0257 결정 4). React·브라우저를 모르는 순수 함수만 둔다.
// - 줄마다 종류(포스터·상세)가 있고 상세끼리의 차례가 곧 순서다(ADR-0507). 임시저장에는 줄 키·종류·대체 텍스트·순서만 넣고 파일은 탭 메모리에만 둔다.
// - 화면 검사(형식은 파일 앞부분, 10MB, 해상도, 장수, 대체 텍스트)는 안내용이고 서버가 다시 본다. 문구는 d5 §6.4의 것이다.

import { hasTooManyPixels, IMAGE_FILE_TEXT } from '../../../shared/lib/image-file.ts';

export { fileIssue, headerSize, IMAGE_MAX_BYTES } from '../../../shared/lib/image-file.ts';

const POSTER_MAX = 1;
export const DETAIL_MAX = 10;
const IMAGE_MAX = POSTER_MAX + DETAIL_MAX;
export const IMAGE_ALT_MAX = 300;

export type ImageKind = 'POSTER' | 'DETAIL';

/** 임시저장하는 이미지 줄(파일은 넣지 않는다) */
export interface ImageDraft {
  key: string;
  kind: ImageKind;
  alt: string;
}

export const IMAGE_TEXT = {
  ...IMAGE_FILE_TEXT,
  poster: '포스터는 가로 800px, 세로 1,000px 이상인 세로형 이미지여야 합니다',
  detail: '상세 이미지는 가로 800px 이상이어야 합니다',
  count: '포스터 1장과 상세 이미지 10장까지 올릴 수 있습니다',
  repick: '이미지는 다시 골라 주세요',
  altMissing: '대체 텍스트를 적어 주세요',
  altLong: '대체 텍스트는 300자까지 적을 수 있습니다',
  unavailable: '이미지를 잠시 확인할 수 없습니다. 잠시 뒤 다시 올려 주세요',
  lost: '답을 받지 못했습니다. 이미 올라갔을 수 있습니다. 그대로 다시 올려도 두 장이 되지 않습니다',
  changed: '바꾸기 전 이미지가 이미 올라가 있습니다. 올라간 이미지를 확인하고, 바꾸려면 새로 골라 올려 주세요',
  removed: '앞서 올라간 뒤 지워진 이미지입니다. 다시 올리려면 새로 골라 주세요',
  failed: '이미지를 올리지 못했습니다. 다시 올려 주세요',
  off: '이미지 올리기는 아직 열지 않은 기능입니다',
} as const;

export const imagesOfKind = <T extends { kind: ImageKind }>(list: readonly T[], kind: ImageKind): T[] => list.filter((x) => x.kind === kind);

/** 브라우저가 디코딩한 크기로 본 문제 */
export function sizeIssue(kind: ImageKind, width: number, height: number): string | null {
  if (width < 1 || height < 1) return IMAGE_TEXT.unreadable;
  if (hasTooManyPixels(width, height)) return IMAGE_TEXT.pixels;
  if (kind === 'POSTER') return width >= 800 && height >= 1_000 && height > width ? null : IMAGE_TEXT.poster;
  return width >= 800 ? null : IMAGE_TEXT.detail;
}

export function altIssue(alt: string): string | null {
  const n = [...alt.trim()].length;
  if (n === 0) return IMAGE_TEXT.altMissing;
  return n > IMAGE_ALT_MAX ? IMAGE_TEXT.altLong : null;
}

/** 상세 이미지 한 줄을 이웃한 상세 줄과 바꾼다(위로·아래로). 끝이거나 포스터면 그대로다 */
export function moveImage(list: readonly ImageDraft[], key: string, dir: 'up' | 'down'): ImageDraft[] {
  const next = [...list];
  const details = list.flatMap((x, i) => (x.kind === 'DETAIL' ? [i] : []));
  const at = details.findIndex((i) => list[i]!.key === key);
  const from = details[at];
  const to = details[dir === 'up' ? at - 1 : at + 1];
  if (from === undefined || to === undefined) return next;
  next[from] = list[to]!;
  next[to] = list[from]!;
  return next;
}

/**
 * 고른 파일을 그 칸의 새 줄로 끝에 붙인다(포스터 1장, 상세 detailMax장까지). 복원한 빈 줄은 채우지 않는다: 어느 대체 텍스트가 어느 그림인지는
 * 그 줄의 [파일 고르기]로 사람이 정한다(BAT-145 리뷰). 돌려준 assigned는 고른 파일 차례마다 놓인 줄 키이고, 자리가 없어 놓지 못한 파일 수가 overflow다
 */
export function placePicked(
  list: readonly ImageDraft[],
  kind: ImageKind,
  picked: number,
  makeKey: () => string,
  detailMax = DETAIL_MAX,
): { list: ImageDraft[]; assigned: string[]; overflow: number } {
  const max = kind === 'POSTER' ? POSTER_MAX : detailMax;
  const room = Math.max(0, max - imagesOfKind(list, kind).length);
  const added = Array.from({ length: Math.min(picked, room) }, (): ImageDraft => ({ key: makeKey(), kind, alt: '' }));
  return { list: [...list, ...added], assigned: added.map((x) => x.key), overflow: picked - added.length };
}

/** 줄마다의 파일 상태 */
export interface ImageFileState {
  /** 파일이 없으면(복원한 줄) false */
  hasFile: boolean;
  /** 화면 검사 결과. 아직 보는 중이면 undefined */
  issue?: string | null;
}

/** 다음 단계·등록 전에 막을 이미지 오류(줄 키 → 문구). 파일 없는 줄·검사에 걸린 줄·대체 텍스트·장수 */
export function imageErrors(list: readonly ImageDraft[], files: (key: string) => ImageFileState): { key: string | null; message: string }[] {
  const out: { key: string | null; message: string }[] = [];
  if (imagesOfKind(list, 'POSTER').length > POSTER_MAX || imagesOfKind(list, 'DETAIL').length > DETAIL_MAX) out.push({ key: null, message: IMAGE_TEXT.count });
  for (const x of list) {
    const f = files(x.key);
    const issue = !f.hasFile ? IMAGE_TEXT.repick : (f.issue ?? altIssue(x.alt));
    if (issue) out.push({ key: x.key, message: issue });
  }
  return out;
}

/** 올리는 차례: 포스터 먼저, 그다음 상세를 목록 차례로 */
export function posterFirst<T extends { kind: ImageKind }>(list: readonly T[]): T[] {
  return [...imagesOfKind(list, 'POSTER'), ...imagesOfKind(list, 'DETAIL')];
}

/** 등록 뒤 한 장씩 올릴 목록. 상세 이미지의 order는 올릴 때 이미 올린 장수로 정한다(image-upload.ts) */
export function uploadPlan(list: readonly ImageDraft[]): { key: string; kind: ImageKind; alt: string }[] {
  return posterFirst(list).map((x) => ({ key: x.key, kind: x.kind, alt: x.alt.trim() }));
}

/** [다시 올리기]를 지금 누를 수 있는가(오류 줄이고, 서버가 준 하한이 지났다) */
export function canRetry(r: { status: string; retryAt?: number }, now: number): boolean {
  return r.status === 'error' && (r.retryAt === undefined || now >= r.retryAt);
}

/** 올리기 실패 응답 → 그 줄의 문구(서버의 title·detail 원문은 보이지 않는다) */
export function uploadProblemText(p: { status: number; type: string; extensions: Record<string, unknown> }): string {
  switch (p.type) {
    case 'image-type-unsupported':
      return IMAGE_TEXT.type;
    case 'image-too-large':
      return IMAGE_TEXT.size;
    case 'image-limit-exceeded':
      return IMAGE_TEXT.count;
    case 'image-spec-invalid': {
      const reason = p.extensions.reason;
      if (reason === 'POSTER_SPEC') return IMAGE_TEXT.poster;
      if (reason === 'DETAIL_SPEC') return IMAGE_TEXT.detail;
      if (reason === 'PIXEL_LIMIT') return IMAGE_TEXT.pixels;
      if (reason === 'ALT_INVALID') return IMAGE_TEXT.altMissing;
      return IMAGE_TEXT.unreadable;
    }
    case 'idempotency-key-reused':
      return IMAGE_TEXT.changed;
    case 'idempotent-result-superseded':
      return IMAGE_TEXT.removed;
    case 'feature-off':
      return IMAGE_TEXT.off;
    case 'image-processing-unavailable':
      return IMAGE_TEXT.unavailable;
    default:
      // 연결 끊김·칸막이(429)·서버 오류·남은 시간 부족(504)은 잠시 뒤 다시 올릴 수 있는 실패다
      return p.status === 0 || p.status === 429 || p.status >= 500 ? IMAGE_TEXT.unavailable : IMAGE_TEXT.failed;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 종류가 생기기 전에 저장한 줄에는 kind가 없다 */
type StoredImage = Omit<ImageDraft, 'kind'> & { kind?: ImageKind };
const STORED_KEYS: readonly string[] = ['key', 'kind', 'alt'];

function isStoredImage(v: unknown): v is StoredImage {
  if (!isRecord(v) || typeof v.key !== 'string' || typeof v.alt !== 'string') return false;
  const kindOk = v.kind === undefined || v.kind === 'POSTER' || v.kind === 'DETAIL';
  return kindOk && Object.keys(v).every((k) => STORED_KEYS.includes(k));
}

/** 임시저장의 images 칸 모양(없으면 이미지 칸이 생기기 전의 임시저장이다) */
export function isImageList(v: unknown): v is StoredImage[] | undefined {
  return v === undefined || (Array.isArray(v) && v.length <= IMAGE_MAX && v.every(isStoredImage));
}

/** 종류가 없는 옛 줄은 첫 줄을 포스터로, 나머지를 상세로 읽는다(그때는 첫 줄이 포스터였다) */
export function normalizeImages(v: readonly StoredImage[] | undefined): ImageDraft[] {
  return (v ?? []).map((x, i) => ({ key: x.key, kind: x.kind ?? (i === 0 ? 'POSTER' : 'DETAIL'), alt: x.alt }));
}

/**
 * 올리기 코드 덩어리(image-upload.ts)를 늦게 싣고 올린다. 덩어리를 받지 못하면 올릴 줄을 모두 오류(다시 올리기 가능)로 알린다
 * ('올리는 중'에 멈추지 않게, BAT-145 리뷰)
 */
export async function runUploads<S>(o: {
  load: () => Promise<typeof import('./image-upload.ts')>;
  productionId: string;
  images: readonly ImageDraft[];
  fileOf: (key: string) => S | undefined;
  send: import('./image-upload.ts').SendImage<S>;
  only?: readonly string[];
  done?: readonly string[];
  lost?: readonly string[];
  detailBase?: number;
  onEach?: (r: import('./image-upload.ts').UploadOutcome) => void;
}): Promise<import('./image-upload.ts').UploadOutcome[]> {
  const { load, ...rest } = o;
  let mod: typeof import('./image-upload.ts');
  try {
    mod = await load();
  } catch {
    const failed = uploadPlan(o.images)
      .filter((x) => !o.only || o.only.includes(x.key))
      .map((x) => ({ key: x.key, kind: x.kind, status: 'error' as const, message: IMAGE_TEXT.unavailable }));
    for (const r of failed) o.onEach?.(r);
    return failed;
  }
  return mod.uploadImages(rest);
}
