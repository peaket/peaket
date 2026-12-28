// SCR-032 접속기록 점검의 처리: 월 점검 완료와 이상 건 종결(FR-064).
import { validateFindingResolution } from './compliance';
import { text } from './raw-values';
import { type ComplianceDesk, ops } from './use-compliance-desk';

export const accessReviewActionsOf = ({ run, refuse }: ComplianceDesk) => ({
  complete: async (review: Record<string, unknown>): Promise<boolean> => {
    const reviewId = text(review.reviewId);
    return run(async () => {
      const { createOpsComplianceAccessReviewCompletion } = await ops();
      await createOpsComplianceAccessReviewCompletion(reviewId);
    }, '월 정기 점검을 완료로 기록했습니다.');
  },
  resolve: (findingId: string, d: { reason: string; action: string }) => {
    const issue = validateFindingResolution(d);
    if (issue) return refuse(issue);
    void run(async () => {
      const { createOpsComplianceAccessFindingResolution } = await ops();
      await createOpsComplianceAccessFindingResolution(findingId, { reason: d.reason, action: d.action as never });
    }, '이상 건을 종결했습니다.');
  },
});
