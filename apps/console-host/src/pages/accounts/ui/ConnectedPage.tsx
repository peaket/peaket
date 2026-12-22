// SCR-064 관리 계정·세션 연결 화면(F-02-? BOT-152, d5 §7.12, authz-matrix §6.1).
// 실제 경로(/accounts)는 이 화면이 ops-svc 관리 계정 API로 목록·상세·권한 이력·초대·역할 변경·세션 강제 종료를 한다.
// 디자인 보드(ui/board-*.tsx)는 미리보기(?state=)에만 남기고 Page가 갈라 그린다.
// 역할은 서버 세션(GET /v1/ops/auth/sessions/me)에서 읽는다. viewer·CS 두 역할은 이 화면을 쓰지 않는다.
// 쓰기 머리: 역할 변경 PUT은 If-Match(상세 응답 ETag)와 X-Reauth-Token(act PERMISSION_CHANGE), 초대 POST는 X-Reauth-Token과
// Idempotency-Key를 쓰고, 세션 강제 종료 DELETE는 둘 다 쓰지 않는다(계약 그대로, guidelines §7·§12).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ensureConsoleApi } from '@/shared/api';
import { fetchOpsSession } from '@/shared/api/session';
import { useLayout } from '@/shared/lib/layout';
import { Overlay } from '@/shared/ui/Overlay';
import { createAccountActions, type ActionResult } from '../model/account-actions';
import { loadAccountDetail, loadAccounts, loadPermissionChanges, loadPromoterOptions } from '../model/accounts-api';
import {
  accountName,
  accountProblem,
  authenticatorText,
  canUseAccounts,
  designationLabel,
  designationOpenIssue,
  formatKstDateTime,
  isPartnerRole,
  lockLabel,
  lockText,
  permissionMeta,
  permissionText,
  roleChoicesFor,
  roleLabel,
  sessionEndIssue,
  sessionLabel,
  statusLabel,
  statusTone,
  type AccountDetail,
  type AccountGroup,
  type AccountRole,
  type AccountRow,
  type AccountSession,
  type AccountStatus,
  type InviteDraft,
  type PermissionChange,
  type PromoterOption,
} from '../model/accounts';
import { DesignationDialog, type DesignationRequest } from './DesignationDialog';
import { InviteDialog } from './InviteDialog';
import { ReauthDialog } from './ReauthDialog';
import { RoleDialog } from './RoleDialog';

type Access = 'checking' | 'ok' | 'config' | 'login' | 'denied' | 'error';
type List = { kind: 'loading' } | { kind: 'ready'; rows: AccountRow[]; nextCursor: string | null } | { kind: 'error'; message: string };

const resultMessage = (out: ActionResult<unknown>): string => {
  switch (out.kind) {
    case 'problem':
      return out.message;
    case 'blocked':
      return out.reason;
    case 'invalid':
      return out.message;
    case 'busy':
      return '같은 작업을 처리하고 있습니다. 잠시 뒤 다시 시도해 주세요';
    case 'cancelled':
      return '다시 인증하지 않아 취소했습니다';
    default:
      return '';
  }
};

export function ConnectedPage() {
  const layout = useLayout();
  const [access, setAccess] = useState<Access>('checking');
  const [accessError, setAccessError] = useState<string | null>(null);
  const [actor, setActor] = useState<{ accountId: string; role: string } | null>(null);
  const [tab, setTab] = useState<AccountGroup>('OPS');
  const [status, setStatus] = useState<'ALL' | AccountStatus>('ALL');
  const [list, setList] = useState<List>({ kind: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);
  const [moreRows, setMoreRows] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [detail, setDetail] = useState<AccountDetail | null>(null);
  const [detailEtag, setDetailEtag] = useState<string | null>(null);
  const [detailState, setDetailState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailTick, setDetailTick] = useState(0);
  const [history, setHistory] = useState<PermissionChange[]>([]);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [historyState, setHistoryState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyMore, setHistoryMore] = useState(false);

  const [promoters, setPromoters] = useState<PromoterOption[]>([]);
  const [promotersLoaded, setPromotersLoaded] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [roleOpen, setRoleOpen] = useState(false);
  const [roleError, setRoleError] = useState<string | null>(null);
  const [designationOpen, setDesignationOpen] = useState(false);
  const [designationError, setDesignationError] = useState<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState<{ kind: 'all' } | { kind: 'one'; session: AccountSession } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [approvalNotice, setApprovalNotice] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [reauthOpen, setReauthOpen] = useState(false);
  const [reauthTarget, setReauthTarget] = useState('관리 계정 작업');
  const reauthResolve = useRef<((token: string | null) => void) | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((text: string) => {
    clearTimeout(toastTimer.current);
    setToast(text);
    toastTimer.current = setTimeout(() => setToast(null), 6000);
  }, []);

  const askReauth = useCallback(
    (_act: 'PERMISSION_CHANGE') =>
      new Promise<string | null>((resolve) => {
        reauthResolve.current?.(null);
        reauthResolve.current = resolve;
        setReauthOpen(true);
      }),
    [],
  );
  const finishReauth = useCallback((token: string | null) => {
    const resolve = reauthResolve.current;
    reauthResolve.current = null;
    setReauthOpen(false);
    resolve?.(token);
  }, []);

  const actions = useMemo(
    () => (actor ? createAccountActions({ role: actor.role, accountId: actor.accountId, askReauth }) : null),
    [actor, askReauth],
  );

  // 1) 내 세션·역할. 로그인·권한 밖이면 API를 더 부르지 않는다
  useEffect(() => {
    if (!ensureConsoleApi()) {
      setAccess('config');
      return;
    }
    let alive = true;
    void (async () => {
      const s = await fetchOpsSession();
      if (!alive) return;
      if (s.kind === 'unauthorized') {
        setAccess('login');
        return;
      }
      if (s.kind !== 'session') {
        setAccess('error');
        setAccessError(accountProblem({ status: s.status, type: s.type }));
        return;
      }
      setActor({ accountId: s.session.adminAccountId, role: s.session.role });
      if (!canUseAccounts(s.session.role)) {
        setAccess('denied');
        return;
      }
      setAccess('ok');
    })();
    return () => {
      alive = false;
      reauthResolve.current?.(null);
      clearTimeout(toastTimer.current);
    };
  }, []);

  // 2) 초대·파트너 탭에 쓸 파트너사 이름. 실패해도 화면은 ID로 계속 쓴다
  useEffect(() => {
    if (access !== 'ok' || promotersLoaded) return;
    let alive = true;
    void (async () => {
      const r = await loadPromoterOptions();
      if (!alive) return;
      setPromotersLoaded(true);
      if (r.kind === 'done') setPromoters(r.value);
      else if (r.kind === 'problem' && r.status !== 403) notify('파트너사 목록을 불러오지 못했습니다. 파트너사는 ID로 보입니다');
    })();
    return () => {
      alive = false;
    };
  }, [access, promotersLoaded, notify]);

  // 3) 목록. group은 계약의 필수 쿼리이고, 검색(q)은 계약에 없어 보내지 않는다
  useEffect(() => {
    if (access !== 'ok') return;
    let alive = true;
    setList({ kind: 'loading' });
    void (async () => {
      const r = await loadAccounts({ group: tab, ...(status === 'ALL' ? {} : { status }), limit: 50 });
      if (!alive) return;
      if (r.kind === 'config') {
        setAccess('config');
        return;
      }
      if (r.kind === 'problem') {
        setList({ kind: 'error', message: r.message });
        return;
      }
      setList({ kind: 'ready', rows: r.value.items, nextCursor: r.value.nextCursor });
      setSelectedId((prev) => (prev && r.value.items.some((x) => x.adminAccountId === prev) ? prev : (r.value.items[0]?.adminAccountId ?? null)));
    })();
    return () => {
      alive = false;
    };
  }, [access, tab, status, reloadKey]);

  // 4) 고른 계정의 상세·세션·권한 이력
  useEffect(() => {
    if (access !== 'ok' || !selectedId) {
      setDetail(null);
      setDetailEtag(null);
      setDetailState('idle');
      setHistory([]);
      setHistoryCursor(null);
      setHistoryState('idle');
      return;
    }
    let alive = true;
    setDetailState('loading');
    setDetailError(null);
    setHistoryState('loading');
    setHistoryError(null);
    void (async () => {
      const [d, h] = await Promise.all([loadAccountDetail(selectedId), loadPermissionChanges(selectedId)]);
      if (!alive) return;
      if (d.kind === 'config' || h.kind === 'config') {
        setAccess('config');
        return;
      }
      if (d.kind === 'problem') {
        setDetail(null);
        setDetailState('error');
        setDetailError(d.message);
      } else {
        setDetail(d.value.detail);
        setDetailEtag(d.value.etag);
        setDetailState('ready');
      }
      if (h.kind === 'problem') {
        setHistory([]);
        setHistoryCursor(null);
        setHistoryState('error');
        setHistoryError(h.message);
      } else {
        setHistory(h.value.items);
        setHistoryCursor(h.value.nextCursor);
        setHistoryState('idle');
      }
    })();
    return () => {
      alive = false;
    };
  }, [access, selectedId, detailTick]);

  // 다른 계정을 고르면 앞 계정의 승인 대기 안내를 지운다(상세를 다시 읽어도 남긴다)
  useEffect(() => {
    setApprovalNotice(null);
  }, [selectedId]);

  const loadMore = async () => {
    if (list.kind !== 'ready' || !list.nextCursor || moreRows) return;
    setMoreRows(true);
    const r = await loadAccounts({ group: tab, ...(status === 'ALL' ? {} : { status }), cursor: list.nextCursor, limit: 50 });
    setMoreRows(false);
    if (r.kind === 'done') {
      setList((prev) => {
        if (prev.kind !== 'ready') return prev;
        const seen = new Set(prev.rows.map((x) => x.adminAccountId));
        return { kind: 'ready', rows: [...prev.rows, ...r.value.items.filter((x) => !seen.has(x.adminAccountId))], nextCursor: r.value.nextCursor };
      });
    } else if (r.kind === 'problem') {
      notify(r.message);
    }
  };

  const moreHistory = async () => {
    if (!detail || !historyCursor || historyMore) return;
    setHistoryMore(true);
    const r = await loadPermissionChanges(detail.adminAccountId, historyCursor);
    setHistoryMore(false);
    if (r.kind === 'done') {
      setHistory((prev) => [...prev, ...r.value.items]);
      setHistoryCursor(r.value.nextCursor);
    } else if (r.kind === 'problem') {
      notify(r.message);
    }
  };

  const openInvite = () => {
    setInviteOpen(true);
    setInviteError(null);
  };

  const submitInvite = async (draft: InviteDraft) => {
    if (!actions || actionBusy) return;
    setActionBusy(true);
    setInviteError(null);
    setReauthTarget('관리 계정 초대');
    const out = await actions.invite(draft);
    setActionBusy(false);
    if (out.kind === 'done') {
      setInviteOpen(false);
      setTab(out.value.group);
      setSelectedId(out.value.adminAccountId);
      setReloadKey((k) => k + 1);
      notify('초대 링크를 보냈습니다. 받은 분이 등록을 마치면 활성이 됩니다.');
      return;
    }
    setInviteError(resultMessage(out));
    if (out.kind === 'problem' && out.status === 412) setReloadKey((k) => k + 1);
  };

  const submitRole = async (role: AccountRole, reason: string) => {
    if (!actions || !detail || actionBusy) return;
    setActionBusy(true);
    setRoleError(null);
    setReauthTarget(`${accountName(detail)}의 역할`);
    const out = await actions.changeRole(detail, role, reason, detailEtag);
    setActionBusy(false);
    if (out.kind === 'done') {
      setDetail((prev) => (prev ? { ...prev, ...out.value } : prev));
      setRoleOpen(false);
      setDetailTick((t) => t + 1);
      setReloadKey((k) => k + 1);
      notify('역할을 바꿨습니다. 그 계정의 모든 세션이 끝났습니다.');
      return;
    }
    if (out.kind === 'approval') {
      setRoleOpen(false);
      setDetailTick((t) => t + 1);
      setApprovalNotice('commander 역할 변경은 다른 commander의 승인을 기다립니다.');
      notify(`승인 업무로 넘겼습니다${out.approvalId ? ` (${out.approvalId})` : ''}. 다른 commander가 승인하면 바뀝니다.`);
      return;
    }
    setRoleError(resultMessage(out));
    if (out.kind === 'problem' && out.status === 412) setDetailTick((t) => t + 1);
  };

  const submitDesignation = async (r: DesignationRequest) => {
    if (!actions || !detail || actionBusy) return;
    setActionBusy(true);
    setDesignationError(null);
    setReauthTarget(`${accountName(detail)}의 ${designationLabel(r.designation)} 지정${r.kind === 'revoke' ? ' 거두기' : ''}`);
    const out = r.kind === 'grant' ? await actions.grantDesignation(detail, r.designation, r.basis) : await actions.revokeDesignation(detail, r.designation);
    setActionBusy(false);
    if (out.kind === 'done') {
      setDesignationOpen(false);
      setDetailTick((t) => t + 1);
      setReloadKey((k) => k + 1);
      notify(r.kind === 'grant' ? `${designationLabel(r.designation)}으로 지정했습니다.` : `${designationLabel(r.designation)} 지정을 거두었습니다.`);
      return;
    }
    setDesignationError(resultMessage(out));
    if (out.kind === 'problem' && out.status === 409) setDetailTick((t) => t + 1);
  };

  const runEnd = async () => {
    if (!actions || !detail || !confirmEnd || actionBusy) return;
    setActionBusy(true);
    const out = confirmEnd.kind === 'all' ? await actions.terminateAll(detail) : await actions.terminateSession(detail, confirmEnd.session.sessionId);
    setActionBusy(false);
    setConfirmEnd(null);
    if (out.kind === 'done') {
      notify(confirmEnd.kind === 'all' ? '모든 세션을 강제 종료했습니다.' : '세션을 강제 종료했습니다.');
      setDetailTick((t) => t + 1);
      setReloadKey((k) => k + 1);
      return;
    }
    notify(resultMessage(out));
    if (out.kind === 'problem' && (out.status === 404 || out.status === 409)) setDetailTick((t) => t + 1);
  };

  if (access === 'checking') {
    return (
      <section className="widget" role="status" aria-busy="true">
        <h1 className="t-xl">관리 계정·세션</h1>
        <p className="t-sm muted">로그인한 관리 계정을 확인하고 있습니다…</p>
      </section>
    );
  }
  if (access === 'config') {
    return (
      <section className="widget" role="alert">
        <h1 className="t-xl">관리 계정·세션</h1>
        <p className="t-sm muted">관제 API 주소가 설정되지 않아 관리 계정을 부를 수 없습니다. 빌드의 `PEAKET_OPS_API_ORIGIN`을 확인해 주세요.</p>
      </section>
    );
  }
  if (access === 'login') {
    return (
      <section className="widget" role="alert">
        <h1 className="t-xl">관리 계정·세션</h1>
        <p className="t-sm">로그인이 만료되었습니다. 다시 로그인한 뒤 이 화면을 열어 주세요.</p>
        <a className="btn btn-primary" href="/login">
          로그인
        </a>
      </section>
    );
  }
  if (access === 'denied') {
    return (
      <section className="widget" role="alert">
        <h1 className="t-xl">관리 계정·세션</h1>
        <p className="t-sm">이 화면은 operator·commander만 씁니다. 지금 역할은 {actor ? roleLabel(actor.role as AccountRole) : '알 수 없음'}입니다.</p>
        <p className="t-xs muted">계정 초대·역할·세션은 서버가 요청마다 다시 권한을 봅니다.</p>
      </section>
    );
  }
  if (access === 'error') {
    return (
      <section className="widget" role="alert">
        <h1 className="t-xl">관리 계정·세션</h1>
        <p className="t-sm">{accessError ?? '세션을 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.'}</p>
        <button className="btn btn-secondary" type="button" onClick={() => window.location.reload()}>
          다시 열기
        </button>
      </section>
    );
  }

  const rows = list.kind === 'ready' ? list.rows : [];
  const choices = detail ? roleChoicesFor(actor?.role, detail.role).filter((r) => r !== detail.role) : [];
  const self = !!detail && detail.adminAccountId === actor?.accountId;
  const designationIssue = detail ? designationOpenIssue(actor?.role, detail) : '계정을 고르세요';
  const endIssue = detail ? sessionEndIssue(actor?.role, detail) : '계정을 고르세요';
  const roleIssue = self ? '자기 계정의 역할은 바꿀 수 없습니다' : choices.length === 0 ? '바꿀 수 있는 역할이 없습니다' : null;
  const promoterName = (id: string | undefined): string => (id ? (promoters.find((p) => p.promoterId === id)?.legalName ?? id) : '—');
  // 데스크톱만 좌우로 나눈다. 태블릿·휴대폰은 목록 아래에 상세를 쌓는다
  const listSpan = layout === 'desktop' ? 'span-8' : 'span-12';
  const detailSpan = layout === 'desktop' ? 'span-4' : 'span-12';

  return (
    <>
      <div className="row between wrap" style={{ alignItems: 'flex-end', gap: 24 }}>
        <div className="col" style={{ gap: 4 }}>
          <h1 className="t-xl">관리 계정·세션</h1>
          <p className="t-sm muted">운영자·CS와 파트너의 관리 계정을 초대하고 역할·지정·세션을 관리합니다. 권한 부여·변경·말소 내역은 3년 보관합니다.</p>
        </div>
        <button className="btn btn-primary" type="button" onClick={openInvite} disabled={!actions}>
          <i className="ic ic-plus" aria-hidden="true" />
          초대 보내기
        </button>
      </div>

      <div className="tabs" role="tablist" aria-label="계정 종류" style={{ marginTop: 16 }}>
        {(['OPS', 'PARTNER'] as const).map((g) => (
          <button
            key={g}
            className={`tab ${tab === g ? 'is-active' : ''}`}
            type="button"
            role="tab"
            aria-selected={tab === g}
            aria-controls="acc-panel"
            onClick={() => {
              setTab(g);
              setSelectedId(null);
            }}
          >
            {g === 'OPS' ? '운영자·CS' : '파트너 계정'}
          </button>
        ))}
      </div>

      <div className="grid-12" id="acc-panel" role="tabpanel" style={{ rowGap: 16, alignItems: 'start', marginTop: 16 }}>
        <div className={`${listSpan} col`} style={{ gap: 16 }}>
          <section className="widget" aria-labelledby="acc-list-h">
            <div className="widget-head">
              <h2 className="t-sm fw-b" id="acc-list-h">
                {tab === 'OPS' ? '운영자·CS 계정' : '파트너 계정'} {list.kind === 'ready' ? `${rows.length}개` : ''}
              </h2>
              <div className="actions" style={{ gap: 8 }}>
                <label className="t-xs muted" htmlFor="acc-status">
                  상태
                </label>
                <div className="input-group input-group-sm" style={{ width: 150, height: 32 }}>
                  <select id="acc-status" value={status} onChange={(e) => setStatus(e.currentTarget.value as 'ALL' | AccountStatus)}>
                    <option value="ALL">전체 상태</option>
                    <option value="ACTIVE">활성</option>
                    <option value="INVITED">초대됨</option>
                    <option value="INVITE_EXPIRED">초대 만료</option>
                    <option value="REMOVED">삭제</option>
                  </select>
                  <i className="ic ic-chevron-down ic-16" aria-hidden="true" />
                </div>
              </div>
            </div>
            {list.kind === 'loading' ? (
              <p className="t-sm muted" role="status" aria-busy="true" style={{ padding: 16 }}>
                계정 목록을 불러오는 중입니다…
              </p>
            ) : list.kind === 'error' ? (
              <div className="state" style={{ padding: 24 }} role="alert">
                <p className="t-md">{list.message}</p>
                <button className="btn btn-secondary" type="button" onClick={() => setReloadKey((k) => k + 1)}>
                  다시 불러오기
                </button>
              </div>
            ) : rows.length === 0 ? (
              <div className="state" style={{ padding: 24 }}>
                <p className="t-lg">계정이 없습니다</p>
                <p className="t-sm muted">초대를 보내면 이곳에 초대됨 계정이 보입니다. 상태를 바꿔 다시 찾아볼 수도 있습니다.</p>
              </div>
            ) : (
              <table className="table dense">
                <caption className="sr-only">관리 계정 목록. 이름을 누르면 오른쪽에 상세·세션·권한 이력이 열립니다</caption>
                <thead>
                  <tr>
                    <th scope="col">이름</th>
                    <th scope="col">이메일</th>
                    {tab === 'PARTNER' ? <th scope="col">소속 파트너</th> : null}
                    <th scope="col">역할</th>
                    <th scope="col">상태</th>
                    <th scope="col">잠금</th>
                    <th scope="col">지정</th>
                    <th scope="col">마지막 로그인</th>
                    <th scope="col">인증 앱</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => (
                    <tr key={a.adminAccountId} className={a.adminAccountId === selectedId ? 'is-selected' : undefined}>
                      <td>
                        <button
                          className="fw-b"
                          type="button"
                          style={{ color: 'inherit', background: 'none', border: 0, padding: 0 }}
                          onClick={() => setSelectedId(a.adminAccountId)}
                          aria-current={a.adminAccountId === selectedId ? 'true' : undefined}
                        >
                          {accountName(a)}
                        </button>
                        {a.adminAccountId === actor?.accountId ? <span className="badge badge-outline" style={{ marginLeft: 6 }}>본인</span> : null}
                      </td>
                      <td>{a.emailMasked || '—'}</td>
                      {tab === 'PARTNER' ? <td title={a.promoterId}>{promoterName(a.promoterId)}</td> : null}
                      <td>{roleLabel(a.role)}</td>
                      <td>
                        <span className={`badge badge-${statusTone(a.status)}`}>{statusLabel(a.status)}</span>
                      </td>
                      <td>{a.lockKind === 'NONE' ? '—' : <span className="badge badge-danger" title={lockText(a)}>{lockLabel(a.lockKind)}</span>}</td>
                      <td>
                        {a.designations.length === 0 ? '—' : (
                          <span className="row wrap" style={{ gap: 4 }}>
                            {a.designations.map((d) => (
                              <span key={d} className="badge badge-outline" title={designationLabel(d)}>
                                {designationLabel(d)}
                              </span>
                            ))}
                          </span>
                        )}
                      </td>
                      <td>{formatKstDateTime(a.lastLoginAt)}</td>
                      <td>{authenticatorText(a)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {list.kind === 'ready' && list.nextCursor ? (
              <div className="row" style={{ padding: 12, justifyContent: 'center' }}>
                <button className="btn btn-outline btn-sm" type="button" onClick={() => void loadMore()} disabled={moreRows}>
                  {moreRows ? '더 불러오는 중…' : '더 불러오기'}
                </button>
              </div>
            ) : null}
            <p className="t-xs muted" style={{ padding: '10px 14px' }}>
              이메일은 가린 값만 보입니다. 초대됨은 비밀번호와 인증 앱을 등록하면 활성이 되고, 보호 잠금은 재초대로만 풀립니다. 삭제한 계정의 권한 말소 내역은 3년 보관합니다.
            </p>
          </section>
        </div>

        <aside className={`${detailSpan} col`} style={{ gap: 16 }}>
          <section className="widget" aria-labelledby="acc-detail-h">
            <div className="widget-head">
              <h2 className="t-sm fw-b" id="acc-detail-h">
                계정 상세
              </h2>
            </div>
            {!selectedId ? (
              <p className="t-sm muted" style={{ padding: 16 }}>왼쪽에서 계정을 고르세요.</p>
            ) : detailState === 'loading' ? (
              <p className="t-sm muted" role="status" aria-busy="true" style={{ padding: 16 }}>계정 상세를 불러오는 중입니다…</p>
            ) : detailState === 'error' ? (
              <div className="state" style={{ padding: 16 }} role="alert">
                <p className="t-sm">{detailError ?? '계정을 불러오지 못했습니다.'}</p>
                <button className="btn btn-secondary btn-sm" type="button" onClick={() => setDetailTick((t) => t + 1)}>
                  다시 불러오기
                </button>
              </div>
            ) : detail ? (
              <div className="col" style={{ gap: 16, padding: 16 }}>
                <div className="row between" style={{ gap: 8, alignItems: 'flex-start' }}>
                  <div className="col" style={{ gap: 2 }}>
                    <strong className="t-lg">{accountName(detail)}</strong>
                    <span className="t-xs muted">{detail.emailMasked || '이메일 없음'}</span>
                  </div>
                  <span className="row wrap" style={{ gap: 4, justifyContent: 'flex-end' }}>
                    {self ? <span className="badge badge-outline">본인</span> : null}
                    <span className={`badge badge-${statusTone(detail.status)}`}>{statusLabel(detail.status)}</span>
                    <span className="badge badge-primary">{roleLabel(detail.role)}</span>
                  </span>
                </div>
                {approvalNotice ? (
                  <div className="banner banner-info" role="status">
                    <i className="ic ic-clock" aria-hidden="true" />
                    <div className="banner-body">{approvalNotice}</div>
                  </div>
                ) : null}
                <dl className="col" style={{ gap: 6 }}>
                  <div className="row between"><dt className="t-sm muted">역할</dt><dd className="t-sm">{roleLabel(detail.role)}</dd></div>
                  <div className="row between"><dt className="t-sm muted">상태</dt><dd className="t-sm">{statusLabel(detail.status)}</dd></div>
                  <div className="row between"><dt className="t-sm muted">잠금</dt><dd className="t-sm" style={{ textAlign: 'right' }}>{lockText(detail)}</dd></div>
                  <div className="row between"><dt className="t-sm muted">마지막 로그인</dt><dd className="t-sm">{formatKstDateTime(detail.lastLoginAt)}</dd></div>
                  <div className="row between"><dt className="t-sm muted">인증 앱</dt><dd className="t-sm">{authenticatorText(detail)}</dd></div>
                  {detail.inviteExpiresAt ? <div className="row between"><dt className="t-sm muted">초대 만료</dt><dd className="t-sm">{formatKstDateTime(detail.inviteExpiresAt)}</dd></div> : null}
                  {isPartnerRole(detail.role) ? <div className="row between"><dt className="t-sm muted">소속 파트너</dt><dd className="t-sm" title={detail.promoterId}>{promoterName(detail.promoterId)}</dd></div> : null}
                  {detail.removedAt ? <div className="row between"><dt className="t-sm muted">삭제</dt><dd className="t-sm">{formatKstDateTime(detail.removedAt)}</dd></div> : null}
                  <div className="row between">
                    <dt className="t-sm muted">지정</dt>
                    <dd className="t-sm" style={{ textAlign: 'right' }}>
                      {detail.designations.length === 0 ? '없음' : detail.designations.map((d) => designationLabel(d)).join(' · ')}
                    </dd>
                  </div>
                </dl>

                <div className="row wrap" style={{ gap: 8 }}>
                  <button
                    className="btn btn-secondary btn-sm"
                    type="button"
                    onClick={() => {
                      setRoleError(null);
                      setRoleOpen(true);
                    }}
                    disabled={!!roleIssue || detail.status === 'REMOVED'}
                    title={roleIssue ?? undefined}
                  >
                    역할 바꾸기
                  </button>
                  {isPartnerRole(detail.role) ? null : (
                    <button
                      className="btn btn-secondary btn-sm"
                      type="button"
                      onClick={() => {
                        setDesignationError(null);
                        setDesignationOpen(true);
                      }}
                      disabled={!!designationIssue}
                      title={designationIssue ?? undefined}
                    >
                      지정 관리
                    </button>
                  )}
                  <button
                    className={`btn ${endIssue ? 'btn-outline' : 'btn-danger-outline'} btn-sm`}
                    type="button"
                    onClick={() => setConfirmEnd({ kind: 'all' })}
                    disabled={!!endIssue || detail.sessions.length === 0}
                    title={endIssue ?? (detail.sessions.length === 0 ? '활성 세션이 없습니다' : undefined)}
                  >
                    모든 세션 강제 종료
                  </button>
                </div>
                {roleIssue ? <p className="t-xs muted">{roleIssue}</p> : null}
                {designationIssue && !isPartnerRole(detail.role) ? <p className="t-xs muted">{designationIssue}</p> : null}

                <section className="col" style={{ gap: 8 }} aria-labelledby="acc-ss-h">
                  <div className="row between">
                    <h3 className="t-sm fw-b" id="acc-ss-h">활성 세션</h3>
                    <span className="t-xs muted">{detail.sessions.length}개</span>
                  </div>
                  {detail.sessions.length === 0 ? (
                    <p className="t-sm muted">활성 세션이 없습니다.</p>
                  ) : (
                    <ul className="col" style={{ gap: 6 }}>
                      {detail.sessions.map((s) => (
                        <li key={s.sessionId} className="card row" style={{ gap: 10, padding: '8px 10px' }}>
                          <i className="ic ic-globe ic-16 muted" aria-hidden="true" />
                          <div className="col grow" style={{ gap: 2 }}>
                            <span className="t-sm fw-b">{sessionLabel(s)}</span>
                            <span className="t-xs muted">로그인 {formatKstDateTime(s.createdAt)} · 마지막 활동 {formatKstDateTime(s.lastActiveAt)}</span>
                          </div>
                          <button
                            className="btn btn-danger-outline btn-sm"
                            type="button"
                            aria-label={`${accountName(detail)}의 ${sessionLabel(s)} 세션 강제 종료`}
                            onClick={() => setConfirmEnd({ kind: 'one', session: s })}
                            disabled={actionBusy}
                          >
                            강제 종료
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="t-xs muted">강제 종료하면 그 기기에 "보안을 위해 운영자가 로그아웃시켰습니다. 다시 로그인해 주세요"가 보입니다.</p>
                </section>

                <section className="col" style={{ gap: 8 }} aria-labelledby="acc-history-h">
                  <div className="row between">
                    <h3 className="t-sm fw-b" id="acc-history-h">권한 이력</h3>
                    <span className="t-xs muted">3년 보관</span>
                  </div>
                  {historyState === 'loading' ? (
                    <p className="t-sm muted" role="status" aria-busy="true">권한 이력을 불러오는 중입니다…</p>
                  ) : historyState === 'error' ? (
                    <p className="t-sm" role="alert">{historyError ?? '권한 이력을 불러오지 못했습니다.'}</p>
                  ) : history.length === 0 ? (
                    <p className="t-sm muted">권한 변경 이력이 없습니다.</p>
                  ) : (
                    <ol className="timeline">
                      {history.map((c, i) => (
                        <li className="tl-item" key={`${c.changedAt}:${c.action}:${i}`}>
                          <span className={`tl-dot ${c.action === 'REMOVED' ? 'warn' : 'info'}`} aria-hidden="true" />
                          <div className="col" style={{ gap: 2 }}>
                            <span className="t-sm fw-b">{permissionText(c)}</span>
                            <span className="t-xs muted">{permissionMeta(c)}</span>
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                  {historyState !== 'loading' && historyCursor ? (
                    <button className="btn btn-outline btn-sm" type="button" onClick={() => void moreHistory()} disabled={historyMore}>
                      {historyMore ? '더 불러오는 중…' : '권한 이력 더 보기'}
                    </button>
                  ) : null}
                </section>
              </div>
            ) : (
              <p className="t-sm muted" style={{ padding: 16 }}>계정을 고르세요.</p>
            )}
          </section>
        </aside>
      </div>

      <InviteDialog
        open={inviteOpen}
        actorRole={actor?.role ?? ''}
        promoters={promoters}
        busy={actionBusy}
        error={inviteError}
        onClose={() => {
          if (!actionBusy) setInviteOpen(false);
        }}
        onSubmit={(draft) => void submitInvite(draft)}
      />
      <RoleDialog
        open={roleOpen}
        account={detail}
        actorRole={actor?.role ?? ''}
        busy={actionBusy}
        error={roleError}
        onClose={() => {
          if (!actionBusy) setRoleOpen(false);
        }}
        onSubmit={(role, reason) => void submitRole(role, reason)}
      />
      <DesignationDialog
        open={designationOpen}
        account={detail}
        actorAccountId={actor?.accountId ?? ''}
        busy={actionBusy}
        error={designationError}
        onClose={() => {
          if (!actionBusy) setDesignationOpen(false);
        }}
        onSubmit={(r) => void submitDesignation(r)}
      />
      <ReauthDialog
        open={reauthOpen}
        target={reauthTarget}
        onDone={(token) => finishReauth(token)}
        onClose={() => finishReauth(null)}
      />

      {confirmEnd && detail ? (
        <Overlay onClose={() => (actionBusy ? undefined : setConfirmEnd(null))}>
          <section className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="acc-end-h" style={{ maxWidth: 460 }}>
            <h2 className="dialog-title" id="acc-end-h">
              세션을 강제 종료할까요?
            </h2>
            <p className="t-sm">
              {confirmEnd.kind === 'all'
                ? `${accountName(detail)}의 모든 활성 세션(${detail.sessions.length}개)을 끊습니다.`
                : `${accountName(detail)}의 ${sessionLabel(confirmEnd.session)} 세션을 끊습니다.`}
              {' '}계정 상태·비밀번호·인증 앱은 바뀌지 않아 다시 로그인할 수 있습니다. 재인증은 필요하지 않습니다.
            </p>
            <div className="dialog-actions">
              <button className="btn btn-outline" type="button" onClick={() => setConfirmEnd(null)} disabled={actionBusy}>
                그대로 두기
              </button>
              <button className="btn btn-danger" type="button" onClick={() => void runEnd()} disabled={actionBusy}>
                {actionBusy ? '끊는 중…' : '강제 종료'}
              </button>
            </div>
          </section>
        </Overlay>
      ) : null}

      <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[101] flex justify-center px-4" role="status" aria-live="polite">
        {toast ? (
          <div className="toast">
            <i className="ic ic-info" aria-hidden="true" />
            <span>{toast}</span>
          </div>
        ) : null}
      </div>
    </>
  );
}
