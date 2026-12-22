'use client';
// SCR-020 '내 계정'의 프로필 실제 판(d5 §6.1 ⑦, ADR-0508 결정 3). 셸이 읽은 계정 값을 그대로 쓰고 따로 부르지 않는다.
// 모르는 값은 비워 두고, 실패했을 때의 [다시 시도]는 셸의 계정 메뉴에 있다.
import { usePartnerAccount } from '@/entities/partner-session';
import { PARTNER_ROLE_LABEL } from '@/entities/partner-user';

export function ProfileLive() {
  const { view } = usePartnerAccount();
  return (
    <section className="card pad-lg col max-md:p-4" style={{ gap: 16 }} aria-labelledby="h-prof-live" aria-busy={view.status === 'loading' || undefined}>
      <div className="row" style={{ gap: 12 }}>
        <span className="avatar" style={{ width: 40, height: 40, fontSize: 15 }} aria-hidden="true">
          {view.avatarText}
        </span>
        <h2 className="t-lg" id="h-prof-live">
          프로필
        </h2>
      </div>
      <dl className="kv md:grid-cols-[132px_minmax(0,1fr)] md:[&_dd]:text-left">
        <dt>이름 표시</dt>
        <dd className="break-all">{view.name}</dd>
        <dt>업무용 이메일</dt>
        <dd className="mono break-all">{view.emailMasked}</dd>
        <dt>역할</dt>
        <dd>{view.role ? <span className="badge badge-outline">{PARTNER_ROLE_LABEL[view.role]}</span> : null}</dd>
        <dt>소속</dt>
        <dd>{view.companyName}</dd>
      </dl>
    </section>
  );
}
