// SCR-070 등록한 게시물의 보기용 사본(서버가 준 것)을 연다.
import { useState } from 'react';
import { investigationsProblem } from './investigations';
import { investigations } from './use-investigation-desk';

export function usePostCapture(setMessage: (text: string) => void) {
  const [captureUrl, setCaptureUrl] = useState<string | null>(null);

  const open = async (postId: string) => {
    try {
      const { getOpsExternalPostCapture } = await investigations();
      const r = await getOpsExternalPostCapture(postId);
      if (captureUrl) URL.revokeObjectURL(captureUrl);
      setCaptureUrl(URL.createObjectURL(r.data as Blob));
    } catch (e) {
      setMessage(investigationsProblem(e).message);
    }
  };

  return { captureUrl, open };
}
