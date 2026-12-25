// SCR-068 연결 화면: 대기실 공지 템플릿·파트너 긴급 공지·홈 구성을 실제 계약 API로 읽고 쓴다(F-03-5, OPS-410).
// 역할은 서버(GET /v1/ops/auth/sessions/me)에서 읽는다. viewer는 홈 구성 보기만, 휴대폰은 세 탭 모두 보기만 한다.
// 시험은 REST 경계를 대역으로 바꾼다. 재인증은 템플릿 승인(APPROVAL)에만 쓴다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { opsApiAvailable } from '@/shared/api';
import { noticeTemplatesChanged, noticeTemplatesQuery } from '@/shared/api/notice-templates-query';
import { failureOf } from '@/shared/api/ops-read';
import { saleReviewsQuery } from '@/shared/api/sale-reviews-query';
import { useOpsSession } from '@/shared/api/session-query';
import { useGridColumns, useLayout } from '@/shared/lib/layout';
import { PhoneScopeCard } from '@/shared/ui/PhoneScopeCard';
import { homeLayoutView, type HomeLayoutView } from '../model/home-layout';
import { createNoticeActions } from '../model/notice-actions';
import { homeLayoutQuery } from '../model/notice-queries';
import { usePartnerNotices } from '../model/use-partner-notices';
import {
  missingLanguages,
  noticeProblem,
  noticeTabs,
  type NoticeRole,
  type NoticeTab,
  type NoticeTexts,
} from '../model/notices';
import { NoticeTabs } from './connected/NoticeTabs';
import { TemplateTable, type TemplateRow } from './connected/TemplateTable';
import { TemplateEditor, type TemplateDraft } from './connected/TemplateEditor';
import { PartnerNoticePanel } from './connected/PartnerNoticePanel';
import { HomeLayoutPanel } from './connected/HomeLayoutPanel';

const EMPTY_TEXTS: NoticeTexts = { ko: '', en: '', ja: '', zh: '' };
const NEW_TEMPLATE: TemplateDraft = { templateId: '', title: '', texts: EMPTY_TEXTS };

function roleTab(role: NoticeRole, asked: string | null): NoticeTab {
  const tabs = noticeTabs(role);
  return asked === 'templates' || asked === 'partner' || asked === 'home' ? (tabs.includes(asked) ? asked : tabs[0]!) : tabs[0]!;
}

export function ConnectedPage() {
  const layout = useLayout();
  const columns = useGridColumns();
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  // 역할은 서버 세션에서. 읽지 못하면 viewer로 본다(서버가 권한을 막는다)
  const { result: session } = useOpsSession();
  const signedRole = session?.kind === 'session' ? session.session.role : null;
  const role: NoticeRole | null = session === null ? null : signedRole === 'commander' || signedRole === 'operator' ? signedRole : 'viewer';
  const tab = roleTab(role ?? 'viewer', params.get('tab'));
  const canRead = role !== null && opsApiAvailable();
  const templatesRead = useQuery({ ...noticeTemplatesQuery(), enabled: canRead && tab === 'templates' });
  const templates = (templatesRead.data?.items ?? []) as TemplateRow[];
  const [templateDraft, setTemplateDraft] = useState<TemplateDraft | null>(null);
  const homeRead = useQuery({ ...homeLayoutQuery, enabled: canRead && tab === 'home' });
  /** 판매 승인 목록(홈 구성 공연 ID를 고칠 때 다시 판정하는 데 쓴다, TR-07) */
  const approvedRead = useQuery({ ...saleReviewsQuery('APPROVED'), enabled: canRead && tab === 'home' });
  const approvedProductionIds = useMemo(() => (approvedRead.data?.items ?? []).flatMap((i) => (i.productionId ? [i.productionId] : [])), [approvedRead.data]);
  /** 고치는 중인 홈 구성. 서버에서 새로 받을 때마다 그 판에서 다시 시작한다 */
  const [homeView, setHomeView] = useState<HomeLayoutView | null>(null);
  const [homeReason, setHomeReason] = useState('');
  const [homeProblem, setHomeProblem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reauthOpen, setReauthOpen] = useState(false);
  const reauthResolve = useRef<((token: string | null) => void) | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const notify = useCallback((text: string) => {
    clearTimeout(toastTimer.current);
    setToast(text);
    toastTimer.current = setTimeout(() => setToast(null), 5000);
  }, []);

  const askReauth = useCallback(
    () =>
      new Promise<string | null>((resolve) => {
        reauthResolve.current = resolve;
        setReauthOpen(true);
      }),
    [],
  );

  const actions = useMemo(() => (role ? createNoticeActions({ role, layout, reauth: askReauth }) : null), [role, layout, askReauth]);

  const partner = usePartnerNotices({
    actions,
    active: canRead && tab === 'partner',
    onSent: () => notify('파트너 긴급 공지를 접수했습니다. 전달되면 발송 이력에 파트너 수가 적힙니다.'),
  });
  // 홈 구성과 승인 목록은 사람이 열거나 [다시 불러오기]를 누를 때, 게시한 때만 새로 온다(저절로 다시 묻지 않아 고치던 값을 덮지 않는다)
  const { data: homeLayout, dataUpdatedAt: homeReadAt } = homeRead;
  const { data: approvedPage, dataUpdatedAt: approvedReadAt } = approvedRead;
  useEffect(() => {
    if (homeLayout && approvedPage) setHomeView(homeLayoutView(homeLayout, { nowMs: Date.now(), approvedProductionIds }));
  }, [homeLayout, homeReadAt, approvedPage, approvedReadAt, approvedProductionIds]);
  const reloadHome = () => Promise.all([homeRead.refetch(), approvedRead.refetch()]);

  /** 지금 탭이 기다리는 읽기 */
  const tabReads = { templates: [templatesRead], partner: [partner.read], home: [homeRead, approvedRead] }[tab];
  const failure = tabReads.find((read) => read.isLoadingError)?.error ?? null;
  const isLoading = failure === null && tabReads.some((read) => read.isPending);

  const changeTab = (next: NoticeTab) => {
    const sp = new URLSearchParams(params);
    sp.set('tab', next);
    setParams(sp, { replace: true });
    setError(null);
    setTemplateDraft(null);
  };

  const reloadTemplates = () => noticeTemplatesChanged(client);

  const saveTemplate = async () => {
    if (!actions || !templateDraft) return;
    setBusy(true);
    setError(null);
    const existing = templates.find((t) => t.templateId === templateDraft.templateId);
    const out = existing ? await actions.updateTemplate({ ...existing, version: existing.version ?? 1 }, templateDraft) : await actions.createTemplate(templateDraft);
    setBusy(false);
    if (out.kind === 'done') {
      setTemplateDraft(null);
      notify('저장했습니다. commander가 승인하면 운영 명령 7에서 고를 수 있습니다.');
      await reloadTemplates();
    } else if (out.kind === 'problem') {
      setError(out.message);
      if (out.status === 412) await reloadTemplates();
    } else if (out.kind === 'invalid' || out.kind === 'blocked') {
      setError('message' in out ? out.message : out.reason);
    }
  };

  const approveTemplate = async (row: TemplateRow) => {
    if (!actions) return;
    setBusy(true);
    setError(null);
    const out = await actions.approveTemplate({ ...row, version: row.version ?? 1 });
    setBusy(false);
    if (out.kind === 'done') {
      notify('승인했습니다. 이제 운영 명령 7에서 고를 수 있습니다.');
      await reloadTemplates();
    } else if (out.kind === 'problem') {
      setError(out.message);
      if (out.status === 412) await reloadTemplates();
    } else if (out.kind === 'invalid' || out.kind === 'blocked') {
      setError('message' in out ? out.message : out.reason);
    }
  };

  const publishHome = async () => {
    if (!actions || !homeView) return;
    setBusy(true);
    setHomeProblem(null);
    const out = await actions.publishHomeLayout(homeView, homeReason);
    setBusy(false);
    if (out.kind === 'done') {
      setHomeReason('');
      notify('홈에 게시했습니다. 1분 안에 반영됩니다 [가정].');
      // 게시의 답이 새 판을 준다
      if (out.value) client.setQueryData(homeLayoutQuery.queryKey, out.value as typeof homeLayout);
    } else if (out.kind === 'problem') {
      setHomeProblem(out.message);
      // 새로 읽기도 실패하면 화면은 지금 값을 그대로 둔다
      if (out.status === 412) await reloadHome();
    } else if (out.kind === 'invalid') {
      setHomeProblem(out.message);
    }
  };

  const uploadBanner = async (index: number, file: File) => {
    if (!actions || !homeView) return;
    setBusy(true);
    const out = await actions.uploadBanner(file);
    setBusy(false);
    if (out.kind === 'done') {
      const imageId = out.value?.imageId ?? '';
      setHomeView({ ...homeView, banners: homeView.banners.map((b, i) => (i === index ? { ...b, imageId } : b)) });
      notify('배너 이미지를 올렸습니다.');
    } else if (out.kind === 'problem' || out.kind === 'invalid') {
      setHomeProblem(out.message);
    }
  };

  if (!opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <div className="widget-body t-sm">관제 API 주소가 설정되지 않아 공지 화면을 부를 수 없습니다. 빌드의 PEAKET_OPS_API_ORIGIN을 확인해 주세요.</div>
      </section>
    );
  }

  const tabs = role ? noticeTabs(role) : (['home'] as NoticeTab[]);
  const phone = layout === 'phone';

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
      <NoticeTabs tabs={tabs} active={tab} onChange={changeTab} />
      {error ? (
        <p className="hint" role="alert">
          {error}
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

      {tab === 'templates' ? (
        <div className="col" style={{ gap: 16 }} role="tabpanel" id="np-templates" aria-labelledby="nt-templates">
          {phone ? <PhoneScopeCard title="템플릿 작성·승인" /> : null}
          <div className="grid-12" style={{ rowGap: 16, alignItems: 'start' }}>
            <div className="span-7">
              <TemplateTable
                role={phone ? 'viewer' : (role ?? 'viewer')}
                items={templates}
                known={templatesRead.data !== undefined}
                onEdit={(row) => setTemplateDraft({ templateId: row.templateId, title: row.title, texts: { ...EMPTY_TEXTS, ...row.texts } })}
                onNew={() => setTemplateDraft({ ...NEW_TEMPLATE, texts: { ...EMPTY_TEXTS } })}
                onApprove={(row) => void approveTemplate(row)}
                busy={busy}
              />
            </div>
            <div className="span-5">
              {templateDraft && !phone ? (
                <TemplateEditor
                  role={role ?? 'viewer'}
                  layout={layout}
                  draft={templateDraft}
                  onChange={setTemplateDraft}
                  onSave={() => void saveTemplate()}
                  onClose={() => setTemplateDraft(null)}
                  busy={busy}
                />
              ) : null}
            </div>
          </div>
          {templateDraft && !phone && missingLanguages(templateDraft.texts).length ? (
            <p className="hint">네 언어(ko·en·ja·zh)가 모두 있어야 commander가 승인할 수 있습니다.</p>
          ) : null}
        </div>
      ) : null}

      {tab === 'partner' ? (
        <div role="tabpanel" id="np-partner" aria-labelledby="nt-partner">
          <PartnerNoticePanel
            role={role ?? 'viewer'}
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
          {homeView ? (
            <HomeLayoutPanel
              role={role ?? 'viewer'}
              layout={layout}
              columns={columns}
              view={homeView}
              approval={{ approvedProductionIds }}
              reason={homeReason}
              onChange={setHomeView}
              onReason={setHomeReason}
              onPublish={() => void publishHome()}
              onUpload={(index, file) => void uploadBanner(index, file)}
              onReload={() => void reloadHome()}
              busy={busy}
              problem={homeProblem}
            />
          ) : (
            <p className="muted">{failure ? '홈 구성을 받지 못했습니다.' : '홈 구성을 불러오는 중…'}</p>
          )}
        </div>
      ) : null}

      <ReauthDialog
        open={reauthOpen}
        act="APPROVAL"
        title="템플릿을 승인합니다"
        description="승인하면 운영 명령 7에서 이 템플릿을 고를 수 있습니다. 비밀번호와 인증 앱의 6자리 코드를 넣고, 이어서 뜨는 패스키 창에서 확인해 주세요."
        onDone={(token) => {
          reauthResolve.current?.(token);
          reauthResolve.current = null;
          setReauthOpen(false);
        }}
        onClose={() => {
          reauthResolve.current?.(null);
          reauthResolve.current = null;
          setReauthOpen(false);
        }}
      />
    </div>
  );
}
