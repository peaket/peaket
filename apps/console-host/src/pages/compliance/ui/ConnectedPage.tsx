// SCR-032 법정 조치 연결 화면(/compliance?tab=, d5 §7.5, F-03-7).
// - 통보·자료 요청·보안 사고·접속기록 점검을 계약(openapi /v1/ops/compliance/**)대로 읽고 쓴다.
//   서버 `compliance` 모듈은 아직 없어(계획 '감독에게' 1) 실제 응답은 대역으로만 확인했다.
// - 칸 가림은 응답 `view`를 따르고(ASVS 8.1.2), viewer는 통보·자료 요청을 부르지 않는다. 역할은 서버 세션에서 읽는다.
// - 추출 요청·승인만 act AUTHORITY_DATA 재인증을 거치고, 토큰은 그 요청 하나의 머리에만 쓴다(ASVS 3.3.4).
// - 주소에는 tab만 싣는다(ASVS 14.2.1). 사유·대상자·해시는 본문으로만 보낸다.
import { countText } from '@/shared/lib/count';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router';
import { ApiError } from '@peaket/api-client';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { RetentionHoldPanel } from '@/features/retention-hold';
import { ensureConsoleApi } from '@/shared/api';
import { isDemoBuild } from '@/shared/lib/demo-build';
import { useLayout } from '@/shared/lib/layout';
import {
  actionAvailability,
  complianceProblemMessage,
  complianceStatusLabel,
  REQUEST_FILTER_GROUPS,
  requestListPlan,
  tabFromParam,
  tabHref,
  TABS,
  validateDataRequestDraft,
  validateDeterminationDraft,
  validateExtractionDraft,
  validateFilingDraft,
  validateFindingResolution,
  validateNoticeDraft,
  validateSubmissionDraft,
  type ComplianceTab,
} from '../model/compliance';
import { AccessReviewPanel } from './connected/AccessReviewPanel';
import { AccessReviewSummary } from './connected/AccessReviewSummary';
import { DataRequestPanel } from './connected/DataRequestPanel';
import { IncidentPanel } from './connected/IncidentPanel';
import { NoticePanel } from './connected/NoticePanel';
import { NOTICE_H10_HINT, noticeActionPlan, noticeActionsFor, type NoticeStatus } from '../model/notice';
import { evidenceProblemMessage, findingEvidenceOf, type EvidenceLoad } from '../model/access-evidence';
import { accessReviewSummaryOf, type SummaryLoad } from '../model/access-summary';

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
const statusOf = (v: Record<string, unknown>): string => text(v.status);
const titleOf = (v: Record<string, unknown>): string => text(v.agencyName) || text(v.kind) || text(v.period) || text(v.noticeId) || text(v.requestId) || text(v.incidentId);
/** 접속기록 점검 목록 행에도 ID가 있어야 상세를 고를 수 있다(서버 ReviewView.reviewId) */
const idOf = (v: Record<string, unknown>): string => text(v.noticeId) || text(v.requestId) || text(v.incidentId) || text(v.reviewId) || text(v.findingId);
const iso = (v: string | undefined): string => {
  if (!v) return '';
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : '';
};

type Load = { kind: 'loading' } | { kind: 'ready' } | { kind: 'config' } | { kind: 'error'; message: string };
type PendingReauth = { kind: 'extract'; request: Record<string, unknown>; scope: { dataItems: string[]; periodFrom?: string; periodTo?: string; reason: string } } | { kind: 'approve'; request: Record<string, unknown> } | null;

export function ConnectedPage() {
  const layout = useLayout();
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const tab = tabFromParam(sp.get('tab'));
  const [role, setRole] = useState<string | null>(null);
  const [myAccountId, setMyAccountId] = useState<string | undefined>(undefined);
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [items, setItems] = useState<Record<string, unknown>[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  const [findings, setFindings] = useState<Record<string, unknown>[]>([]);
  /** 펼친 이상 건의 근거(OPS-275). 화면 상태에만 두고 브라우저 저장소에 두지 않는다(응답은 no-store) */
  const [evidence, setEvidence] = useState<Record<string, EvidenceLoad>>({});
  /** 고른 점검의 점검 보고 요약(F-03-9, C-T60). 서버가 센 값이고 응답은 no-store라 화면 상태에만 둔다 */
  const [summary, setSummary] = useState<SummaryLoad>({ kind: 'loading' });
  /** 마지막으로 요약을 읽기 시작한 점검. 늦게 온 다른 점검의 응답이 덮지 않게 한다 */
  const summaryFor = useRef<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [sort, setSort] = useState<'DUE_ASC' | 'LATEST'>('DUE_ASC');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [reauth, setReauth] = useState<PendingReauth>(null);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const nowMs = Date.now();
  const phone = layout === 'phone';
  // 데모 빌드 값(PEAKET_CONSOLE_DEMO=1 → __CONSOLE_DEMO__)에서만 받는다. 서버는 데모 모드 ops-svc만 본인 종결을 받으므로 어긋나면 막는 쪽이 이긴다(C-T60)
  const demo = isDemoBuild();

  const writeRole = role === 'operator' || role === 'commander';
  const availability = useMemo(
    () => actionAvailability({ role: role ?? 'viewer', tab, layout, view: detail ? (detail.view === 'SUMMARY' ? 'SUMMARY' : 'FULL') : 'UNKNOWN', detail, demo }),
    [role, tab, layout, detail, demo],
  );

  useEffect(() => {
    if (!ensureConsoleApi()) return;
    let alive = true;
    void (async () => {
      try {
        const ops = await import('@peaket/api-client/endpoints/ops');
        const r = await ops.getMyOpsAuthSession();
        const got = text(obj(r.data).role);
        if (alive) {
          setRole(['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'].includes(got) ? got : 'viewer');
          setMyAccountId(text(obj(r.data).adminAccountId) || undefined);
        }
      } catch {
        if (alive) setRole('viewer');
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const loadList = useCallback(async (): Promise<Record<string, unknown>[] | null> => {
    if (!ensureConsoleApi()) {
      setLoad({ kind: 'config' });
      return null;
    }
    // 역할을 읽기 전에는 부르지 않는다. viewer가 통보·자료 요청, operator가 접속기록 점검을 부르면 403이다(ASVS 8.1.2).
    if (role === null) {
      setLoad({ kind: 'loading' });
      return null;
    }
    // '보전 표시' 탭은 자기 패널이 읽는다
    if (tab === 'holds' || (tab === 'requests' && role === 'viewer') || (tab === 'access-reviews' && role !== 'commander')) {
      setLoad({ kind: 'ready' });
      setItems([]);
      setNextCursor(null);
      return [];
    }
    setLoad((p) => (p.kind === 'ready' ? p : { kind: 'loading' }));
    try {
      const ops = await import('@peaket/api-client/endpoints/ops');
      let next: Record<string, unknown>[] = [];
      if (tab === 'requests') {
        // 통보와 자료 요청은 상태 값이 서로 다르다. 고른 상태를 가진 쪽만 부른다(모르는 값을 보내면 400이다)
        const plan = requestListPlan(statusFilter);
        const [n, d] = await Promise.all([
          plan.notices ? ops.listOpsComplianceNotices({ ...(plan.notices.length > 0 ? { status: plan.notices as never } : {}), sort, limit: 100 }) : null,
          plan.dataRequests ? ops.listOpsComplianceDataRequests({ ...(plan.dataRequests.length > 0 ? { status: plan.dataRequests as never } : {}), sort, limit: 100 }) : null,
        ]);
        next = [...arr(obj(n?.data).items), ...arr(obj(d?.data).items)];
        setNextCursor(text(obj(n?.data).nextCursor) || text(obj(d?.data).nextCursor) || null);
      } else if (tab === 'incidents') {
        const r = await ops.listOpsComplianceIncidents({ ...(statusFilter ? { status: [statusFilter] as never } : {}), sort, limit: 100 });
        next = arr(obj(r.data).items);
        setNextCursor(text(obj(r.data).nextCursor) || null);
      } else {
        const r = await ops.listOpsComplianceAccessReviews({ limit: 100 });
        next = arr(obj(r.data).items);
        setNextCursor(text(obj(r.data).nextCursor) || null);
        setFindings([]);
        setEvidence({});
      }
      setItems(next);
      setLoad({ kind: 'ready' });
      return next;
    } catch (e) {
      setLoad({ kind: 'error', message: complianceProblemMessage(obj(e)) });
      return null;
    }
  }, [tab, role, statusFilter, sort]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  // 탭마다 상태 값이 다르므로 탭을 바꾸면 거르기를 푼다
  useEffect(() => {
    setStatusFilter('');
  }, [tab]);

  const loadDetail = useCallback(
    async (id: string, source: readonly Record<string, unknown>[] = items) => {
      setSelectedId(id);
      setDetail(null);
      if (!id || !ensureConsoleApi()) return;
      try {
        const ops = await import('@peaket/api-client/endpoints/ops');
        if (tab === 'requests') {
          if (id.startsWith('N:')) {
            const r = await ops.getOpsComplianceNotice(id.slice(2));
            setDetail(obj(r.data));
          } else {
            const r = await ops.getOpsComplianceDataRequest(id.slice(2));
            setDetail(obj(r.data));
          }
        } else if (tab === 'incidents') {
          const r = await ops.getOpsComplianceIncident(id);
          setDetail(obj(r.data));
        } else {
          // 접속기록 점검은 상세 경로가 없다. 방금 다시 읽은 목록(source)에서 고른 행을 쓴다.
          const review = source.find((x) => text(x.reviewId) === id);
          setDetail(review ?? null);
          setEvidence({});
          const rs = arr((review ?? {}).items);
          setFindings(rs.length > 0 ? rs : arr((review ?? {}).findings));
          // 점검 보고 요약은 서버가 센다(openapi getOpsComplianceAccessReviewSummary). 완료·종결 뒤에도 run이 이 함수를 다시 불러 새로 읽는다
          if (summaryFor.current !== id) setSummary({ kind: 'loading' });
          summaryFor.current = id;
          let nextSummary: SummaryLoad;
          try {
            const s = await ops.getOpsComplianceAccessReviewSummary(id);
            const view = accessReviewSummaryOf(s.data);
            nextSummary = view ? { kind: 'ready', summary: view } : { kind: 'error' };
          } catch {
            nextSummary = { kind: 'error' };
          }
          if (summaryFor.current === id) setSummary(nextSummary);
        }
      } catch (e) {
        setNotice({ tone: 'bad', text: complianceProblemMessage(obj(e)) });
      }
    },
    [tab, items],
  );

  const run = async (fn: () => Promise<unknown>, okText: string) => {
    if (busy || !writeRole || phone) return;
    setBusy(true);
    setNotice(null);
    try {
      await fn();
      setNotice({ tone: 'ok', text: okText });
      const fresh = await loadList();
      if (selectedId) await loadDetail(selectedId, fresh ?? items);
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 409) setNotice({ tone: 'bad', text: '다른 곳에서 먼저 바뀌었습니다(409). 목록을 다시 읽었습니다.' });
      // 결과서 다시 만들기의 파일 저장소 503(openapi createOpsComplianceNoticeActionReport)은 core-svc 503과 까닭이 다르다
      else if (status === 503 && e instanceof ApiError && e.type === 'compliance-document-storage-unavailable') setNotice({ tone: 'bad', text: '파일 저장소에 닿지 못했습니다(503). 같은 키로 다시 시도할 수 있습니다.' });
      else if (status === 503) setNotice({ tone: 'bad', text: 'core-svc 통보 경로에 닿지 못했습니다(503). 같은 키로 다시 시도할 수 있습니다.' });
      else setNotice({ tone: 'bad', text: complianceProblemMessage(obj(e)) });
      // 409·503은 다른 곳의 변경이나 일시 장애다: 지금 보고 있는 목록·상세를 다시 읽는다
      if (status === 409 || status === 503) {
        const fresh = await loadList();
        if (selectedId) await loadDetail(selectedId, fresh ?? items);
      }
    } finally {
      setBusy(false);
    }
  };

  const idem = () => ({ 'Idempotency-Key': crypto.randomUUID() });
  /** 통보 차단·철회·결과서 다시 만들기는 같은 대상·같은 조치의 재시도에 같은 Idempotency-Key를 쓴다(성공하면 지운다) */
  const noticeKeys = useRef(new Map<string, string>());
  const noticeKeyFor = (noticeId: string, action: 'TAKEDOWN' | 'WITHDRAWAL' | 'REPORT'): string => {
    const slot = `${action}:${noticeId}`;
    const saved = noticeKeys.current.get(slot);
    if (saved) return saved;
    const key = crypto.randomUUID();
    noticeKeys.current.set(slot, key);
    return key;
  };

  /**
   * 이상 건 근거 펼치기·접기(OPS-275, ADR-0405 결정 3). 펼칠 때만 생성 함수로 읽고 계약 칸만 옮긴다.
   * 읽기라 run(쓰기 길)을 타지 않는다. commander가 아니면 부르지 않는다(서버도 403이다)
   */
  const toggleEvidence = async (findingId: string) => {
    if (Object.hasOwn(evidence, findingId)) {
      setEvidence((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== findingId)));
      return;
    }
    if (role !== 'commander' || !ensureConsoleApi()) return;
    setEvidence((prev) => ({ ...prev, [findingId]: { kind: 'loading' } }));
    let next: EvidenceLoad;
    try {
      const ops = await import('@peaket/api-client/endpoints/ops');
      const r = await ops.getOpsComplianceAccessFindingEvidence(findingId);
      const view = findingEvidenceOf(r.data);
      next = view ? { kind: 'ready', view } : { kind: 'error', text: '근거 모양이 올바르지 않습니다. 잠시 뒤 다시 시도해 주세요' };
    } catch (e) {
      next = { kind: 'error', text: evidenceProblemMessage(obj(e)) };
    }
    // 읽는 사이에 접었으면 다시 펼치지 않는다
    setEvidence((prev) => (Object.hasOwn(prev, findingId) ? { ...prev, [findingId]: next } : prev));
  };

  const submitExtract = (scope: { dataItems: string[]; periodFrom?: string; periodTo?: string; reason: string }) => {
    if (!detail) return;
    const issue = validateExtractionDraft(scope, detail);
    if (issue) {
      setNotice({ tone: 'bad', text: issue });
      return;
    }
    setReauth({ kind: 'extract', request: detail, scope });
  };

  const doExtract = (token: string, request: Record<string, unknown>, scope: { dataItems: string[]; periodFrom?: string; periodTo?: string; reason: string }) => {
    void run(async () => {
      const ops = await import('@peaket/api-client/endpoints/ops');
      await ops.createOpsComplianceDataRequestExtractionRequest(text(request.requestId), { dataItems: scope.dataItems as never, reason: scope.reason, ...(scope.periodFrom ? { periodFrom: scope.periodFrom } : {}), ...(scope.periodTo ? { periodTo: scope.periodTo } : {}) }, { headers: { 'X-Reauth-Token': token } });
      setReauth(null);
    }, '추출을 요청했습니다. 요청자가 아닌 commander가 승인해야 자료를 뽑습니다.');
  };

  const submitRegister = () => {
    if (tab === 'requests') {
      // 통보와 자료 요청 중 어느 쪽인지는 form.kind가 정한다(빈 값이면 통보)
      if (form.formKind === 'data') {
        const draft = {
          requester: form.requester ?? 'POLICE',
          agencyName: form.agencyName ?? '',
          kind: form.kind ?? 'CDR',
          receivedAt: iso(form.receivedAt),
          dueAt: iso(form.dueAt),
          legalBasis: form.legalBasis ?? '',
          purpose: form.purpose ?? '',
          subjects: (form.subjects ?? '').split(/\n+/).filter(Boolean).map((v) => ({ kind: 'ACCOUNT_ID', value: v.trim() })),
          dataItems: Object.entries(checks).filter(([k, v]) => v && k.startsWith('item:')).map(([k]) => k.slice(5)),
          checklist: {
            legalBasisChecked: checks.legalBasisChecked === true,
            purposeChecked: checks.purposeChecked === true,
            scopeChecked: checks.scopeChecked === true,
            dueChecked: checks.dueChecked === true,
            courtWarrantAttached: checks.courtWarrantAttached === true,
          },
          ...(checks.emergency === true ? { emergency: { basis: form.emergencyBasis ?? 'LIFE_THREAT', letterChecked: checks.letterChecked === true, identityChecked: checks.identityChecked === true } } : {}),
        };
        const issue = validateDataRequestDraft(draft);
        if (issue) {
          setNotice({ tone: 'bad', text: issue });
          return;
        }
        void run(async () => {
          const ops = await import('@peaket/api-client/endpoints/ops');
          await ops.createOpsComplianceDataRequest(draft as never, { headers: idem() });
          setRegisterOpen(false);
        }, '자료 요청을 접수했습니다. 아직 자료를 뽑지 않습니다.');
      } else {
        const draft = {
          requester: form.requester ?? 'AGENCY',
          agencyName: form.agencyName ?? '',
          receivedAt: iso(form.receivedAt),
          deadline: form.deadline ?? 'H24',
          reviewIds: (form.reviewIds ?? '').split(/[\s,]+/).filter(Boolean),
          summary: form.summary ?? '',
        };
        const issue = validateNoticeDraft(draft);
        if (issue) {
          setNotice({ tone: 'bad', text: issue });
          return;
        }
        void run(async () => {
          const ops = await import('@peaket/api-client/endpoints/ops');
          await ops.createOpsComplianceNotice(draft as never, { headers: idem() });
          setRegisterOpen(false);
        }, '통보를 등록했습니다. 법정 처리 기한 타이머가 시작됐습니다.');
      }
    } else if (tab === 'incidents') {
      const draft = {
        kind: form.kind ?? 'INTRUSION',
        awareAt: iso(form.awareAt),
        ...(form.affectedCount ? { affectedCount: Number(form.affectedCount) } : {}),
        sensitiveOrUnique: checks.sensitiveOrUnique === true,
        externalAccess: checks.externalAccess === true,
        summary: form.summary ?? '',
      };
      if (!draft.awareAt) {
        setNotice({ tone: 'bad', text: '인지 시각을 골라 주세요' });
        return;
      }
      void run(async () => {
        const ops = await import('@peaket/api-client/endpoints/ops');
        await ops.createOpsComplianceIncident(draft as never, { headers: idem() });
        setRegisterOpen(false);
      }, '보안 사고를 등록했습니다. 의무별 기한과 SEV1이 생겼습니다.');
    }
  };

  const currentDetailId = selectedId;
  const noticeDetail = tab === 'requests' && currentDetailId?.startsWith('N:') ? detail : null;
  const dataDetail = tab === 'requests' && currentDetailId?.startsWith('D:') ? detail : null;

  if (load.kind === 'config') {
    return (
      <section className="widget" role="alert">
        <div className="widget-body t-sm">관제 API 주소가 설정되지 않아 법정 조치를 부를 수 없습니다.</div>
      </section>
    );
  }

  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <h1>법정 조치</h1>
          <p className="t-sm muted">통보·자료 요청·보안 사고·접속기록 점검을 처리합니다. 조회만 하는 역할은 건 요약만 봅니다.</p>
        </div>
        <button className="btn btn-outline" type="button" onClick={() => void loadList()}>
          <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
        </button>
      </div>

      <div className="row wrap" role="tablist" aria-label="법정 조치 탭">
        {TABS.map((t) => (
          <a key={t.key} href={tabHref(t.key)} role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'} onClick={(e) => { e.preventDefault(); navigate(tabHref(t.key)); }}>
            {t.label}
          </a>
        ))}
      </div>

      {notice ? (
        <div className={`banner ${notice.tone === 'ok' ? 'banner-info' : 'banner-danger'}`} role={notice.tone === 'bad' ? 'alert' : 'status'}>
          <div className="banner-body">{notice.text}</div>
        </div>
      ) : null}
      {load.kind === 'error' ? <div className="banner banner-danger" role="alert"><div className="banner-body">{load.message}</div></div> : null}
      {tab === 'requests' && role === 'viewer' ? <div className="banner banner-warning" role="note"><div className="banner-body">viewer는 통보·자료 요청을 볼 수 없습니다(보안 사고만 요약으로 봅니다).</div></div> : null}
      {tab === 'access-reviews' && role !== null && role !== 'commander' ? <div className="banner banner-warning" role="note"><div className="banner-body">접속기록 점검은 commander만 볼 수 있습니다.</div></div> : null}

      {tab === 'holds' ? (
        <section className="widget">
          <div className="widget-body">{role === 'viewer' ? <p className="t-sm">viewer는 보전 표시를 볼 수 없습니다.</p> : <RetentionHoldPanel title="끝나지 않은 보전 표시" />}</div>
        </section>
      ) : (
      <div className="grid-12" style={{ rowGap: 16, alignItems: 'start' }}>
        <section className="widget span-4" aria-labelledby="comp-list-h">
          <div className="widget-head">
            <h2 className="t-sm fw-b" id="comp-list-h">목록</h2>
            <span className="badge">{countText(load.kind === 'ready', items.length)}</span>
          </div>
          <div className="widget-body col" style={{ padding: 12, gap: 8 }}>
            <div className="row wrap" style={{ gap: 6 }}>
              <label className="field" style={{ flex: 1 }}>
                <span className="label">상태</span>
                <select className="input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="">전체</option>
                  {tab === 'incidents' ? <><option value="OPEN">진행 중</option><option value="CLOSED">종결</option></> : null}
                  {tab === 'requests'
                    ? REQUEST_FILTER_GROUPS.map((g) => (
                        <optgroup key={g.label} label={g.label}>
                          {g.options.map((o) => <option key={o.value} value={o.value}>{`${g.label} · ${o.label}`}</option>)}
                        </optgroup>
                      ))
                    : null}
                </select>
              </label>
              <label className="field" style={{ minWidth: 130 }}>
                <span className="label">정렬</span>
                <select className="input" value={sort} onChange={(e) => setSort(e.target.value as 'DUE_ASC' | 'LATEST')}>
                  <option value="DUE_ASC">기한 순</option>
                  <option value="LATEST">최근 등록 순</option>
                </select>
              </label>
            </div>
            {writeRole && tab !== 'access-reviews' && !phone ? (
              <button className="btn btn-primary btn-sm" type="button" onClick={() => { setForm({}); setChecks({}); setRegisterOpen(true); }}>
                {tab === 'requests' ? '통보·자료 요청 등록' : '보안 사고 등록'}
              </button>
            ) : null}
            {load.kind === 'loading' ? <p className="t-sm muted" role="status">목록을 불러오는 중…</p> : null}
            {items.length === 0 && load.kind === 'ready' ? <p className="t-sm muted" role="status">조건에 맞는 건이 없습니다.</p> : null}
            <ul className="col" style={{ gap: 6 }}>
              {items.map((it) => {
                const id = tab === 'requests' ? `${it.noticeId ? 'N:' : 'D:'}${idOf(it)}` : idOf(it);
                const rawStatus = statusOf(it);
                const reviewDone = tab === 'access-reviews' && text(it.completedAt) !== '';
                const rowStatus = tab === 'access-reviews' ? (reviewDone ? '완료' : '진행 중') : complianceStatusLabel(tab === 'incidents' ? 'incident' : it.noticeId ? 'notice' : 'data', rawStatus);
                const done = rawStatus === 'REFUSED' || rawStatus === 'CLOSED' || reviewDone;
                return (
                  <li key={id}>
                    <button type="button" className="card-flat pad col" style={{ gap: 2, textAlign: 'left', width: '100%', borderColor: selectedId === id ? 'var(--color-primary, #2563eb)' : undefined }} aria-current={selectedId === id ? 'true' : undefined} onClick={() => void loadDetail(id)}>
                      <span className="row between wrap" style={{ gap: 6 }}>
                        <strong className="t-sm">{titleOf(it)}</strong>
                        <span className={`badge${done ? '' : ' badge-warning'}`}>{rowStatus}</span>
                      </span>
                      <span className="t-xs muted">{text(it.dueAt) || text(it.period) || text(it.kind) || '—'}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {nextCursor ? <p className="t-xs muted">다음 장이 있습니다. 조건을 좁혀 주세요.</p> : null}
          </div>
        </section>

        <div className="span-8 col" style={{ gap: 16 }}>
          {/* 점검 보고 요약(F-03-9, C-T60)은 상세 칸 위 따로 둔다. 상세 칸의 머리 배지(데모 환경 등)와 겹치지 않게 상세 밖이다 */}
          {tab === 'access-reviews' && detail ? <AccessReviewSummary load={summary} /> : null}
          <section className="widget" aria-labelledby="comp-detail-h">
            <div className="widget-head">
              <h2 className="t-sm fw-b" id="comp-detail-h">상세</h2>
              {detail && detail.view === 'SUMMARY' ? <span className="badge">요약</span> : null}
            </div>
            <div className="widget-body col" style={{ padding: 16, gap: 12 }}>
              {!detail ? <p className="t-sm muted">왼쪽 목록에서 건을 고르세요.</p> : null}
              {noticeDetail ? (
                <NoticePanel
                  role={role ?? 'viewer'}
                  layout={layout}
                  notice={noticeDetail}
                  nowMs={nowMs}
                  busy={busy}
                  onTakedown={(reason) => {
                    const actions = noticeActionsFor({ status: text(noticeDetail.status) as NoticeStatus }, role ?? undefined);
                    if (!actions.includes('TAKEDOWN')) {
                      setNotice({ tone: 'bad', text: '지금 상태나 역할에서는 노출을 차단할 수 없습니다.' });
                      return;
                    }
                    const id = text(noticeDetail.noticeId);
                    const plan = noticeActionPlan(reason, noticeKeyFor(id, 'TAKEDOWN'));
                    if (!plan.ok) {
                      setNotice({ tone: 'bad', text: plan.errors.join(' ') });
                      return;
                    }
                    void run(async () => {
                      const ops = await import('@peaket/api-client/endpoints/ops');
                      await ops.createOpsComplianceNoticeTakedown(id, plan.body, { headers: plan.headers });
                      noticeKeys.current.delete(`TAKEDOWN:${id}`);
                    }, '노출을 차단했습니다. 결과 회신 기록에 남깁니다.');
                  }}
                  onWithdraw={(reason) => {
                    const actions = noticeActionsFor({ status: text(noticeDetail.status) as NoticeStatus }, role ?? undefined);
                    if (!actions.includes('WITHDRAWAL')) {
                      setNotice({ tone: 'bad', text: '지금 상태나 역할에서는 통보를 철회할 수 없습니다.' });
                      return;
                    }
                    const id = text(noticeDetail.noticeId);
                    const plan = noticeActionPlan(reason, noticeKeyFor(id, 'WITHDRAWAL'));
                    if (!plan.ok) {
                      setNotice({ tone: 'bad', text: plan.errors.join(' ') });
                      return;
                    }
                    void run(async () => {
                      const ops = await import('@peaket/api-client/endpoints/ops');
                      await ops.createOpsComplianceNoticeWithdrawal(id, plan.body, { headers: plan.headers });
                      noticeKeys.current.delete(`WITHDRAWAL:${id}`);
                    }, '통보 철회로 노출을 되살렸습니다.');
                  }}
                  onUpload={(file) => {
                    const id = text(noticeDetail.noticeId);
                    void run(async () => {
                      const ops = await import('@peaket/api-client/endpoints/ops');
                      await ops.createOpsComplianceNoticeDocument(id, { kind: 'OFFICIAL_LETTER', file });
                    }, '공문 원본을 올렸습니다. 악성 코드 검사가 끝나면 내려받을 수 있습니다.');
                  }}
                  onRegenerateReport={() => {
                    // 조치 결과서 다시 만들기(LCH-160, ADR-0400 결정 7). 같은 통보의 재시도는 같은 키라 같은 문서가 돌아온다
                    if (!availability.regenerateReport.enabled) {
                      setNotice({ tone: 'bad', text: availability.regenerateReport.reason ?? '지금은 결과서를 다시 만들 수 없습니다.' });
                      return;
                    }
                    const id = text(noticeDetail.noticeId);
                    void run(async () => {
                      const ops = await import('@peaket/api-client/endpoints/ops');
                      await ops.createOpsComplianceNoticeActionReport(id, { headers: { 'Idempotency-Key': noticeKeyFor(id, 'REPORT') } });
                      noticeKeys.current.delete(`REPORT:${id}`);
                    }, '조치 결과서를 다시 만들었습니다. 문서 목록에서 내려받을 수 있습니다.');
                  }}
                />
              ) : null}
              {dataDetail ? (
                <DataRequestPanel
                  role={role ?? 'viewer'}
                  layout={layout}
                  request={dataDetail}
                  nowMs={nowMs}
                  busy={busy}
                  onExtract={submitExtract}
                  onApprove={() => setReauth({ kind: 'approve', request: dataDetail })}
                  onReject={(outcome, reason) => {
                    if (reason.trim() === '') {
                      setNotice({ tone: 'bad', text: '거부 사유를 적어 주세요' });
                      return;
                    }
                    const id = text(dataDetail.requestId);
                    void run(async () => {
                      const ops = await import('@peaket/api-client/endpoints/ops');
                      await ops.createOpsComplianceDataRequestRejection(id, { outcome, reason });
                    }, outcome === 'REVISE' ? '범위를 고쳐 다시 요청하도록 접수로 돌렸습니다.' : '제공하지 않음으로 닫았습니다. 사유가 요청 기록에 남습니다.');
                  }}
                  onSubmit={(d) => {
                    const issue = validateSubmissionDraft(d, text(obj(arr(dataDetail.documents).find((x) => text(x.kind) === 'SUBMISSION_FILE')).sha256));
                    if (issue) {
                      setNotice({ tone: 'bad', text: issue });
                      return;
                    }
                    const id = text(dataDetail.requestId);
                    void run(async () => {
                      const ops = await import('@peaket/api-client/endpoints/ops');
                      await ops.createOpsComplianceDataRequestSubmission(id, d);
                    }, '제출을 기록했습니다. 제공 대장에 남고 보존 기간을 다시 셉니다.');
                  }}
                  onDisposalDemand={(note) => {
                    if (note.trim() === '') {
                      setNotice({ tone: 'bad', text: '폐기를 요구한 방법과 받은 부서를 적어 주세요' });
                      return;
                    }
                    const id = text(dataDetail.requestId);
                    void run(async () => {
                      const ops = await import('@peaket/api-client/endpoints/ops');
                      await ops.createOpsComplianceDataRequestDisposalDemand(id, { demandedAt: new Date().toISOString(), note });
                    }, '폐기 요구를 기록했습니다.');
                  }}
                />
              ) : null}
              {tab === 'incidents' && detail ? (
                <IncidentPanel
                  role={role ?? 'viewer'}
                  layout={layout}
                  incident={detail}
                  nowMs={nowMs}
                  demo={demo}
                  busy={busy}
                  onDetermine={(outcome, reason) => {
                    const issue = validateDeterminationDraft({ outcome, reason });
                    if (issue) {
                      setNotice({ tone: 'bad', text: issue });
                      return;
                    }
                    const id = text(detail.incidentId);
                    void run(async () => {
                      const ops = await import('@peaket/api-client/endpoints/ops');
                      await ops.createOpsComplianceIncidentDetermination(id, { outcome: outcome as never, reason }, { headers: idem() });
                    }, '해당 판단을 기록했습니다. 이제 신고·통지를 기록할 수 있습니다.');
                  }}
                  onFile={(d) => {
                    const issue = validateFilingDraft(d);
                    if (issue) {
                      setNotice({ tone: 'bad', text: issue });
                      return;
                    }
                    const id = text(detail.incidentId);
                    void run(async () => {
                      const ops = await import('@peaket/api-client/endpoints/ops');
                      await ops.createOpsComplianceIncidentFiling(id, { duty: d.duty as never, channel: d.channel, doneAt: d.doneAt, summary: d.summary });
                    }, '신고·통지를 기록했습니다.');
                  }}
                  onClose={() => {
                    const id = text(detail.incidentId);
                    void run(async () => {
                      const ops = await import('@peaket/api-client/endpoints/ops');
                      await ops.createOpsComplianceIncidentClosure(id, { headers: idem() });
                    }, '보안 사고를 종결했습니다.');
                  }}
                />
              ) : null}
              {tab === 'access-reviews' && detail ? (
                <AccessReviewPanel
                  role={role ?? 'viewer'}
                  layout={layout}
                  demo={demo}
                  review={detail}
                  findings={findings}
                  myAccountId={myAccountId}
                  busy={busy}
                  evidence={evidence}
                  onEvidence={(findingId) => void toggleEvidence(findingId)}
                  onComplete={() => {
                    const reviewId = text(detail.reviewId);
                    void run(async () => {
                      const ops = await import('@peaket/api-client/endpoints/ops');
                      await ops.createOpsComplianceAccessReviewCompletion(reviewId);
                    }, '월 정기 점검을 완료로 기록했습니다.');
                  }}
                  onResolve={(findingId, d) => {
                    const issue = validateFindingResolution(d);
                    if (issue) {
                      setNotice({ tone: 'bad', text: issue });
                      return;
                    }
                    void run(async () => {
                      const ops = await import('@peaket/api-client/endpoints/ops');
                      await ops.createOpsComplianceAccessFindingResolution(findingId, { reason: d.reason, action: d.action as never });
                    }, '이상 건을 종결했습니다.');
                  }}
                />
              ) : null}
              {!availability.register.enabled && tab === 'access-reviews' && role === 'operator' ? <p className="hint">{availability.register.reason}</p> : null}
            </div>
          </section>
        </div>
      </div>
      )}

      {registerOpen ? (
        <div className="dialog-backdrop" role="presentation" onClick={() => setRegisterOpen(false)}>
          <div className="dialog col" role="dialog" aria-modal="true" aria-labelledby="comp-register-h" style={{ maxWidth: 560, gap: 8 }} onClick={(e) => e.stopPropagation()}>
            <h2 className="dialog-title" id="comp-register-h">{tab === 'incidents' ? '보안 사고 등록' : '통보·자료 요청 등록'}</h2>
            {tab === 'requests' ? (
              <>
                <label className="field"><span className="label">등록 종류</span><select className="input" value={form.formKind ?? 'notice'} onChange={(e) => setForm((f) => ({ ...f, formKind: e.target.value }))}><option value="notice">통보(노출 차단)</option><option value="data">자료 요청(수사기관)</option></select></label>
                <label className="field"><span className="label">기관 종류</span><select className="input" value={form.requester ?? 'AGENCY'} onChange={(e) => setForm((f) => ({ ...f, requester: e.target.value }))}><option value="AGENCY">신고기관</option><option value="POLICE">수사기관</option></select></label>
                <label className="field"><span className="label">기관 이름</span><input className="input" value={form.agencyName ?? ''} onChange={(e) => setForm((f) => ({ ...f, agencyName: e.target.value }))} /></label>
                {form.formKind === 'data' ? (
                  <>
                    <label className="field"><span className="label">자료 종류</span><select className="input" value={form.kind ?? 'CDR'} onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value }))}><option value="REPORT">신고기관 자료</option><option value="CDR">통신사실확인자료</option><option value="SUBSCRIBER">통신이용자정보</option></select></label>
                    <label className="field"><span className="label">접수 시각</span><input className="input" type="datetime-local" value={form.receivedAt ?? ''} onChange={(e) => setForm((f) => ({ ...f, receivedAt: e.target.value }))} /></label>
                    <label className="field"><span className="label">제출 기한</span><input className="input" type="datetime-local" value={form.dueAt ?? ''} onChange={(e) => setForm((f) => ({ ...f, dueAt: e.target.value }))} /></label>
                    <label className="field"><span className="label">법적 근거</span><input className="input" value={form.legalBasis ?? ''} onChange={(e) => setForm((f) => ({ ...f, legalBasis: e.target.value }))} /></label>
                    <label className="field"><span className="label">요청 목적</span><textarea className="input" value={form.purpose ?? ''} onChange={(e) => setForm((f) => ({ ...f, purpose: e.target.value }))} /></label>
                    <label className="field"><span className="label">대상자(한 줄에 하나, 계정 ID)</span><textarea className="input" value={form.subjects ?? ''} onChange={(e) => setForm((f) => ({ ...f, subjects: e.target.value }))} /></label>
                    <fieldset className="row wrap" style={{ gap: 10, border: 0, padding: 0, margin: 0 }}>
                      <legend className="label">자료 항목</legend>
                      {['BOOKINGS', 'BUYER_INFO', 'ACCESS_LOGS', 'POSTS', 'SUBSCRIBER_INFO'].map((k) => <label key={k} className="check-row"><input className="ck" type="checkbox" checked={checks[`item:${k}`] === true} onChange={(e) => setChecks((c) => ({ ...c, [`item:${k}`]: e.target.checked }))} />{k}</label>)}
                    </fieldset>
                    <fieldset className="col" style={{ gap: 6, border: 0, padding: 0, margin: 0 }}>
                      <legend className="label">법적 요건 점검표</legend>
                      {[['legalBasisChecked', '법적 근거가 정당하다'], ['purposeChecked', '요청 목적과 대상이 이어져 있다'], ['scopeChecked', '대상 범위가 목적 안이다'], ['dueChecked', '제출 기한이 적혀 있다'], ['courtWarrantAttached', '영장이나 법원 허가서를 첨부했다(신고기관의 공연법 요청이 아니면 필수)']].map(([k, l]) => <label key={k} className="check-row"><input className="ck" type="checkbox" checked={checks[k] === true} onChange={(e) => setChecks((c) => ({ ...c, [k]: e.target.checked }))} />{l}</label>)}
                    </fieldset>
                    {(form.kind ?? 'CDR') === 'CDR' ? (
                      <fieldset className="col" style={{ gap: 6, border: 0, padding: 0, margin: 0 }}>
                        <legend className="label">허가서 없이 온 긴급 요청</legend>
                        <label className="check-row"><input className="ck" type="checkbox" checked={checks.emergency === true} onChange={(e) => setChecks((c) => ({ ...c, emergency: e.target.checked }))} />법원 허가를 받을 수 없는 긴급한 사유가 있다(전기통신사업자 지위를 확인하기 전에는 서버가 받지 않습니다)</label>
                        {checks.emergency === true ? (
                          <>
                            <label className="field"><span className="label">긴급 사유</span><select className="input" value={form.emergencyBasis ?? 'LIFE_THREAT'} onChange={(e) => setForm((f) => ({ ...f, emergencyBasis: e.target.value }))}><option value="LIFE_THREAT">생명·신체의 급박한 위험</option><option value="OTHER">그 밖의 긴급 사유(commander가 건마다 판단)</option></select></label>
                            {[['letterChecked', '긴급 요청서 표지 사본을 받았다'], ['identityChecked', '요청한 사람이 검사나 사법경찰관인지 신분 증표로 확인했다']].map(([k, l]) => <label key={k} className="check-row"><input className="ck" type="checkbox" checked={checks[k] === true} onChange={(e) => setChecks((c) => ({ ...c, [k]: e.target.checked }))} />{l}</label>)}
                          </>
                        ) : null}
                      </fieldset>
                    ) : null}
                  </>
                ) : (
                  <>
                    <label className="field"><span className="label">공문 접수 시각</span><input className="input" type="datetime-local" value={form.receivedAt ?? ''} onChange={(e) => setForm((f) => ({ ...f, receivedAt: e.target.value }))} /></label>
                    <label className="field"><span className="label">처리 기한</span><select className="input" value={form.deadline ?? 'H24'} onChange={(e) => setForm((f) => ({ ...f, deadline: e.target.value }))}><option value="H24">24시간</option><option value="H10">10시간(고시)</option></select><span className="t-xs muted">{NOTICE_H10_HINT}</span></label>
                    <label className="field"><span className="label">게시물 ID(쉼표·줄바꿈)</span><textarea className="input" value={form.reviewIds ?? ''} onChange={(e) => setForm((f) => ({ ...f, reviewIds: e.target.value }))} /></label>
                    <label className="field"><span className="label">통보 요약</span><textarea className="input" maxLength={2_000} value={form.summary ?? ''} onChange={(e) => setForm((f) => ({ ...f, summary: e.target.value }))} /></label>
                  </>
                )}
              </>
            ) : (
              <>
                <label className="field"><span className="label">사고 종류</span><select className="input" value={form.kind ?? 'INTRUSION'} onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value }))}><option value="INTRUSION">침해사고</option><option value="PERSONAL_DATA">개인정보 유출</option><option value="PERSONAL_DATA_POSSIBLE">유출 가능성</option></select></label>
                <label className="field"><span className="label">인지 시각</span><input className="input" type="datetime-local" value={form.awareAt ?? ''} onChange={(e) => setForm((f) => ({ ...f, awareAt: e.target.value }))} /></label>
                <label className="field"><span className="label">대상 수(모르면 빈칸)</span><input className="input" type="number" value={form.affectedCount ?? ''} onChange={(e) => setForm((f) => ({ ...f, affectedCount: e.target.value }))} /></label>
                <label className="check-row"><input className="ck" type="checkbox" checked={checks.sensitiveOrUnique === true} onChange={(e) => setChecks((c) => ({ ...c, sensitiveOrUnique: e.target.checked }))} />민감정보·고유식별정보 포함</label>
                <label className="check-row"><input className="ck" type="checkbox" checked={checks.externalAccess === true} onChange={(e) => setChecks((c) => ({ ...c, externalAccess: e.target.checked }))} />외부 불법 접근</label>
                <label className="field"><span className="label">사고 요약(개인정보 원문 없이)</span><textarea className="input" maxLength={2_000} value={form.summary ?? ''} onChange={(e) => setForm((f) => ({ ...f, summary: e.target.value }))} /></label>
              </>
            )}
            <div className="dialog-actions">
              <button className="btn btn-ghost" type="button" onClick={() => setRegisterOpen(false)}>닫기</button>
              <button className="btn btn-primary" type="button" disabled={busy} onClick={submitRegister}>등록</button>
            </div>
          </div>
        </div>
      ) : null}

      <ReauthDialog
        open={reauth !== null}
        act="AUTHORITY_DATA"
        title="수사기관 자료 재인증"
        description="추출 요청과 승인은 비밀번호·인증 앱 코드에 더해 등록한 패스키로 다시 확인합니다. 토큰은 이 요청 하나에만 씁니다."
        onDone={(token) => {
          if (!reauth) return;
          if (reauth.kind === 'extract') doExtract(token, reauth.request, reauth.scope);
          else if (reauth.kind === 'approve') {
            const id = text(reauth.request.requestId);
            void run(async () => {
              const ops = await import('@peaket/api-client/endpoints/ops');
              await ops.createOpsComplianceDataRequestApproval(id, { headers: { 'X-Reauth-Token': token } });
            }, '추출을 승인했습니다. 승인된 범위만 뽑아 제출 파일을 만듭니다.');
            setReauth(null);
          }
        }}
        onClose={() => setReauth(null)}
      />
    </div>
  );
}
