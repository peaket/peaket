// 초대 수락 3단계: 패스키 등록. 역할에 따라 나중으로 미룰 수 있다.
import type { PasskeyStep } from '../model/use-invite-steps';
import { FieldError } from './AuthCard';
import { StepHeading, type InviteStepProps } from './InviteStepParts';

export interface InvitePasskeyStepProps extends InviteStepProps<PasskeyStep> {
  isRequired: boolean;
}

export function InvitePasskeyStep({ step, isRequired, error, busy }: InvitePasskeyStepProps) {
  return (
    <section className="col" style={{ gap: 16 }}>
      <div className="col" style={{ gap: 6 }}>
        <StepHeading>패스키 등록</StepHeading>
        <p className="t-sm muted">위험 명령과 승인을 할 때 한 번 더 확인하는 데 씁니다. 패스키는 인증 앱을 대신하지 않습니다.</p>
      </div>
      <div className="banner banner-info">
        <i className="ic ic-key" aria-hidden="true" />
        <div className="banner-body">
          {isRequired ? '이 역할은 이 단계를 마쳐야 계정이 활성화됩니다.' : '이 역할은 패스키 없이도 계정을 켤 수 있습니다.'}
        </div>
      </div>
      <FieldError id="iv-e" text={error} />
      <button className="btn btn-primary btn-lg btn-block" type="button" disabled={busy} onClick={step.register}>
        <i className="ic ic-key" aria-hidden="true" />
        {busy ? '패스키 창에서 확인해 주세요…' : '패스키 등록'}
      </button>
      {isRequired ? null : (
        <button className="btn btn-text" type="button" disabled={busy} onClick={step.skip}>
          나중에 등록
        </button>
      )}
    </section>
  );
}
