// SCR-073 연결 화면: 알림 템플릿 목록·상세·등록·내부 검토·제출·상태 새로 고침·활성·폐기를 계약 API로 부른다(ADR-0391).
// 역할은 서버 세션(GET /v1/ops/auth/sessions/me)에서 읽고, 화면 판정은 편의이며 서버가 다시 막는다.
// 이 계약에는 재인증(X-Reauth-Token)이 없으므로 재인증 대화상자를 쓰지 않는다.
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router';
import type { OpsNotificationTemplate } from '@peaket/api-client/model';
import { opsApiAvailable } from '@/shared/api';
import { failureOf } from '@/shared/api/ops-read';
import { useOpsSession } from '@/shared/api/session-query';
import { useLayout } from '@/shared/lib/layout';
import { createNotificationTemplateActions, type ActionResult } from '../model/actions';
import { notificationProblem, type NotificationLayout, type NotificationRole } from '../model/notification-templates';
import { templateChanged, templateQuery, templatesQuery } from '../model/template-queries';
import { CreateDialog } from './CreateDialog';
import { DetailPanel, type DetailProblem } from './DetailPanel';
import { ListPanel, type ListFilters } from './ListPanel';
import { RetireDialog } from './RetireDialog';
import { ReviewDialog } from './ReviewDialog';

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
  const client = useQueryClient();
  // 역할·계정은 서버 세션에서 읽는다. 읽지 못하면 가장 좁은 viewer로 두고, 실제 허용은 서버가 다시 본다
  const { result: session } = useOpsSession();
  const role = session ? roleOf(session.kind === 'session' ? session.session.role : undefined) : null;
  const accountId = session?.kind === 'session' ? session.session.adminAccountId || null : null;
  const [filters, setFilters] = useState<ListFilters>({ kind: '', locale: '', status: '' });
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

  const kind = filters.kind.trim();
  const list = useQuery({
    ...templatesQuery({
      ...(kind !== '' ? { kind } : {}),
      ...(filters.locale !== '' ? { locale: filters.locale as OpsNotificationTemplate['locale'] } : {}),
      ...(filters.status !== '' ? { status: filters.status as OpsNotificationTemplate['status'] } : {}),
    }),
    enabled: role !== null && !templateId,
  });
  const items = list.data?.items ?? [];
  const listFailure = list.isLoadingError ? failureOf(list.error) : null;
  const detailRead = useQuery({ ...templateQuery(templateId ?? ''), enabled: role !== null && templateId !== null });
  const detail = detailRead.data ?? null;
  const detailFailure = detailRead.isLoadingError ? failureOf(detailRead.error) : null;

  // 다른 템플릿을 열면 앞 템플릿에서 난 오류를 지운다
  useEffect(() => setProblem(null), [templateId]);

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
      await templateChanged(client, templateId);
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
    }
    return undefined;
  };

  if (!opsApiAvailable()) {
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
      {listFailure ? (
        <div className="banner banner-warning" role="alert">
          {notificationProblem(listFailure)}
          {listFailure.status === 401 ? (
            <span>
              {' '}
              <a href="/login">로그인</a>
            </span>
          ) : null}
        </div>
      ) : null}

      {templateId ? (
        <>
          {detailRead.isPending ? <p className="muted">템플릿을 불러오는 중…</p> : null}
          {detailFailure ? (
            <div className="banner banner-warning" role="alert">
              {notificationProblem(detailFailure)}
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
          {list.isPending ? <p className="muted">알림 템플릿을 불러오는 중…</p> : null}
          <ListPanel known={list.data !== undefined} role={role ?? 'viewer'} layout={layout as NotificationLayout} items={items} filters={filters} onFilters={setFilters} onOpen={(id) => navigate(`/notifications/templates/${id}`)} onCreate={() => setDialog('create')} />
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
