'use client';
// 계정 설정 하위 알림 설정(SCR-017 하위). 오픈·취소표 알림을 새로 신청할 때 쓰는 수신 방법을 고른다.
// 고른 값은 이 브라우저에 저장되고 오픈 알림 토글이 모달 없이 바로 그 값을 신청에 싣는다(features/open-alert).
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useFanSession } from '@/entities/me';
import { DEFAULT_ALERT_CHANNELS, hasAlertChannel, PHONE_ALERTS_AVAILABLE, readAlertChannelPreference, writeAlertChannelPreference, type AlertChannelChoice } from '@/entities/subscription';
import { AppShell } from '@/widgets/app-shell';

const MENU = [
  { href: '/my/settings', icon: 'user', label: '계정 설정' },
  { href: '/my/settings/notifications', icon: 'bell', label: '알림 설정', current: true },
  { href: '/my/settings/providers', icon: 'key', label: '로그인 수단·계정 합치기' },
  { href: '/policy/privacy', icon: 'doc', label: '개인정보 처리방침' },
] as const;

export function SettingsNotificationsPage() {
  const session = useFanSession();
  const [choice, setChoice] = useState<AlertChannelChoice>(() => ({ ...DEFAULT_ALERT_CHANNELS }));
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    setChoice(readAlertChannelPreference());
  }, []);

  const verified = session.status === 'member' && session.me.verified;
  const phoneDisabled = session.status === 'loading' || !verified;
  const update = (key: keyof AlertChannelChoice, checked: boolean) => {
    if (key === 'phone' && checked && !verified) {
      setNotice('휴대폰 알림은 휴대폰 본인확인을 마친 뒤 받을 수 있습니다');
      return;
    }
    const next: AlertChannelChoice = { ...choice, [key]: checked };
    if (!hasAlertChannel(next)) {
      setNotice('알림을 받을 방법을 하나 이상 골라 주세요');
      return;
    }
    setChoice(next);
    writeAlertChannelPreference(next);
    setNotice(null);
  };

  return (
    <AppShell>
      <main className="page-main pb-10 md:pb-12 lg:pb-16" id="main" tabIndex={-1}>
        <div className="mx-auto w-full lg:grid lg:max-w-[1040px] lg:grid-cols-12 lg:items-start lg:gap-x-6 lg:px-8 lg:pt-8">
          <div className="col hidden lg:col-span-3 lg:flex" style={{ gap: 20 }}>
            {session.status === 'member' ? (
              <div className="row" style={{ gap: 12 }}>
                <span className="avatar" style={{ width: 44, height: 44, fontSize: 16 }} aria-hidden="true">
                  {session.me.avatarText}
                </span>
                <span className="col" style={{ gap: 4, alignItems: 'flex-start' }}>
                  <strong className="t-md fw-b">{session.me.name}</strong>
                  {verified ? (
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
                <Link
                  key={m.label}
                  className={['menu-item', 'current' in m && m.current ? 'is-active' : ''].join(' ').trim()}
                  href={m.href}
                  aria-current={'current' in m && m.current ? 'page' : undefined}
                >
                  <i className={`ic ic-${m.icon} ic-16`} aria-hidden="true" />
                  {m.label}
                </Link>
              ))}
            </nav>
          </div>

          <div className="col min-w-0 md:gap-5 md:px-6 md:pt-5 lg:col-span-9 lg:px-0 lg:pt-0">
            <div className="col px-4 pt-3 pb-1 md:p-0" style={{ gap: 8 }}>
              <Link className="row t-sm muted lg:hidden" href="/my/settings" style={{ gap: 2, alignSelf: 'flex-start' }}>
                <i className="ic ic-chevron-left ic-16" aria-hidden="true" />
                계정 설정
              </Link>
              <nav className="breadcrumb hidden lg:flex" aria-label="위치">
                <Link href="/my/settings">계정 설정</Link>
                <i className="ic ic-chevron-right" aria-hidden="true" />
                <span>알림 설정</span>
              </nav>
              <h1 className="t-xl md:text-[32px] md:leading-[42px]">알림 설정</h1>
            </div>

            <section className="col gap-4 px-4 py-6 md:rounded-(--r-xl) md:border md:border-solid md:border-(--border) md:bg-(--surface) md:px-6 md:py-5 lg:mt-5" aria-labelledby="h-notifications">
              <div className="col" style={{ gap: 4 }}>
                <h2 className="t-lg" id="h-notifications">
                  알림 받는 방법
                </h2>
                <p className="t-sm muted">오픈·취소표 알림을 새로 신청할 때 여기서 고른 방법으로 알려 드립니다. 이메일로도 항상 안내를 보내 드립니다.</p>
              </div>

              <div className="col" style={{ gap: 10 }}>
                <label className="check-row" htmlFor="noti-browser">
                  <input className="cb" id="noti-browser" type="checkbox" checked={choice.browser} onChange={(e) => update('browser', e.target.checked)} />
                  <span className="col" style={{ gap: 2 }}>
                    <span className="fw-b">브라우저 알림</span>
                    <span className="hint">이 기기의 브라우저로 알림을 보냅니다. 오픈 알림을 신청할 때 권한을 묻습니다</span>
                  </span>
                </label>
                <label className="check-row" htmlFor="noti-account">
                  <input className="cb" id="noti-account" type="checkbox" checked={choice.account} onChange={(e) => update('account', e.target.checked)} />
                  <span className="col" style={{ gap: 2 }}>
                    <span className="fw-b">계정 알림</span>
                    <span className="hint">피켓 알림함에 쌓아 두어 나중에 확인할 수 있습니다</span>
                  </span>
                </label>
                {PHONE_ALERTS_AVAILABLE ? (
                  <label className="check-row" htmlFor="noti-phone">
                    <input
                      className="cb"
                      id="noti-phone"
                      type="checkbox"
                      checked={choice.phone}
                      disabled={phoneDisabled}
                      onChange={(e) => update('phone', e.target.checked)}
                      aria-describedby="noti-phone-hint"
                    />
                    <span className="col" style={{ gap: 2 }}>
                      <span className="fw-b">휴대폰 알림</span>
                      <span className="hint" id="noti-phone-hint">
                        계정에 등록된 휴대폰으로 문자 안내를 보냅니다
                      </span>
                    </span>
                  </label>
                ) : null}
              </div>

              {PHONE_ALERTS_AVAILABLE && !verified && session.status !== 'loading' ? (
                <div className="banner banner-info" role="status">
                  <i className="ic ic-shield" aria-hidden="true" />
                  <div className="banner-body">
                    휴대폰 알림은 휴대폰 본인확인을 마친 뒤 받을 수 있습니다.{' '}
                    <Link className="link-more" href="/my/settings">
                      계정 설정에서 본인확인
                      <i className="ic ic-chevron-right" aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              ) : null}
              {notice ? (
                <p className="t-sm tx-danger" role="alert">
                  {notice}
                </p>
              ) : null}
              <p className="hint">고른 방법은 바로 저장되며, 신청할 때 선택한 방법으로만 알림을 보냅니다. 이메일은 늘 보내 드립니다.</p>
            </section>

            <div className="col px-4 pt-4 md:px-0">
              <Link className="link-more self-start" href="/my/likes?tab=alerts">
                오픈·취소표 신청 목록
                <i className="ic ic-chevron-right" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </main>
    </AppShell>
  );
}
