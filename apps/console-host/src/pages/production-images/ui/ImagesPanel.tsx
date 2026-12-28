// 고른 공연의 그림 목록과 조치. 답이 오기 전에 바뀐 것처럼 그리지 않고, 끝나면 늘 다시 읽는다.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { withObjectParticle } from '@/shared/lib/josa';
import { isOutcomeUnknown, OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';
import { moderateImage, productionImagesChanged, productionImagesQuery, type ImageAction, type OpsImage } from '../model/image-queries';
import { imageName, imageProblemText } from '../model/labels';
import { ImageCard } from './ImageCard';

/** 다른 공연을 보일 때는 key를 바꿔 새로 연다 */
export function ImagesPanel({ productionId, writable }: { productionId: string; writable: boolean }) {
  const client = useQueryClient();
  const read = useQuery(productionImagesQuery(productionId));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ bad: boolean; text: string } | null>(null);

  const act = async (image: OpsImage, action: ImageAction) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await moderateImage(image.imageId, action);
      setMessage({ bad: false, text: `${withObjectParticle(imageName(image))} ${action.kind === 'TAKE_DOWN' ? '내렸습니다' : '되돌렸습니다'}. 파트너에게 알렸습니다.` });
    } catch (e) {
      setMessage({ bad: true, text: isOutcomeUnknown(e) ? OUTCOME_UNKNOWN_TEXT : imageProblemText(e) });
    }
    await productionImagesChanged(client, productionId);
    setBusy(false);
  };

  // 조치한 뒤 다시 읽지 못했으면 앞 목록을 지금 것처럼 보이지 않는다
  const data = read.error ? undefined : read.data;
  return (
    <div className="col" style={{ gap: 12 }} aria-busy={busy || read.isFetching}>
      {message ? (
        <p className="t-sm" role={message.bad ? 'alert' : 'status'}>
          {message.text}
        </p>
      ) : null}
      {read.isPending ? (
        <p className="t-sm muted" role="status">
          불러오는 중…
        </p>
      ) : null}
      {read.error ? (
        <div className="row wrap" style={{ gap: 8 }}>
          <p className="t-sm" role="alert">
            그림의 지금 상태를 읽지 못했습니다. {imageProblemText(read.error)}
          </p>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>
            다시 불러오기
          </button>
        </div>
      ) : null}
      {data ? <p className="t-md fw-b">{data.title}</p> : null}
      {data?.images.length === 0 ? <p className="t-sm">올라간 그림이 없습니다.</p> : null}
      {data && data.images.length > 0 ? (
        <ul className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 280px), 1fr))', listStyle: 'none', padding: 0, margin: 0 }} aria-label="공연 그림">
          {data.images.map((image) => (
            // 내려가거나 되돌아오면 열어 둔 그림과 쓰던 글을 버리고 새로 그린다
            <ImageCard key={`${image.imageId}|${image.takenDownAt ?? ''}|${image.hidden}`} image={image} writable={writable} busy={busy} onAct={(action) => void act(image, action)} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}
