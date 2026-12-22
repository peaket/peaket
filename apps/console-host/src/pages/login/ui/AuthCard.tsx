// 셸 없는 인증 화면의 가운데 카드(초대 수락·잠금 해제, 보드 SCR-028의 같은 이름 카드).
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useLayout } from '@/shared/lib/layout';
import { useBodyTheme, useResolvedTheme } from '@/shared/lib/theme';

export function AuthCard({ titleId, maxWidth = 440, alert, children }: { titleId: string; maxWidth?: number; alert?: boolean; children: ReactNode }) {
  const layout = useLayout();
  const [params] = useSearchParams();
  useBodyTheme(useResolvedTheme(params.get('theme')));
  const phone = layout === 'phone';
  return (
    <main className="col" id="main-login" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20, padding: phone ? '24px 16px' : '48px 24px', minHeight: '100vh' }}>
      <section className="card" role={alert ? 'alert' : undefined} aria-labelledby={titleId} style={{ width: '100%', maxWidth, padding: phone ? 24 : 32, display: 'flex', flexDirection: 'column', gap: 20, boxShadow: 'var(--shadow-lg)' }}>
        <div className="row between">
          <span className="logo logo-sm">
            <i className="logo-mark" aria-hidden="true" />
            PEAKET
          </span>
          <span className="badge badge-inverse">관제</span>
        </div>
        {children}
      </section>
    </main>
  );
}

/** 끝난 상태 카드의 본문(아이콘·제목·글) */
export function AuthState({ id, tone, icon, title, text }: { id: string; tone: 'danger' | 'success'; icon: string; title: string; text: string }) {
  return (
    <div className="state" style={{ padding: '12px 0 0', gap: 14 }}>
      <span className={`state-icon is-${tone}`}>
        <i className={`ic ${icon}`} aria-hidden="true" />
      </span>
      <h1 className="t-xl" id={id} tabIndex={-1}>
        {title}
      </h1>
      <p className="t-sm muted">{text}</p>
    </div>
  );
}

export function FieldError({ id, text }: { id: string; text: string | null }) {
  if (!text) return null;
  return (
    <p className="error-msg" id={id} role="alert">
      <i className="ic ic-alert-circle" aria-hidden="true" />
      {text}
    </p>
  );
}
