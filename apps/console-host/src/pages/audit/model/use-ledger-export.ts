// SCR-031 ④ 감사 원장의 기간 내보내기(ADR-0679): 대화상자 열고 닫기, 전송, 파일로 내려받기. 사유 글은 대화상자가 갖는다.
import { useState } from 'react';
import { failureOf } from '@/shared/api/ops-read';
import { downloadJson } from './download-json';
import { ledgerConditionsOf, type LedgerFilter } from './ledger';

function exportErrorOf(e: unknown): string {
  const { status, type } = failureOf(e);
  if (status === 403) return '감사 원장은 총괄 책임자만 내보낼 수 있습니다';
  if (type === 'too-many-audit-records') return '한 번에 10,000건까지 내보낼 수 있습니다. 기간이나 종류를 좁혀 주세요';
  if (type === 'audit-export-unavailable') return '내보낸 사실을 기록하지 못해 파일을 주지 않았습니다. 잠시 뒤 다시 시도해 주세요';
  return '감사 원장을 내보내지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}

export function useLedgerExport(filter: LedgerFilter) {
  const [isOpen, setOpen] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const open = () => {
    setError(null);
    setNotice(null);
    setOpen(true);
  };

  const send = async (reason: string) => {
    setBusy(true);
    setError(null);
    try {
      const { createOpsAuditRecordExport } = await import('@peaket/api-client/endpoints/ops');
      const { data } = await createOpsAuditRecordExport({ ...ledgerConditionsOf(filter), reason });
      downloadJson(`peaket-audit-records-${filter.fromDate}-${filter.toDate}.json`, data);
      setOpen(false);
      setNotice(`감사 기록 ${data.records.length.toLocaleString('ko-KR')}건을 내보냈습니다. 내보낸 사실은 ‘명단 다운로드 기록’에 남습니다.`);
    } catch (e) {
      setError(exportErrorOf(e));
    } finally {
      setBusy(false);
    }
  };

  return { isOpen, isBusy, error, notice, open, close: () => setOpen(false), send };
}
