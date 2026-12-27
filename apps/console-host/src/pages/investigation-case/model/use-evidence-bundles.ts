// SCR-071 증거 묶음: 만들기·열기·내보내기·보존 이유 바꾸기·보존 끝 요청. 묶음마다 적는 칸도 여기 있다.
import { useState } from 'react';
import { exportBody, exportContentType, exportFilename, exportIssue, holdChangeBody, holdChangeIssue, holdEndIssue, holdEndRequestBody, investigationsProblem, workbenchProblem } from './investigation-case';
import { investigations, type CaseDesk } from './use-case-desk';

export type Bundle = Record<string, unknown>;
export type ExportKind = 'AUTHORITY' | 'PROMOTER' | 'COMPLAINT';
export type HoldReason = 'DISPUTE' | 'INVESTIGATION';
/** 묶음마다 적는 칸: 보존 근거·자료 요청 번호·바꿀 보존 이유 */
export interface BundleInput {
  basis?: string;
  dataRequestId?: string;
  holdReason?: HoldReason;
}
export interface BundleDetail {
  bundleId: string;
  data: Record<string, unknown>;
}

/** blob을 만들어 브라우저 내려받기로 넘긴다 */
function startDownload(data: unknown, type: string, filename: string) {
  const blob = new Blob([typeof data === 'string' ? data : JSON.stringify(data)], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** caseReason: '소명·조치'의 사유 칸. 묶음을 만드는 까닭으로 함께 쓴다 */
export function useEvidenceBundles({ caseId, setMessage, busy, setBusy, sendOnce, act }: CaseDesk, caseReason: string) {
  const [bundleDetail, setBundleDetail] = useState<BundleDetail | null>(null);
  const [inputs, setInputs] = useState<Record<string, BundleInput>>({});
  const [exportReason, setExportReason] = useState('');

  const edit = (bundleId: string, patch: BundleInput) => setInputs((prev) => ({ ...prev, [bundleId]: { ...prev[bundleId], ...patch } }));

  const make = async () => {
    await act(async () => {
      const { createOpsFraudCaseEvidenceBundle } = await investigations();
      const body = { reason: caseReason || '사건 조치 근거' };
      await sendOnce(['bundle', body], (key) => createOpsFraudCaseEvidenceBundle(caseId, body as never, { headers: { 'idempotency-key': key } } as never));
    });
  };

  const open = async (bundleId: string) => {
    try {
      const { getOpsEvidenceBundle } = await investigations();
      const r = await getOpsEvidenceBundle(bundleId);
      setBundleDetail({ bundleId, data: r.data as unknown as Record<string, unknown> });
    } catch (e) {
      setMessage(workbenchProblem(e));
    }
  };

  /**
   * 기관 제출(AUTHORITY)은 그 묶음 칸에 적은 자료 요청 번호가 있어야 하고, 서버가 준
   * Content-Disposition의 파일 이름을 먼저 쓴다(없으면 종류별 이름).
   */
  const exportAs = async (bundleId: string, kind: ExportKind) => {
    const dataRequestId = kind === 'AUTHORITY' ? inputs[bundleId]?.dataRequestId?.trim() || undefined : undefined;
    const issue = exportIssue(kind, exportReason, dataRequestId);
    if (issue) {
      setMessage(issue);
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const { createOpsEvidenceBundleExport } = await investigations();
      const body = exportBody(kind, exportReason, dataRequestId);
      const r = await sendOnce(['export', bundleId, body], (key) => createOpsEvidenceBundleExport(bundleId, body as never, { headers: { 'idempotency-key': key } } as never));
      const disposition = (r.headers as Headers).get('content-disposition');
      const data = r.data as unknown;
      const documentId = typeof data === 'object' && data !== null ? String((data as Record<string, unknown>).documentId ?? '') : '';
      const filename = exportFilename(kind, { 'content-disposition': disposition ?? undefined }, caseId, documentId || undefined);
      startDownload(data, exportContentType(kind), filename);
      setMessage(`${filename} 내려받기를 시작했습니다`);
    } catch (e) {
      setMessage(investigationsProblem(e).message);
    } finally {
      setBusy(false);
    }
  };

  /** 이의 기간 → 분쟁·수사, 한 번. 상태 판정은 서버가 다시 한다 */
  const changeHold = async (b: Bundle) => {
    const bundleId = String(b.bundleId);
    const { basis = '', holdReason = 'DISPUTE' } = inputs[bundleId] ?? {};
    const issue = holdChangeIssue({ holdReason: String(b.holdReason), status: String(b.status) }, holdReason, basis);
    if (issue) {
      setMessage(issue);
      return;
    }
    const isDone = await act(async () => {
      const { createOpsEvidenceBundleHoldChange } = await investigations();
      const body = holdChangeBody(holdReason, basis);
      await sendOnce(['hold-change', bundleId, body], (key) => createOpsEvidenceBundleHoldChange(bundleId, body as never, { headers: { 'idempotency-key': key } } as never));
    }, '보존 이유를 바꿨습니다.');
    if (isDone) edit(bundleId, { basis: '' });
  };

  const requestHoldEnd = async (b: Bundle) => {
    const bundleId = String(b.bundleId);
    const basis = inputs[bundleId]?.basis ?? '';
    const issue = holdEndIssue({ holdReason: String(b.holdReason), status: String(b.status), holdEndRequest: b.holdEndRequest ?? null }, basis);
    if (issue) {
      setMessage(issue);
      return;
    }
    const isDone = await act(async () => {
      const { createOpsEvidenceBundleHoldEndRequest } = await investigations();
      const body = holdEndRequestBody(basis);
      await sendOnce(['hold-end', bundleId, body], (key) => createOpsEvidenceBundleHoldEndRequest(bundleId, body as never, { headers: { 'idempotency-key': key } } as never));
    }, '보존 끝을 요청했습니다. 다른 사람이 확인해야 끝납니다.');
    if (isDone) edit(bundleId, { basis: '' });
  };

  return { bundleDetail, inputs, edit, exportReason, setExportReason, make, open, exportAs, changeHold, requestHoldEnd };
}

export type EvidenceBundles = ReturnType<typeof useEvidenceBundles>;
