// 초대 수락 2단계: 인증 앱 등록. 설정 키와 QR은 확인 코드가 맞으면 지운다(model/use-invite-steps.ts).
import type { FormEvent } from 'react';
import type { TotpStep } from '../model/use-invite-steps';
import { FieldError } from './AuthCard';
import { StepHeading, StepSubmit, type InviteStepProps } from './InviteStepParts';
import { TotpSetup } from './TotpSetup';

export type InviteTotpStepProps = InviteStepProps<TotpStep>;

export function InviteTotpStep({ step, error, busy }: InviteTotpStepProps) {
  const { enrollment } = step;
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    step.submit();
  };

  return (
    <form className="col" style={{ gap: 16 }} onSubmit={onSubmit}>
      <div className="col" style={{ gap: 6 }}>
        <StepHeading>인증 앱 등록</StepHeading>
        <p className="t-sm muted">휴대폰의 인증 앱으로 QR을 찍고, 앱에 새로 생긴 6자리 코드를 아래 칸에 넣습니다.</p>
      </div>
      {enrollment ? (
        <TotpSetup enrollment={enrollment} />
      ) : (
        <p className="t-sm muted" role="status">{busy ? '등록 정보를 만드는 중…' : '등록 정보를 받지 못했습니다.'}</p>
      )}
      {!enrollment && !busy ? (
        <button className="btn btn-secondary" type="button" onClick={step.enrollAgain}>
          다시 받기
        </button>
      ) : null}
      <div className="banner banner-info">
        <i className="ic ic-info" aria-hidden="true" />
        <div className="banner-body">휴대폰으로 로그인해 승인할 예정이라면, 휴대폰을 잃을 때 인증 앱까지 함께 잃지 않도록 인증 앱은 다른 기기에 등록하기를 권합니다.</div>
      </div>
      <div className="field">
        <label className="label" htmlFor="iv-otp">
          인증 앱의 6자리 코드
        </label>
        <input className="otp-input" id="iv-otp" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={step.code} onChange={(e) => step.setCode(e.target.value)} aria-invalid={error ? 'true' : undefined} aria-describedby={error ? 'iv-e' : undefined} />
      </div>
      <FieldError id="iv-e" text={error} />
      <StepSubmit busy={busy || !enrollment}>인증 앱 등록하기</StepSubmit>
    </form>
  );
}
