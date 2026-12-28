// SCR-064 관리 계정·세션 연결 화면(BOT-152, d5 §7.12, authz-matrix §6.1). /accounts와 /accounts/{계정 ID}가 함께 쓴다.
// 디자인 보드(ui/board-*.tsx)는 미리보기(?state=)에만 남기고 Page가 갈라 그린다.
// 역할은 서버 세션(GET /v1/ops/auth/sessions/me)에서 읽는다. viewer·CS 두 역할은 이 화면을 쓰지 않는다.
// 이 파일은 목록과 고른 계정을 잇기만 한다. 계정 하나의 처리는 AccountWorkspace와 그 대화상자들이 갖는다.
// 데스크톱은 둘을 나란히 두고, 태블릿·휴대폰은 목록을 먼저 보인 뒤 상세를 다음 화면으로 연다(d5 §3.9).
import { useState } from 'react';
import { Link } from 'react-router';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { BigScreenNote } from '@/features/screen-access';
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

export function ConnectedPage() {
  const layout = useLayout();
  const isDesktop = layout === 'desktop';
  const isPhone = layout === 'phone';
  const { access, actor, errorText } = useAccountsAccess();
  const { toast, notify } = useToast();
  const reauth = usePermissionReauth();
  const desk = useAccountDesk({ actor, reauth, notify });
  const promoters = usePromoterOptions({ enabled: access === 'ok' });
  const list = useAccountList({ enabled: access === 'ok', isDesktop });
  const [isInviteOpen, setInviteOpen] = useState(false);

  if (access !== 'ok') return <AccountsAccessNotice access={access} role={actor?.role} errorText={errorText} />;

  const { selectedId } = list;
  const isListShown = isDesktop || selectedId === null;
  const isDetailShown = isDesktop || selectedId !== null;

  return (
    <>
      <div className="row between wrap" style={{ alignItems: 'flex-end', gap: 24 }}>
        <div className="col" style={{ gap: 4 }}>
          <h1 className="t-xl">관리 계정·세션</h1>
          <p className="t-sm muted">운영자·CS와 파트너의 관리 계정을 초대하고 역할·지정·세션을 관리합니다. 권한 부여·변경·말소 내역은 3년 보관합니다.</p>
        </div>
        {isPhone ? null : (
          <button className="btn btn-primary" type="button" onClick={() => setInviteOpen(true)} disabled={!desk.canWrite}>
            <i className="ic ic-plus" aria-hidden="true" />
            초대 보내기
          </button>
        )}
      </div>
      {isPhone && isListShown ? <BigScreenNote what="초대 보내기" /> : null}

      {isListShown ? (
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
      ) : (
        <Link className="btn btn-text" to="/accounts" style={{ marginTop: 16 }}>
          <i className="ic ic-chevron-left" aria-hidden="true" />
          계정 목록
        </Link>
      )}

      <div className="grid-12" id="acc-panel" role={isListShown ? 'tabpanel' : undefined} style={{ rowGap: 16, alignItems: 'start', marginTop: 16 }}>
        {isListShown ? (
          <div className={`${isDesktop ? 'span-7' : 'span-12'} col`} style={{ gap: 16 }}>
            <AccountListPanel list={list} isPhone={isPhone} actorId={actor?.accountId} promoterName={promoters.nameOf} notify={notify} />
          </div>
        ) : null}
        {isDetailShown ? (
          <aside className={`${isDesktop ? 'span-5' : 'span-12'} col`} style={{ gap: 16 }}>
            <section className="widget" aria-labelledby="acc-detail-h">
              <div className="widget-head">
                <h2 className="t-sm fw-b" id="acc-detail-h">
                  계정 상세
                </h2>
              </div>
              {selectedId === null ? (
                <p className="t-sm muted" style={{ padding: 16 }}>
                  왼쪽에서 계정을 고르세요.
                </p>
              ) : (
                <AccountWorkspace
                  key={selectedId}
                  accountId={selectedId}
                  row={list.read.data?.find((a) => a.adminAccountId === selectedId)}
                  actor={actor}
                  isPhone={isPhone}
                  promoterName={promoters.nameOf}
                  desk={desk}
                />
              )}
            </section>
          </aside>
        ) : null}
      </div>

      {isInviteOpen ? (
        <InviteDialog
          actorRole={actor?.role ?? ''}
          promoters={promoters}
          desk={desk}
          onClose={() => setInviteOpen(false)}
          onInvited={(account) => {
            setInviteOpen(false);
            list.openInvited(account.adminAccountId, account.group);
          }}
        />
      ) : null}
      {/* 작업 대화상자 위에 겹치도록 그 뒤에 둔다 */}
      <ReauthDialog
        open={reauth.isOpen}
        act="PERMISSION_CHANGE"
        title="권한을 바꾸기 전에 다시 인증합니다"
        description={`${reauth.target} 작업을 기록하기 전에 비밀번호와 인증 앱 코드로 다시 인증하고, 등록한 패스키로 한 번 더 확인합니다. 재인증은 5분 동안 이 작업에 한 번 쓸 수 있습니다.`}
        onDone={reauth.finish}
        onClose={() => reauth.finish(null)}
      />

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
