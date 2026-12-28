// SCR-071 ③ 증거: 조사 원천 리플레이 열기, 이 회차 외부 게시물, 메모.
import { useId, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ExternalPost } from '@peaket/api-client/model';
import { Skeleton } from '@peaket/ds/Skeleton';
import { toast } from '@peaket/ds/Toast';
import { Widget } from '@peaket/ds/Widget';
import { CopyButton } from '@/entities/fraud-case';
import { BigScreenNote } from '@/features/screen-access';
import { StaffName } from '@/features/staff-name';
import { investigationReplayHref } from '@/shared/config/origins';
import { kstDateTime } from '@/shared/lib/kst';
import { isMemo, postMatchesOf } from '../model/case-events';
import { casePostsQuery } from '../model/case-queries';
import type { CaseDetail } from '../model/investigation-case';
import type { PatchCase } from '../model/use-case-patch';

export interface EvidenceSectionProps {
  detail: CaseDetail;
  isBusy: boolean;
  isPhone: boolean;
  patch: PatchCase;
}

export function EvidenceSection({ detail, isBusy, isPhone, patch }: EvidenceSectionProps) {
  const posts = useQuery({ ...casePostsQuery(detail.eventId), enabled: detail.eventId !== '' });
  const memos = detail.events.filter(isMemo);
  const isEmpty = posts.isSuccess && (posts.data ?? []).length === 0 && memos.length === 0;

  return (
    <Widget title="증거" bodyGap={14} actions={isPhone ? null : <ReplayLink detail={detail} />}>
      {isPhone ? <BigScreenNote what="리플레이 열기와 메모는 태블릿이나 데스크톱에서 합니다" /> : null}
      {isEmpty ? <p className="t-sm muted">아직 증거가 없습니다. 리플레이를 열어 보거나 외부 게시물을 등록하고 메모를 남기세요</p> : null}
      {posts.isPending ? <Skeleton height={48} /> : null}
      {posts.isLoadingError ? (
        <p className="t-sm" role="alert">외부 게시물을 불러오지 못했습니다. <button className="btn btn-text btn-sm" type="button" onClick={() => void posts.refetch()}>다시 시도</button></p>
      ) : null}
      {posts.data && posts.data.length > 0 ? (
        <div className="col" style={{ gap: 6 }}>
          <h3 className="eyebrow">외부 게시물(이 회차) {posts.data.length}</h3>
          <ul className="col" style={{ gap: 6 }}>{posts.data.map((p) => <PostLine key={p.postId} post={p} matched={postMatchesOf(detail.events, p.postId ?? '')} />)}</ul>
        </div>
      ) : null}
      {memos.length > 0 ? (
        <div className="col" style={{ gap: 6 }}>
          <h3 className="eyebrow">메모 {memos.length}</h3>
          {memos.map((m) => (
            <div key={m.seq} className="card-flat pad col" style={{ gap: 2 }}>
              <p className="t-sm fraud-prose">{m.note}</p>
              <p className="t-xs muted"><StaffName accountId={m.actorId} /> · {kstDateTime(m.occurredAt)}</p>
            </div>
          ))}
        </div>
      ) : null}
      {isPhone ? null : <MemoForm isBusy={isBusy} patch={patch} />}
    </Widget>
  );
}

function ReplayLink({ detail }: { detail: CaseDetail }) {
  return (
    <a className="btn btn-secondary btn-sm" href={investigationReplayHref(detail.eventId, detail.caseId)} target="_blank" rel="noopener noreferrer">
      <i className="ic ic-external" aria-hidden="true" />
      리플레이 열기
      <span className="sr-only">(새 탭)</span>
    </a>
  );
}

/** 게시물 주소는 누르는 링크로 만들지 않는다. 실수로 열면 상대 사이트에 조사관의 접속 흔적이 남는다(forensic-replay §6.7.7) */
function PostLine({ post, matched }: { post: ExternalPost; matched: number }) {
  return (
    <li className="row wrap" style={{ gap: '2px 8px', alignItems: 'center' }}>
      <span className="mono t-xs fraud-prose">{(post.url ?? '').replace(/^https?:\/\//, '')}</span>
      <CopyButton value={post.url ?? ''} what="게시물 주소" />
      <span className="t-xs muted">맞은 티켓 {post.matchedTicketCount ?? 0}장{matched > 0 ? ` · 이 묶음과 맞은 좌석 ${matched}` : ' · 이 묶음과 맞은 좌석 없음'}</span>
    </li>
  );
}

function MemoForm({ isBusy, patch }: { isBusy: boolean; patch: PatchCase }) {
  const id = useId();
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (note.trim() === '') return setError('메모를 적어 주세요');
    setError('');
    const result = await patch({ note: note.trim() });
    if (!result.isDone) return setError(result.message);
    setNote('');
    toast.success('메모를 더했습니다');
  };

  return (
    <form className="field" aria-label="메모 더하기" onSubmit={(e) => void submit(e)}>
      <label className="label" htmlFor={`${id}-n`}>새 메모</label>
      <textarea className="textarea" id={`${id}-n`} maxLength={2000} aria-describedby={`${id}-h`} placeholder="본 것과 판단을 적습니다. 연락처·IP 원문은 적지 마세요" value={note} onChange={(e) => setNote(e.target.value)} />
      <span className="hint" id={`${id}-h`}>지난 메모는 고치지 않고, 누가·언제 적었는지 사건 기록에 남습니다</span>
      {error ? <p className="error-msg" role="alert">{error}</p> : null}
      <button className="btn btn-outline btn-sm" type="submit" disabled={isBusy} style={{ alignSelf: 'flex-start' }}>메모 더하기</button>
    </form>
  );
}
