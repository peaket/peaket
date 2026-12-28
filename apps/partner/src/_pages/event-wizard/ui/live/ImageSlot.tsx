'use client';
// 이미지 한 종류(포스터나 상세 이미지)를 고르는 칸(CMP-069 제어형, ADR-0507). 등록과 등록 정보 고치기가 함께 쓴다.
// 고른 파일은 탭 메모리에만 있다. 임시저장에서 되돌렸는데 파일이 없는 줄은 그 줄의 [파일 고르기]로 채운다
// (어느 대체 텍스트가 어느 그림인지 사람이 정한다. 여러 장을 한꺼번에 고르면 새 줄로 붙는다, BAT-145 리뷰).
import { useState, type ReactNode } from 'react';
import { MediaUploader, type MediaItem } from '@peaket/ds/MediaUploader';
import { ImageViewer } from '@/shared/ui/ImageViewer';
import { altIssue, DETAIL_MAX, IMAGE_TEXT, type ImageDraft, type ImageKind } from '../../model/images';
import { imageName, pickedIssue, type PickedImage } from './image-files';
import { ImageThumb } from './ImageThumb';

const LABEL: Record<ImageKind, string> = { POSTER: '포스터', DETAIL: '상세 이미지' };
const HINT: Record<ImageKind, string> = {
  POSTER: 'JPEG·PNG·WebP, 10MB까지입니다. 가로 800px·세로 1,000px 이상의 세로형 한 장을 고릅니다.',
  DETAIL: `JPEG·PNG·WebP, 한 장 10MB까지입니다. 가로 800px 이상이고 ${DETAIL_MAX}장까지입니다. 여러 장을 한 번에 고를 수 있고, 보이는 차례대로 올라갑니다.`,
};

/** 올리지 못한 까닭과, 지금 다시 올릴 수 있는지 */
export interface UploadFailure {
  message: string;
  canRetry: boolean;
}

export interface ImageSlotProps {
  id: string;
  kind: ImageKind;
  /** 이 칸의 줄만 */
  rows: readonly ImageDraft[];
  files: ReadonlyMap<string, PickedImage>;
  /** 고를 수 있는 상세 장수 */
  detailMax?: number;
  disabled?: boolean;
  /** 빠졌거나 긴 대체 텍스트를 줄마다 알린다 */
  showAltErrors: boolean;
  /** 자리가 없어 놓지 못한 파일이 있다 */
  overflow: boolean;
  failureOf?: (key: string) => UploadFailure | undefined;
  /** 이름 아래, 고르는 자리 위에 보일 것(이미 올라간 이미지) */
  children?: ReactNode;
  onPick: (files: File[]) => void;
  onAltChange: (key: string, alt: string) => void;
  onMove?: (key: string, dir: 'up' | 'down') => void;
  onRemove: (key: string) => void;
  onRefill: (key: string, file: File) => void;
  onRetry?: (key: string) => void;
}

export function ImageSlot({ id, kind, rows, files, detailMax = DETAIL_MAX, disabled, showAltErrors, overflow, failureOf, children, onPick, onAltChange, onMove, onRemove, onRefill, onRetry }: ImageSlotProps) {
  const labelId = `${id}-l`;
  const [openKey, setOpenKey] = useState<string | null>(null);
  const viewable = rows.flatMap((row) => {
    const picked = files.get(row.key);
    return picked?.preview ? [{ key: row.key, src: picked.preview, name: imageName(picked), alt: row.alt }] : [];
  });
  const openIndex = viewable.findIndex((x) => x.key === openKey);

  function itemOf(row: ImageDraft): MediaItem {
    const picked = files.get(row.key);
    const failure = failureOf?.(row.key);
    const issue = picked ? (pickedIssue(picked, row.kind) ?? failure?.message) : IMAGE_TEXT.repick;
    const altError = showAltErrors ? altIssue(row.alt) : null;
    return {
      id: row.key,
      fileName: imageName(picked),
      status: issue ? 'error' : 'ready',
      alt: row.alt,
      ...(issue ? { error: issue } : {}),
      ...(altError ? { altError } : {}),
      ...(failure ? { retry: failure.canRetry ? 'ready' : 'wait' } : {}),
      ...(picked
        ? picked.preview === null ? {} : { preview: <ImageThumb src={picked.preview} name={imageName(picked)} width={52} height={69} onOpen={() => setOpenKey(row.key)} /> }
        : { refill: true }),
    };
  }

  return (
    <div className="field" role="group" aria-labelledby={labelId}>
      <span className="label" id={labelId}>
        {LABEL[kind]} <span className="opt">(판매 승인 요청에 필요)</span>
      </span>
      {children}
      <MediaUploader
        items={rows.map(itemOf)}
        hint={HINT[kind]}
        variant={kind === 'POSTER' ? 'single' : 'multiple'}
        posterFirst={kind === 'POSTER'}
        maxDetail={detailMax}
        disabled={disabled}
        onPick={onPick}
        onAltChange={onAltChange}
        onMove={onMove}
        onRemove={onRemove}
        onRefill={onRefill}
        onRetry={onRetry}
      />
      {overflow ? (
        <span className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {IMAGE_TEXT.count}
        </span>
      ) : null}
      {openIndex >= 0 ? <ImageViewer images={viewable} startIndex={openIndex} onClose={() => setOpenKey(null)} /> : null}
    </div>
  );
}
