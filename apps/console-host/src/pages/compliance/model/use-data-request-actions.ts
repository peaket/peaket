// SCR-032 수사기관 자료 요청의 처리: 추출 요청·승인(재인증)·거부·제출 기록·폐기 요구(control-tower §9).
// 추출 요청·승인만 act AUTHORITY_DATA 재인증을 거치고, 토큰은 그 요청 하나의 머리에만 쓴다(ASVS 3.3.4).
import { useState } from 'react';
import { type FileSource, originalFileIssue, validateExtractionDraft, validateSubmissionDraft } from './compliance';
import { arr, obj, text } from './raw-values';
import { type ComplianceDesk, ops } from './use-compliance-desk';

type DataRequest = Record<string, unknown>;

/** 사람이 올리는 원본의 종류(제출 파일은 서버가 만든다) */
export type OriginalKind = 'OFFICIAL_LETTER' | 'COURT_WARRANT';

interface ExtractionScope {
  dataItems: string[];
  periodFrom?: string;
  periodTo?: string;
  reason: string;
}

/** 재인증을 마치면 보낼 것. 누른 때의 건을 들고 있어, 그 사이 다른 건을 골라도 처음 고른 건에 보낸다 */
type PendingReauth = { kind: 'extract'; request: DataRequest; scope: ExtractionScope } | { kind: 'approve'; request: DataRequest; fileSource: FileSource };

export function useDataRequestActions({ run, refuse, setNotice }: ComplianceDesk) {
  const [reauth, setReauth] = useState<PendingReauth | null>(null);

  const extract = (token: string, request: DataRequest, scope: ExtractionScope) => {
    void run(async () => {
      const { createOpsComplianceDataRequestExtractionRequest } = await ops();
      await createOpsComplianceDataRequestExtractionRequest(text(request.requestId), { dataItems: scope.dataItems as never, reason: scope.reason, ...(scope.periodFrom ? { periodFrom: scope.periodFrom } : {}), ...(scope.periodTo ? { periodTo: scope.periodTo } : {}) }, { headers: { 'X-Reauth-Token': token } });
      setReauth(null);
    }, '추출을 요청했습니다. 요청자가 아닌 commander가 승인해야 자료를 뽑습니다.');
  };

  const approve = (token: string, request: DataRequest, fileSource: FileSource) => {
    const id = text(request.requestId);
    void run(async () => {
      const { createOpsComplianceDataRequestApproval } = await ops();
      await createOpsComplianceDataRequestApproval(id, { fileSource }, { headers: { 'X-Reauth-Token': token } });
    }, fileSource === 'EVIDENCE_BUNDLE' ? '승인했습니다. 부정 거래 조사의 사건에서 증거 묶음을 기관 제출로 내보내면 제출 파일이 붙습니다.' : '추출을 승인했습니다. 승인된 범위만 뽑아 제출 파일을 만듭니다.');
    setReauth(null);
  };

  return {
    isReauthOpen: reauth !== null,
    closeReauth: () => setReauth(null),
    /** 재인증을 마쳤다. 기다리던 요청 하나에 토큰을 쓴다 */
    sendWithToken: (token: string) => {
      if (reauth?.kind === 'extract') extract(token, reauth.request, reauth.scope);
      else if (reauth?.kind === 'approve') approve(token, reauth.request, reauth.fileSource);
    },
    askExtraction: (request: DataRequest, scope: ExtractionScope) => {
      const issue = validateExtractionDraft(scope, request);
      if (issue) return refuse(issue);
      setNotice(null);
      setReauth({ kind: 'extract', request, scope });
    },
    uploadOriginal: (request: DataRequest, kind: OriginalKind, file: File) => {
      const issue = originalFileIssue(file);
      if (issue) return refuse(issue);
      const id = text(request.requestId);
      void run(async () => {
        const { createOpsComplianceDataRequestDocument } = await ops();
        await createOpsComplianceDataRequestDocument(id, { kind, file });
      }, '원본을 올렸습니다. 악성 코드 검사가 끝나면 내려받을 수 있습니다.');
    },
    askApproval: (request: DataRequest, fileSource: FileSource) => {
      setNotice(null);
      setReauth({ kind: 'approve', request, fileSource });
    },
    reject: async (request: DataRequest, outcome: 'REVISE' | 'DECLINE', reason: string): Promise<boolean> => {
      if (reason.trim() === '') return refuse('거부 사유를 적어 주세요');
      const id = text(request.requestId);
      return run(async () => {
        const { createOpsComplianceDataRequestRejection } = await ops();
        await createOpsComplianceDataRequestRejection(id, { outcome, reason });
      }, outcome === 'REVISE' ? '범위를 고쳐 다시 요청하도록 접수로 돌렸습니다.' : '제공하지 않음으로 닫았습니다. 사유가 요청 기록에 남습니다.');
    },
    recordSubmission: (request: DataRequest, d: { submittedAt: string; recipient: string; channel: string; fileSha256: string }) => {
      const issue = validateSubmissionDraft(d, text(obj(arr(request.documents).find((x) => text(x.kind) === 'SUBMISSION_FILE')).sha256));
      if (issue) return refuse(issue);
      const id = text(request.requestId);
      void run(async () => {
        const { createOpsComplianceDataRequestSubmission } = await ops();
        await createOpsComplianceDataRequestSubmission(id, d);
      }, '제출을 기록했습니다. 제공 대장에 남고 보존 기간을 다시 셉니다.');
    },
    demandDisposal: (request: DataRequest, note: string) => {
      if (note.trim() === '') return refuse('폐기를 요구한 방법과 받은 부서를 적어 주세요');
      const id = text(request.requestId);
      void run(async () => {
        const { createOpsComplianceDataRequestDisposalDemand } = await ops();
        await createOpsComplianceDataRequestDisposalDemand(id, { demandedAt: new Date().toISOString(), note });
      }, '폐기 요구를 기록했습니다.');
    },
  };
}
