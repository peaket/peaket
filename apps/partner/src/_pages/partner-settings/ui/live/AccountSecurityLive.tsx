'use client';
// SCR-020 '내 계정'의 보안과 로그인 기기의 실제 판(d5 §6.1 ⑦, F-07-13, ADR-0519).
// - 비밀번호는 지금 비밀번호를 함께 받아 바꾸고 재인증을 따로 하지 않는다. 폼은 누를 때 띄우되, 첫 화면이 붙은 뒤 미리 받아 둔다(docs/frontend.md §5.8).
// - 인증 앱·패스키·복구 코드·로그인 기기는 재인증(ACCOUNT_SECURITY) 뒤에 바꾼다. 패스키가 있는 계정만 패스키까지 확인한다(ReauthDialog의 withPasskey).
// - 복구 코드와 인증 앱 QR·설정 키는 이 부품 상태에만 두고 창을 닫으면 지운다.
import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { totpSetupOf, type TotpSetup } from '@/features/totp-setup';
import {
  beginPartnerTotpEnrollment,
  deletePartnerAuthSession,
  recreatePartnerRecoveryCodes,
} from '@/shared/api/partner-live';
import { isProblem } from '@/shared/api/problem';
import { signedInDevicesQuery, securitySettingsQuery } from '@/shared/api/queries/account';
import { PASSWORD_HINT } from '@/shared/lib/password-rules';
import { ErrorCard, LoadingCard } from '@/shared/ui/Async';
import { accountSecurityView, deviceRowActions, deviceSessionsView } from '../../model/account-live';
import { SecurityRow } from '../SecurityRow';
import { PasskeyRow } from './PasskeyRow';
import { ReauthDialog } from './ReauthDialog';
import { RecoveryCodesDialog, TotpDialog } from './TotpDialogs';

const loadChangePassword = () => import('@/features/change-password');
const ChangePasswordDialog = dynamic(() => loadChangePassword().then((m) => m.ChangePasswordDialog), { ssr: false });

type OpenDialog =
  | { kind: 'password' }
  | { kind: 'totp-reauth' }
  | { kind: 'totp'; setup: TotpSetup }
  | { kind: 'recovery-reauth' }
  | { kind: 'device-reauth'; sessionId: string };

export function AccountSecurityLive() {
  const queryClient = useQueryClient();
  // 다시 읽는 동안과 다시 읽지 못했을 때에도 줄을 그대로 둔다
  const summary = useQuery(securitySettingsQuery);
  const sessions = useQuery(signedInDevicesQuery);
  const view = summary.data ? accountSecurityView(summary.data) : null;
  const devices = sessions.data ? deviceSessionsView(sessions.data, Date.now()) : [];
  const rereadDevices = () => void queryClient.invalidateQueries({ queryKey: signedInDevicesQuery.queryKey });
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const close = () => setDialog(null);
  const passkeyCount = view?.passkeyCount ?? 0;

  useEffect(() => {
    // 실패하면 누를 때 다시 받는다
    loadChangePassword().catch(() => undefined);
  }, []);

  /** 새 복구 코드를 보이고, 요약의 '남은 코드'도 맞춘다(IR13-05) */
  function showNewCodes(codes: string[]) {
    close();
    setRecoveryCodes(codes);
    void queryClient.invalidateQueries({ queryKey: securitySettingsQuery.queryKey });
  }

  async function beginTotp(reauthToken: string) {
    const { otpauthUri } = await beginPartnerTotpEnrollment(reauthToken);
    const setup = await totpSetupOf(otpauthUri);
    if (setup === null) throw new Error('등록 주소에서 설정 키를 읽지 못했다');
    setDialog({ kind: 'totp', setup });
  }

  async function endDevice(sessionId: string, reauthToken: string) {
    try {
      await deletePartnerAuthSession(sessionId, reauthToken);
    } catch (e) {
      // 이미 끝난 로그인이다. 목록만 맞추면 된다
      if (!(isProblem(e) && e.status === 404 && e.type === 'session-not-found')) throw e;
    }
    close();
    rereadDevices();
  }

  return (
    <div className="col" style={{ gap: 16 }}>
      <section className="card col px-6 pb-1.5 pt-5 max-md:px-4 max-md:pb-1 max-md:pt-4" aria-labelledby="h-sec-live">
        <h2 className="t-lg" id="h-sec-live" style={{ paddingBottom: 14 }}>
          보안
        </h2>
        {summary.isPending ? <LoadingCard label="보안 설정을 불러오는 중입니다" /> : null}
        {summary.isError ? <ErrorCard error={summary.error} onRetry={() => void summary.refetch()} fallback="보안 설정을 불러오지 못했습니다" /> : null}
        {view ? (
          <>
            <SecurityRow
              title="비밀번호"
              action={
                <button className="btn btn-outline btn-sm" type="button" aria-haspopup="dialog" onClick={() => setDialog({ kind: 'password' })}>
                  비밀번호 바꾸기
                </button>
              }
            >
              <p className="t-xs muted">{PASSWORD_HINT}</p>
            </SecurityRow>
            <SecurityRow
              title="인증 앱"
              action={
                <button className="btn btn-outline btn-sm" type="button" aria-haspopup="dialog" onClick={() => setDialog({ kind: 'totp-reauth' })}>
                  인증 앱 다시 등록
                </button>
              }
            >
              <p className="t-sm">{view.totpText}</p>
              <p className="t-xs muted">로그인할 때마다 인증 앱의 6자리 코드를 씁니다</p>
            </SecurityRow>
            <PasskeyRow knownCount={passkeyCount} />
            <SecurityRow
              title="복구 코드"
              action={
                <button className="btn btn-outline btn-sm" type="button" aria-haspopup="dialog" onClick={() => setDialog({ kind: 'recovery-reauth' })}>
                  다시 만들기
                </button>
              }
            >
              <p className="t-sm">{view.recoveryText}</p>
              <p className="t-xs muted">인증 앱을 쓸 수 없을 때 코드 하나를 한 번 씁니다</p>
            </SecurityRow>
          </>
        ) : null}
      </section>

      <section className="card col px-6 pb-1.5 pt-5 max-md:px-4 max-md:pb-1 max-md:pt-3.5" aria-labelledby="h-dev-live">
        <div className="row between" style={{ paddingBottom: 14 }}>
          <h2 className="t-lg" id="h-dev-live">
            로그인 기기
          </h2>
          <span className="t-sm muted">최대 {view?.sessionLimit ?? 2}대</span>
        </div>
        {sessions.isPending ? <LoadingCard label="로그인 기기를 불러오는 중입니다" /> : null}
        {sessions.isError ? <ErrorCard error={sessions.error} onRetry={() => void sessions.refetch()} fallback="로그인 기기를 불러오지 못했습니다" /> : null}
        {sessions.isSuccess && devices.length === 0 ? <p className="t-sm muted">지금 로그인한 기기만 있습니다</p> : null}
        {devices.map((d) => {
          const { canLogout, canEndOtherLogins } = deviceRowActions(d);
          const askEnd = () => setDialog({ kind: 'device-reauth', sessionId: d.sessionId });
          return (
            <div key={d.sessionId} className="row" style={{ gap: 12, padding: d.current ? '14px 0' : '10px 0', borderTop: '1px solid var(--border)' }}>
              <i className={`ic ${d.current ? 'ic-monitor' : 'ic-tablet'} muted`} aria-hidden="true" />
              <span className={d.current ? 't-sm fw-b grow' : 't-sm grow'}>
                {d.label} · {d.lastActiveText}
              </span>
              {canEndOtherLogins ? (
                <button className="btn btn-outline btn-sm" type="button" aria-haspopup="dialog" onClick={askEnd}>
                  이 기기의 다른 로그인 끝내기
                </button>
              ) : null}
              {canLogout ? (
                <button className="btn btn-outline btn-sm" type="button" aria-haspopup="dialog" onClick={askEnd}>
                  로그아웃
                </button>
              ) : null}
            </div>
          );
        })}
      </section>

      {dialog?.kind === 'password' ? (
        <ChangePasswordDialog
          onClose={close}
          onChanged={() => {
            close();
            rereadDevices();
          }}
        />
      ) : null}
      {dialog?.kind === 'totp-reauth' ? (
        <ReauthDialog
          before="보안 설정을 바꾸기 전에"
          passkeyCount={passkeyCount}
          run={beginTotp}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === 'totp' ? <TotpDialog setup={dialog.setup} onConfirmed={showNewCodes} onClose={close} /> : null}
      {dialog?.kind === 'recovery-reauth' ? (
        <ReauthDialog
          before="보안 설정을 바꾸기 전에"
          passkeyCount={passkeyCount}
          run={async (reauthToken) => showNewCodes((await recreatePartnerRecoveryCodes(reauthToken)).recoveryCodes)}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === 'device-reauth' ? (
        <ReauthDialog before="다른 기기를 로그아웃하기 전에" passkeyCount={passkeyCount} run={(reauthToken) => endDevice(dialog.sessionId, reauthToken)} onClose={close} />
      ) : null}
      {recoveryCodes.length > 0 ? <RecoveryCodesDialog recoveryCodes={recoveryCodes} onClose={() => setRecoveryCodes([])} /> : null}
    </div>
  );
}
