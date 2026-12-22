// 초대 수락 단계 막대(보드 SCR-020-t·m): 데스크톱(lg)은 가로 한 줄, 태블릿·휴대폰은 네 칸 격자(번호 위·이름 아래). 실제 화면과 보드 미리보기가 함께 쓴다.
import { cx } from '@/shared/lib/cx';
import { INVITE_STEPS } from '../model/invite-live';
import { Step } from './AuthFrame';

export function InviteStepper({ current }: { current: number }) {
  const status = (i: number) => (i + 1 < current ? 'done' : i + 1 === current ? 'current' : 'upcoming') as 'done' | 'current' | 'upcoming';
  return (
    <>
      <nav className="stepper max-lg:hidden" aria-label="초대 수락 단계">
        {INVITE_STEPS.map(({ label }, i) => (
          <span key={label} className="contents">
            {i > 0 ? <span className={status(i - 1) === 'done' ? 'step-line is-done' : 'step-line'} /> : null}
            <Step n={i + 1} label={label} status={status(i)} />
          </span>
        ))}
      </nav>
      <nav className="stepper grid grid-cols-4 items-start gap-0 lg:hidden" aria-label="초대 수락 단계">
        {INVITE_STEPS.map(({ label }, i) => {
          const st = status(i);
          return (
            <span
              key={label}
              className={cx('step', st === 'done' && 'is-done', st === 'current' && 'is-current')}
              aria-current={st === 'current' ? 'step' : undefined}
              style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6, whiteSpace: 'normal' }}
            >
              <span className="row" style={{ gap: 6 }}>
                <span className="step-num">{st === 'done' ? <i className="ic ic-check" aria-hidden="true" /> : i + 1}</span>
                {i < INVITE_STEPS.length - 1 ? <span className={st === 'done' ? 'step-line is-done' : 'step-line'} style={{ marginRight: 6 }} /> : null}
              </span>
              <span>
                {label}
                {st === 'done' ? <span className="sr-only">(완료)</span> : null}
              </span>
            </span>
          );
        })}
      </nav>
    </>
  );
}
