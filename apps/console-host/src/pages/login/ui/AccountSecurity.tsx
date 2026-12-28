// 내 계정(/me)의 비밀번호·인증 앱·복구 코드·로그인한 기기(SCR-028, d5 §7.1, FR-028, POL-020, ADR-0602).
// 비밀번호는 지금 비밀번호를 함께 받아 바꾸고, 나머지는 재인증(ACCOUNT_SECURITY) 뒤에 바꾼다. 재인증 토큰은 받은 자리에서 한 번 쓰고 두지 않는다.
// 설정 키와 복구 코드는 이 부품의 상태에만 있고 창을 닫으면 지운다.
import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { beginTotp, endDevice, recreateRecoveryCodes, securityChanged, securityFailureText, securitySettingsQuery, signedInDevicesQuery, type DeviceView } from '../model/account-security';
import { passkeysQuery } from '../model/passkeys';
import type { TotpEnrollment } from '../model/totp-setup';
import { PasswordDialog, RecoveryCodesDialog, TotpDialog } from './AccountSecurityDialogs';

type Job = { kind: 'totp' } | { kind: 'recovery' } | { kind: 'device'; device: DeviceView };
type Flow = { kind: 'idle' } | { kind: 'password' } | { kind: 'reauth'; job: Job } | { kind: 'working' } | { kind: 'totp'; enrollment: TotpEnrollment } | { kind: 'codes'; codes: string[] };
interface Notice {
  text: string;
  isError: boolean;
}

const IDLE: Flow = { kind: 'idle' };
const CHANGED_PASSWORD = '비밀번호를 바꿨습니다. 이 계정의 다른 로그인은 모두 끝났습니다';
const KEPT_TOTP = '인증 앱을 바꾸지 않았습니다. 지금 인증 앱을 그대로 쓰세요';

const endTextOf = ({ name, isCurrent }: DeviceView) => (isCurrent ? '이 기기의 다른 로그인 끊기' : `${name} 로그인 끊기`);

function reauthTitleOf(job: Job): string {
  if (job.kind === 'totp') return '인증 앱을 다시 등록하기 전에 다시 인증해 주세요';
  if (job.kind === 'recovery') return '복구 코드를 다시 만들기 전에 다시 인증해 주세요';
  return job.device.isCurrent ? '이 기기의 다른 로그인을 끊기 전에 다시 인증해 주세요' : `'${job.device.name}' 로그인을 끊기 전에 다시 인증해 주세요`;
}

export function AccountSecurity() {
  const queryClient = useQueryClient();
  const settings = useQuery(securitySettingsQuery);
  const devices = useQuery(signedInDevicesQuery);
  // 패스키 줄과 같은 목록이다. 패스키가 있는지 모르면 재인증에서 무엇을 물을지 정할 수 없다
  const { data: passkeys } = useQuery(passkeysQuery);
  const [flow, setFlow] = useState<Flow>(IDLE);
  const [notice, setNotice] = useState<Notice | null>(null);
  const canReauth = passkeys !== undefined && flow.kind !== 'working';

  function end(next: Notice | null) {
    setFlow(IDLE);
    setNotice(next);
    void securityChanged(queryClient);
  }

  function start(next: Flow) {
    setNotice(null);
    setFlow(next);
  }

  function showCodes(codes: string[]) {
    setFlow({ kind: 'codes', codes });
    void securityChanged(queryClient);
  }

  async function run(job: Job, reauthToken: string) {
    setFlow({ kind: 'working' });
    try {
      if (job.kind === 'totp') return setFlow({ kind: 'totp', enrollment: await beginTotp(reauthToken) });
      if (job.kind === 'recovery') return showCodes(await recreateRecoveryCodes(reauthToken));
      await endDevice(job.device.sessionId, reauthToken);
      end({ text: job.device.isCurrent ? '이 기기의 다른 로그인을 끊었습니다' : `'${job.device.name}' 로그인을 끊었습니다`, isError: false });
    } catch (e) {
      end({ text: securityFailureText(e, job.kind), isError: true });
    }
  }

  const reauthButton = (text: string, job: Job, label?: string) => (
    <button className="btn btn-outline btn-sm" type="button" aria-haspopup="dialog" aria-label={label} aria-disabled={!canReauth || undefined} onClick={canReauth ? () => start({ kind: 'reauth', job }) : undefined}>
      {text}
    </button>
  );

  return (
    <>
      <Row
        title="비밀번호"
        hint="15자 이상이면 되고 문자 조합 규칙은 없습니다. 바꾸면 이 계정의 다른 로그인은 모두 끝납니다."
        action={
          <button className="btn btn-outline btn-sm" type="button" aria-haspopup="dialog" onClick={() => start({ kind: 'password' })}>
            비밀번호 바꾸기
          </button>
        }
      />
      {settings.data ? (
        <>
          <Row title="인증 앱" hint="로그인할 때마다 인증 앱의 6자리 코드를 씁니다." action={reauthButton('인증 앱 다시 등록', { kind: 'totp' })}>
            <p className="t-sm">{settings.data.totpRegistered ? '등록됨' : '등록되지 않음'}</p>
          </Row>
          <Row title="복구 코드" hint="인증 앱을 쓸 수 없을 때 코드 하나를 한 번 씁니다." action={reauthButton('복구 코드 다시 만들기', { kind: 'recovery' })}>
            <p className="t-sm">남은 복구 코드 {settings.data.recoveryCodesRemaining}개</p>
          </Row>
        </>
      ) : (
        <Reading what="보안 설정" isError={settings.isError} onRetry={() => void settings.refetch()} />
      )}
      <Row title="로그인한 기기" hint="한 계정은 두 곳까지 로그인할 수 있습니다. 모르는 기기가 있으면 끊고 비밀번호를 바꿔 주세요.">
        {devices.data ? (
          <ul className="col" style={{ gap: 6 }}>
            {devices.data.map((d) => (
              <li key={d.sessionId} className="row between wrap" style={{ gap: 10 }}>
                <span className="t-sm grow break-all">
                  {d.name} · {d.isCurrent ? '지금 이 기기' : `마지막 활동 ${d.lastActiveText}`}
                  {d.otherLogins > 0 ? ` · 다른 로그인 ${d.otherLogins}개` : ''}
                </span>
                {!d.isCurrent || d.otherLogins > 0 ? reauthButton(d.isCurrent ? '다른 로그인 끊기' : '끊기', { kind: 'device', device: d }, endTextOf(d)) : null}
              </li>
            ))}
          </ul>
        ) : (
          <Reading what="로그인한 기기" isError={devices.isError} onRetry={() => void devices.refetch()} />
        )}
      </Row>
      {flow.kind === 'working' ? (
        <p className="t-sm muted" role="status">
          처리하고 있습니다…
        </p>
      ) : null}
      {notice ? (
        <p className="t-sm" role={notice.isError ? 'alert' : 'status'} style={notice.isError ? { color: 'var(--danger)' } : undefined}>
          {notice.text}
        </p>
      ) : null}

      {flow.kind === 'password' ? <PasswordDialog onChanged={() => end({ text: CHANGED_PASSWORD, isError: false })} onClose={() => setFlow(IDLE)} /> : null}
      {flow.kind === 'reauth' ? (
        <ReauthDialog
          open
          act="ACCOUNT_SECURITY"
          hasPasskey={(passkeys?.length ?? 0) > 0}
          title={reauthTitleOf(flow.job)}
          description={passkeys?.length ? '비밀번호와 인증 앱의 6자리 코드를 넣고, 이어서 뜨는 창에서 등록한 패스키로 확인해 주세요.' : '비밀번호와 인증 앱의 6자리 코드를 넣어 주세요.'}
          onDone={(reauthToken) => void run(flow.job, reauthToken)}
          onClose={() => setFlow(IDLE)}
        />
      ) : null}
      {flow.kind === 'totp' ? (
        <TotpDialog enrollment={flow.enrollment} onConfirmed={showCodes} onOver={(text) => end({ text, isError: true })} onClose={() => end({ text: KEPT_TOTP, isError: false })} />
      ) : null}
      {flow.kind === 'codes' ? <RecoveryCodesDialog codes={flow.codes} onClose={() => setFlow(IDLE)} /> : null}
    </>
  );
}

function Row({ title, hint, action, children }: { title: string; hint: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="row between wrap" style={{ gap: 8 }}>
        <h3 className="t-md">{title}</h3>
        {action}
      </div>
      {children}
      <p className="t-xs muted">{hint}</p>
    </div>
  );
}

function Reading({ what, isError, onRetry }: { what: string; isError: boolean; onRetry: () => void }) {
  if (!isError) {
    return (
      <p className="t-sm muted" role="status">
        {what} 정보를 불러오는 중입니다…
      </p>
    );
  }
  return (
    <div className="row wrap" role="alert" style={{ gap: 8 }}>
      <span className="t-sm">{what} 정보를 불러오지 못했습니다</span>
      <button className="btn btn-outline btn-sm" type="button" aria-label={`${what} 다시 불러오기`} onClick={onRetry}>
        다시 시도
      </button>
    </div>
  );
}
