// SCR-049 고른 지급일과 묶음. 주소(?date=&batch=)로 열고, 바꾸면 주소에도 남긴다.
import { useState } from 'react';
import { useSearchParams } from 'react-router';

export const todayKst = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());

export function usePayoutSelection() {
  const [sp, setSp] = useSearchParams();
  const [payoutDate, setPayoutDate] = useState(sp.get('date') ?? todayKst());
  const [selected, setSelected] = useState(sp.get('batch'));

  return {
    payoutDate,
    /** 사람이 고른 묶음. 그 지급일에 없을 수 있다 */
    selected,
    selectBatch: (batchId: string) => {
      setSelected(batchId);
      const q = new URLSearchParams(sp);
      q.set('date', payoutDate);
      q.set('batch', batchId);
      setSp(q, { replace: true });
    },
    changeDate: (date: string) => {
      setPayoutDate(date);
      setSelected(null);
      const q = new URLSearchParams(sp);
      q.set('date', date);
      q.delete('batch');
      setSp(q, { replace: true });
    },
  };
}
