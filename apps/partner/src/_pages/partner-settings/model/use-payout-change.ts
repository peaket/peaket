// 정산 계좌 바꾸기의 차례와 호출(ADR-0370 결정 5·9, d5 §6.1 ⑥).
// 재인증(비밀번호·인증 앱 코드 → 패스키, act PAYOUT_ACCOUNT) → 새 계좌 입력 → PUT(If-Match = 읽은 판) → 완료.
// 두 대화상자가 값을 이어 쓴다: 계좌를 내지 못하면 재인증부터 다시 하되 고른 은행과 예금주는 남는다. 그래서 상태를 대화상자마다 나누지 않고 여기 둔다.
// 입력한 계좌번호는 이 상태에만 두고 PUT 뒤·닫을 때 지운다(저장소·주소·로그 없음).
// 재인증 실행부(WebAuthn 변환)는 누를 때 늦게 가져온다(docs/frontend.md §4.1).
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AdminGate } from '@/features/admin-only';
import { putPayoutAccount } from '@/shared/api/partner-live';
import { isProblem } from '@/shared/api/problem';
import { payoutAccountQuery } from '@/shared/api/queries/account';
import { kstMonthDay, payoutProblemMessage } from './payout-live';

export const ACCOUNT_NUMBER_MAX = 20;
const ACCOUNT_NUMBER = new RegExp(`^[0-9]{6,${ACCOUNT_NUMBER_MAX}}$`);
export const HOLDER_NAME_MAX = 100;

export type PayoutChangeStep = 'closed' | 'reauth' | 'change';

/** version은 읽은 계좌의 판이다. 아직 읽지 못했으면 null이고 내지 않는다 */
export function usePayoutChange({ gate, version }: { gate: AdminGate; version: number | null }) {
  const { isMember, noteRefusal } = gate;
  const queryClient = useQueryClient();
  const [step, setStep] = useState<PayoutChangeStep>('closed');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [reauthToken, setReauthToken] = useState('');
  const [bankCode, setBankCode] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [holderName, setHolderName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneHold, setDoneHold] = useState<string | null>(null);

  function clearInputs() {
    setPassword('');
    setCode('');
    setReauthToken('');
    setBankCode('');
    setAccountNumber('');
    setHolderName('');
    setError(null);
  }

  function close() {
    clearInputs();
    setStep('closed');
  }

  function open() {
    if (isMember) return;
    clearInputs();
    setDoneHold(null);
    setStep('reauth');
  }

  async function reauth() {
    if (!password || !/^[0-9]{6}$/.test(code.replace(/\s/g, ''))) {
      setError('비밀번호와 인증 앱의 6자리 코드를 적어 주세요');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { requestReauth } = await import('@/shared/api/reauth');
      const token = await requestReauth('PAYOUT_ACCOUNT', { password, code: code.replace(/\s/g, '') });
      setPassword('');
      setCode('');
      setReauthToken(token);
      setStep('change');
    } catch (e) {
      setPassword('');
      setCode('');
      setError(isProblem(e) ? payoutProblemMessage(e) : '패스키로 확인하지 못했습니다. 다시 시도해 주세요');
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (version === null) return;
    if (!bankCode || !ACCOUNT_NUMBER.test(accountNumber) || holderName.trim().length === 0 || holderName.trim().length > HOLDER_NAME_MAX) {
      setError(payoutProblemMessage({ status: 400, type: 'invalid-body' }));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const next = await putPayoutAccount(
        { bankCode, accountNumber, holderName: holderName.trim() },
        { ifMatch: `"${version}"`, reauthToken },
      );
      setAccountNumber('');
      setHolderName('');
      setBankCode('');
      setReauthToken('');
      setStep('closed');
      queryClient.setQueryData(payoutAccountQuery.queryKey, next);
      setDoneHold(kstMonthDay(next.holdUntil));
    } catch (e) {
      // 재인증 토큰은 한 번만 쓴다. 실패하면 버리고, 403 reauth-required면 재인증 대화상자부터 다시 연다
      setReauthToken('');
      setAccountNumber('');
      const problem = isProblem(e) ? e : null;
      if (noteRefusal(e)) {
        setStep('closed');
      } else if (problem && problem.status === 403 && problem.type === 'reauth-required') {
        setStep('reauth');
      } else if (problem && (problem.status === 412 || problem.status === 428)) {
        setStep('closed');
        // 다른 사람이 먼저 바꿨다. 새 판을 읽어야 다시 낼 수 있다
        void queryClient.invalidateQueries({ queryKey: payoutAccountQuery.queryKey });
      } else {
        setStep('reauth');
      }
      setError(problem ? payoutProblemMessage(problem) : '서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요');
    } finally {
      setBusy(false);
    }
  }

  return {
    step,
    busy,
    /** 열린 대화상자의 오류. 닫혔으면 화면이 보인다 */
    error,
    /** 바꾼 뒤 지급 보류가 끝나는 날(KST 'M/D') */
    doneHold,
    open,
    close,
    password,
    setPassword,
    code,
    setCode,
    reauth,
    bankCode,
    setBankCode,
    accountNumber,
    setAccountNumber,
    holderName,
    setHolderName,
    submit,
  };
}

export type PayoutChange = ReturnType<typeof usePayoutChange>;
