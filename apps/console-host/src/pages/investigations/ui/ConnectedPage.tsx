// F-04-15 SCR-070 부정 거래 조사 사건 목록 운영 연결(동결 로컬, LCH-310).
// 실제 조사 API만 부르고, 디자인 보드는 Page.tsx의 ?state= 미리보기에만 남긴다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ApiError } from '@peaket/api-client';
import { ensureConsoleApi } from '@/shared/api';
import { Overlay } from '@/shared/ui/Overlay';
import {
  appendRows,
  canRerun,
  candidateRetryText,
  capturedAtIso,
  caseFilterLabel,
  createCaseBody,
  eventIdOf,
  externalPostFormData,
  externalPostIssues,
  externalPostSummary,
  filterCases,
  investigationsProblem,
  isInvestigator,
  mapCase,
  mapCluster,
  mapOverview,
  maskRegionOfDrag,
  nextCursorOf,
  POST_CHECK_LABELS,
  postUrlDisplay,
  REASON_OPTIONS,
  scoreBandText,
  type CaseFilter,
  type CaseRow,
  type ClusterRow,
  type ExternalPostFormInput,
  type InvestigationsOverview,
  type MaskRegion,
} from '../model/investigations';

const TITLE = '부정 거래 조사';
const PAGE = 100;

type ListName = 'clusters' | 'cases' | 'posts';
type Cursors = Record<ListName, string | null>;
const NO_MORE: Cursors = { clusters: null, cases: null, posts: null };
const postIdOf = (p: Record<string, unknown>) => String(p.postId);
/** 상태 거르기는 서버가 한다. 받은 쪽 안에서만 거르면 뒤쪽 사건이 없는 것처럼 보인다 */
const caseQuery = (eventId: string, filter: CaseFilter) => ({ eventId, limit: PAGE, ...(filter === 'ALL' ? {} : { status: [filter] }) });

export function ConnectedPage() {
  const [sp, setSp] = useSearchParams();
  const eventId = eventIdOf(sp);
  const [eventDraft, setEventDraft] = useState(eventId);
  const [overview, setOverview] = useState<InvestigationsOverview | null>(null);
  const [clusters, setClusters] = useState<ClusterRow[]>([]);
  const [cases, setCases] = useState<CaseRow[]>([]);
  /** null이면 외부 게시물 저장소가 이 환경에 없다(증거 버킷 미설정이면 그 경로가 404다) */
  const [posts, setPosts] = useState<Record<string, unknown>[] | null>([]);
  /** 사건을 만들 후보 묶음(대화상자) */
  const [creating, setCreating] = useState<ClusterRow | null>(null);
  const [filter, setFilter] = useState<CaseFilter>('ALL');
  const [screen, setScreen] = useState<'loading' | 'ready' | 'forbidden' | 'config' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [reason, setReason] = useState('');
  const [url, setUrl] = useState('');
  const [capturedAt, setCapturedAt] = useState('');
  const [source, setSource] = useState<'REPORT' | 'MANUAL'>('MANUAL');
  const [reportCaseId, setReportCaseId] = useState('');
  const [claimedSeats, setClaimedSeats] = useState('');
  const [checks, setChecks] = useState([false, false, false]);
  const [regions, setRegions] = useState<MaskRegion[]>([]);
  const [capture, setCapture] = useState<ExternalPostFormInput['capture'] | null>(null);
  // 캡처 미리보기는 고른 파일의 주소를 img에 넣지 않고 비트맵으로 읽어 canvas에 그린다(CodeQL js/xss-through-dom, CIFIX 2.5)
  const [preview, setPreview] = useState<ImageBitmap | null>(null);
  const previewCanvas = useRef<HTMLCanvasElement | null>(null);
  const [imageSize, setImageSize] = useState({ width: 0, height: 0 });
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);
  const [maskInput, setMaskInput] = useState({ x: '', y: '', w: '', h: '' });
  const [captureUrl, setCaptureUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cursors, setCursors] = useState<Cursors>(NO_MORE);
  const [loadingMore, setLoadingMore] = useState<ListName | null>(null);
  /** 회차나 거르기가 바뀐 뒤 늦게 온 답을 버린다 */
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    if (!ensureConsoleApi()) {
      setScreen('config');
      return;
    }
    if (!eventId) {
      setScreen('ready');
      return;
    }
    setScreen((s) => (s === 'ready' ? s : 'loading'));
    try {
      const [{ getOpsEventFraudOverview, listOpsFraudClusters, listOpsFraudCases, listOpsExternalPosts }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      const [o, cl, cs, ps] = await Promise.all([
        getOpsEventFraudOverview(eventId),
        listOpsFraudClusters({ eventId, limit: PAGE }),
        listOpsFraudCases(caseQuery(eventId, filter)),
        listOpsExternalPosts({ eventId, limit: PAGE }).catch((e: unknown) => {
          if (e instanceof ApiError && e.status === 404) return null;
          throw e;
        }),
      ]);
      if (seq !== loadSeq.current) return;
      setOverview(mapOverview(o.data as unknown as Record<string, unknown>, eventId));
      setClusters((cl.data.items as unknown as Record<string, unknown>[]).map(mapCluster));
      setCases((cs.data.items as unknown as Record<string, unknown>[]).map(mapCase));
      setPosts(ps ? (ps.data.items as unknown as Record<string, unknown>[]) : null);
      setCursors({ clusters: nextCursorOf(cl.data), cases: nextCursorOf(cs.data), posts: ps ? nextCursorOf(ps.data) : null });
      setScreen('ready');
    } catch (e) {
      if (seq !== loadSeq.current) return;
      if (e instanceof ApiError && e.status === 403) setScreen('forbidden');
      else {
        const p = investigationsProblem(e);
        setMessage(p.message);
        setScreen('error');
      }
    }
  }, [eventId, filter]);

  const loadMore = async (list: ListName) => {
    const cursor = cursors[list];
    if (!cursor || loadingMore) return;
    const seq = loadSeq.current;
    setLoadingMore(list);
    try {
      const [{ listOpsFraudClusters, listOpsFraudCases, listOpsExternalPosts }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      const page = await (list === 'clusters'
        ? listOpsFraudClusters({ eventId, limit: PAGE, cursor })
        : list === 'cases'
          ? listOpsFraudCases({ ...caseQuery(eventId, filter), cursor })
          : listOpsExternalPosts({ eventId, limit: PAGE, cursor }));
      if (seq !== loadSeq.current) return;
      const items = page.data.items as unknown as Record<string, unknown>[];
      if (list === 'clusters') setClusters((xs) => appendRows(xs, items.map(mapCluster), (c) => c.clusterId));
      else if (list === 'cases') setCases((xs) => appendRows(xs, items.map(mapCase), (c) => c.caseId));
      else setPosts((xs) => appendRows(xs ?? [], items, postIdOf));
      setCursors((c) => ({ ...c, [list]: nextCursorOf(page.data) }));
      setMessage('');
    } catch (e) {
      if (seq !== loadSeq.current) return;
      // 넘기는 사이 새 판의 후보가 나오면 앞 판의 커서는 쓸 수 없다. 섞어 보이지 않게 첫 쪽부터 다시 읽는다
      if (e instanceof ApiError && e.type === 'invalid-cursor') {
        await load();
        setMessage('목록이 새로 바뀌어 처음부터 다시 불러왔습니다');
      } else setMessage(investigationsProblem(e).message);
    } finally {
      setLoadingMore(null);
    }
  };

  const moreButton = (list: ListName, label: string) =>
    cursors[list] ? (
      <button className="btn btn-outline btn-sm" type="button" disabled={loadingMore !== null} onClick={() => void loadMore(list)}>
        {loadingMore === list ? '더 불러오는 중…' : `${label} 더 보기`}
      </button>
    ) : null;

  useEffect(() => {
    void load();
  }, [load]);

  // canvas 크기는 비트맵 크기(width·height 속성)라, 표시 크기로 만든 가림 상자 비율이 원본 비율과 같다
  useEffect(() => {
    if (preview) previewCanvas.current?.getContext('2d')?.drawImage(preview, 0, 0);
  }, [preview]);

  const createCase = async (clusterId: string) => {
    if (busy || reason === '') return;
    setBusy(true);
    try {
      const [{ createOpsFraudCase }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      await createOpsFraudCase(createCaseBody(clusterId, reason) as never);
      setMessage('');
      await load();
    } catch (e) {
      setMessage(investigationsProblem(e).message);
    } finally {
      setCreating(null);
      setBusy(false);
    }
  };

  const rerun = async () => {
    const [{ createOpsEventFraudClusterRun }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
    try {
      await createOpsEventFraudClusterRun(eventId, { headers: { 'idempotency-key': crypto.randomUUID() } } as never);
      await load();
    } catch (e) {
      setMessage(investigationsProblem(e).message);
    }
  };

  const pickCapture = async (file: File | undefined) => {
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    setCapture({ name: file.name, type: file.type, sizeBytes: file.size, bytes });
    if (file.type.startsWith('image/')) {
      try {
        const bitmap = await createImageBitmap(file);
        preview?.close();
        setImageSize({ width: bitmap.width, height: bitmap.height });
        setPreview(bitmap);
        return;
      } catch {
        // 이미지로 읽히지 않는 파일은 미리보기 없이 둔다(형식은 등록 검사 externalPostIssues와 서버가 거른다)
      }
    }
    preview?.close();
    setPreview(null);
    setImageSize({ width: 0, height: 0 });
  };

  const addKeyboardRegion = () => {
    const x = Number(maskInput.x);
    const y = Number(maskInput.y);
    const w = Number(maskInput.w);
    const h = Number(maskInput.h);
    if (![x, y, w, h].every(Number.isFinite) || imageSize.width <= 0 || imageSize.height <= 0) {
      setMessage('가림 좌표는 0~1 비율로 넣어 주세요');
      return;
    }
    const region = maskRegionOfDrag(
      { x: x * imageSize.width, y: y * imageSize.height },
      { x: (x + w) * imageSize.width, y: (y + h) * imageSize.height },
      imageSize,
    );
    if (!region) {
      setMessage('가로·세로가 0보다 큰 상자만 넣을 수 있습니다');
      return;
    }
    setRegions((xs) => [...xs, region].slice(0, 20));
  };

  const openCapture = async (postId: string) => {
    try {
      const [{ getOpsExternalPostCapture }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      const r = await getOpsExternalPostCapture(postId);
      if (captureUrl) URL.revokeObjectURL(captureUrl);
      setCaptureUrl(URL.createObjectURL(r.data as Blob));
    } catch (e) {
      setMessage(investigationsProblem(e).message);
    }
  };

  const registerPost = async () => {
    if (!capture) {
      setMessage('캡처 파일을 골라 주세요');
      return;
    }
    const input: ExternalPostFormInput = {
      eventId,
      url,
      capturedAt: capturedAtIso(capturedAt, Date.now()),
      source,
      ...(reportCaseId ? { reportCaseId } : {}),
      ...(claimedSeats ? { claimedSeats } : {}),
      capture,
      maskRegions: regions,
      checks,
    };
    const issues = externalPostIssues(input);
    if (issues.length > 0) {
      setMessage(issues[0]!);
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const [{ createOpsExternalPost }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      const form: FormData = externalPostFormData(input);
      await createOpsExternalPost(form as never);
      setUrl('');
      setRegions([]);
      setChecks([false, false, false]);
      setCapture(null);
      preview?.close();
      setPreview(null);
      await load();
    } catch (e) {
      setMessage(investigationsProblem(e).message);
    } finally {
      setBusy(false);
    }
  };

  if (screen === 'config') return <p className="state">관제 API 주소가 설정되지 않았습니다.</p>;
  if (screen === 'forbidden') {
    return (
      <section className="state" role="alert">
        <h1 className="t-lg">이 화면을 볼 권한이 없습니다</h1>
        <p className="t-sm muted">부정 거래 조사관 지정이 있는 commander·cs_lead만 엽니다. 지정은 commander가 계정·세션에서 합니다.</p>
        <Link className="btn btn-outline" to="/dashboard">대시보드로 가기</Link>
      </section>
    );
  }
  if (screen === 'loading') return <p className="state">불러오는 중입니다</p>;

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="page-head">
        <h1>{TITLE}</h1>
        <form
          className="row wrap"
          style={{ gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            const next = eventIdOf(new URLSearchParams({ event: eventDraft }));
            if (next === '') {
              setMessage('회차 ID 모양이 맞지 않습니다. 판매 승인에서 공연을 고른 뒤 그 회차의 [부정 거래 조사]로 열 수 있습니다');
              return;
            }
            setMessage('');
            setSp({ event: next });
          }}
        >
          <input className="input input-sm" value={eventDraft} onChange={(e) => setEventDraft(e.target.value)} placeholder="회차 ID" aria-label="회차 ID" style={{ minWidth: 300 }} />
          <button className="btn btn-secondary btn-sm" type="submit">회차 열기</button>
        </form>
      </div>
      <p className="t-sm muted">후보 묶음은 조치가 아닙니다. 사건을 만들어 조사하세요.</p>
      {message ? <p className="banner banner-warning" role="alert">{message}</p> : null}
      {eventId === '' ? <p className="banner banner-info" role="note">회차를 열면 그 회차의 후보 묶음과 사건이 보입니다.</p> : null}
      {creating ? (
        <Overlay onClose={() => (busy ? undefined : setCreating(null))}>
          <section className="dialog col" role="dialog" aria-modal="true" aria-labelledby="fc-new-h" style={{ gap: 12, maxWidth: 480 }}>
            <h2 className="dialog-title" id="fc-new-h">사건 만들기</h2>
            <p className="t-sm">계정 {creating.accountCount}개 · 구매 {creating.purchaseCount} / 한도 {creating.limitPerPerson} · 공유 속성 {creating.sharedAttributes.join('·') || '없음'}</p>
            <label className="field">
              <span className="label">사유 범주 (필수)</span>
              <select className="input" value={reason} onChange={(e) => setReason(e.target.value)}>
                <option value="">고르세요</option>
                {REASON_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
            <p className="t-xs muted">사건을 만들어도 팬 계정·티켓은 바뀌지 않습니다. 양도 잠금은 소명을 요청할 때 겁니다.</p>
            <div className="dialog-actions">
              <button className="btn btn-outline" type="button" disabled={busy} onClick={() => setCreating(null)}>닫기</button>
              <button className="btn btn-primary" type="button" disabled={busy || reason === ''} onClick={() => void createCase(creating.clusterId)}>사건을 만들고 조사를 시작합니다</button>
            </div>
          </section>
        </Overlay>
      ) : null}
      {overview ? (
        <section className="widget">
          <div className="widget-body col" style={{ gap: 8 }}>
            <div className="row wrap" style={{ gap: 12 }}>
              <span>기록 고정 {overview.snapshot ? `판 ${overview.snapshot.version}` : '전'}{overview.snapshot?.late ? ' · 늦은 적재' : ''}</span>
              <span>실행 {overview.latestRun?.status ?? '없음'}{overview.latestRun?.autoRetriesLeft ? ` · ${candidateRetryText(overview.latestRun.autoRetriesLeft)}` : ''}</span>
              {canRerun(overview) ? <button className="btn btn-secondary btn-sm" type="button" onClick={() => void rerun()}>다시 돌리기</button> : null}
            </div>
            <div className="row wrap" style={{ gap: 12 }}>
              <span className="card-flat pad">후보 묶음 <strong>{overview.summary.clusterCount}</strong></span>
              <span className="card-flat pad">사건 <strong>{overview.summary.caseCount}</strong></span>
              <span className="card-flat pad">조치 표 <strong>{overview.summary.actionedTicketCount}</strong></span>
              <span className="card-flat pad">제한 계정 <strong>{overview.summary.restrictedAccountCount}</strong></span>
              <span className="card-flat pad">소명 인정 <strong>{overview.summary.appealAcceptedRatio === null ? '-' : `${Math.round(overview.summary.appealAcceptedRatio * 100)}%`}</strong></span>
            </div>
            <p className="t-sm muted">
              상태별 {Object.entries(overview.summary.byStatus).map(([k, v]) => `${k} ${v}`).join(' · ') || '없음'} · 취소 마감 {overview.cancelDeadlineAt ?? '-'} · 원천 보존 끝 {overview.sourceExpiresAt ?? '-'}
            </p>
          </div>
        </section>
      ) : null}
      <section className="widget">
        <h2 className="t-sm fw-b">후보 묶음</h2>
        <table className="table">
          <thead><tr><th>점수 범주</th><th>묶음</th><th>계정</th><th>공유 속성</th><th>사건</th></tr></thead>
          <tbody>
            {clusters.map((c) => (
              <tr key={c.clusterId}>
                <td>{scoreBandText(c.scoreBand)}</td>
                <td className="mono t-xs">{c.clusterId}</td>
                <td>{c.accountCount}</td>
                <td>{c.sharedAttributes.join('·') || '없음'}</td>
                <td>{c.caseId ? <Link to={`/investigations/${c.caseId}`}>{c.caseId}</Link> : <button className="btn btn-secondary btn-sm" type="button" onClick={() => { setReason(''); setCreating(c); }}>사건 만들기</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {moreButton('clusters', '후보 묶음')}
      </section>
      <section className="widget">
        <h2 className="t-sm fw-b">사건</h2>
        <select className="input input-sm" value={filter} onChange={(e) => setFilter(e.target.value as CaseFilter)} aria-label="사건 상태">
          {['ALL', 'INVESTIGATING', 'APPEAL_PENDING', 'DECISION_PENDING', 'OBJECTED', 'ACTIONED', 'CLEARED'].map((f) => <option key={f} value={f}>{caseFilterLabel(f as CaseFilter)}</option>)}
        </select>
        <table className="table">
          <tbody>
            {filterCases(cases, filter).map((c) => (
              <tr key={c.caseId}><td><Link to={`/investigations/${c.caseId}`}>{c.caseId}</Link></td><td>{caseFilterLabel(c.status as CaseFilter) ?? c.status}</td><td>{c.accountCount}계정 · {c.ticketCount}장</td></tr>
            ))}
          </tbody>
        </table>
        {moreButton('cases', '사건')}
      </section>
      <section className="widget">
        <h2 className="t-sm fw-b">외부 게시물</h2>
        <div className="col" style={{ gap: 8 }}>
          <input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" aria-label="게시물 주소" />
          <span className="hint">http·https 주소만 받습니다. 주소는 누르는 링크로 만들지 않습니다.</span>
          <input className="input" type="datetime-local" value={capturedAt} onChange={(e) => setCapturedAt(e.target.value)} aria-label="수집 시각" />
          <select className="input" value={source} onChange={(e) => setSource(e.target.value as 'REPORT' | 'MANUAL')} aria-label="출처">
            <option value="MANUAL">직접 찾음</option>
            <option value="REPORT">신고(CS 처리함 건)</option>
          </select>
          {source === 'REPORT' ? <input className="input" value={reportCaseId} onChange={(e) => setReportCaseId(e.target.value)} aria-label="신고 CS 처리함 건" /> : null}
          <textarea className="textarea" value={claimedSeats} onChange={(e) => setClaimedSeats(e.target.value)} aria-label="게시물이 말하는 좌석" />
          <input className="input" type="file" accept="image/png,image/jpeg,application/pdf" onChange={(e) => void pickCapture(e.target.files?.[0])} aria-label="캡처 파일" />
          {preview ? (
            <div
              className="capture-preview"
              style={{ position: 'relative', display: 'inline-block' }}
              onPointerDown={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setDragStart({ x: e.clientX - r.left, y: e.clientY - r.top });
                setDragCurrent({ x: e.clientX - r.left, y: e.clientY - r.top });
              }}
              onPointerMove={(e) => {
                if (!dragStart) return;
                const r = e.currentTarget.getBoundingClientRect();
                setDragCurrent({ x: e.clientX - r.left, y: e.clientY - r.top });
              }}
              onPointerUp={(e) => {
                if (!dragStart) return;
                const r = e.currentTarget.getBoundingClientRect();
                const region = maskRegionOfDrag(dragStart, { x: e.clientX - r.left, y: e.clientY - r.top }, { width: r.width, height: r.height });
                if (region) setRegions((xs) => [...xs, region].slice(0, 20));
                setDragStart(null);
                setDragCurrent(null);
              }}
            >
              <canvas ref={previewCanvas} width={preview.width} height={preview.height} role="img" aria-label="캡처 미리보기" style={{ maxWidth: 480 }} />
              {dragStart && dragCurrent ? (
                <span
                  style={{
                    position: 'absolute',
                    left: Math.min(dragStart.x, dragCurrent.x),
                    top: Math.min(dragStart.y, dragCurrent.y),
                    width: Math.abs(dragCurrent.x - dragStart.x),
                    height: Math.abs(dragCurrent.y - dragStart.y),
                    border: '2px solid #d33',
                    pointerEvents: 'none',
                  }}
                />
              ) : null}
            </div>
          ) : null}
          <div className="row wrap" style={{ gap: 6 }}>
            {(['x', 'y', 'w', 'h'] as const).map((k) => (
              <input key={k} className="input input-sm" value={maskInput[k]} onChange={(e) => setMaskInput((v) => ({ ...v, [k]: e.target.value }))} placeholder={k} aria-label={`가림 ${k}`} />
            ))}
            <button className="btn btn-outline btn-sm" type="button" onClick={addKeyboardRegion}>좌표로 가리기</button>
          </div>
          <span className="t-xs muted">가린 자리 {regions.length}개 · 캡처 위를 끌어 상자를 그리거나 0~1 좌표를 넣습니다.</span>
          {POST_CHECK_LABELS.map((t, i) => (
            <label key={t} className="check-row"><input className="cb" type="checkbox" checked={checks[i] ?? false} onChange={(e) => setChecks((xs) => xs.map((x, j) => (j === i ? e.target.checked : x)))} />{t}</label>
          ))}
          <button className="btn btn-primary" type="button" disabled={busy || eventId === '' || posts === null || !checks.every(Boolean)} onClick={() => void registerPost()}>게시물 등록</button>
          {posts === null ? <p className="t-sm" role="note">이 환경에는 게시물 증거 저장소가 연결되지 않아 등록할 수 없습니다.</p> : null}
        </div>
        <ul className="col" style={{ gap: 8 }}>
          {(posts ?? []).map((p) => {
            const s = externalPostSummary(p);
            return (
              <li key={String(p.postId)} className="card-flat pad col" style={{ gap: 4 }}>
                <span>{postUrlDisplay(String(p.url))} · {s.scanLabel} · 맞은 티켓 {s.matchedTicketCount}</span>
                {s.viewAvailable ? <button className="btn btn-ghost btn-sm" type="button" onClick={() => void openCapture(String(p.postId))}>보기</button> : null}
              </li>
            );
          })}
        </ul>
        {moreButton('posts', '외부 게시물')}
        {captureUrl ? <img src={captureUrl} alt="게시물 보기용 사본" style={{ maxWidth: 480 }} /> : null}
      </section>
    </div>
  );
}

export { isInvestigator };
