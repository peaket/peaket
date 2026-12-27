'use client';
// F-07-9 T1 SCR-020 판매자 정보 실제 판(LCH-170, openapi getPartnerSellerProfile·createPartnerSellerProfileChangeRequest, d5 §6.1 ⑧).
// 판매자 정보 7항목·마지막 확인·검토 중 변경 요청이나 가장 최근 요청의 결과를 읽고, 파트너 관리자만 [변경 요청] → 바꿀 항목·새 값·근거 서류 → POST(202)한다.
// 실무자는 읽기만 하고 이유 글을 본다(서버도 partner_admin만 받는다, 403). 계좌 전체 번호는 읽지도 쓰지도 않는다.
import { REFUND_BANKS } from '@peaket/validation/refund-account';
import { useQuery } from '@tanstack/react-query';
import { useAdminGate } from '@/features/admin-only';
import { payoutAccountQuery, sellerProfileQuery } from '@/shared/api/queries/account';
import { asyncReadOf } from '@/shared/ui/Async';
import { BigScreenNotice } from '@/shared/ui/BigScreenNotice';
import { useSellerChange } from '../../model/use-seller-change';
import { SellerLiveView } from '../seller-live-view';
import { SellerChangeDialog } from './SellerChangeDialog';

const BANK_NAMES: Readonly<Record<string, string>> = Object.fromEntries(REFUND_BANKS.map((b) => [b.code, b.label]));

export function SellerLive({ isMember: memberInPreview }: { isMember: boolean }) {
  // 페이지가 넘기는 값은 시안의 역할이라 실제 화면에서는 늘 false다. 실제 역할은 내 세션에서 온다
  const gate = useAdminGate();
  const isMember = memberInPreview || gate.isMember;
  const profile = asyncReadOf(useQuery(sellerProfileQuery));
  // 정산 계좌는 읽지 못해도 화면을 그린다
  const payout = useQuery(payoutAccountQuery);
  // 정산 계좌의 답이 올 때까지 기다려, '확인 필요'가 잠깐 보였다가 계좌로 바뀌지 않게 한다
  const mode = profile.status === 'ready' && payout.isPending ? 'loading' : profile.status;
  const change = useSellerChange({ isMember, noteRefusal: gate.noteRefusal, isReady: mode === 'ready' });

  return (
    <>
      <SellerLiveView
        mode={mode}
        isMember={isMember}
        profile={profile.data}
        payout={payout.data ?? null}
        message={change.message}
        error={profile.error}
        bankNames={BANK_NAMES}
        mobileNotice={<BigScreenNotice title="판매자 정보 변경 요청은 태블릿이나 데스크톱에서 합니다" />}
        onRetry={profile.reload}
        onChangeRequest={change.open}
      />

      {change.isOpen && mode === 'ready' && profile.data ? <SellerChangeDialog change={change} seller={profile.data.seller} /> : null}
    </>
  );
}
