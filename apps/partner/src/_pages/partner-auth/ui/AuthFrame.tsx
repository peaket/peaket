// 로그인·초대 수락·잠금 풀기 화면의 틀(셸 없는 가운데 카드)과, 카드 안에 함께 쓰는 조각: 결과 상자, 단계 막대, 링크 모양 버튼.
import type { ReactNode } from 'react';
import { SkipLink } from '@peaket/ds/SkipLink';
import { cx } from '@/shared/lib/cx';
import { CardFrame, type CardFrameProps } from '@/shared/ui/CardFrame';

export function AuthFrame(props: Omit<CardFrameProps, 'before'>) {
  return <CardFrame before={<SkipLink />} {...props} />;
}

/** 잠김·만료·성공 같은 결과 상자(아이콘 원 + 제목 + 한 줄). 휴대폰은 안쪽 여백 20·16 */
export function ResultBlock({
  tone,
  icon,
  title,
  body,
  role = 'alert',
  mutedBody = false,
}: {
  tone: 'warning' | 'danger' | 'success' | 'neutral';
  icon: string;
  title: string;
  body: string;
  role?: 'alert' | 'status';
  mutedBody?: boolean;
}) {
  const bg = tone === 'neutral' ? 'var(--surface-muted)' : `var(--${tone}-subtle)`;
  return (
    <div
      className="col px-4 py-5 md:p-5"
      role={role}
      style={{ gap: 12, alignItems: 'flex-start', borderRadius: 'var(--r-lg)', background: bg }}
    >
      <span className={tone === 'neutral' ? 'state-icon' : `state-icon is-${tone}`} style={{ width: 56, height: 56, background: 'var(--surface)' }}>
        <i className={`ic ${icon}`} aria-hidden="true" />
      </span>
      <h2 className="t-lg">{title}</h2>
      <p className={mutedBody ? 't-sm muted' : 't-sm'}>{body}</p>
    </div>
  );
}

/** 단계 막대의 한 칸(완료·지금·다음) */
export function Step({ n, label, status }: { n: number; label: string; status: 'done' | 'current' | 'upcoming' }) {
  return (
    <span className={cx('step', status === 'done' && 'is-done', status === 'current' && 'is-current')} aria-current={status === 'current' ? 'step' : undefined}>
      <span className="step-num">{status === 'done' ? <i className="ic ic-check" aria-hidden="true" /> : n}</span>
      {label}
      {status === 'done' ? <span className="sr-only">(완료)</span> : null}
    </span>
  );
}

/** 로그인 두 단계 막대 */
export function LoginStepper({ current }: { current: 1 | 2 }) {
  return (
    <nav className="stepper" aria-label="로그인 단계">
      <Step n={1} label="이메일·비밀번호" status={current === 1 ? 'current' : 'done'} />
      <span className={current === 2 ? 'step-line is-done' : 'step-line'} />
      <Step n={2} label="인증 앱 코드" status={current === 2 ? 'current' : 'upcoming'} />
    </nav>
  );
}

/** 링크 모양의 버튼('복구 코드로 …'·'나중에 등록'). 보드 미리보기는 onClick 없이 모양만 쓴다 */
export function TextButton({ children, onClick, disabled }: { children: ReactNode; onClick?: () => void; disabled?: boolean }) {
  return (
    <button className="link-more" type="button" onClick={onClick} disabled={disabled} style={{ alignSelf: 'flex-start', background: 'transparent', border: 0, padding: 0, cursor: 'pointer' }}>
      {children}
      <i className="ic ic-chevron-right" aria-hidden="true" />
    </button>
  );
}
