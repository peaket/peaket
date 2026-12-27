// 초대 수락 1단계: 비밀번호 만들기.
import type { FormEvent } from 'react';
import type { PasswordStep } from '../model/use-invite-steps';
import { FieldError } from './AuthCard';
import { StepHeading, StepSubmit, type InviteStepProps } from './InviteStepParts';

export type InvitePasswordStepProps = InviteStepProps<PasswordStep>;

export function InvitePasswordStep({ step, error, busy }: InvitePasswordStepProps) {
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    step.submit();
  };

  return (
    <form className="col" style={{ gap: 16 }} onSubmit={onSubmit}>
      <StepHeading>비밀번호 만들기</StepHeading>
      <div className="field">
        <label className="label" htmlFor="iv-pw">
          새 비밀번호
        </label>
        <input className="input" id="iv-pw" type="password" autoComplete="new-password" value={step.password} onChange={(e) => step.setPassword(e.target.value)} aria-invalid={error ? 'true' : undefined} aria-describedby={error ? 'iv-e iv-pw-h' : 'iv-pw-h'} />
        <span className="hint" id="iv-pw-h">
          15자 이상입니다. 비밀번호 관리자의 자동 입력과 붙여넣기를 쓸 수 있습니다.
        </span>
      </div>
      <div className="field">
        <label className="label" htmlFor="iv-pw2">
          새 비밀번호 다시 입력
        </label>
        <input className="input" id="iv-pw2" type="password" autoComplete="new-password" value={step.again} onChange={(e) => step.setAgain(e.target.value)} />
      </div>
      <FieldError id="iv-e" text={error} />
      <StepSubmit busy={busy}>비밀번호 정하기</StepSubmit>
    </form>
  );
}
