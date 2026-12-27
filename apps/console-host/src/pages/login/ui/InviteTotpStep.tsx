// 초대 수락 2단계: 인증 앱 등록. 설정 키와 QR은 확인 코드가 맞으면 지운다(model/use-invite-steps.ts).
import { useState, type FormEvent } from 'react';
import { copyText } from '@/shared/lib/clipboard';
import { ENROLLMENT_QR_PX, type TotpStep } from '../model/use-invite-steps';
import { FieldError } from './AuthCard';
import { StepHeading, StepSubmit, type InviteStepProps } from './InviteStepParts';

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
        <p className="t-sm muted">휴대폰의 인증 앱으로 QR을 찍습니다. 인증 앱이 이 기기에 있으면 설정 키를 복사해 붙여 넣습니다.</p>
      </div>
      {enrollment ? (
        <div className="row wrap" style={{ gap: 16, alignItems: 'flex-start' }}>
          {enrollment.qr ? <img src={enrollment.qr} width={ENROLLMENT_QR_PX} height={ENROLLMENT_QR_PX} alt="인증 앱 등록 QR. 설정 키와 같은 내용입니다" style={{ background: '#fff', borderRadius: 8 }} /> : null}
          {enrollment.key ? <SetupKey value={enrollment.key} /> : null}
        </div>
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

function SetupKey({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="col grow" style={{ gap: 8, minWidth: 180 }}>
      <p className="label">설정 키</p>
      <p className="code" style={{ padding: '8px 10px', overflowWrap: 'anywhere' }}>{value.match(/.{1,4}/g)?.join(' ')}</p>
      <button className="btn btn-outline btn-sm btn-block" type="button" onClick={() => void copyText(value).then(setCopied)}>
        <i className="ic ic-copy" aria-hidden="true" />
        {copied ? '복사했습니다' : '설정 키 복사'}
      </button>
    </div>
  );
}
