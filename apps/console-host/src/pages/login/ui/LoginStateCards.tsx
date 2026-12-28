// 로그인·TOTP 밖의 상태 카드(잠금·보호 잠금·역할 없음). 보드 SCR-028의 같은 이름 상태를 옮겼다.
import { useState, type ReactNode } from 'react';
import { useHostStore } from '@/features/preview-host';
import { endOpsSession } from '@/shared/api/session';
import { LOGIN_MESSAGES } from '../model/login';
import type { LoginFlow } from '../model/use-login-flow';
import { useUnlockLink } from '../model/use-unlock-link';
import { LoginBrand } from './LoginBrand';

const RESENT_TEXT = '잠긴 계정이면 업무 이메일로 새 해제 링크를 보냈습니다. 30분 동안 한 번 쓸 수 있고 앞서 받은 링크는 쓸 수 없습니다.';
const LOCK_LINK_TEXT = '업무 이메일로 잠금 해제 링크를 보냈습니다. 링크는 30분 동안 한 번 쓸 수 있습니다. 지났으면 다시 받으세요.';
const PROTECT_TEXT = '잠긴 동안에는 비밀번호와 인증 앱 코드로 로그인할 수 없습니다. 운영자가 본인인지 확인한 뒤 보내는 재초대 이메일의 링크로만 다시 계정을 엽니다.';
const MINUTE_SECONDS = 60;

interface StateCardProps {
  tone: 'danger' | 'warning';
  title: string;
  message: string;
  children?: ReactNode;
}

function StateCard({ tone, title, message, children }: StateCardProps) {
  return (
    <main className="col" id="main-login" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20, padding: '48px 24px' }}>
      <section className="card" role="alert" aria-labelledby="st-t" style={{ width: '100%', maxWidth: 440, padding: 32, display: 'flex', flexDirection: 'column', gap: 20, boxShadow: 'var(--shadow-lg)' }}>
        <LoginBrand />
        <div className="state" style={{ padding: '12px 0 0', gap: 14 }}>
          <span className={`state-icon is-${tone}`}>
            <i className={tone === 'warning' ? 'ic ic-user' : 'ic ic-lock'} aria-hidden="true" />
          </span>
          <h1 className="t-xl" id="st-t">{title}</h1>
          <p className="t-sm muted">{message}</p>
        </div>
        {children}
      </section>
    </main>
  );
}

function OtherAccountButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="btn btn-secondary btn-lg btn-block" type="button" onClick={onClick}>다른 계정으로 로그인</button>
  );
}

export function LockedCard({ flow }: { flow: LoginFlow }) {
  const resend = useUnlockLink(flow, RESENT_TEXT);
  const message = flow.problem?.text ?? LOGIN_MESSAGES.lockedTimed;
  const waitSeconds = flow.problem?.retryAfterSeconds ?? 0;

  // 남은 시간이 있으면 이 브라우저만 막힌 것이라 해제 링크로 풀리지 않는다. 없으면 계정이 잠긴 것이다(ADR-0571)
  const isOnlyThisBrowser = waitSeconds > 0;
  if (isOnlyThisBrowser) {
    const wait = waitSeconds >= MINUTE_SECONDS ? `약 ${Math.ceil(waitSeconds / MINUTE_SECONDS)}분` : `${waitSeconds}초`;
    return (
      <StateCard tone="danger" title="잠시 뒤 다시 로그인하세요" message={`${message} ${wait} 뒤에 다시 시도할 수 있습니다.`}>
        <OtherAccountButton onClick={flow.restart} />
      </StateCard>
    );
  }
  return (
    <StateCard tone="danger" title="계정이 잠겼습니다" message={message}>
      <p className="t-sm muted">{LOCK_LINK_TEXT}</p>
      <button className="btn btn-outline btn-lg btn-block" type="button" aria-disabled={flow.busy ? 'true' : undefined} onClick={() => void resend()}>
        해제 링크 다시 받기
      </button>
      {flow.linkNote ? <p className="t-sm" role="status">{flow.linkNote}</p> : null}
      <OtherAccountButton onClick={flow.restart} />
    </StateCard>
  );
}

export function ProtectedCard({ flow }: { flow: LoginFlow }) {
  return (
    <StateCard tone="danger" title="계정이 잠겼습니다" message={flow.problem?.text ?? LOGIN_MESSAGES.lockedProtect}>
      <p className="t-sm muted">{PROTECT_TEXT}</p>
      <OtherAccountButton onClick={flow.restart} />
    </StateCard>
  );
}

export function NoRoleCard({ flow }: { flow: LoginFlow }) {
  const setSession = useHostStore((s) => s.setSession);

  const [hasFailed, setFailed] = useState(false);

  /** 서버 세션이 끝난 것을 확인했을 때만 처음 로그인 카드로 간다(ADR-0508 결정 4) */
  const logout = async () => {
    if (flow.busy) return;
    flow.setBusy(true);
    setFailed(false);
    try {
      await endOpsSession();
      setSession(null);
      flow.restart();
    } catch {
      setFailed(true);
    } finally {
      flow.setBusy(false);
    }
  };

  return (
    <StateCard tone="warning" title="관제 역할이 없는 계정입니다" message={flow.problem?.text ?? LOGIN_MESSAGES.noRole}>
      <button className="btn btn-secondary btn-lg btn-block" type="button" aria-disabled={flow.busy ? 'true' : undefined} onClick={logout}>
        <i className="ic ic-logout" aria-hidden="true" />
        {hasFailed ? '다시 시도' : '로그아웃'}
      </button>
      {hasFailed ? <p className="t-sm" role="alert">로그아웃하지 못했습니다. 아직 로그인된 상태입니다.</p> : null}
    </StateCard>
  );
}
