// SCR-070 외부 게시물 등록: 칸의 값과 보내기. 등록하면 모든 칸을 비운다(앞 게시물의 값이 다음 게시물에 실리지 않게).
import { useState } from 'react';
import { fromKstInput } from '@/shared/lib/kst-input';
import { externalPostBody, externalPostIssues, reportCaseIdIn, type ExternalPostFormInput, type MaskRegion } from './investigations';
import { investigations, type InvestigationDesk } from './use-investigation-desk';

export interface PostDraft {
  url: string;
  /** KST datetime-local 값 */
  capturedAt: string;
  postedAt: string;
  source: ExternalPostFormInput['source'];
  report: string;
  claimedSeats: string;
  checks: readonly boolean[];
  capture: ExternalPostFormInput['capture'] | null;
  regions: readonly MaskRegion[];
}

const EMPTY: PostDraft = { url: '', capturedAt: '', postedAt: '', source: 'REPORT', report: '', claimedSeats: '', checks: [false, false, false], capture: null, regions: [] };

function inputOf(eventId: string, d: PostDraft, capture: NonNullable<PostDraft['capture']>): ExternalPostFormInput {
  const postedAt = fromKstInput(d.postedAt);
  const reportCaseId = d.source === 'REPORT' ? reportCaseIdIn(d.report) : undefined;
  return {
    eventId,
    url: d.url.trim(),
    capturedAt: fromKstInput(d.capturedAt) ?? '',
    source: d.source,
    ...(postedAt ? { postedAt } : {}),
    ...(reportCaseId ? { reportCaseId } : {}),
    ...(d.claimedSeats.trim() ? { claimedSeats: d.claimedSeats.trim() } : {}),
    capture,
    ...(d.regions.length > 0 ? { maskRegions: d.regions } : {}),
    checks: d.checks,
  };
}

export function useExternalPostForm(eventId: string, { run, reload }: InvestigationDesk) {
  const [draft, setDraft] = useState<PostDraft>(EMPTY);
  const [errors, setErrors] = useState<readonly string[]>([]);

  /** 등록했으면 true */
  const register = async (): Promise<boolean> => {
    if (!draft.capture) {
      setErrors(['화면 캡처를 골라 주세요']);
      return false;
    }
    const input = inputOf(eventId, draft, draft.capture);
    const issues = externalPostIssues(input);
    setErrors(issues);
    if (issues.length > 0) return false;
    // 같은 요청인지는 파일의 내용이 아니라 이름·크기로 본다(바이트를 글로 바꾸면 10MB가 그대로 열쇠가 된다)
    const { name, type, sizeBytes } = draft.capture;
    const result = await run(async (send) => {
      const { createOpsExternalPost } = await investigations();
      // 쿠키 인증 multipart 쓰기라 서버가 X-Requested-With를 요구한다(없으면 400)
      return send(['external-post', { ...input, capture: { name, type, sizeBytes } }], (key) =>
        createOpsExternalPost(externalPostBody(input), { headers: { 'X-Requested-With': 'XMLHttpRequest', 'Idempotency-Key': key } }),
      );
    });
    if (!result.isDone) {
      setErrors([result.message]);
      return false;
    }
    setDraft(EMPTY);
    // 게시물의 좌석이 맞으면 사건 기록과 요약도 바뀐다
    await reload('posts', 'overview');
    return true;
  };

  return { draft, errors, edit: (patch: Partial<PostDraft>) => setDraft((d) => ({ ...d, ...patch })), register };
}

export type ExternalPostForm = ReturnType<typeof useExternalPostForm>;
