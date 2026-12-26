'use client';
// 위저드와 등록 정보 고치기가 고른 이미지 파일을 탭 메모리에만 들고 있는 상태(ADR-0257 결정 4). 위저드는 고른 파일을 자동 저장에도 넣는다(ADR-0607).
// 고르면 파일 앞부분으로 형식·10MB·움직이는 이미지를 보고, 앞부분의 크기로 화소 상한을 본 뒤 브라우저가 디코딩해 해상도를 읽는다.
// 미리보기는 blob: 주소(묶음 B CSP img-src가 받는다)이고 줄을 빼거나 화면을 떠나면 돌려준다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { fileIssue, headerSize, IMAGE_TEXT, sizeIssue, type ImageDraft, type ImageFileState, type ImageKind } from '../../model/images';

/** 앞부분으로 읽는 크기(JPEG의 큰 EXIF 뒤 SOF까지 닿게) */
const HEAD_BYTES = 256 * 1024;

export interface PickedImage {
  /** 계정 초안에 담겨 있어 이 브라우저에는 파일이 없으면 undefined */
  file: File | undefined;
  /** 아직 받지 못했으면 null */
  preview: string | null;
  /** 형식·크기 검사(아직 보는 중이면 undefined) */
  fileIssue?: string | null;
  /** 디코딩한 크기. 읽지 못했으면 'unreadable', 화소 상한을 넘어 디코딩하지 않았으면 'too-many' */
  size?: { width: number; height: number } | 'unreadable' | 'too-many';
}

async function inspect(file: File): Promise<Pick<PickedImage, 'fileIssue' | 'size'>> {
  const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
  const issue = fileIssue({ head, type: file.type, name: file.name, size: file.size });
  if (issue) return { fileIssue: issue };
  const declared = headerSize(head);
  if (declared && sizeIssue('DETAIL', declared.width, declared.height) === IMAGE_TEXT.pixels) return { fileIssue: null, size: 'too-many' };
  try {
    const bmp = await createImageBitmap(file);
    const size = { width: bmp.width, height: bmp.height };
    bmp.close();
    return { fileIssue: null, size };
  } catch {
    return { fileIssue: null, size: 'unreadable' };
  }
}

export const imageName = (p: PickedImage | undefined): string => (p ? (p.file?.name ?? '계정에 저장한 이미지') : '고른 파일 없음');

/** 그 종류의 기준으로 본 화면 검사 결과. 아직 보는 중이면 undefined */
export function pickedIssue(p: PickedImage, kind: ImageKind): string | null | undefined {
  // 계정에 담긴 것은 담을 때 서버가 같은 기준으로 봤다
  if (!p.file) return null;
  if (p.fileIssue) return p.fileIssue;
  if (p.fileIssue === undefined || p.size === undefined) return undefined;
  if (p.size === 'unreadable') return IMAGE_TEXT.unreadable;
  if (p.size === 'too-many') return IMAGE_TEXT.pixels;
  return sizeIssue(kind, p.size.width, p.size.height);
}

export function fileState(files: ReadonlyMap<string, PickedImage>, images: readonly ImageDraft[]): (key: string) => ImageFileState {
  return (key) => {
    const p = files.get(key);
    const row = images.find((x) => x.key === key);
    return p && row ? { hasFile: true, issue: pickedIssue(p, row.kind) } : { hasFile: false };
  };
}

function revokeAll(files: ReadonlyMap<string, PickedImage>): void {
  for (const { preview } of files.values()) if (preview) URL.revokeObjectURL(preview);
}

/** kept는 자동 저장해 둔 파일(줄 키 → 파일)이다. 고른 것과 같은 검사를 다시 한다 */
export function useImageFiles(kept?: ReadonlyMap<string, File>) {
  const [files, setFiles] = useState<ReadonlyMap<string, PickedImage>>(() => new Map());
  const live = useRef(files);
  live.current = files;

  /** 검사 결과를 단다. 그사이 그 줄의 파일이 바뀌었으면 버린다 */
  const patch = useCallback((key: string, file: File, p: Partial<PickedImage>) => {
    setFiles((m) => {
      const cur = m.get(key);
      if (!cur || cur.file !== file) return m;
      const next = new Map(m);
      next.set(key, { ...cur, ...p });
      return next;
    });
  }, []);

  /** 줄 키마다 파일을 단다(그 줄의 옛 파일은 놓는다) */
  const attach = useCallback(
    (pairs: readonly [string, File][]) => {
      for (const [key] of pairs) {
        const old = live.current.get(key);
        if (old?.preview) URL.revokeObjectURL(old.preview);
      }
      const made = pairs.map(([key, file]) => [key, { file, preview: URL.createObjectURL(file) }] as const);
      setFiles((m) => {
        const next = new Map(m);
        for (const [key, p] of made) next.set(key, p);
        return next;
      });
      for (const [key, file] of pairs) void inspect(file).then((r) => patch(key, file, r));
    },
    [patch],
  );

  useEffect(() => {
    if (kept && kept.size > 0) attach([...kept]);
  }, [kept, attach]);

  /** 계정 초안에 담긴 줄을 맞춘다. 이 브라우저에 파일이 있는 줄은 그대로 둔다 */
  const syncStored = useCallback((keys: readonly string[]) => {
    setFiles((m) => {
      const next = new Map(m);
      for (const [key, p] of m) if (!p.file && !keys.includes(key)) next.delete(key);
      for (const key of keys) if (!next.has(key)) next.set(key, { file: undefined, preview: null });
      return next;
    });
  }, []);

  const showStored = useCallback((key: string, image: Blob) => {
    setFiles((m) => {
      const cur = m.get(key);
      if (!cur || cur.file || cur.preview) return m;
      return new Map(m).set(key, { ...cur, preview: URL.createObjectURL(image) });
    });
  }, []);

  const drop = useCallback((key: string) => {
    const old = live.current.get(key);
    if (!old) return;
    if (old.preview) URL.revokeObjectURL(old.preview);
    setFiles((m) => {
      const next = new Map(m);
      next.delete(key);
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    revokeAll(live.current);
    setFiles(new Map());
  }, []);

  useEffect(() => () => revokeAll(live.current), []);

  return { files, attach, drop, clear, syncStored, showStored };
}
