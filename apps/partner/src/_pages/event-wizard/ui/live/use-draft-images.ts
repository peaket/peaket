'use client';
// 등록 화면의 이미지: 고르거나 뺀 파일을 이 브라우저의 초안에도 넣고, 계정 초안에 담긴 이미지는 보기를 받아 보인다(ADR-0607 결정 2·6).
import { useCallback, useEffect } from 'react';
import { useQueries } from '@tanstack/react-query';
import { accountDraftImageQuery, type DraftSession } from '@/features/partner-draft';
import type { ImageSource } from '../../model/image-upload';
import { useImageFiles } from './image-files';

const NONE: readonly string[] = [];

export function useDraftImages({ autosave, draftId, files: kept }: DraftSession) {
  const { files, attach, drop, syncStored, showStored } = useImageFiles(kept);
  const storedKeys = autosave.value().account?.imageKeys ?? NONE;

  useEffect(() => {
    syncStored(storedKeys);
  }, [syncStored, storedKeys]);

  // 보기를 받지 못해도 이미지는 계정에 있다. 등록할 때 그대로 쓴다
  const unseen = [...files].flatMap(([key, p]) => (!p.file && p.preview === null ? [key] : []));
  const previews = useQueries({ queries: unseen.map((key) => accountDraftImageQuery(draftId, key)), combine: (all) => all.map((q) => q.data) });
  useEffect(() => {
    unseen.forEach((key, i) => {
      const image = previews[i];
      if (image) showStored(key, image);
    });
  });

  const attachFiles = useCallback(
    (pairs: readonly [string, File][]) => {
      attach(pairs);
      for (const [key, file] of pairs) void autosave.putFile(key, file);
    },
    [attach, autosave],
  );
  const dropFile = useCallback(
    (key: string) => {
      drop(key);
      void autosave.removeFile(key);
    },
    [drop, autosave],
  );

  const fileOf = useCallback((key: string): File | undefined => files.get(key)?.file, [files]);
  /** 등록할 때 쓸 이미지. 계정 초안에 담겨 있으면 다시 올리지 않고 서버에서 옮긴다 */
  const sourceOf = useCallback((key: string): ImageSource | undefined => (autosave.value().account?.imageKeys.includes(key) ? 'account' : fileOf(key)), [autosave, fileOf]);

  return { files, attachFiles, dropFile, fileOf, sourceOf };
}
