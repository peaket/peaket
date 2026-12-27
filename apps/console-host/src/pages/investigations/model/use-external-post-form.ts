// SCR-070 외부 게시물 등록: 입력과 보내기. 캡처와 가릴 자리는 useCapturePick이 갖는다.
import { useState } from 'react';
import { capturedAtIso, externalPostBody, externalPostIssues, type ExternalPostFormInput } from './investigations';
import { useCapturePick } from './use-capture-pick';
import { investigations, type InvestigationDesk } from './use-investigation-desk';

export type PostSource = ExternalPostFormInput['source'];
const NO_CHECKS = [false, false, false];

export function useExternalPostForm(eventId: string, { busy, setBusy, setMessage, load, sendOnce, tellWriteProblem }: InvestigationDesk) {
  const [url, setUrl] = useState('');
  const [capturedAt, setCapturedAt] = useState('');
  const [source, setSource] = useState<PostSource>('MANUAL');
  const [reportCaseId, setReportCaseId] = useState('');
  const [claimedSeats, setClaimedSeats] = useState('');
  const [checks, setChecks] = useState(NO_CHECKS);
  const picked = useCapturePick(setMessage);

  const register = async () => {
    if (!picked.capture) {
      setMessage('캡처 파일을 골라 주세요');
      return;
    }
    const input: ExternalPostFormInput = {
      eventId,
      url,
      capturedAt: capturedAtIso(capturedAt, Date.now()),
      source,
      ...(reportCaseId ? { reportCaseId } : {}),
      ...(claimedSeats ? { claimedSeats } : {}),
      capture: picked.capture,
      maskRegions: picked.regions,
      checks,
    };
    const issues = externalPostIssues(input);
    if (issues.length > 0) {
      setMessage(issues[0]!);
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const { createOpsExternalPost } = await investigations();
      // 쿠키 인증 multipart 쓰기라 서버가 X-Requested-With를 요구한다(없으면 400)
      const { name, type, sizeBytes } = picked.capture;
      await sendOnce(['external-post', { ...input, capture: { name, type, sizeBytes } }], (key) =>
        createOpsExternalPost(externalPostBody(input), { headers: { 'X-Requested-With': 'XMLHttpRequest', 'Idempotency-Key': key } }),
      );
      setUrl('');
      setChecks(NO_CHECKS);
      picked.clear();
      await load();
    } catch (e) {
      await tellWriteProblem(e);
    } finally {
      setBusy(false);
    }
  };

  return {
    url,
    setUrl,
    capturedAt,
    setCapturedAt,
    source,
    setSource,
    reportCaseId,
    setReportCaseId,
    claimedSeats,
    setClaimedSeats,
    checks,
    check: (index: number, isOn: boolean) => setChecks((xs) => xs.map((x, i) => (i === index ? isOn : x))),
    picked,
    register,
  };
}

export type ExternalPostFormState = ReturnType<typeof useExternalPostForm>;
