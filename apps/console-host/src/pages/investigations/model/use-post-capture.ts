// SCR-070 등록한 게시물의 보기용 사본(서버가 준 것)을 연다.
import { useState } from 'react';
import { investigationsProblem } from './investigations';
import { investigations } from './use-investigation-desk';

export function usePostCapture(setMessage: (text: string) => void) {
  const [capture, setCapture] = useState<ImageBitmap | null>(null);

  const open = async (postId: string) => {
    try {
      const { getOpsExternalPostCapture } = await investigations();
      const r = await getOpsExternalPostCapture(postId);
      const bitmap = await createImageBitmap(r.data as Blob);
      capture?.close();
      setCapture(bitmap);
    } catch (e) {
      setMessage(investigationsProblem(e).message);
    }
  };

  return { capture, open };
}
