'use client';
// SCR-020 ④ 파트너 초대 수락의 실제 판(/invite#token=, openapi /v1/partner/auth/invitation-*).
// 차례와 호출은 model/use-invite-acceptance.ts에서, 실패 갈래와 문구는 model/invite-live.ts에서, 단계 모양은 InviteSteps.tsx에서 맡고 여기는 무엇을 보일지 고른다.
// 로그인 화면으로는 보통 <a>로 문서를 새로 연다. 로그인 화면만 사람 확인의 외부 출처를 여는 CSP를 받는다(ADR-0519 결정 4, ADR-0455).
import { useEffect, useRef, type ReactNode } from 'react';
import { routes } from '@/shared/config/routes';
import { inviteFailureText, inviteStepNumber } from '../model/invite-live';
import { useInviteAcceptance } from '../model/use-invite-acceptance';
import { ResultBlock } from './AuthFrame';
import { InviteStepper } from './InviteStepper';
import { PasskeyStep, PasswordStep, RecoveryCodesStep, StepError, TotpStep } from './InviteSteps';

export function InviteLive() {
  const invite = useInviteAcceptance();
  const { view, invitee, busy, failure } = invite;
  const heading = useRef<HTMLHeadingElement>(null);

  const place = view.kind === 'step' ? view.stage : view.kind;
  useEffect(() => {
    // 단계나 끝 화면으로 바뀌면 새 제목으로 초점을 옮긴다. 누른 버튼이 사라져 초점을 잃지 않게 한다
    if (place !== 'opening') heading.current?.focus();
  }, [place]);

  if (view.kind === 'done') {
    return (
      <EndCard headingRef={heading}>
        <ResultBlock tone="success" icon="ic-check-circle" title="계정을 활성화했습니다" body="방금 만든 비밀번호와 인증 앱 코드로 로그인해 주세요" role="status" />
        <a className="btn btn-primary btn-lg btn-block" href={routes.login()}>
          로그인
        </a>
      </EndCard>
    );
  }

  if (view.kind === 'end') {
    const { title, body, canRestart } = view.end;
    return (
      <EndCard headingRef={heading}>
        <ResultBlock tone="neutral" icon="ic-mail" title={title} body={body} mutedBody />
        {canRestart ? (
          <button className="btn btn-primary btn-lg btn-block" type="button" onClick={invite.open}>
            처음부터 다시 하기
          </button>
        ) : null}
        <a className="btn btn-outline btn-lg btn-block" href={routes.login()}>
          로그인 화면으로 돌아가기
        </a>
      </EndCard>
    );
  }

  const stage = view.kind === 'step' ? view.stage : null;
  const error = failure ? inviteFailureText(failure, stage) : null;
  const common = { headingRef: heading, busy, error };

  return (
    <>
      <div className="col" style={{ gap: 4 }}>
        <h1 className="t-xl" id="iv-title">
          파트너 초대 수락
        </h1>
        <p className="t-sm muted">{invitee?.promoterName ? `${invitee.promoterName}의 ` : ''}파트너 콘솔 초대입니다. 초대 링크는 24시간 동안 한 번 쓸 수 있습니다.</p>
        {invitee ? (
          <p className="t-sm">
            초대받은 계정 <span className="fw-b">{invitee.emailMasked}</span>
            {invitee.roleLabel ? ` · ${invitee.roleLabel}` : ''}
          </p>
        ) : null}
      </div>

      {stage ? <InviteStepper current={inviteStepNumber(stage)} /> : null}

      {stage === null ? (
        error && !busy ? (
          <div className="col" style={{ gap: 16 }}>
            <StepError id="iv-open-e">{error}</StepError>
            <button className="btn btn-primary btn-lg btn-block" type="button" onClick={invite.open}>
              다시 시도
            </button>
          </div>
        ) : (
          <p className="t-sm muted" role="status">
            초대를 확인하고 있습니다
          </p>
        )
      ) : null}

      {stage === 'PASSWORD' ? <PasswordStep {...common} rejected={failure?.kind === 'password'} onSubmit={invite.submitPassword} /> : null}
      {stage === 'TOTP' ? <TotpStep {...common} setup={invite.setup} onReload={invite.reloadSetup} onSubmit={invite.confirmTotp} /> : null}
      {stage === 'PASSKEY' && invitee ? <PasskeyStep {...common} required={invitee.passkeyRequired} onRegister={invite.registerPasskey} onSkip={invite.skipPasskey} /> : null}
      {stage === 'COMPLETE' ? <RecoveryCodesStep {...common} codes={invite.recoveryCodes} onComplete={invite.activate} /> : null}
    </>
  );
}

function EndCard({ headingRef, children }: { headingRef: React.Ref<HTMLHeadingElement>; children: ReactNode }) {
  return (
    <div className="col" style={{ gap: 20 }}>
      <h1 className="t-xl" id="iv-title" ref={headingRef} tabIndex={-1} style={{ outline: 'none' }}>
        파트너 초대 수락
      </h1>
      {children}
    </div>
  );
}
