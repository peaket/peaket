'use client';
// 공연을 등록한 뒤: 좌석맵과 이미지를 저장한 결과와 남은 일(ADR-0257 결정 4, ADR-0607 결정 8). 실패한 일만 다시 할 수 있다.
import Link from 'next/link';
import { routes } from '@/shared/config/routes';
import { warningText } from '../../model/form';
import { canRetry, posterFirst, type ImageKind } from '../../model/images';
import { imageName, type PickedImage } from './image-files';
import type { Registration, SeatmapStep } from './use-registration';
import { useRetryClock } from './use-retry-clock';

function SeatmapResult({ seatmap, href, onSave }: { seatmap: SeatmapStep; href: string; onSave: () => void }) {
  if (seatmap.status === 'saving') {
    return (
      <p className="t-sm" role="status">
        좌석맵을 저장하는 중입니다
      </p>
    );
  }
  if (seatmap.status === 'failed') {
    return (
      <div className="banner banner-danger" role="alert">
        <div className="banner-body">{`공연은 등록했지만 좌석맵을 저장하지 못했습니다. ${seatmap.message}`}</div>
        <button className="btn btn-outline btn-sm" type="button" onClick={onSave}>
          좌석맵 다시 저장
        </button>
      </div>
    );
  }
  if (seatmap.status === 'saved') {
    return (
      <p className="t-sm" role="status">
        좌석맵과 가격 등급을 저장했습니다. <Link href={href}>좌석맵 보기</Link>
      </p>
    );
  }
  return (
    <p className="t-sm">
      판매 승인을 요청하려면 좌석맵이 있어야 합니다. <Link href={href}>좌석맵 만들기</Link>
    </p>
  );
}

interface ImageResultsProps {
  registration: Registration;
  files: ReadonlyMap<string, PickedImage>;
  onRetry: (key: string) => void;
}

function ImageResults({ registration, files, onRetry }: ImageResultsProps) {
  const { images, rows, registered } = registration;
  const now = useRetryClock(rows.values());
  /** 올렸거나 올리는 중인 장이 없는 종류. 판매 승인 요청에는 둘 다 필요하다(ADR-0507 결정 4) */
  const isMissing = (kind: ImageKind) => !images.some((img) => img.kind === kind && rows.get(img.key)?.status !== 'error');
  const hasLost = [...rows.values()].some((row) => row.status === 'error' && row.mayBeUploaded);
  const missing = [...(isMissing('POSTER') ? ['포스터'] : []), ...(isMissing('DETAIL') ? ['상세 이미지'] : [])];
  return (
    <div className="col" style={{ gap: 8 }}>
      <h3 className="t-md fw-b" id="h-images-done">
        포스터·상세 이미지
      </h3>
      {images.length > 0 ? (
        <ul className="col" style={{ gap: 6 }} aria-labelledby="h-images-done">
          {posterFirst(images).map((img) => {
            const row = rows.get(img.key);
            const name = imageName(files.get(img.key));
            return (
              <li key={img.key} className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <span className={img.kind === 'POSTER' ? 'badge badge-primary' : 'badge'}>{img.kind === 'POSTER' ? '포스터' : '상세'}</span>
                <span className="t-sm ellipsis grow">{name}</span>
                {row?.status === 'done' ? (
                  <span className="badge badge-success">
                    <i className="ic ic-check" aria-hidden="true" />
                    올림 완료
                  </span>
                ) : row?.status === 'error' ? (
                  <>
                    <span className="error-msg" role="alert">
                      <i className="ic ic-alert-circle" aria-hidden="true" />
                      {row.message}
                    </span>
                    {files.has(img.key) ? (
                      <button className="btn btn-outline btn-sm" type="button" disabled={!canRetry(row, now)} onClick={() => onRetry(img.key)}>
                        다시 올리기
                      </button>
                    ) : null}
                    {!canRetry(row, now) && row.retryAt !== Number.POSITIVE_INFINITY ? (
                      <span className="t-xs muted" role="status">
                        잠시 뒤 다시 올릴 수 있습니다
                      </span>
                    ) : null}
                  </>
                ) : (
                  <span className="t-xs muted" role="status">
                    올리는 중
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {hasLost ? (
        // 이 화면의 [다시 올리기]를 잃지 않게 새 탭으로 연다
        <a className="link-more" href={routes.eventTab(registered.productionId, 'edit')} target="_blank" rel="noopener">
          올라간 이미지 확인하기(새 탭)
        </a>
      ) : null}
      {missing.length > 0 ? (
        <div className="banner banner-warning" role="status">
          <i className="ic ic-alert" aria-hidden="true" />
          <div className="banner-body">
            판매 승인을 요청하려면 {missing.join('와 ')}가 있어야 합니다. <a href={routes.eventTab(registered.productionId, 'edit')}>등록 정보에서 넣기</a>
          </div>
        </div>
      ) : null}
    </div>
  );
}

interface DonePanelProps {
  registration: Registration;
  files: ReadonlyMap<string, PickedImage>;
  onAgain: () => void;
  onSaveSeatmap: () => void;
  onRetryImage: (key: string) => void;
}

export function DonePanel({ registration, files, onAgain, onSaveSeatmap, onRetryImage }: DonePanelProps) {
  const { registered, warnings, seatmap } = registration;
  const seatmapHref = routes.eventTab(registered.productionId, 'seatmap');
  return (
    <section className="card pad-lg col" style={{ gap: 16 }} aria-labelledby="h-done">
      <div className="section-title">
        <h2 id="h-done">공연을 초안으로 등록했습니다</h2>
        <span className="badge">초안</span>
      </div>
      <dl className="kv">
        <dt>공연 ID</dt>
        <dd className="num">{registered.productionId}</dd>
        <dt>회차</dt>
        <dd className="num">{registered.eventIds.length}개</dd>
      </dl>
      {warnings.map((w) => (
        <div key={`${w.eventIndex}-${w.code}`} className="banner banner-warning" role="status">
          <i className="ic ic-alert" aria-hidden="true" />
          <div className="banner-body">
            {w.eventIndex + 1}회차: {warningText(w)}
          </div>
        </div>
      ))}
      <SeatmapResult seatmap={seatmap} href={seatmapHref} onSave={onSaveSeatmap} />
      <ImageResults registration={registration} files={files} onRetry={onRetryImage} />
      <div className="row" style={{ gap: 8 }}>
        <Link className="btn btn-primary" href={routes.events()}>
          공연 관리로 가기
        </Link>
        <button className="btn btn-outline" type="button" onClick={onAgain}>
          새 공연 등록
        </button>
      </div>
    </section>
  );
}
