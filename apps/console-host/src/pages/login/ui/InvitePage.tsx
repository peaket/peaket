// SCR-028 운영자·CS 초대 수락(/invite#token=, d5 §7.1 '초대 수락', openapi /v1/ops/auth/invitation-*, POL-020). 셸 없이 가운데 카드.
// 비밀번호 → 인증 앱 → 패스키 → 복구 코드 확인. 마쳐도 세션은 생기지 않아 로그인 화면으로 보낸다.
import { consoleRoleLabel } from '@peaket/ds/console-roles';
import { Link } from 'react-router';
import { useDocumentTitle } from '@/shared/lib/title';
import { useInviteFlow } from '../model/use-invite-flow';
import { useCompleteStep, usePasskeyStep, usePasswordStep, useTotpStep } from '../model/use-invite-steps';
import { AuthCard, AuthState, FieldError } from './AuthCard';
import { InviteCompleteStep } from './InviteCompleteStep';
import { InvitePasskeyStep } from './InvitePasskeyStep';
import { InvitePasswordStep } from './InvitePasswordStep';
import { InviteStepper } from './InviteStepParts';
import { InviteTotpStep } from './InviteTotpStep';

export function InvitePage() {
  const flow = useInviteFlow();
  const passwordStep = usePasswordStep(flow);
  const completeStep = useCompleteStep(flow);
  const totpStep = useTotpStep(flow, completeStep.setCodes);
  const passkeyStep = usePasskeyStep(flow);
  useDocumentTitle('운영자 초대 수락');

  const { view, stage, invitee, busy, error } = flow;
  if (view.kind === 'done') {
    return (
      <AuthCard titleId="iv-t">
        <AuthState id="iv-t" tone="success" icon="ic-check" title="계정을 활성화했습니다" text="방금 정한 비밀번호와 인증 앱 코드로 로그인해 주세요" />
        <Link className="btn btn-primary btn-lg btn-block" to="/login">
          로그인
        </Link>
      </AuthCard>
    );
  }
  if (view.kind === 'ended') {
    return (
      <AuthCard titleId="iv-t" alert>
        <AuthState id="iv-t" tone="danger" icon="ic-lock" title="초대를 이어 갈 수 없습니다" text={view.text} />
        <Link className="btn btn-secondary btn-lg btn-block" to="/login">
          로그인 화면으로
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard titleId="iv-t" maxWidth={480}>
      <div className="col" style={{ gap: 6 }}>
        <h1 className="t-xl" id="iv-t">
          운영자 초대 수락
        </h1>
        <p className="t-sm muted">
          {invitee ? `${invitee.emailMasked} 계정의 관제 콘솔 초대입니다(역할 ${consoleRoleLabel(invitee.role) ?? '확인 필요'}). ` : ''}초대 링크는 24시간 동안 한 번 쓸 수 있습니다.
        </p>
      </div>

      {view.kind === 'opening' ? <Opening error={error} busy={busy} onRetry={() => void flow.open()} /> : null}

      {stage ? <InviteStepper current={stage} /> : null}
      {stage === 'PASSWORD' ? <InvitePasswordStep step={passwordStep} error={error} busy={busy} /> : null}
      {stage === 'TOTP' ? <InviteTotpStep step={totpStep} error={error} busy={busy} /> : null}
      {stage === 'PASSKEY' && invitee ? <InvitePasskeyStep step={passkeyStep} isRequired={invitee.passkeyRequired} error={error} busy={busy} /> : null}
      {stage === 'COMPLETE' ? <InviteCompleteStep step={completeStep} error={error} busy={busy} /> : null}
    </AuthCard>
  );
}

function Opening({ error, busy, onRetry }: { error: string | null; busy: boolean; onRetry: () => void }) {
  if (!error) return <p className="t-sm muted" role="status">초대를 확인하고 있습니다…</p>;
  return (
    <>
      <FieldError id="iv-e" text={error} />
      <button className="btn btn-secondary btn-lg btn-block" type="button" disabled={busy} onClick={onRetry}>
        다시 시도
      </button>
    </>
  );
}
