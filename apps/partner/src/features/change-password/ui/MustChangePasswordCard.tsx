'use client';
// 비밀번호를 바꿔야 하는 세션의 '비밀번호를 바꿔 주세요' 카드(ADR-0519 결정 1, d5 §6.1, auth-controls §3.5).
// 콘솔 레이아웃이 셸과 화면 대신 보인다. 이 세션은 비밀번호 바꾸기와 로그아웃만 된다. 까닭이 무엇인지는 쓰지 않는다.
import type { ReactNode } from 'react';
import { SkipLink } from '@peaket/ds/SkipLink';
import { toast } from '@peaket/ds/Toast';
import { CardFrame } from '@/shared/ui/CardFrame';
import { ChangePasswordForm } from './ChangePasswordForm';

export interface MustChangePasswordCardProps {
  dark: boolean;
  onChanged: () => void;
  onLogout: () => void;
  isLoggingOut: boolean;
  hasLogoutFailed: boolean;
  /** 카드 위에 겹치는 것(유휴 경고) */
  overlay: ReactNode;
}

export function MustChangePasswordCard({ dark, onChanged, onLogout, isLoggingOut, hasLogoutFailed, overlay }: MustChangePasswordCardProps) {
  return (
    <CardFrame dark={dark} titleId="mc-title" before={<SkipLink />} after={overlay}>
      <div className="col" style={{ gap: 8 }}>
        <h1 className="t-xl" id="mc-title">
          비밀번호를 바꿔 주세요
        </h1>
        <p className="t-sm" id="mc-d">
          이 계정의 비밀번호가 다른 곳에 노출되었을 수 있어, 비밀번호를 바꾼 뒤에 콘솔을 쓸 수 있습니다. 바꾸면 이 계정의 다른 로그인 세션은 모두 끝납니다.
        </p>
      </div>
      <ChangePasswordForm
        describedBy="mc-d"
        onChanged={() => {
          toast('비밀번호를 바꿨습니다');
          onChanged();
        }}
        secondaryAction={
          <button className="btn btn-outline btn-lg" type="button" aria-disabled={isLoggingOut || undefined} aria-busy={isLoggingOut || undefined} onClick={onLogout}>
            로그아웃
          </button>
        }
      />
      {hasLogoutFailed ? (
        <span className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          로그아웃하지 못했습니다. 잠시 뒤 다시 눌러 주세요
        </span>
      ) : null}
    </CardFrame>
  );
}
