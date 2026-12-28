// SCR-065 결제사 등록 탭: 결제사 지급대행 등록 상태와 정산 계좌(끝 4자리). 등록과 심사는 결제사와 판매 승인이 하고 여기서는 보기만 한다.
import { kstDateTime } from '@/shared/lib/kst';
import { accountText } from '@/shared/lib/bank-name';
import { needsKyc, sellerLines } from '../model/pg-registration';
import type { PromoterDetail } from '../model/promoter-queries';

/** 토스페이먼츠 상점관리자(settlement §6) */
const TOSS_ADMIN_URL = 'https://app.tosspayments.com';

export interface PgRegistrationTabProps {
  detail: PromoterDetail;
  /** CS 역할에게는 서버가 정산 계좌를 주지 않는다 */
  isCs: boolean;
  onRetry(): void;
}

export function PgRegistrationTab({ detail, isCs, onRetry }: PgRegistrationTabProps) {
  const { pgRegistration, payoutAccount } = detail;
  // 등록을 읽지 못하면 서버는 모두 꺼진 모양으로 준다. '등록 전'이라고 적지 않는다
  if (pgRegistration.readFailed) {
    return (
      <div className="banner banner-warning" role="alert">
        <div className="banner-body">
          <span className="banner-title">결제사 등록 상태를 확인하지 못했습니다</span>
          정산 서버에 닿지 못해 등록 여부와 정산 계좌를 지금은 알 수 없습니다.
        </div>
        <button className="btn btn-outline btn-sm" type="button" onClick={onRetry}>다시 시도</button>
      </div>
    );
  }
  return (
    <section className="col" style={{ gap: 14 }} aria-label="결제사 등록">
      <dl className="kv">
        <dt>토스페이먼츠 셀러</dt><dd><TossSellers registration={pgRegistration} /></dd>
        <dt>포트원 파트너</dt><dd>{portoneText(pgRegistration)}</dd>
        <dt>정산 계좌</dt><dd>{payoutAccount?.bankCode ? accountText(payoutAccount.bankCode, payoutAccount.last4 ?? null) : isCs ? 'CS 역할에게는 보이지 않습니다' : '등록 전'}</dd>
        {payoutAccount ? <><dt>예금주 확인</dt><dd>{payoutAccount.holderVerified ? '판매자와 같음' : '확인하지 못함'}</dd></> : null}
        {payoutAccount?.holdUntil ? <><dt>계좌 변경 뒤 보류</dt><dd>{kstDateTime(payoutAccount.holdUntil)}까지</dd></> : null}
      </dl>
      {needsKyc(pgRegistration) ? <KycGuide /> : null}
    </section>
  );
}

function TossSellers({ registration }: { registration: PromoterDetail['pgRegistration'] }) {
  if (!registration.tossEnabled) return '연동 전';
  const lines = sellerLines(registration);
  if (lines.length === 0) return '등록 전';
  return (
    <span className="col" style={{ gap: 4, alignItems: 'flex-end' }}>
      {lines.map((l) => (
        <span key={l.store} className="row" style={{ gap: 6 }}>
          {l.store} <span className={`badge ${l.tone}`}>{l.status}</span>
        </span>
      ))}
    </span>
  );
}

function portoneText({ portoneEnabled, portonePartnerRegistered }: PromoterDetail['pgRegistration']): string {
  if (!portoneEnabled) return '연동 전';
  return portonePartnerRegistered ? '등록됨' : '등록 전';
}

/** KYC(고객 확인) 안내(d5 §7.13, settlement §6) */
function KycGuide() {
  return (
    <div className="banner banner-info" role="note">
      <div className="banner-body">
        <span className="banner-title">결제사의 고객 확인(KYC)이 필요합니다</span>
        결제사 심사는 서류가 갖춰지면 2영업일 안에 끝납니다(토스페이먼츠 안내). 보완 요청이나 승인 보류가 있으면 더 걸리고, 제출·심사 상태는 토스페이먼츠 상점관리자의 &apos;셀러 KYC 심사&apos;에서 봅니다. 보통 KYC 필요 뒤
        5영업일 안팎에 지급을 다시 시작합니다(추정). KYC는 1년이나 3년마다 다시 받을 수 있습니다.{' '}
        <a className="link" href={TOSS_ADMIN_URL} target="_blank" rel="noreferrer">
          토스페이먼츠 상점관리자 ↗
        </a>
      </div>
    </div>
  );
}
