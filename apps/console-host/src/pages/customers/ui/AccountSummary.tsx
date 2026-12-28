// SCR-066 계정 요약. 이름·휴대폰 번호·이메일은 서버가 가린 값이고, 사유를 남기고 연 값만 원문이다.
import { Link } from 'react-router';
import { kstDateTime, statusBadge, statusLabel, type FanDetail } from '../model/fans';
import { providerLabel } from '../model/labels';
import type { RevealState } from '../model/reveal';
import { shown } from '../model/shown';
import type { Revealed } from '../model/use-fan-reveal';
import { AccountRevealButton } from './AccountReveal';

export interface AccountSummaryProps {
  d: FanDetail;
  revealed: Revealed | null;
  revealState: RevealState;
  /** 휴대폰에서는 가린 값을 열지 않는다(d5 §3.9). null이면 단추를 두지 않는다 */
  onReveal: (() => void) | null;
}

export function AccountSummary({ d, revealed, revealState, onReveal }: AccountSummaryProps) {
  return (
    <section className="widget" aria-labelledby="h-acct">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-acct">
          계정 요약
        </h2>
        {onReveal ? <AccountRevealButton state={revealState} onReveal={onReveal} /> : null}
      </div>
      <div className="widget-body" style={{ padding: 16 }}>
        {/* 태블릿(768~1279)에서는 요약 항목을 2열로 둔다(GAT-340, app/styles.css .cs-fan-summary) */}
        <dl className="grid-12 cs-fan-summary" data-cs-two-col style={{ rowGap: 16, alignItems: 'start' }}>
          <div className="col span-3" style={{ gap: 4 }}>
            <dt className="eyebrow">닉네임</dt>
            <dd className="t-md fw-b">{shown(d.nickname)}</dd>
          </div>
          <div className="col span-3" style={{ gap: 4 }}>
            <dt className="eyebrow">회원 코드</dt>
            <dd className="mono t-md">{shown(d.memberCode)}</dd>
          </div>
          <div className="col span-3" style={{ gap: 4 }}>
            <dt className="eyebrow">상태</dt>
            <dd>
              <span className={statusBadge(d.status)}>{statusLabel(d.status)}</span>
            </dd>
          </div>
          <div className="col span-3" style={{ gap: 4 }}>
            <dt className="eyebrow">본인확인</dt>
            <dd className="t-sm">{d.identityVerifiedAt ? kstDateTime(d.identityVerifiedAt) : '미완료'}</dd>
          </div>
          <div className="col span-4" style={{ gap: 4 }}>
            <dt className="eyebrow">이름</dt>
            <dd className="t-md">{revealed?.name ?? shown(d.nameMasked)}</dd>
          </div>
          <div className="col span-4" style={{ gap: 4 }}>
            <dt className="eyebrow">휴대폰 번호</dt>
            <dd className="t-md">{revealed?.phone ?? shown(d.phoneMasked)}</dd>
          </div>
          <div className="col span-4" style={{ gap: 4 }}>
            <dt className="eyebrow">이메일</dt>
            <dd className="t-md">{revealed?.email ?? shown(d.emailMasked)}</dd>
          </div>
          <div className="col span-6" style={{ gap: 4 }}>
            <dt className="eyebrow">로그인 수단</dt>
            <dd className="t-sm">{d.loginProviders.length === 0 ? '없음' : d.loginProviders.map(providerLabel).join(' · ')}</dd>
          </div>
          <div className="col span-6" style={{ gap: 4 }}>
            <dt className="eyebrow">병합 이력</dt>
            <dd className="t-sm">{d.mergeHistory.length === 0 ? '없음' : d.mergeHistory.map((m) => `${kstDateTime(m.mergedAt)}에 다른 계정(…${m.absorbedAccountId.slice(-6)})을 합침`).join(' · ')}</dd>
          </div>
          <div className="col span-12" style={{ gap: 4 }}>
            <dt className="eyebrow">본인 확인을 요청한 문의·건</dt>
            <dd className="row wrap" style={{ gap: 6 }}>
              {d.selfRequestCaseIds.length === 0 ? (
                <span className="t-sm muted">없음. [대기 참여] 탭은 열리지 않습니다.</span>
              ) : (
                d.selfRequestCaseIds.map((id) => (
                  <Link key={id} className="badge badge-outline" to={`/cs/inbox/${id}`}>
                    건 …{id.slice(-6)} 열기
                  </Link>
                ))
              )}
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
