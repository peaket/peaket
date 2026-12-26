// SCR-070 외부 게시물: 등록 양식, 등록한 게시물 목록, 연 보기용 사본.
import { externalPostSummary, POST_CHECK_LABELS, postUrlDisplay } from '../model/investigations';
import type { CapturePick } from '../model/use-capture-pick';
import type { ExternalPostFormState, PostSource } from '../model/use-external-post-form';
import type { LoadMore } from '../model/use-load-more';
import { CapturePreview } from './CapturePreview';
import { CaptureView } from './CaptureView';
import { MoreButton } from './MoreButton';

type Post = Record<string, unknown>;

export interface ExternalPostSectionProps {
  /** null이면 이 환경에 게시물 저장소가 없어 등록할 수 없다 */
  posts: readonly Post[] | null;
  canRegister: boolean;
  form: ExternalPostFormState;
  more: LoadMore;
  capture: ImageBitmap | null;
  onOpenCapture: (postId: string) => void;
}

function CaptureFields({ picked }: { picked: CapturePick }) {
  return (
    <>
      <input className="input" type="file" accept="image/png,image/jpeg,application/pdf" onChange={(e) => void picked.pick(e.target.files?.[0])} aria-label="캡처 파일" />
      {picked.preview ? <CapturePreview bitmap={picked.preview} onRegion={picked.addRegion} /> : null}
      <div className="row wrap" style={{ gap: 6 }}>
        {(['x', 'y', 'w', 'h'] as const).map((k) => (
          <input key={k} className="input input-sm" value={picked.maskInput[k]} onChange={(e) => picked.setMaskField(k, e.target.value)} placeholder={k} aria-label={`가림 ${k}`} />
        ))}
        <button className="btn btn-outline btn-sm" type="button" onClick={picked.addTypedRegion}>좌표로 가리기</button>
      </div>
      <span className="t-xs muted">가린 자리 {picked.regions.length}개 · 캡처 위를 끌어 상자를 그리거나 0~1 좌표를 넣습니다.</span>
    </>
  );
}

function PostRow({ post, onOpenCapture }: { post: Post; onOpenCapture: (postId: string) => void }) {
  const s = externalPostSummary(post);
  return (
    <li className="card-flat pad col" style={{ gap: 4 }}>
      <span>{postUrlDisplay(String(post.url))} · {s.scanLabel} · 맞은 티켓 {s.matchedTicketCount}</span>
      {s.viewAvailable ? <button className="btn btn-ghost btn-sm" type="button" onClick={() => onOpenCapture(String(post.postId))}>보기</button> : null}
    </li>
  );
}

export function ExternalPostSection({ posts, canRegister, form, more, capture, onOpenCapture }: ExternalPostSectionProps) {
  return (
    <section className="widget">
      <h2 className="t-sm fw-b">외부 게시물</h2>
      <div className="col" style={{ gap: 8 }}>
        <input className="input" value={form.url} onChange={(e) => form.setUrl(e.target.value)} placeholder="https://" aria-label="게시물 주소" />
        <span className="hint">http·https 주소만 받습니다. 주소는 누르는 링크로 만들지 않습니다.</span>
        <input className="input" type="datetime-local" value={form.capturedAt} onChange={(e) => form.setCapturedAt(e.target.value)} aria-label="수집 시각" />
        <select className="input" value={form.source} onChange={(e) => form.setSource(e.target.value as PostSource)} aria-label="출처">
          <option value="MANUAL">직접 찾음</option>
          <option value="REPORT">신고(CS 처리함 건)</option>
        </select>
        {form.source === 'REPORT' ? <input className="input" value={form.reportCaseId} onChange={(e) => form.setReportCaseId(e.target.value)} aria-label="신고 CS 처리함 건" /> : null}
        <textarea className="textarea" value={form.claimedSeats} onChange={(e) => form.setClaimedSeats(e.target.value)} aria-label="게시물이 말하는 좌석" />
        <CaptureFields picked={form.picked} />
        {POST_CHECK_LABELS.map((t, i) => (
          <label key={t} className="check-row"><input className="cb" type="checkbox" checked={form.checks[i] ?? false} onChange={(e) => form.check(i, e.target.checked)} />{t}</label>
        ))}
        <button className="btn btn-primary" type="button" disabled={!canRegister || posts === null || !form.checks.every(Boolean)} onClick={() => void form.register()}>게시물 등록</button>
        {posts === null ? <p className="t-sm" role="note">이 환경에는 게시물 증거 저장소가 연결되지 않아 등록할 수 없습니다.</p> : null}
      </div>
      <ul className="col" style={{ gap: 8 }}>
        {(posts ?? []).map((p) => <PostRow key={String(p.postId)} post={p} onOpenCapture={onOpenCapture} />)}
      </ul>
      <MoreButton list="posts" label="외부 게시물" more={more} />
      {capture ? <CaptureView bitmap={capture} /> : null}
    </section>
  );
}
