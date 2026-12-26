// SCR-064 관리 계정·세션 연결 화면(F-02-? BOT-152, d5 §7.12, authz-matrix §6.1).
// 실제 경로(/accounts)는 이 화면이 ops-svc 관리 계정 API로 목록·상세·권한 이력·초대·역할 변경·세션 강제 종료를 한다.
// 디자인 보드(ui/board-*.tsx)는 미리보기(?state=)에만 남기고 Page가 갈라 그린다.
// 역할은 서버 세션(GET /v1/ops/auth/sessions/me)에서 읽는다. viewer·CS 두 역할은 이 화면을 쓰지 않는다.
// 쓰기 머리: 역할 변경 PUT은 If-Match(상세 응답 ETag)와 X-Reauth-Token(act PERMISSION_CHANGE), 초대 POST는 X-Reauth-Token과
// Idempotency-Key를 쓰고, 세션 강제 종료 DELETE는 둘 다 쓰지 않는다(계약 그대로, guidelines §7·§12).
// 이 파일은 목록과 고른 계정을 잇기만 한다. 계정 하나의 처리는 AccountWorkspace와 그 대화상자들이 갖는다.
import { useState } from 'react';
import { useLayout } from '@/shared/lib/layout';
import { useAccountDesk } from '../model/use-account-desk';
import { useAccountList } from '../model/use-account-list';
import { useAccountsAccess } from '../model/use-accounts-access';
import { usePermissionReauth } from '../model/use-permission-reauth';
import { usePromoterOptions } from '../model/use-promoter-options';
import { useToast } from '../model/use-toast';
import { AccountListPanel } from './AccountListPanel';
import { AccountWorkspace } from './AccountWorkspace';
import { AccountsAccessNotice } from './AccountsAccessNotice';
import { InviteDialog } from './InviteDialog';
import { ReauthDialog } from './ReauthDialog';

export function ConnectedPage() {
  const isDesktop = useLayout() === 'desktop';
  const { access, actor, errorText } = useAccountsAccess();
  const { toast, notify } = useToast();
  const reauth = usePermissionReauth();
  const desk = useAccountDesk({ actor, reauth, notify });
  const { promoters, promoterName } = usePromoterOptions({ enabled: access === 'ok', notify });
  const list = useAccountList(access === 'ok');
  const [isInviteOpen, setInviteOpen] = useState(false);

  if (access !== 'ok') return <AccountsAccessNotice access={access} role={actor?.role} errorText={errorText} />;

  // 데스크톱만 좌우로 나눈다. 태블릿·휴대폰은 목록 아래에 상세를 쌓는다
  const listSpan = isDesktop ? 'span-8' : 'span-12';
  const detailSpan = isDesktop ? 'span-4' : 'span-12';

  return (
    <>
      <div className="row between wrap" style={{ alignItems: 'flex-end', gap: 24 }}>
        <div className="col" style={{ gap: 4 }}>
          <h1 className="t-xl">관리 계정·세션</h1>
          <p className="t-sm muted">운영자·CS와 파트너의 관리 계정을 초대하고 역할·지정·세션을 관리합니다. 권한 부여·변경·말소 내역은 3년 보관합니다.</p>
        </div>
        <button className="btn btn-primary" type="button" onClick={() => setInviteOpen(true)} disabled={!desk.canWrite}>
          <i className="ic ic-plus" aria-hidden="true" />
          초대 보내기
        </button>
      </div>

      <div className="tabs" role="tablist" aria-label="계정 종류" style={{ marginTop: 16 }}>
        {(['OPS', 'PARTNER'] as const).map((g) => (
          <button
            key={g}
            className={`tab ${list.group === g ? 'is-active' : ''}`}
            type="button"
            role="tab"
            aria-selected={list.group === g}
            aria-controls="acc-panel"
            onClick={() => list.openGroup(g)}
          >
            {g === 'OPS' ? '운영자·CS' : '파트너 계정'}
          </button>
        ))}
      </div>

      <div className="grid-12" id="acc-panel" role="tabpanel" style={{ rowGap: 16, alignItems: 'start', marginTop: 16 }}>
        <div className={`${listSpan} col`} style={{ gap: 16 }}>
          <AccountListPanel list={list} actorId={actor?.accountId} promoterName={promoterName} notify={notify} />
        </div>
        <aside className={`${detailSpan} col`} style={{ gap: 16 }}>
          <section className="widget" aria-labelledby="acc-detail-h">
            <div className="widget-head">
              <h2 className="t-sm fw-b" id="acc-detail-h">
                계정 상세
              </h2>
            </div>
            {list.selectedId === null ? (
              <p className="t-sm muted" style={{ padding: 16 }}>
                왼쪽에서 계정을 고르세요.
              </p>
            ) : (
              <AccountWorkspace key={list.selectedId} accountId={list.selectedId} actor={actor} promoterName={promoterName} desk={desk} />
            )}
          </section>
        </aside>
      </div>

      {isInviteOpen ? (
        <InviteDialog
          actorRole={actor?.role ?? ''}
          promoters={promoters}
          desk={desk}
          onClose={() => setInviteOpen(false)}
          onInvited={(account) => {
            setInviteOpen(false);
            list.openGroup(account.group, account.adminAccountId);
          }}
        />
      ) : null}
      {/* 작업 대화상자 위에 겹치도록 그 뒤에 둔다 */}
      <ReauthDialog open={reauth.isOpen} target={reauth.target} onDone={reauth.finish} onClose={() => reauth.finish(null)} />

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
