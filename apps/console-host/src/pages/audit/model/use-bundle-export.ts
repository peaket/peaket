// SCR-031 검증 묶음 내보내기(C-T39, ADR-0348): 대화상자 열고 닫기, 전송, 파일로 내려받기. 사유 글은 대화상자가 갖는다.
import { useState } from 'react';
import type { BundleChoice } from './audit';

function downloadJson(name: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const exportErrorOf = (e: unknown): string =>
  (e as { status?: unknown } | null)?.status === 403 ? '검증 묶음은 commander만 내보낼 수 있습니다' : '검증 묶음을 내보내지 못했습니다. 잠시 뒤 다시 시도해 주세요';

export function useBundleExport(choice: BundleChoice) {
  const [isOpen, setOpen] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 내보낸 횟수. 다음 창은 앞 사유를 비우고 연다 */
  const [sentCount, setSentCount] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  const open = () => {
    setError(null);
    setOpen(true);
  };

  const send = async (reason: string) => {
    if (!choice.ok) {
      setError(choice.reason);
      return;
    }
    const { checkpoint: { checkpointId }, record: { seq } } = choice.target;
    setBusy(true);
    setError(null);
    try {
      const { createOpsAuditVerificationBundle } = await import('@peaket/api-client/endpoints/ops');
      const r = await createOpsAuditVerificationBundle(checkpointId, { reason, seq });
      downloadJson(`peaket-audit-bundle-${checkpointId}-${seq}.json`, r.data);
      setOpen(false);
      setSentCount((n) => n + 1);
      setNotice('검증 묶음을 내보냈습니다. 내보낸 사실은 감사 기록에 남습니다.');
    } catch (e) {
      setError(exportErrorOf(e));
    } finally {
      setBusy(false);
    }
  };

  return { isOpen, isBusy, error, notice, sentCount, open, close: () => setOpen(false), send };
}
