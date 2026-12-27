'use client';
// 등록 정보 고치기의 이미지(ADR-0507 결정 4). 올라간 이미지를 보이고 포스터 바꾸기와 상세 이미지 더하기를 한다.
// 올리는 함수·규칙·실패 문구는 등록 화면과 같다. 한 번에 고른 줄들을 '묶음'으로 들고 있다가, 다 올라가고 새 목록을 받으면 비운다.
import { useEffect, useRef, useState } from 'react';
import type { PartnerHomeImage } from '@/shared/api/partner-live';
import { routes } from '@/shared/config/routes';
import { detailSlotsLeft } from '../../model/edit-images';
import type { UploadOutcome } from '../../model/image-upload';
import { canRetry, DETAIL_MAX, imageErrors, imagesOfKind, moveImage, placePicked, runUploads, type ImageDraft, type ImageKind } from '../../model/images';
import { uploadProductionImage } from '../../model/wizard-api';
import { fileState, useImageFiles } from './image-files';
import { ImageSlot } from './ImageSlot';
import { useRetryClock } from './use-retry-clock';

export interface EditImagesProps {
  productionId: string;
  /** 서버에 올라간 이미지 */
  images: readonly PartnerHomeImage[];
  /** 한 장이라도 올렸거나 올라갔을 수 있다. 공연 상세를 새로 읽는다 */
  onUploaded: () => void;
}

/** 고른 줄들. 올린 줄도 묶음이 끝날 때까지 남겨, 다시 올리는 줄이 고른 차례의 제자리에 들어가게 한다 */
interface Batch {
  rows: ImageDraft[];
  uploaded: ReadonlySet<string>;
  /** 이 묶음을 올리기 전부터 서버에 있던 상세 장수. 처음 올릴 때 정하고 묶음이 끝날 때까지 바꾸지 않는다 */
  detailBase: number | null;
}

/** 목록에 보일 가장 작은 파생본(openapi derivatives). url은 파생본 주소의 앞부분이라 그대로는 그림이 아니다 */
const THUMBNAIL = '320.webp';

const EMPTY: Batch = { rows: [], uploaded: new Set(), detailBase: null };

export function EditImages({ productionId, images, onUploaded }: EditImagesProps) {
  const media = useImageFiles();
  const [batch, setBatch] = useState<Batch>(EMPTY);
  const [failures, setFailures] = useState<ReadonlyMap<string, UploadOutcome>>(() => new Map());
  const [sending, setSending] = useState(false);
  /** 같은 틱에 두 번 눌러도 한 번만 보낸다 */
  const inFlight = useRef(false);
  const [showErrors, setShowErrors] = useState(false);
  const [overflow, setOverflow] = useState<ImageKind | null>(null);
  const [message, setMessage] = useState('');
  const now = useRetryClock(failures.values());

  /** 아직 올리지 못한 줄. 고르기 목록에는 이것만 보인다 */
  const waiting = batch.rows.filter((x) => !batch.uploaded.has(x.key));
  const poster = imagesOfKind(images, 'POSTER')[0];
  const details = imagesOfKind(images, 'DETAIL').sort((a, b) => a.order - b.order);
  // 올린 뒤 새 목록을 받기 전에는 images가 옛 장수라, 이 묶음에서 올린 장수로도 센다
  const uploadedDetails = imagesOfKind(batch.rows, 'DETAIL').filter((x) => batch.uploaded.has(x.key)).length;
  const slotsLeft = Math.max(0, Math.min(detailSlotsLeft(images), DETAIL_MAX - (batch.detailBase ?? 0) - uploadedDetails));
  const signedOut = [...failures.values()].some((x) => x.unauthorized);

  const isFinished = batch.uploaded.size > 0 && waiting.length === 0;
  useEffect(() => {
    // 묶음이 끝난 뒤 받은 새 목록에는 올린 장이 모두 들어 있다. 다음 묶음은 그 장수에서 시작한다
    if (isFinished) setBatch(EMPTY);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 새 목록을 받은 때에만 비운다. 끝난 순간에 비우면 옛 장수로 다음 순서를 정한다
  }, [images]);

  const setRows = (change: (rows: ImageDraft[]) => ImageDraft[]) => setBatch((b) => ({ ...b, rows: change(b.rows) }));
  function forget(key: string) {
    setFailures((m) => new Map([...m].filter(([k]) => k !== key)));
  }

  function pick(kind: ImageKind, picked: File[]) {
    const placed = placePicked(waiting, kind, picked.length, () => crypto.randomUUID(), slotsLeft);
    const added = placed.list.slice(waiting.length);
    setRows((rows) => [...rows, ...added]);
    media.attach(placed.assigned.map((key, i) => [key, picked[i]!]));
    setOverflow(placed.overflow > 0 ? kind : null);
    setMessage('');
  }

  /** 보이는 줄끼리 옮긴다. 사이에 있는 올린 줄은 제자리에 둔다(다시 올리는 장의 순서를 그 줄로 센다) */
  function move(key: string, dir: 'up' | 'down') {
    const moved = moveImage(waiting, key, dir)[Symbol.iterator]();
    setRows((rows) => rows.map((x) => (batch.uploaded.has(x.key) ? x : moved.next().value!)));
  }

  /** 이 줄들만 올린다. 규칙에 걸린 줄이 있으면 보내지 않고 까닭을 보인다 */
  async function upload(keys: readonly string[]) {
    if (inFlight.current || keys.length === 0) return;
    const targets = waiting.filter((x) => keys.includes(x.key));
    setMessage('');
    if (imageErrors(targets, fileState(media.files, targets)).length > 0) {
      setShowErrors(true);
      return;
    }
    const detailBase = batch.detailBase ?? details.length;
    const only = targets.map((x) => x.key);
    inFlight.current = true;
    setSending(true);
    setShowErrors(false);
    setOverflow(null);
    setBatch((b) => ({ ...b, detailBase }));
    setFailures((m) => new Map([...m].filter(([k]) => !only.includes(k))));
    const outcomes = await runUploads({
      load: () => import('../../model/image-upload'),
      productionId,
      images: batch.rows,
      fileOf: (key) => media.files.get(key)?.file,
      send: uploadProductionImage,
      only,
      done: [...batch.uploaded],
      lost: [...failures.values()].flatMap((x) => (x.mayBeUploaded ? [x.key] : [])),
      detailBase,
      onEach: (r) => {
        if (r.status === 'done') {
          setBatch((b) => ({ ...b, uploaded: new Set(b.uploaded).add(r.key) }));
          media.drop(r.key);
        } else setFailures((m) => new Map(m).set(r.key, r));
      },
    });
    inFlight.current = false;
    setSending(false);
    const count = outcomes.filter((r) => r.status === 'done').length;
    if (count > 0) setMessage(`이미지 ${count}장을 올렸습니다`);
    // 답을 잃은 장이 올라갔는지 사람이 보고 정하게, 올라간 이미지를 새로 받는다
    if (count > 0 || outcomes.some((r) => r.mayBeUploaded)) onUploaded();
  }

  /** 다시 올리기 하한을 기다리는 줄과, 올라갔을 수 있는 줄은 빼고 보낸다. 뒤엣것은 두 장이 될 수 있어 그 줄의 [다시 올리기]로만 보낸다 */
  const sendable = waiting.filter((x) => {
    const failure = failures.get(x.key);
    return !failure || (canRetry(failure, now) && !failure.mayBeUploaded);
  });

  function remove(key: string) {
    const isLastWaiting = waiting.length === 1;
    // 올라간 것을 보고 뺐을 수 있으므로 자리는 남긴다. 기다리는 줄이 없으면 묶음이 끝난 것이다
    if (failures.get(key)?.mayBeUploaded) setBatch((b) => (isLastWaiting ? EMPTY : { ...b, uploaded: new Set(b.uploaded).add(key) }));
    else setRows((rows) => rows.filter((x) => x.key !== key));
    media.drop(key);
    forget(key);
    setOverflow(null);
  }

  const slot = (kind: ImageKind, current: PartnerHomeImage[], note: string) => (
    <ImageSlot
      id={`e-images-${kind}`}
      kind={kind}
      rows={imagesOfKind(waiting, kind)}
      files={media.files}
      detailMax={slotsLeft}
      disabled={sending}
      showAltErrors={showErrors}
      overflow={overflow === kind}
      failureOf={(key) => {
        const failure = failures.get(key);
        return failure?.message ? { message: failure.message, canRetry: canRetry(failure, now) } : undefined;
      }}
      onPick={(picked) => pick(kind, picked)}
      onAltChange={(key, alt) => setRows((rows) => rows.map((x) => (x.key === key ? { ...x, alt } : x)))}
      onMove={move}
      onRemove={remove}
      onRefill={(key, file) => {
        media.attach([[key, file]]);
        forget(key);
      }}
      onRetry={(key) => void upload([key])}
    >
      {current.length > 0 ? (
        <ul className="col" style={{ gap: 6 }} aria-label={kind === 'POSTER' ? '올라간 포스터' : `올라간 상세 이미지 ${current.length}장`}>
          {current.map((img) => (
            <li key={img.imageId} className="row" style={{ gap: 8 }}>
              {img.derivatives[THUMBNAIL] ? (
                <img src={img.derivatives[THUMBNAIL]} alt="" width={39} height={52} loading="lazy" style={{ width: 39, height: 52, objectFit: 'cover', flex: 'none', borderRadius: 'var(--r-sm)' }} />
              ) : null}
              <span className={kind === 'POSTER' ? 'badge badge-primary' : 'badge'}>{kind === 'POSTER' ? '포스터' : `상세 ${img.order + 1}`}</span>
              <span className="t-sm grow">{img.alt}</span>
              {img.takenDownAt ? <span className="badge badge-danger">운영팀이 내림</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <span className="t-sm muted">{note}</span>
    </ImageSlot>
  );

  return (
    <section className="card pad-lg col" style={{ gap: 16 }} aria-labelledby="h-images">
      <div className="section-title">
        <h2 id="h-images">이미지</h2>
        <span className="t-xs muted">등록 정보와 따로 저장합니다</span>
      </div>
      {slot('POSTER', poster ? [poster] : [], poster ? '포스터 바꾸기: 새 이미지를 올리면 지금 포스터를 바꿉니다' : '올라간 포스터가 없습니다')}
      {slot('DETAIL', details, slotsLeft > 0 ? `${slotsLeft}장 더 올릴 수 있습니다. 새 이미지는 올라간 이미지 뒤에 붙습니다` : `상세 이미지 ${DETAIL_MAX}장이 모두 찼습니다`)}
      {signedOut ? (
        <div className="banner banner-danger" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">
            로그인이 끝나 이미지를 올리지 못했습니다. <a href={`/login?next=${encodeURIComponent(routes.eventTab(productionId, 'edit'))}`}>다시 로그인하기</a>
          </div>
        </div>
      ) : null}
      <div className="row between wrap" style={{ gap: 8 }}>
        <span className="t-sm" role="status">
          {message}
        </span>
        <button className="btn btn-primary" type="button" disabled={sending || sendable.length === 0} aria-busy={sending || undefined} onClick={() => void upload(sendable.map((x) => x.key))}>
          {sending ? '올리는 중…' : '이미지 올리기'}
        </button>
      </div>
    </section>
  );
}
