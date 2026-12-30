'use client';
// SCR-037 [매표소] 탭의 판매 기록 내려받기(ADR-0692). 파일은 이 브라우저에서 만든다.
import { useState } from 'react';
import { listPartnerBoxOfficeSales } from '@/shared/api/partner-live';
import { problemMessage } from '@/shared/api/problem';
import { saveBlob } from '@/shared/lib/save-blob';
import { boxOfficeSalesCsv } from '../model/box-office-sales';

/** 엑셀이 한글을 깨뜨리지 않게 앞에 붙이는 표시 */
const UTF8_MARK = '\uFEFF';

export function BoxOfficeSalesDownload({ eventId }: { eventId: string }) {
  const [isLoading, setLoading] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const download = async () => {
    setLoading(true);
    setFailure(null);
    try {
      const sales = await listPartnerBoxOfficeSales(eventId);
      saveBlob(new Blob([UTF8_MARK, boxOfficeSalesCsv(sales)], { type: 'text/csv' }), '매표소 판매 기록.csv');
    } catch (e) {
      setFailure(problemMessage(e, '판매 기록을 내려받지 못했습니다. 잠시 뒤 다시 시도해 주세요.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="col" style={{ gap: 6 }}>
      <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} disabled={isLoading} aria-busy={isLoading} onClick={() => void download()}>
        <i className="ic ic-download" aria-hidden="true" /> {isLoading ? '판매 기록을 모으는 중' : '판매 기록 내려받기'}
      </button>
      <span className="t-xs muted">구매자 정보는 받지 않아 파일에도 없습니다.</span>
      {failure === null ? null : (
        <p className="t-sm tx-danger" role="alert">
          {failure}
        </p>
      )}
    </div>
  );
}
