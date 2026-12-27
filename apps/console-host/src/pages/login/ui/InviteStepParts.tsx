// 초대 수락 단계들이 함께 쓰는 조각: 단계 표시, 제목, 보내기 버튼.
import { useEffect, useRef } from 'react';
import { INVITE_STEPS, type InviteStage } from '../model/invite';

/** 단계 부품이 함께 받는 것. 오류와 보내는 중은 단계 전환이 갖는다(model/use-invite-flow.ts) */
export interface InviteStepProps<Step> {
  step: Step;
  error: string | null;
  busy: boolean;
}

/** 단계의 제목. 단계가 열리면 초점을 옮긴다(화면 낭독기가 바뀐 것을 안다) */
export function StepHeading({ children }: { children: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <h2 className="t-lg" ref={heading} tabIndex={-1}>
      {children}
    </h2>
  );
}

export function StepSubmit({ busy, children }: { busy: boolean; children: string }) {
  return (
    <button className="btn btn-primary btn-lg btn-block" type="submit" aria-disabled={busy ? 'true' : undefined} disabled={busy}>
      {children}
    </button>
  );
}

function stepClass(index: number, at: number): string {
  if (index < at) return 'step is-done';
  return index === at ? 'step is-current' : 'step';
}

export function InviteStepper({ current }: { current: InviteStage }) {
  const at = INVITE_STEPS.findIndex((s) => s.stage === current);
  return (
    <ol className="stepper" aria-label="초대 수락 단계" style={{ display: 'grid', gridTemplateColumns: 'repeat(4,minmax(0,1fr))', gap: 0, alignItems: 'start', listStyle: 'none', margin: 0, padding: 0 }}>
      {INVITE_STEPS.map((s, i) => (
        <li key={s.stage} className={stepClass(i, at)} aria-current={i === at ? 'step' : undefined} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6, whiteSpace: 'normal' }}>
          <span className="row" style={{ gap: 6 }}>
            <span className="step-num">{i < at ? <i className="ic ic-check" aria-hidden="true" /> : i + 1}</span>
            {i < INVITE_STEPS.length - 1 ? <span className={`step-line${i < at ? ' is-done' : ''}`} style={{ marginRight: 6 }} /> : null}
          </span>
          <span>
            {s.label}
            {i < at ? <span className="sr-only">(완료)</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}
