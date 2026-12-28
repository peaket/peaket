// SCR-070 ④ 외부 게시물: 등록 양식과 등록한 게시물 목록. 게시물 주소는 누르는 링크로 만들지 않는다(forensic-replay §6.7.7).
import { useEffect, useState, type FormEvent } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { ExternalPost } from '@peaket/api-client/model';
import { toast } from '@peaket/ds/Toast';
import { Widget } from '@peaket/ds/Widget';
import { CopyButton } from '@/entities/fraud-case';
import { BigScreenNote } from '@/features/screen-access';
import { kstDateTime } from '@/shared/lib/kst';
import { externalPostsQuery } from '../model/investigation-queries';
import { externalPostSummary, investigationsProblem } from '../model/investigations';
import { useExternalPostForm, type ExternalPostForm } from '../model/use-external-post-form';
import { investigations, type InvestigationDesk } from '../model/use-investigation-desk';
import { CaptureField } from './CaptureField';
import { CaptureView } from './CaptureView';
import { ListReading } from './ListReading';
import { PostChecks, PostFields } from './PostDraftFields';

export interface ExternalPostSectionProps {
  eventId: string;
  /** 조사용 기록의 보존 기간이 지난 회차에는 새 게시물을 등록하지 않는다 */
  isExpired: boolean;
  desk: InvestigationDesk;
  isPhone: boolean;
}

export function ExternalPostSection({ eventId, isExpired, desk, isPhone }: ExternalPostSectionProps) {
  const read = useInfiniteQuery(externalPostsQuery(eventId));
  const form = useExternalPostForm(eventId, desk);
  const posts = read.data ?? [];
  const canRegister = !isExpired && read.data !== null && read.isSuccess;

  return (
    <Widget title="외부 게시물" bodyGap={14}>
      {read.data === null ? <p className="t-sm" role="note">이 환경에는 게시물을 두는 증거 저장소가 연결되지 않아 등록할 수 없습니다.</p> : null}
      {canRegister && isPhone ? <BigScreenNote what="외부 게시물 등록은 태블릿이나 데스크톱에서 합니다" /> : null}
      {canRegister && !isPhone ? <RegisterForm form={form} isBusy={desk.isBusy} /> : null}
      {read.data === null ? null : (
        <div className="col" style={{ gap: 8 }}>
          <h3 className="eyebrow">등록한 게시물</h3>
          <ListReading label="외부 게시물" read={read}>
            {posts.length === 0 ? <p className="t-sm muted">아직 등록한 게시물이 없습니다</p> : null}
            <ul className="col" style={{ gap: 8 }}>{posts.map((p) => <PostRow key={p.postId} post={p} />)}</ul>
          </ListReading>
        </div>
      )}
    </Widget>
  );
}

function RegisterForm({ form, isBusy }: { form: ExternalPostForm; isBusy: boolean }) {
  const { draft, errors, edit, register } = form;
  const isChecked = draft.checks.every(Boolean);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await register()) toast.success('게시물을 등록했습니다. 악성 코드 검사가 끝나면 사본을 볼 수 있습니다');
  };
  return (
    <form className="col" style={{ gap: 12 }} aria-label="외부 게시물 등록" noValidate onSubmit={(e) => void submit(e)}>
      <p className="t-xs muted">게시물 주소는 누르는 링크로 만들지 않습니다. 실수로 열어 상대 사이트에 조사관의 접속 흔적이 남지 않게 하려는 것입니다</p>
      <PostFields draft={draft} edit={edit} />
      <CaptureField draft={draft} edit={edit} />
      <PostChecks draft={draft} edit={edit} />
      {errors.length > 0 ? <ul className="error-msg col" role="alert">{errors.map((text) => <li key={text}>{text}</li>)}</ul> : null}
      <button className="btn btn-primary" type="submit" disabled={isBusy || !isChecked}>{isBusy ? '등록하는 중…' : '게시물 등록'}</button>
      {isChecked ? null : <p className="t-xs muted">확인 칸 셋을 모두 체크하면 등록할 수 있습니다</p>}
    </form>
  );
}

function PostRow({ post }: { post: ExternalPost }) {
  const [capture, setCapture] = useState<ImageBitmap | null>(null);
  const [isOpening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const s = externalPostSummary(post as unknown as Record<string, unknown>);
  useEffect(() => () => capture?.close(), [capture]);

  /** 보기용 사본을 열 때마다 접속기록이 남아 누를 때만 읽는다 */
  const open = async () => {
    setError('');
    setOpening(true);
    try {
      const { getOpsExternalPostCapture } = await investigations();
      setCapture(await createImageBitmap((await getOpsExternalPostCapture(post.postId ?? '')).data as Blob));
    } catch (e) {
      setError(investigationsProblem(e));
    } finally {
      setOpening(false);
    }
  };

  return (
    <li className="card-flat pad col" style={{ gap: 4 }}>
      <span className="row" style={{ gap: 4, alignItems: 'center' }}><span className="mono t-xs fraud-prose">{s.urlText}</span><CopyButton value={post.url ?? ''} what="게시물 주소" /></span>
      <span className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
        <span className="badge">{s.sourceLabel}</span>
        <span className={post.scanStatus === 'THREAT' ? 'badge badge-danger' : 'badge'}>{s.scanLabel}</span>
        <span className="t-xs">맞은 티켓 {s.matchedTicketCount}장</span>
      </span>
      <span className="t-xs muted">{kstDateTime(post.capturedAt)} 수집{post.postedAt ? ` · ${kstDateTime(post.postedAt)} 게시` : ''}</span>
      {s.viewAvailable && !capture ? <button className="btn btn-text btn-sm" type="button" disabled={isOpening} style={{ alignSelf: 'flex-start' }} onClick={() => void open()}>가린 사본 보기</button> : null}
      {capture ? <><CaptureView bitmap={capture} /><button className="btn btn-text btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setCapture(null)}>사본 닫기</button></> : null}
      {error ? <p className="error-msg" role="alert">{error}</p> : null}
    </li>
  );
}
