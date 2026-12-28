// 비밀번호를 바꿔야 하는 세션의 '비밀번호를 바꿔 주세요' 카드(SCR-028, d5 §7.1, auth-controls §3.5, ADR-0605).
// 콘솔 셸이 셸과 화면 대신 보인다. 이 세션은 비밀번호 바꾸기와 로그아웃만 된다. 까닭이 무엇인지는 쓰지 않는다.
import { useEffect, useRef } from 'react';
import { AuthCard } from './AuthCard';
import { PasswordForm } from './PasswordForm';

export interface MustChangePasswordCardProps {
  onChanged: () => void;
  onLogout: () => void;
  isLeaving: boolean;
  hasLogoutFailed: boolean;
}

export function MustChangePasswordCard({ onChanged, onLogout, isLeaving, hasLogoutFailed }: MustChangePasswordCardProps) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus?.({ preventScroll: true }), []);
  return (
    <AuthCard titleId="mc-title">
      <div className="col" style={{ gap: 6 }}>
        <h1 className="t-xl" id="mc-title" ref={title} tabIndex={-1}>
          비밀번호를 바꿔 주세요
        </h1>
        <p className="t-sm muted" id="mc-d">
          이 계정의 비밀번호가 다른 곳에 노출되었을 수 있어, 비밀번호를 바꾼 뒤에 콘솔을 쓸 수 있습니다. 바꾸면 이 계정의 다른 로그인 세션은 모두 끝납니다.
        </p>
      </div>
      <PasswordForm
        idPrefix="mc-pw"
        describedBy="mc-d"
        submitText="비밀번호 바꾸기"
        onChanged={onChanged}
        secondaryAction={(busy) => (
          <button className="btn btn-outline" type="button" onClick={onLogout} disabled={busy || isLeaving}>
            {hasLogoutFailed ? '로그아웃 다시 시도' : '로그아웃'}
          </button>
        )}
      />
      {hasLogoutFailed ? (
        <p className="t-sm" role="alert">
          로그아웃하지 못했습니다. 아직 로그인된 상태입니다.
        </p>
      ) : null}
    </AuthCard>
  );
}
