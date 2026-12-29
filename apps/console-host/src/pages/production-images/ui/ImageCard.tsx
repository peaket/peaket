// 공연 그림 한 장: 그림, 조치 기록, 내리기·되돌리기. 비공개 자리의 그림은 눌러야 보인다(유해할 수 있고, 열람을 기록한다).
import { useId, useState } from 'react';
import { ImageViewer } from '@/features/image-viewer';
import { StaffName } from '@/features/staff-name';
import { kstDateTime } from '@/shared/lib/kst';
import { openHiddenImage, type ImageAction, type OpsImage } from '../model/image-queries';
import { BASIS_LABEL, imageName, imageProblemText } from '../model/labels';
import { ActionForm } from './ActionForm';

type Opened = { state: 'closed' | 'loading' } | { state: 'open'; src: string } | { state: 'failed'; text: string };

function HiddenImage({ image }: { image: OpsImage }) {
  const [opened, setOpened] = useState<Opened>({ state: 'closed' });
  const open = async () => {
    setOpened({ state: 'loading' });
    try {
      const src = await openHiddenImage(image.imageId);
      setOpened(src ? { state: 'open', src } : { state: 'failed', text: '그림 파일을 찾지 못했습니다.' });
    } catch (e) {
      setOpened({ state: 'failed', text: imageProblemText(e) });
    }
  };
  if (opened.state === 'open') {
    return (
      <div className="col" style={{ gap: 6 }}>
        <Picture image={image} src={opened.src} />
        <button className="btn btn-outline btn-sm" type="button" onClick={() => setOpened({ state: 'closed' })}>
          다시 가리기
        </button>
      </div>
    );
  }
  return (
    <div className="card-flat pad col" style={{ gap: 6 }}>
      <p className="t-sm">공개하지 않는 그림이라 가려 두었습니다. 보기 불편한 내용일 수 있습니다.</p>
      <button className="btn btn-outline btn-sm" type="button" disabled={opened.state === 'loading'} onClick={() => void open()}>
        그림 보기(열람 기록이 남습니다)
      </button>
      {opened.state === 'failed' ? (
        <p className="t-sm" role="alert">
          {opened.text}
        </p>
      ) : null}
    </div>
  );
}

/** 누르면 크게 본다. enlarged가 없으면(비공개 자리의 그림) 지금 그림을 그대로 키운다 */
function Picture({ image, src, enlarged = src }: { image: OpsImage; src: string; enlarged?: string }) {
  const [isLarge, setLarge] = useState(false);
  const alt = `${imageName(image)}: ${image.alt}`;
  return (
    <>
      <button className="image-open" type="button" aria-label={`${imageName(image)} 크게 보기`} onClick={() => setLarge(true)}>
        <img src={src} alt={alt} loading="lazy" style={{ display: 'block', width: '100%', maxHeight: 420, objectFit: 'contain', borderRadius: 8, background: 'var(--muted)' }} />
      </button>
      {isLarge ? <ImageViewer src={enlarged} alt={alt} title={imageName(image)} onClose={() => setLarge(false)} /> : null}
    </>
  );
}

export function ImageCard({ image, writable, busy, onAct }: { image: OpsImage; writable: boolean; busy: boolean; onAct: (action: ImageAction) => void }) {
  const headingId = useId();
  const [asking, setAsking] = useState(false);
  const isDown = image.takenDownAt !== null;
  return (
    <li className="card-flat pad col" style={{ gap: 10 }} aria-labelledby={headingId}>
      <div className="row between wrap" style={{ gap: 6 }}>
        <h3 className="t-sm fw-b" id={headingId}>
          {imageName(image)}
        </h3>
        {isDown ? <span className="badge badge-danger">내려감</span> : image.hidden ? <span className="badge badge-warning">비공개</span> : <span className="badge badge-success">공개</span>}
      </div>
      {image.hidden ? <HiddenImage image={image} /> : image.preview ? <Picture image={image} src={image.preview} enlarged={image.enlarged ?? undefined} /> : null}
      <p className="t-xs muted">대체 글: {image.alt}</p>
      {image.hidden && !isDown ? <p className="t-sm">법적 요청으로 판매를 중지한 공연이라 그림도 공개하지 않습니다. 다시 팔면 공개됩니다.</p> : null}
      {!image.hidden && isDown ? <p className="t-sm">화면에서는 빠졌지만 그림 파일을 아직 비공개 자리로 옮기지 못했습니다. 날마다 도는 정비가 다시 옮깁니다.</p> : null}
      {image.takedowns.length > 0 ? (
        <ul className="col t-sm" style={{ gap: 6, paddingLeft: 16 }} aria-label={`${imageName(image)} 조치 기록`}>
          {image.takedowns.map((t) => (
            <li key={t.takedownId}>
              {kstDateTime(t.takenDownAt)} 내림 · {BASIS_LABEL[t.basis]} · {t.reason} · <StaffName accountId={t.takenDownBy} />
              {t.restoredAt ? (
                <>
                  <br />
                  {kstDateTime(t.restoredAt)} 되돌림 · {t.restoreReason} · <StaffName accountId={t.restoredBy} />
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {writable && !asking ? (
        <button className={isDown ? 'btn btn-outline' : 'btn btn-danger-outline'} type="button" disabled={busy} onClick={() => setAsking(true)}>
          {isDown ? '되돌리기' : '내리기'}
        </button>
      ) : null}
      {writable && asking ? <ActionForm image={image} busy={busy} onSubmit={onAct} onCancel={() => setAsking(false)} /> : null}
    </li>
  );
}
