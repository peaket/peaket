// SCR-032 통보의 집행: 노출 차단·철회 복원·공문 올리기·조치 결과서 다시 만들기(F-07-11, LCH-160).
import { useRef } from 'react';
import { originalFileIssue, type Availability } from './compliance';
import { noticeActionPlan, noticeActionsFor, type NoticeStatus } from './notice';
import { text } from './raw-values';
import { type ComplianceDesk, ops } from './use-compliance-desk';

type Notice = Record<string, unknown>;

export function useNoticeActions({ desk, role, regenerateReport }: { desk: ComplianceDesk; role: string | null; regenerateReport: Availability }) {
  const { run, refuse } = desk;
  /** 통보 차단·철회·결과서 다시 만들기는 같은 대상·같은 조치의 재시도에 같은 Idempotency-Key를 쓴다(성공하면 지운다) */
  const noticeKeys = useRef(new Map<string, string>());
  const noticeKeyFor = (noticeId: string, action: 'TAKEDOWN' | 'WITHDRAWAL' | 'REPORT'): string => {
    const slot = `${action}:${noticeId}`;
    const saved = noticeKeys.current.get(slot);
    if (saved) return saved;
    const key = crypto.randomUUID();
    noticeKeys.current.set(slot, key);
    return key;
  };
  const actionsOf = (notice: Notice) => noticeActionsFor({ status: text(notice.status) as NoticeStatus }, role ?? undefined);

  return {
    takeDown: async (notice: Notice, reason: string): Promise<boolean> => {
      if (!actionsOf(notice).includes('TAKEDOWN')) return refuse('지금 상태나 역할에서는 노출을 차단할 수 없습니다.');
      const id = text(notice.noticeId);
      const plan = noticeActionPlan(reason, noticeKeyFor(id, 'TAKEDOWN'));
      if (!plan.ok) return refuse(plan.errors.join(' '));
      return run(async () => {
        const { createOpsComplianceNoticeTakedown } = await ops();
        await createOpsComplianceNoticeTakedown(id, plan.body, { headers: plan.headers });
        noticeKeys.current.delete(`TAKEDOWN:${id}`);
      }, '노출을 차단했습니다. 조치 결과서를 문서 목록에서 내려받아 기관에 회신해 주세요.');
    },
    withdraw: async (notice: Notice, reason: string): Promise<boolean> => {
      if (!actionsOf(notice).includes('WITHDRAWAL')) return refuse('지금 상태나 역할에서는 통보를 철회할 수 없습니다.');
      const id = text(notice.noticeId);
      const plan = noticeActionPlan(reason, noticeKeyFor(id, 'WITHDRAWAL'));
      if (!plan.ok) return refuse(plan.errors.join(' '));
      return run(async () => {
        const { createOpsComplianceNoticeWithdrawal } = await ops();
        await createOpsComplianceNoticeWithdrawal(id, plan.body, { headers: plan.headers });
        noticeKeys.current.delete(`WITHDRAWAL:${id}`);
      }, '통보 철회로 노출을 되살렸습니다.');
    },
    uploadLetter: (notice: Notice, file: File) => {
      const issue = originalFileIssue(file);
      if (issue) return refuse(issue);
      const id = text(notice.noticeId);
      void run(async () => {
        const { createOpsComplianceNoticeDocument } = await ops();
        await createOpsComplianceNoticeDocument(id, { kind: 'OFFICIAL_LETTER', file });
      }, '공문 원본을 올렸습니다. 악성 코드 검사가 끝나면 내려받을 수 있습니다.');
    },
    /** 조치 결과서 다시 만들기(LCH-160, ADR-0400 결정 7). 같은 통보의 재시도는 같은 키라 같은 문서가 돌아온다 */
    regenerate: (notice: Notice) => {
      if (!regenerateReport.enabled) return refuse(regenerateReport.reason ?? '지금은 결과서를 다시 만들 수 없습니다.');
      const id = text(notice.noticeId);
      void run(async () => {
        const { createOpsComplianceNoticeActionReport } = await ops();
        await createOpsComplianceNoticeActionReport(id, { headers: { 'Idempotency-Key': noticeKeyFor(id, 'REPORT') } });
        noticeKeys.current.delete(`REPORT:${id}`);
      }, '조치 결과서를 다시 만들었습니다. 문서 목록에서 내려받을 수 있습니다.');
    },
  };
}
