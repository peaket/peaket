'use client';
// 등록 정보 고치기에서 서버에 올라간 이미지 목록. 작은 그림을 누르면 가장 큰 파생본을 크게 본다.
// 대체 텍스트·순서·지우기는 누르는 대로 저장하고 바로 공개된다(재승인 대상이 아니다, docs/planning/03 §2.14).
// 순서를 바꾸면 다른 장의 판도 오르므로, 저장할 때마다 목록을 새로 읽는다.
import { useState } from 'react';
import { deletePartnerProductionImage, updatePartnerProductionImage, type PartnerHomeImage } from '@/shared/api/partner-live';
import { useSending } from '@/shared/lib/use-sending';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { ImageViewer } from '@/shared/ui/ImageViewer';
import { imageEditProblemOf, largestDerivative, THUMBNAIL } from '../../model/edit-images';
import { altIssue, IMAGE_ALT_MAX, type ImageKind } from '../../model/images';
import { errorAttrs, FieldMessage } from './fields';
import { ImageThumb } from './ImageThumb';

export interface UploadedImagesProps {
  productionId: string;
  kind: ImageKind;
  images: readonly PartnerHomeImage[];
  /** 이미지를 올리는 중이라 순서를 바꿀 수 없다 */
  disabled: boolean;
  /** 고쳤거나 목록이 달라진 것을 알았다. 공연 상세를 새로 읽는다 */
  onChanged: () => void;
}

export function UploadedImages({ productionId, kind, images, disabled, onChanged }: UploadedImagesProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ imageId: string; alt: string; tried: boolean } | null>(null);
  const [deleting, setDeleting] = useState<PartnerHomeImage | null>(null);
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const { isSending, send } = useSending();
  if (images.length === 0) return null;

  const isLocked = disabled || isSending;
  const labelOf = (img: PartnerHomeImage) => (kind === 'POSTER' ? '포스터' : `상세 ${img.order + 1}`);
  const viewable = images.flatMap((img) => {
    const src = largestDerivative(img.derivatives);
    return src ? [{ id: img.imageId, src, name: labelOf(img), alt: img.alt }] : [];
  });
  const openIndex = viewable.findIndex((x) => x.id === openId);

  /** 한 가지를 저장하고 새 목록을 부른다 */
  const run = (job: () => Promise<void>, done: string) =>
    send(async () => {
      setProblem(null);
      setMessage('');
      try {
        await job();
        setMessage(done);
        onChanged();
      } catch (e: unknown) {
        const failure = imageEditProblemOf(e);
        setProblem(failure.text);
        if (failure.reload) onChanged();
      }
    });

  function saveAlt(img: PartnerHomeImage) {
    if (!editing) return;
    const alt = editing.alt.trim();
    if (altIssue(alt)) {
      setEditing({ ...editing, tried: true });
      document.getElementById(`e-alt-${img.imageId}`)?.focus();
      return;
    }
    void run(async () => {
      if (alt !== img.alt) await updatePartnerProductionImage(productionId, img, { alt });
      setEditing(null);
    }, `${labelOf(img)}의 대체 텍스트를 저장했습니다`);
  }

  async function remove(img: PartnerHomeImage) {
    await run(() => deletePartnerProductionImage(productionId, img.imageId), `${labelOf(img)} 이미지를 지웠습니다`);
    setDeleting(null);
  }

  return (
    <>
      <ul className="col" style={{ gap: 6 }} aria-label={kind === 'POSTER' ? '올라간 포스터' : `올라간 상세 이미지 ${images.length}장`}>
        {images.map((img, i) => {
          const label = labelOf(img);
          const altId = `e-alt-${img.imageId}`;
          const isEditing = editing?.imageId === img.imageId;
          const error = isEditing && editing.tried ? (altIssue(editing.alt) ?? undefined) : undefined;
          return (
            <li key={img.imageId} className="row wrap" style={{ gap: 8 }}>
              {img.derivatives[THUMBNAIL] ? <ImageThumb src={img.derivatives[THUMBNAIL]} name={label} width={39} height={52} onOpen={() => setOpenId(img.imageId)} /> : null}
              <span className={kind === 'POSTER' ? 'badge badge-primary' : 'badge'}>{label}</span>
              {isEditing ? (
                <span className="field grow" style={{ minWidth: 200 }}>
                  <input
                    id={altId}
                    className={error ? 'input is-error' : 'input'}
                    type="text"
                    aria-label={`${label} 대체 텍스트`}
                    maxLength={IMAGE_ALT_MAX}
                    value={editing.alt}
                    disabled={isLocked}
                    onChange={(e) => setEditing({ ...editing, alt: e.target.value })}
                    {...errorAttrs(altId, error)}
                  />
                  <FieldMessage id={altId} error={error} />
                </span>
              ) : (
                <span className="t-sm grow">{img.alt}</span>
              )}
              {img.takenDownAt ? <span className="badge badge-danger">운영팀이 내림</span> : null}
              {isEditing ? (
                <span className="row" style={{ gap: 4 }}>
                  <button className="btn btn-ghost btn-sm" type="button" disabled={isLocked} onClick={() => setEditing(null)}>
                    고치지 않기
                  </button>
                  <button className="btn btn-secondary btn-sm" type="button" disabled={isLocked} aria-label={`${label} 대체 텍스트 저장`} onClick={() => saveAlt(img)}>
                    저장
                  </button>
                </span>
              ) : (
                <span className="row" style={{ gap: 4 }}>
                  <button className="btn btn-ghost btn-sm" type="button" disabled={isLocked} aria-label={`${label} 대체 텍스트 고치기`} onClick={() => setEditing({ imageId: img.imageId, alt: img.alt, tried: false })}>
                    대체 텍스트
                  </button>
                  {kind === 'DETAIL' ? (
                    <>
                      <button className="btn btn-ghost btn-sm" type="button" disabled={isLocked || i === 0} aria-label={`${label} 위로`} onClick={() => void run(() => updatePartnerProductionImage(productionId, img, { order: img.order - 1 }), `${label} 이미지를 위로 옮겼습니다`)}>
                        위로
                      </button>
                      <button className="btn btn-ghost btn-sm" type="button" disabled={isLocked || i === images.length - 1} aria-label={`${label} 아래로`} onClick={() => void run(() => updatePartnerProductionImage(productionId, img, { order: img.order + 1 }), `${label} 이미지를 아래로 옮겼습니다`)}>
                        아래로
                      </button>
                      <button className="btn btn-ghost btn-sm" type="button" disabled={isLocked} aria-label={`${label} 지우기`} onClick={() => setDeleting(img)}>
                        지우기
                      </button>
                    </>
                  ) : null}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <span className="t-sm" role="status">
        {message}
      </span>
      {problem ? (
        <span className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {problem}
        </span>
      ) : null}
      {deleting ? (
        <ConfirmDialog title={`${labelOf(deleting)} 이미지를 지웁니다`} confirmLabel="이미지 지우기" isBusy={isSending} onConfirm={() => void remove(deleting)} onCancel={() => setDeleting(null)}>
          <p>공연 상세에서 바로 사라집니다. 다시 쓰려면 이미지를 새로 올려야 합니다.</p>
          <p>판매 승인을 요청하려면 상세 이미지가 한 장은 있어야 합니다.</p>
        </ConfirmDialog>
      ) : null}
      {openIndex >= 0 ? <ImageViewer images={viewable} startIndex={openIndex} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}
