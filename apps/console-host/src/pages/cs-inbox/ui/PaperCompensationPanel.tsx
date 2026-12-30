// SCR-045 종이 표로 접수한 배상의 계좌 입력(createOpsPaperTicketCompensationAccount, cs_lead, ADR-0691). 패스키로 다시 인증한 뒤 보낸다.
// 계좌는 이 화면의 상태에만 두고 보내면 지운다. 브라우저 저장소에 두지 않는다(POL-014).
import { useState } from 'react';
import { REFUND_BANKS, refundAccountShape } from '@peaket/validation/refund-account';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { paperProblemText } from '../model/paper-ticket';
import { type CaseDesk, ops } from '../model/use-case-desk';

const EMPTY = { bankCode: '', accountNumber: '', holderName: '' };

export function PaperCompensationPanel({ compensationId, canSend, desk }: { compensationId: string; canSend: boolean; desk: CaseDesk }) {
  const [account, setAccount] = useState(EMPTY);
  const [isReauthOpen, setReauthOpen] = useState(false);
  const [isSending, setSending] = useState(false);
  const { setNotice, tellWriteFailure } = desk;

  const ask = () => {
    setNotice(null);
    if (refundAccountShape(account).ok) setReauthOpen(true);
    else setNotice({ tone: 'bad', text: '은행, 계좌번호, 예금주를 확인해 주세요' });
  };

  const send = async (reauthToken: string) => {
    setReauthOpen(false);
    setSending(true);
    try {
      const { createOpsPaperTicketCompensationAccount } = await ops();
      const { data } = await createOpsPaperTicketCompensationAccount(compensationId, account, { headers: { 'X-Reauth-Token': reauthToken } as HeadersInit });
      setAccount(EMPTY);
      setNotice({ tone: 'ok', text: `끝 번호 ${data.accountLast4 ?? '—'} 계좌로 배상금 ${data.amount.toLocaleString('ko-KR')}원의 송금을 맡겼습니다. 결과를 적고 건을 닫아 주세요.` });
    } catch (e) {
      const text = paperProblemText(e);
      await tellWriteFailure(e, text === null ? { kind: 'other', text: '송금을 맡기지 못했습니다. 다시 눌러도 두 번 보내지 않습니다.' } : { kind: 'refused', text });
    } finally {
      setSending(false);
    }
  };

  return (
    <section aria-labelledby="h-paper-compensation" className="col" style={{ gap: 8 }}>
      <h3 className="t-sm fw-b" id="h-paper-compensation">
        배상금 보내기
      </h3>
      <p className="t-sm muted">표와 카드 영수증은 접수할 때 확인했습니다. 산 분에게 계좌를 받아 넣으면 바로 송금을 맡깁니다. 접수한 사람은 넣을 수 없습니다.</p>
      {canSend ? (
        <form
          className="col"
          style={{ gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            ask();
          }}
        >
          <label className="field">
            <span className="label">은행</span>
            <select className="input" value={account.bankCode} onChange={(e) => setAccount({ ...account, bankCode: e.target.value })}>
              <option value="">골라 주세요</option>
              {REFUND_BANKS.map((bank) => (
                <option key={bank.code} value={bank.code}>
                  {bank.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">계좌번호</span>
            <input className="input" inputMode="numeric" maxLength={30} autoComplete="off" value={account.accountNumber} onChange={(e) => setAccount({ ...account, accountNumber: e.target.value })} />
          </label>
          <label className="field">
            <span className="label">예금주</span>
            <input className="input" maxLength={60} autoComplete="off" value={account.holderName} onChange={(e) => setAccount({ ...account, holderName: e.target.value })} />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn btn-primary" type="submit" disabled={isSending}>
              다시 인증하고 보내기
            </button>
          </div>
        </form>
      ) : (
        <p className="t-sm muted" role="note">
          계좌는 CS 책임자가 태블릿이나 데스크톱에서 넣습니다.
        </p>
      )}
      <ReauthDialog open={isReauthOpen} act="APPROVAL" description="배상금을 보내려면 비밀번호와 패스키로 다시 인증해 주세요." onDone={(token) => void send(token)} onClose={() => setReauthOpen(false)} />
    </section>
  );
}
