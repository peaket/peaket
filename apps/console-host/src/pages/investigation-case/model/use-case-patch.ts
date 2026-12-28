// SCR-071 사건 고치기(PATCH)를 보낸다. 읽은 판을 If-Match에 실어, 다른 조사관이 먼저 고쳤으면 서버가 거절하게 한다
// (답을 듣지 못해 다시 보내도 판이 이미 올라 두 번 고쳐지지 않는다).
import type { FraudCasePatch } from '@peaket/api-client/model';
import type { WriteResult } from '@/shared/api/write-desk';
import { investigations, type CaseDesk } from './use-case-desk';

export type PatchCase = (patch: FraudCasePatch) => Promise<WriteResult<unknown>>;

export function patchCaseOf({ caseId, run, reload }: CaseDesk, version: number): PatchCase {
  return async (patch) => {
    const result = await run(async () => {
      const { updateOpsFraudCase } = await investigations();
      return updateOpsFraudCase(caseId, patch, { headers: { 'If-Match': `"${version}"` } });
    });
    if (result.isDone) await reload.detail();
    return result;
  };
}
