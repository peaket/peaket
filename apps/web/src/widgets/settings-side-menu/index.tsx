'use client';
// 계정 설정 아래 화면들의 데스크톱 왼쪽 메뉴(SCR-017·040). 로그인한 사람의 이름과 본인확인 여부를 세션에서 읽는다.
import Link from 'next/link';
import { useFanSession } from '@/entities/me';
import { cx } from '@/shared/lib/cx';

const MENU = [
  { href: '/my/settings', icon: 'user', label: '계정 설정' },
  { href: '/my/settings/notifications', icon: 'bell', label: '알림 설정' },
  { href: '/my/settings/providers', icon: 'key', label: '로그인 수단·계정 합치기' },
  { href: '/policy/privacy', icon: 'doc', label: '개인정보 처리방침' },
] as const;

export function SettingsSideMenu({ current }: { current: (typeof MENU)[number]['href'] }) {
  const session = useFanSession();
  return (
    <div className="col hidden lg:col-span-3 lg:flex" style={{ gap: 20 }}>
      {session.status === 'member' ? (
        <div className="row" style={{ gap: 12 }}>
          <span className="avatar" style={{ width: 44, height: 44, fontSize: 16 }} aria-hidden="true">
            {session.me.avatarText}
          </span>
          <span className="col" style={{ gap: 4, alignItems: 'flex-start' }}>
            <strong className="t-md fw-b">{session.me.name}</strong>
            {session.me.verified ? (
              <span className="badge badge-success">
                <i className="ic ic-check" aria-hidden="true" />
                본인확인 완료
              </span>
            ) : null}
          </span>
        </div>
      ) : null}
      <nav className="col" style={{ gap: 2 }} aria-label="계정 설정 메뉴">
        {MENU.map((m) => (
          <Link key={m.href} className={cx('menu-item', m.href === current && 'is-active')} href={m.href} aria-current={m.href === current ? 'page' : undefined}>
            <i className={`ic ic-${m.icon} ic-16`} aria-hidden="true" />
            {m.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
