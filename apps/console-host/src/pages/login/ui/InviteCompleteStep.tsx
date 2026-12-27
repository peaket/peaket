// 초대 수락 4단계: 복구 코드를 보관했는지 확인하고 계정을 켠다.
import { useState } from 'react';
import { copyText } from '@/shared/lib/clipboard';
import type { CompleteStep } from '../model/use-invite-steps';
import { FieldError } from './AuthCard';
import { StepHeading, type InviteStepProps } from './InviteStepParts';

export type InviteCompleteStepProps = InviteStepProps<CompleteStep>;

export function InviteCompleteStep({ step, error, busy }: InviteCompleteStepProps) {
  return (
    <section className="col" style={{ gap: 16 }}>
      <div className="col" style={{ gap: 6 }}>
        <StepHeading>복구 코드 확인</StepHeading>
        <p className="t-sm muted">인증 앱을 쓸 수 없을 때 로그인하는 코드입니다. 코드마다 한 번만 쓸 수 있고, 이 화면을 떠나면 다시 볼 수 없습니다.</p>
      </div>
      {step.codes.length > 0 ? (
        <RecoveryCodes codes={step.codes} />
      ) : (
        <p className="t-sm" role="alert">복구 코드를 보지 못했다면 메일의 초대 링크를 다시 열어 처음부터 해 주세요.</p>
      )}
      <label className="check-row t-sm">
        <input className="cb" type="checkbox" checked={step.saved} onChange={(e) => step.setSaved(e.target.checked)} />
        복구 코드를 안전한 곳에 보관했습니다
      </label>
      <FieldError id="iv-e" text={error} />
      <button className="btn btn-primary btn-lg btn-block" type="button" disabled={busy} onClick={step.submit}>
        {busy ? '활성화하는 중…' : '계정 활성화하기'}
      </button>
    </section>
  );
}

function RecoveryCodes({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false);
  return (
    <>
      <ul className="code" aria-label="복구 코드" style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: '6px 16px', padding: 14, margin: 0, listStyle: 'none' }}>
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => void copyText(codes.join('\n')).then(setCopied)}>
        <i className="ic ic-copy" aria-hidden="true" />
        {copied ? '복사했습니다' : '복구 코드 모두 복사'}
      </button>
    </>
  );
}
