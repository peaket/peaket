'use client';
// SCR-020 '정산 계좌' 실제 API 판(openapi getPartnerPayoutAccount·putPartnerPayoutAccount, ADR-0370 결정 5·9, d5 §6.1 ⑥).
// 여기는 지금 계좌를 읽고 자리를 잡는다. [계좌 바꾸기](파트너 관리자)의 차례와 호출은 model/use-payout-change.ts에 있다.
import { useQuery } from '@tanstack/react-query';
import { REFUND_BANKS } from '@peaket/validation/refund-account';
import { useAdminGate } from '@/features/admin-only';
import { payoutAccountQuery } from '@/shared/api/queries/account';
import { asyncReadOf, ErrorCard, LoadingCard, RefreshError } from '@/shared/ui/Async';
import { InfoTip } from '@/shared/ui/info-tip';
import { payoutAccountView } from '../../model/payout-live';
import { usePayoutChange } from '../../model/use-payout-change';
import { PayoutAccountCard } from './PayoutAccountCard';
import { PayoutChangeDialog } from './PayoutChangeDialog';
import { PayoutReauthDialog } from './PayoutReauthDialog';

const BANK_NAMES: Readonly<Record<string, string>> = Object.fromEntries(REFUND_BANKS.map((b) => [b.code, b.label]));
const ROLE_REASON = '이 작업은 파트너 관리자만 할 수 있습니다. 계좌를 바꿔야 하면 우리 회사의 파트너 관리자에게 요청하세요';

export function PayoutLive() {
  const gate = useAdminGate();
  const { isMember } = gate;
  const account = asyncReadOf(useQuery(payoutAccountQuery));
  const view = account.status === 'ready' ? payoutAccountView(account.data, BANK_NAMES) : null;
  const change = usePayoutChange({ gate, version: view?.version ?? null });
  const openLabel = view?.empty ? '계좌 등록하기' : '계좌 바꾸기';

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="page-head">
        <div className="row" style={{ gap: 8, alignItems: 'center', flex: '1 1 320px', minWidth: 0 }}>
          <h1>정산 계좌</h1>
          <InfoTip
            id="po-live-h"
            label="정산 계좌"
            description="바꾸기 전에 비밀번호와 인증 앱 코드로 다시 인증하고, 등록한 패스키로 한 번 더 확인합니다. 계좌번호는 결제사 지급대행 등록에만 넘기고 PEAKET에는 은행과 끝 4자리만 남깁니다."
          />
        </div>
        {isMember ? (
          <button className="btn btn-outline max-md:hidden" type="button" aria-disabled="true" aria-describedby="po-live-role">
            {openLabel}
          </button>
        ) : (
          <button className="btn btn-outline max-md:hidden" type="button" aria-haspopup="dialog" aria-describedby="po-live-h" onClick={change.open} disabled={account.status !== 'ready'}>
            {openLabel}
          </button>
        )}
      </div>

      {isMember ? (
        <p className="row t-sm tx-warning" id="po-live-role" style={{ gap: 6 }}>
          <i className="ic ic-lock ic-16" aria-hidden="true" />
          {ROLE_REASON}
        </p>
      ) : (
        <div className="card-flat pad md:hidden" role="note">
          <p className="t-sm">정산 계좌 바꾸기는 태블릿이나 데스크톱에서 합니다</p>
        </div>
      )}

      {change.doneHold ? (
        <div className="banner banner-success" role="status">
          <i className="ic ic-check-circle" aria-hidden="true" />
          <div className="banner-body">{change.wasFirst ? '정산 계좌를 등록했습니다' : `변경했습니다. ${change.doneHold}까지 지급이 보류됩니다`}</div>
        </div>
      ) : null}
      {change.error && change.step === 'closed' ? (
        <div className="banner banner-danger" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">{change.error}</div>
        </div>
      ) : null}
      {view?.agencySyncPending ? (
        <div className="banner banner-warning" role="status">
          <i className="ic ic-alert" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">결제사 수정 대기</span>
            결제사 한 곳 이상에 새 계좌를 반영하지 못해 지급을 멈췄습니다. 계좌를 다시 내면 반영하지 못한 결제사에만 다시 보냅니다
          </div>
        </div>
      ) : null}

      {account.status === 'loading' ? <LoadingCard label="정산 계좌를 불러오는 중입니다" /> : null}
      {account.status === 'error' ? <ErrorCard error={account.error} onRetry={account.reload} fallback="정산 계좌를 불러오지 못했습니다" /> : null}
      <RefreshError read={account} title="정산 계좌를 다시 불러오지 못했습니다" />

      {view ? <PayoutAccountCard view={view} /> : null}

      {change.step === 'reauth' ? <PayoutReauthDialog change={change} /> : null}
      {change.step === 'change' ? <PayoutChangeDialog change={change} isFirst={view?.empty === true} /> : null}
    </div>
  );
}
