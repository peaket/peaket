// SCR-073 연결 화면: 알림 템플릿 목록·상세·등록·내부 검토·제출·상태 새로 고침·활성·폐기를 계약 API로 부른다(ADR-0391).
// 역할은 서버 세션(GET /v1/ops/auth/sessions/me)에서 읽고, 화면 판정은 편의이며 서버가 다시 막는다.
// 이 계약에는 재인증(X-Reauth-Token)이 없으므로 재인증 대화상자를 쓰지 않는다.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router';
import type { OpsNotificationTemplate } from '@peaket/api-client/model';
import { opsApiAvailable } from '@/shared/api';
import { failureOf } from '@/shared/api/ops-read';
import { useOpsSession } from '@/shared/api/session-query';
import { useLayout } from '@/shared/lib/layout';
import { ScreenGuide } from '@/shared/ui/ScreenGuide';
import { loginHref } from '@/shared/lib/login-document';
import { createNotificationTemplateActions, type ActionResult } from '../model/actions';
import { notificationProblem, templateTitle, type NotificationRole } from '../model/notification-templates';
import { templateChanged, templateQuery, templatesQuery } from '../model/template-queries';
import { ConfirmDialog } from './ConfirmDialog';
import { CreateDialog } from './CreateDialog';
import { DetailPanel, type DetailProblem } from './DetailPanel';
import { ListPanel, NO_FILTERS, type ListFilters } from './ListPanel';
import { RetireDialog } from './RetireDialog';
import { ReviewDialog } from './ReviewDialog';

type Dialog = 'create' | 'review' | 'submit' | 'activate' | 'retire' | null;
const ROLE = ['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'] as const;

function roleOf(value: string | undefined): NotificationRole {
  return (ROLE as readonly string[]).includes(value ?? '') ? (value as NotificationRole) : 'viewer';
}

interface ReadFailureProps {
  failure: { status: number; type?: string };
  text: string;
  onRetry(): void;
  children?: ReactNode;
}

/** 읽기의 실패. 없는 것과 권한 없음은 다시 시도해도 같으므로 그 까닭을 적는다 */
function ReadFailure({ failure, text, onRetry, children }: ReadFailureProps) {
  const isKnown = failure.status === 401 || failure.status === 403 || failure.status === 404;
  return (
    <div className="banner banner-warning" role="alert">
      <div className="banner-body">
        {isKnown ? notificationProblem(failure) : text} {failure.status === 401 ? <a className="link" href={loginHref()}>로그인</a> : null}
      </div>
      <button className="btn btn-outline btn-sm" type="button" onClick={onRetry}>
        다시 시도
      </button>
      {children}
    </div>
  );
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
  const [filters, setFilters] = useState<ListFilters>(NO_FILTERS);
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

  const list = useQuery({
    ...templatesQuery({
      ...(filters.kind !== '' ? { kind: filters.kind } : {}),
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

  /** 대화상자를 열 때마다 앞 대화상자의 오류를 지운다 */
  const openDialog = (next: Exclude<Dialog, null>) => {
    setDialogProblem(null);
    setDialog(next);
  };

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
        <div className="widget-body t-sm">관제 서버 주소가 설정되지 않아 알림 템플릿을 불러올 수 없습니다.</div>
      </section>
    );
  }

  const title = detail ? undefined : '알림 템플릿 관리';

  return (
    <div className="col" style={{ gap: 16 }}>
      {title ? (
        <div className="page-head">
          <div className="col page-head-text" style={{ gap: 4 }}>
            <h1>알림 템플릿 관리</h1>
            <p className="t-sm muted">카카오 알림톡은 카카오가 미리 심사한 문구만 보낼 수 있습니다. 어떤 문구가 어느 심사 단계에 있는지 보고 다음 단계로 넘기는 곳입니다.</p>
          </div>
        </div>
      ) : null}
      {title ? (
        <ScreenGuide
          title="알림 문구는 어떤 차례로 쓰이게 되나요?"
          intro="여기서 다루는 것은 카카오 알림톡으로 보내는 두 가지 알림(예매 확정, 회차 취소)뿐입니다. 문자, 이메일, 앱 알림의 문구는 심사가 필요 없어 이 목록에 없습니다."
          steps={[
            { title: '초안', text: '개발자가 새 문구를 배포한 뒤 운영자가 등록합니다. 고치려면 새 버전을 만듭니다.' },
            { title: '내부 검토', text: 'CS 책임자가 광고 표현, 빠진 안내, 개인정보 같은 10가지를 확인합니다.' },
            { title: '카카오 심사', text: '운영자나 총괄 책임자가 카카오에 심사를 요청합니다. 보통 며칠 걸리고, 반려되면 사유가 보입니다.' },
            { title: '사용 중', text: '심사를 통과하면 요청한 사람이 아닌 총괄 책임자가 사용을 시작합니다. 앞 버전은 지난 버전이 됩니다.' },
          ]}
        >
          <p className="muted">사용을 시작하면 1분 안에 새 알림톡이 그 문구로 나갑니다. 그 전에 접수된 알림은 앞 문구로 나갑니다.</p>
        </ScreenGuide>
      ) : null}
      {toast ? (
        <div className="banner banner-info desk-notice" role="status">
          <div className="banner-body">{toast}</div>
        </div>
      ) : null}
      {listFailure ? (
        <ReadFailure failure={listFailure} text="알림 템플릿 목록을 불러오지 못했습니다" onRetry={() => void list.refetch()} />
      ) : null}

      {templateId ? (
        <>
          {detailRead.isPending ? <p className="muted">템플릿을 불러오는 중…</p> : null}
          {detailFailure ? (
            <ReadFailure failure={detailFailure} text="템플릿을 불러오지 못했습니다. 다시 시도해 주세요" onRetry={() => void detailRead.refetch()}>
              <button className="btn btn-ghost btn-sm" type="button" onClick={() => navigate('/notifications/templates')}>
                목록으로
              </button>
            </ReadFailure>
          ) : null}
          {detail ? (
            <DetailPanel
              role={role ?? 'viewer'}
              layout={layout}
              accountId={accountId}
              detail={detail}
              busy={busy}
              problem={problem}
              onBack={() => navigate('/notifications/templates')}
              onReview={() => openDialog('review')}
              onSubmit={() => openDialog('submit')}
              onRefresh={() => void run(() => actions.refresh(detail.templateId), '카카오 상태를 새로 읽었습니다.', false)}
              onActivate={() => openDialog('activate')}
              onRetire={() => openDialog('retire')}
            />
          ) : null}
        </>
      ) : (
        <>
          {list.isPending ? <p className="muted">알림 템플릿을 불러오는 중…</p> : null}
          <ListPanel
            known={list.data !== undefined}
            hasMore={Boolean(list.data?.nextCursor)}
            role={role ?? 'viewer'}
            layout={layout}
            items={items}
            filters={filters}
            onFilters={setFilters}
            onOpen={(id) => navigate(`/notifications/templates/${id}`)}
            onCreate={() => openDialog('create')}
          />
        </>
      )}

      {dialog === 'create' ? (
        <CreateDialog
          busy={busy}
          problem={dialogProblem}
          onClose={() => setDialog(null)}
          onCreate={(draft) => {
            void (async () => {
              const created = await run(() => actions.create(draft), '등록했습니다. CS 책임자 내부 검토를 기다립니다.');
              if (created) navigate(`/notifications/templates/${created.templateId}`);
            })();
          }}
        />
      ) : null}

      {dialog === 'review' && detail ? (
        <ReviewDialog
          title={templateTitle(detail)}
          busy={busy}
          problem={dialogProblem}
          onClose={() => setDialog(null)}
          onConfirm={(input) => void run(() => actions.review(detail.templateId, input), input.decision === 'APPROVED' ? '내부 검토를 승인했습니다. 카카오에 심사를 요청할 수 있습니다.' : '반려했습니다. 버전이 초안으로 돌아갔습니다.')}
        />
      ) : null}

      {dialog === 'submit' && detail ? (
        <ConfirmDialog
          title={`${templateTitle(detail)}을 카카오에 심사 요청할까요?`}
          confirmLabel="제출"
          busy={busy}
          problem={dialogProblem}
          onClose={() => setDialog(null)}
          onConfirm={() => void run(() => actions.submit(detail.templateId), '카카오에 심사를 요청했습니다. 심사 결과는 [상태 새로 고침]으로 확인합니다.')}
        >
          <p>카카오가 문안을 심사합니다. 낸 문안은 고칠 수 없고, 고치려면 새 버전을 등록해야 합니다.</p>
        </ConfirmDialog>
      ) : null}

      {dialog === 'activate' && detail ? (
        <ConfirmDialog
          title={`${templateTitle(detail)}을 사용할까요?`}
          confirmLabel="사용 시작"
          busy={busy}
          problem={dialogProblem}
          onClose={() => setDialog(null)}
          onConfirm={() => void run(() => actions.activate(detail.templateId), '이 버전을 사용 중으로 바꿨습니다.')}
        >
          <p>사용을 시작하면 v{detail.version}이 사용 중이 되고, 지금 쓰는 버전은 지난 버전이 됩니다.</p>
        </ConfirmDialog>
      ) : null}

      {dialog === 'retire' && detail ? (
        <RetireDialog
          title={templateTitle(detail)}
          busy={busy}
          problem={dialogProblem}
          onClose={() => setDialog(null)}
          onConfirm={(input) => void run(() => actions.retire(detail.templateId, input), input.emergency ? '긴급 중지했습니다. 문자 대체·이메일·웹 푸시로 보냅니다.' : '폐기했습니다. 이 버전은 더 쓰지 않습니다.')}
        />
      ) : null}
    </div>
  );
}
