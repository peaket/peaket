'use client';
// 상품 사진 바꾸기·지우기(openapi putPartnerProductImage·deletePartnerProductImage). 상품의 판(If-Match)을 함께 쓰므로 폼 저장과 같은 잠금(send)으로 보낸다.
import { useState } from 'react';
import { deleteProductImage, getProduct, putProductImage, type PartnerProductDetail } from '@/shared/api/partner-live';
import { isAnswerLost } from '@/shared/api/problem';
import { PICTURE_HEAD_BYTES, pictureAltIssue, pictureIssue, pictureProblemText } from './product-picture';

export interface ProductPictureOptions {
  saved: PartnerProductDetail;
  send: (job: () => Promise<void>) => Promise<void>;
  onChanged: (now: PartnerProductDetail) => void;
}

export interface PictureNotice {
  kind: 'ok' | 'error';
  text: string;
}

const altOf = (p: PartnerProductDetail): string => (typeof p.attributes?.imageAlt === 'string' ? p.attributes.imageAlt : '');

export function useProductPicture({ saved, send, onChanged }: ProductPictureOptions) {
  const [file, setFile] = useState<File | null>(null);
  const [alt, setAlt] = useState(() => altOf(saved));
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [altProblem, setAltProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<PictureNotice | null>(null);

  async function pick(chosen: File) {
    setNotice(null);
    const head = new Uint8Array(await chosen.slice(0, PICTURE_HEAD_BYTES).arrayBuffer());
    const issue = pictureIssue({ head, type: chosen.type, name: chosen.name, size: chosen.size });
    setFileProblem(issue);
    setFile(issue === null ? chosen : null);
  }

  /** 답을 잃었으면 서버의 지금 상품을 읽어 바뀌었는지 가른다 */
  async function change(request: () => Promise<PartnerProductDetail>, doneText: string) {
    setNotice(null);
    try {
      accept(await request(), doneText);
    } catch (e) {
      const now = isAnswerLost(e) ? await getProduct(saved.productId).catch(() => null) : null;
      if (now !== null && now.imageUrl !== saved.imageUrl) accept(now, doneText);
      else setNotice({ kind: 'error', text: pictureProblemText(e) });
    }
  }

  function accept(now: PartnerProductDetail, text: string) {
    onChanged(now);
    setFile(null);
    setAlt(altOf(now));
    setNotice({ kind: 'ok', text });
  }

  return {
    file,
    alt,
    fileProblem,
    altProblem,
    notice,
    pick: (chosen: File) => void pick(chosen),
    changeAlt: (next: string) => {
      setAlt(next);
      setAltProblem(null);
    },
    upload: () => {
      if (file === null) return;
      const issue = pictureAltIssue(alt);
      setAltProblem(issue);
      if (issue !== null) return;
      void send(() => change(() => putProductImage(saved.productId, { file, alt: alt.trim() }, saved.version), '사진을 올렸습니다.'));
    },
    remove: () => void send(() => change(() => deleteProductImage(saved.productId, saved.version), '사진을 지웠습니다.')),
  };
}
