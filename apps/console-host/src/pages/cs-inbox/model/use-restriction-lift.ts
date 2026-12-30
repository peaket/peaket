// SCR-045 예매 제한 풀기: 고른 제한 → 사유 → 재인증 → 보내기(ADR-0679).
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { bookingRestrictionsChanged, liftErrorOf } from './booking-restrictions';

export interface LiftTarget {
  restrictionId: string;
  accountId: string;
}

export function useRestrictionLift() {
  const client = useQueryClient();
  const [target, setTarget] = useState<LiftTarget | null>(null);
  const [reason, setReason] = useState('');
  const [isReauthOpen, setReauthOpen] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pick = (next: LiftTarget | null) => {
    setTarget(next);
    setReason('');
    setError(null);
    setNotice(null);
  };

  const send = async (reauthToken: string) => {
    if (!target) return;
    setReauthOpen(false);
    setBusy(true);
    setError(null);
    try {
      const { createOpsBookingRestrictionLift } = await import('@peaket/api-client/endpoints/ops');
      const { data } = await createOpsBookingRestrictionLift(target.restrictionId, { reason: reason.trim() }, { headers: { 'X-Reauth-Token': reauthToken } });
      setTarget(null);
      setNotice(data.state === 'LIFTED' ? '예매 제한을 풀었습니다. 이제 이 계정으로 예매할 수 있습니다.' : '예매 제한을 풀고 있습니다. 예매를 막던 서버 두 곳에 반영되면 끝납니다.');
    } catch (e) {
      setError(liftErrorOf(e));
    } finally {
      setBusy(false);
      await bookingRestrictionsChanged(client);
    }
  };

  return {
    target,
    reason,
    isReauthOpen,
    isBusy,
    error,
    notice,
    pick,
    setReason,
    askReauth: () => setReauthOpen(true),
    closeReauth: () => setReauthOpen(false),
    send,
  };
}
