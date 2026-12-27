// SCR-068 연결 화면: 대기실 공지 템플릿·파트너 긴급 공지·홈 구성을 실제 계약 API로 읽고 쓴다(F-03-5, OPS-410).
// 역할은 서버(GET /v1/ops/auth/sessions/me)에서 읽는다. viewer는 홈 구성 보기만, 휴대폰은 세 탭 모두 보기만 한다.
// 시험은 REST 경계를 대역으로 바꾼다. 재인증은 템플릿 승인(APPROVAL)에만 쓴다.
// 탭마다의 상태와 전송은 model/use-*(템플릿·파트너 공지·홈 구성)가 갖고, 이 파일은 역할과 탭을 정하고 배치한다.
import { useCallback, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { opsApiAvailable } from '@/shared/api';
import { failureOf } from '@/shared/api/ops-read';
import { useOpsSession } from '@/shared/api/session-query';
import { useGridColumns, useLayout } from '@/shared/lib/layout';
import { createNoticeActions } from '../model/notice-actions';
import { useApprovalReauth } from '../model/use-approval-reauth';
import { useHomeLayout } from '../model/use-home-layout';
import { useNoticeTemplates } from '../model/use-notice-templates';
import { usePartnerNotices } from '../model/use-partner-notices';
import { noticeProblem, noticeTabs, type NoticeRole, type NoticeTab } from '../model/notices';
import { HomeLayoutPanel } from './connected/HomeLayoutPanel';
import { NoticeTabs } from './connected/NoticeTabs';
import { PartnerNoticePanel } from './connected/PartnerNoticePanel';
import { TemplateTabPanel } from './connected/TemplateTabPanel';

const TOAST_MS = 5_000;

/** 역할은 서버 세션에서. 아직 모르면 null이고, 읽지 못하면 viewer로 본다(서버가 권한을 막는다) */
function roleOf(session: ReturnType<typeof useOpsSession>['result']): NoticeRole | null {
  if (session === null) return null;
  const role = session.kind === 'session' ? session.session.role : null;
  return role === 'commander' || role === 'operator' ? role : 'viewer';
}

/** 주소의 탭. 없거나 그 역할이 볼 수 없으면 첫 탭이다 */
function roleTab(role: NoticeRole, asked: string | null): NoticeTab {
  const tabs = noticeTabs(role);
  return tabs.find((tab) => tab === asked) ?? tabs[0]!;
}

export function ConnectedPage() {
  const layout = useLayout();
  const columns = useGridColumns();
  const [params, setParams] = useSearchParams();
  const role = roleOf(useOpsSession().result);
  const shownRole = role ?? 'viewer';
  const tab = roleTab(shownRole, params.get('tab'));
  const canRead = role !== null && opsApiAvailable();

  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const notify = useCallback((text: string) => {
    clearTimeout(toastTimer.current);
    setToast(text);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);

  const reauth = useApprovalReauth();
  const askReauth = reauth.ask;
  const actions = useMemo(() => (role ? createNoticeActions({ role, layout, reauth: askReauth }) : null), [role, layout, askReauth]);
  const templates = useNoticeTemplates({ actions, active: canRead && tab === 'templates', setBusy, notify });
  const partner = usePartnerNotices({
    actions,
    active: canRead && tab === 'partner',
    onSent: () => notify('파트너 긴급 공지를 접수했습니다. 전달되면 발송 이력에 파트너 수가 적힙니다.'),
  });
  const home = useHomeLayout({ actions, active: canRead && tab === 'home', setBusy, notify });

  /** 지금 탭이 기다리는 읽기 */
  const tabReads = { templates: [templates.read], partner: [partner.read], home: home.reads }[tab];
  const failure = tabReads.find((read) => read.isLoadingError)?.error ?? null;
  const isLoading = failure === null && tabReads.some((read) => read.isPending);

  const changeTab = (next: NoticeTab) => {
    const sp = new URLSearchParams(params);
    sp.set('tab', next);
    setParams(sp, { replace: true });
    templates.leave();
  };

  if (!opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <div className="widget-body t-sm">관제 API 주소가 설정되지 않아 공지 화면을 부를 수 없습니다. 빌드의 PEAKET_OPS_API_ORIGIN을 확인해 주세요.</div>
      </section>
    );
  }

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <h1>공지 관리</h1>
          <p className="t-sm muted">
            대기실 공지는 승인된 템플릿만 운영 명령 7로 띄웁니다. 파트너 긴급 공지는 1인이 보내고, 파트너 콘솔 알림함과 고른 채널로 갑니다.
          </p>
        </div>
      </div>
      <NoticeTabs tabs={role ? noticeTabs(role) : ['home']} active={tab} onChange={changeTab} />
      {templates.error ? (
        <p className="hint" role="alert">
          {templates.error}
        </p>
      ) : null}
      {toast ? (
        <div className="banner banner-info" role="status">
          {toast}
        </div>
      ) : null}
      {isLoading ? <p className="muted">불러오는 중…</p> : null}
      {failure ? (
        <div className="banner banner-warning" role="alert">
          {noticeProblem(failureOf(failure))}
        </div>
      ) : null}

      {tab === 'templates' ? <TemplateTabPanel role={shownRole} layout={layout} templates={templates} busy={busy} /> : null}

      {tab === 'partner' ? (
        <div role="tabpanel" id="np-partner" aria-labelledby="nt-partner">
          <PartnerNoticePanel
            role={shownRole}
            layout={layout}
            draft={partner.draft}
            onChange={partner.setDraft}
            onSend={partner.send}
            history={partner.history}
            known={partner.read.data !== undefined}
            busy={partner.busy}
            error={partner.problem}
          />
        </div>
      ) : null}

      {tab === 'home' ? (
        <div role="tabpanel" id="np-home" aria-labelledby="nt-home">
          {home.view ? (
            <HomeLayoutPanel
              role={shownRole}
              layout={layout}
              columns={columns}
              view={home.view}
              approval={{ approvedProductionIds: home.approvedProductionIds }}
              reason={home.reason}
              onChange={home.setView}
              onReason={home.setReason}
              onPublish={() => void home.publish()}
              onUpload={(index, file) => void home.uploadBanner(index, file)}
              onReload={() => void home.reload()}
              busy={busy}
              problem={home.problem}
            />
          ) : (
            <p className="muted">{failure ? '홈 구성을 받지 못했습니다.' : '홈 구성을 불러오는 중…'}</p>
          )}
        </div>
      ) : null}

      <ReauthDialog
        open={reauth.isOpen}
        act="APPROVAL"
        title="템플릿을 승인합니다"
        description="승인하면 운영 명령 7에서 이 템플릿을 고를 수 있습니다. 비밀번호와 인증 앱의 6자리 코드를 넣고, 이어서 뜨는 패스키 창에서 확인해 주세요."
        onDone={reauth.settle}
        onClose={() => reauth.settle(null)}
      />
    </div>
  );
}
