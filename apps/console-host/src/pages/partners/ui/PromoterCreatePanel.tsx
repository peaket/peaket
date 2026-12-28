// SCR-065 파트너사 등록(첫 계약). 닫아도 쓰던 값을 지키려고 늘 두고, 닫혔으면 그리지 않는다.
import { useState, type FormEvent } from 'react';
import { promotersChanged } from '@/shared/api/promoters-query';
import { useLayout } from '@/shared/lib/layout';
import { contractProblemMessage, parseBp, type GuaranteeKind } from '../model/contracts';
import type { PromoterDesk } from '../model/use-promoter-desk';

export interface PromoterCreatePanelProps {
  isOpen: boolean;
  desk: PromoterDesk;
  onClose(): void;
  onCreated(promoterId: string): void;
}

export function PromoterCreatePanel({ isOpen, desk, onClose, onCreated }: PromoterCreatePanelProps) {
  const isPhone = useLayout() === 'phone';
  const [name, setName] = useState('');
  const [rate, setRate] = useState('10');
  const [guarantee, setGuarantee] = useState('10');
  const [kind, setKind] = useState<GuaranteeKind>('DEPOSIT');

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (desk.isBusy) return;
    const { client, setNotice, setBusy, keepNoticeUntil, sendOnce } = desk;
    const legalName = name.trim();
    const commissionRateBp = parseBp(rate);
    const guaranteeRateBp = parseBp(guarantee);
    if (!legalName || commissionRateBp === undefined || guaranteeRateBp === undefined) {
      setNotice({ tone: 'bad', text: '상호와 수수료율·보증 비율(0~100%)을 확인해 주세요.' });
      return;
    }
    setBusy(true);
    try {
      const { createOpsPromoter } = await import('@peaket/api-client/endpoints/ops');
      const body = { legalName, commissionRateBp, guaranteeRateBp, guaranteeKind: kind };
      const created = await sendOnce(['promoter', body], (key) => createOpsPromoter(body, { headers: { 'idempotency-key': key } }));
      onClose();
      setName('');
      const { promoterId } = created.data as unknown as { promoterId: string };
      setNotice({ tone: 'ok', text: '파트너사와 첫 계약을 등록했습니다.' });
      keepNoticeUntil(promoterId);
      await promotersChanged(client);
      onCreated(promoterId);
    } catch (error) {
      setNotice({ tone: 'bad', text: contractProblemMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  if (!isOpen) return null;
  return (
    <form className="widget" aria-labelledby="h-create" noValidate onSubmit={(e) => void create(e)}>
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-create">파트너사 등록(첫 계약)</h2>
      </div>
      <div className="widget-body" style={{ gap: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: isPhone ? '1fr' : 'repeat(4,minmax(0,1fr))', gap: 12 }}>
          <label className="field">
            <span className="label">상호</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
          </label>
          <label className="field">
            <span className="label">중개수수료율(%)</span>
            <input className="input" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
          </label>
          <label className="field">
            <span className="label">계약 보증(%)</span>
            <input className="input" inputMode="decimal" value={guarantee} onChange={(e) => setGuarantee(e.target.value)} />
          </label>
          <label className="field">
            <span className="label">보증 종류</span>
            <select className="input" value={kind} onChange={(e) => setKind(e.target.value as GuaranteeKind)}>
              <option value="DEPOSIT">보증금</option>
              <option value="PERFORMANCE_BOND">이행보증보험</option>
            </select>
          </label>
        </div>
        <p className="hint">첫 계약은 등록과 함께 정해지고 승인 업무를 만들지 않습니다. 이후 변경만 2인 승인입니다.</p>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button className="btn btn-outline" type="button" onClick={onClose}>취소</button>
          <button className="btn btn-primary" type="submit" disabled={desk.isBusy}>등록</button>
        </div>
      </div>
    </form>
  );
}
