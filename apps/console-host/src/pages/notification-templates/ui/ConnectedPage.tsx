// SCR-073 연결 화면: 알림 템플릿 목록·상세·등록·내부 검토·제출·상태 새로 고침·활성·폐기를 계약 API로 부른다(ADR-0391).
// 역할은 서버 세션(GET /v1/ops/auth/sessions/me)에서 읽고, 화면 판정은 편의이며 서버가 다시 막는다.
// 이 계약에는 재인증(X-Reauth-Token)이 없으므로 재인증 대화상자를 쓰지 않는다.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import type { OpsNotificationTemplate, OpsNotificationTemplateDetail } from '@peaket/api-client/model';
import { ensureConsoleApi, opsApiAvailable } from '@/shared/api';
import { useLayout } from '@/shared/lib/layout';
import { createNotificationTemplateActions, type ActionResult } from '../model/actions';
import { notificationProblem, type NotificationLayout, type NotificationRole } from '../model/notification-templates';
import { CreateDialog } from './CreateDialog';
import { DetailPanel, type DetailProblem } from './DetailPanel';
import { ListPanel, type ListFilters } from './ListPanel';
import { RetireDialog } from './RetireDialog';
import { ReviewDialog } from './ReviewDialog';

type Load = { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; status: number; message: string } | { kind: 'config' };
type Dialog = 'create' | 'review' | 'retire' | null;
const ROLE = ['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'] as const;

function roleOf(value: string | undefined): NotificationRole {
  return (ROLE as readonly string[]).includes(value ?? '') ? (value as NotificationRole) : 'viewer';
}

export function ConnectedPage() {
  const layout = useLayout();
  const navigate = useNavigate();
  const params = useParams<{ templateId?: string }>();
  const templateId = params.templateId ?? null;
  const actions = useMemo(() => createNotificationTemplateActions(), []);
  const [role, setRole] = useState<NotificationRole | null>(null);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [items, setItems] = useState<OpsNotificationTemplate[]>([]);
  const [filters, setFilters] = useState<ListFilters>({ kind: '', locale: '', status: '' });
  const [detail, setDetail] = useState<OpsNotificationTemplateDetail | null>(null);
  const [detailLoad, setDetailLoad] = useState<Load>({ kind: 'loading' });
  const [problem, setProblem] = useState<DetailProblem | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [dialogProblem, setDialogProblem] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 5_000);
    return () => clearTimeout(timer);
  }, [toast]);

  // 세션에서 역할·계정을 읽는다. 읽지 못하면 가장 좁은 viewer로 두고, 실제 허용은 서버가 다시 본다
  useEffect(() => {
    if (!ensureConsoleApi()) {
      setLoad({ kind: 'config' });
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const { getMyOpsAuthSession } = await import('@peaket/api-client/endpoints/ops');
        const r = await getMyOpsAuthSession();
        const data = r.data as { role?: string; adminAccountId?: string };
        if (alive) {
          setRole(roleOf(data.role));
          setAccountId(data.adminAccountId ?? null);
        }
      } catch {
        if (alive) setRole('viewer');
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const loadList = useCallback(async () => {
    const { listOpsNotificationTemplates } = await import('@peaket/api-client/endpoints/ops');
    const r = await listOpsNotificationTemplates({
      limit: 100,
      ...(filters.kind.trim() !== '' ? { kind: filters.kind.trim() } : {}),
      ...(filters.locale !== '' ? { locale: filters.locale as OpsNotificationTemplate['locale'] } : {}),
      ...(filters.status !== '' ? { status: filters.status as OpsNotificationTemplate['status'] } : {}),
    });
    setItems((r.data as { items?: OpsNotificationTemplate[] }).items ?? []);
  }, [filters]);

  useEffect(() => {
    if (!role) return;
    let alive = true;
    setLoad({ kind: 'loading' });
    void (async () => {
      try {
        await loadList();
        if (alive) setLoad({ kind: 'ready' });
      } catch (e) {
        const p = (typeof e === 'object' && e !== null ? e : {}) as { status?: number; type?: string };
        if (alive) setLoad({ kind: 'error', status: p.status ?? 0, message: notificationProblem({ status: p.status ?? 0, ...(p.type ? { type: p.type } : {}) }) });
      }
    })();
    return () => {
      alive = false;
    };
  }, [role, loadList]);

  const loadDetail = useCallback(async () => {
    if (!templateId) {
      setDetail(null);
      return;
    }
    setDetailLoad({ kind: 'loading' });
    try {
      const { getOpsNotificationTemplate } = await import('@peaket/api-client/endpoints/ops');
      const r = await getOpsNotificationTemplate(templateId);
      setDetail(r.data as OpsNotificationTemplateDetail);
      setDetailLoad({ kind: 'ready' });
      setProblem(null);
    } catch (e) {
      const p = (typeof e === 'object' && e !== null ? e : {}) as { status?: number; type?: string };
      const status = p.status ?? 0;
      setDetail(null);
      setDetailLoad({ kind: 'error', status, message: notificationProblem({ status, ...(p.type ? { type: p.type } : {}) }) });
    }
  }, [templateId]);

  useEffect(() => {
    if (role) void loadDetail();
  }, [role, loadDetail]);

  const reload = useCallback(async () => {
    await Promise.all([loadList().catch(() => undefined), loadDetail().catch(() => undefined)]);
  }, [loadList, loadDetail]);

  /**
   * 동작 하나를 보내고 결과를 화면 자리에 나눠 담는다. 성공하면 알림을 띄우고 목록·상세를 다시 읽는다.
   * 대화상자에서 연 동작(close)의 오류는 대화상자 안에, 그 밖의 오류는 화면 위에 둔다.
   */
  const run = async (fn: () => Promise<ActionResult<OpsNotificationTemplate>>, done: string, close = true): Promise<OpsNotificationTemplate | undefined> => {
    setBusy(true);
    setProblem(null);
    if (close) setDialogProblem(null);
    const out = await fn();
    setBusy(false);
    if (out.kind === 'done') {
      setToast(done);
      if (close) setDialog(null);
      await reload();
      return out.value;
    }
    if (out.kind === 'problem') {
      if (close && dialog) setDialogProblem(out.message);
      else setProblem({ status: out.status, message: out.message });
    } else if (out.kind === 'invalid') {
      if (close && dialog) setDialogProblem(out.message);
      else setProblem({ status: 422, message: out.message });
    } else if (out.kind === 'busy') {
      setToast('같은 요청을 처리하고 있습니다. 잠시만 기다려 주세요.');
    } else if (out.kind === 'config') {
      setLoad({ kind: 'config' });
    }
    return undefined;
  };

  if (load.kind === 'config' || !opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <div className="widget-body t-sm">관제 API 주소가 설정되지 않아 알림 템플릿 화면을 부를 수 없습니다. 빌드의 PEAKET_OPS_API_ORIGIN을 확인해 주세요.</div>
      </section>
    );
  }

  const title = detail ? undefined : '알림 템플릿 관리';

  return (
    <div className="col" style={{ gap: 16 }}>
      {title ? (
        <div className="page-head">
          <div className="col" style={{ gap: 4 }}>
            <h1>알림 템플릿 관리</h1>
            <p className="t-sm muted">코드에 있는 문안 판을 장부에 올리고, 내부 검토·제공자 심사·활성 상태를 관리합니다. 문안 수정은 코드 변경과 배포로 합니다.</p>
          </div>
        </div>
      ) : null}
      {toast ? (
        <div className="banner banner-info" role="status">
          {toast}
        </div>
      ) : null}
      {load.kind === 'error' ? (
        <div className="banner banner-warning" role="alert">
          {load.message}
          {load.status === 401 ? (
            <span>
              {' '}
              <a href="/login">로그인</a>
            </span>
          ) : null}
        </div>
      ) : null}

      {templateId ? (
        <>
          {detailLoad.kind === 'loading' && !detail ? <p className="muted">템플릿을 불러오는 중…</p> : null}
          {detailLoad.kind === 'error' ? (
            <div className="banner banner-warning" role="alert">
              {detailLoad.message}
              <span>
                {' '}
                <button className="btn btn-ghost btn-sm" type="button" onClick={() => navigate('/notifications/templates')}>
                  목록으로
                </button>
              </span>
            </div>
          ) : null}
          {detail ? (
            <DetailPanel
              role={role ?? 'viewer'}
              layout={layout as NotificationLayout}
              accountId={accountId}
              detail={detail}
              busy={busy}
              problem={problem}
              onBack={() => navigate('/notifications/templates')}
              onReview={() => {
                setDialogProblem(null);
                setDialog('review');
              }}
              onSubmit={() => void run(() => actions.submit(detail.templateId), '제공자에 제출했습니다. 심사 결과는 [상태 새로 고침]으로 확인합니다.', false)}
              onRefresh={() => void run(() => actions.refresh(detail.templateId), '제공자 상태를 새로 읽었습니다.', false)}
              onActivate={() => void run(() => actions.activate(detail.templateId), '활성했습니다. 새 작업부터 이 판으로 갑니다.', false)}
              onRetire={() => {
                setDialogProblem(null);
                setDialog('retire');
              }}
            />
          ) : null}
        </>
      ) : (
        <>
          {load.kind === 'loading' && items.length === 0 ? <p className="muted">알림 템플릿을 불러오는 중…</p> : null}
          <ListPanel known={load.kind === 'ready'} role={role ?? 'viewer'} layout={layout as NotificationLayout} items={items} filters={filters} onFilters={setFilters} onOpen={(id) => navigate(`/notifications/templates/${id}`)} onCreate={() => setDialog('create')} />
        </>
      )}

      {dialog === 'create' ? (
        <CreateDialog
          busy={busy}
          problem={dialogProblem}
          onClose={() => setDialog(null)}
          onCreate={(draft) => {
            void (async () => {
              const created = await run(() => actions.create(draft), '등록했습니다. cs_lead 내부 검토를 기다립니다.');
              if (created) navigate(`/notifications/templates/${created.templateId}`);
            })();
          }}
        />
      ) : null}

      {dialog === 'review' && detail ? (
        <ReviewDialog
          title={`${detail.kind} · ${detail.locale} · v${detail.version}`}
          busy={busy}
          problem={dialogProblem}
          onClose={() => setDialog(null)}
          onConfirm={(input) => void run(() => actions.review(detail.templateId, input), input.decision === 'APPROVED' ? '내부 검토를 승인했습니다. 제공자에 제출할 수 있습니다.' : '반려했습니다. 판이 DRAFT로 돌아갔습니다.')}
        />
      ) : null}

      {dialog === 'retire' && detail ? (
        <RetireDialog
          title={`${detail.kind} · ${detail.locale} · v${detail.version}`}
          busy={busy}
          problem={dialogProblem}
          onClose={() => setDialog(null)}
          onConfirm={(input) => void run(() => actions.retire(detail.templateId, input), input.emergency ? '긴급 중지했습니다. 문자 대체·이메일·웹 푸시로 보냅니다.' : '폐기했습니다. 새 작업은 다른 판으로 갑니다.')}
        />
      ) : null}
    </div>
  );
}
