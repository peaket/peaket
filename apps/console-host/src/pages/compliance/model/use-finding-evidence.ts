// SCR-032 이상 건 근거의 펼치기·접기와 읽기(OPS-275, ADR-0405 결정 3). 펼칠 때만 읽고, 접으면 그 근거를 버린다.
import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { opsApiAvailable } from '@/shared/api';
import { evidenceProblemMessage, findingEvidenceOf, type EvidenceLoad } from './access-evidence';
import { findingEvidenceQuery } from './compliance-queries';
import { obj } from './raw-values';

const NO_IDS: readonly string[] = [];

/** 근거 질의의 결과를 펼침 칸의 상태로. 계약 칸만 옮긴다 */
function evidenceLoadOf(read: { data: unknown; error: unknown } | undefined): EvidenceLoad {
  if (read?.error) return { kind: 'error', text: evidenceProblemMessage(obj(read.error)) };
  if (read?.data === undefined) return { kind: 'loading' };
  const view = findingEvidenceOf(read.data);
  return view ? { kind: 'ready', view } : { kind: 'error', text: '근거 모양이 올바르지 않습니다. 잠시 뒤 다시 시도해 주세요' };
}

export function useFindingEvidence(role: string | null) {
  const [openFindings, setOpenFindings] = useState<readonly string[]>(NO_IDS);
  const evidenceReads = useQueries({ queries: openFindings.map((findingId) => ({ ...findingEvidenceQuery(findingId), enabled: role === 'commander' && opsApiAvailable() })) });
  const evidence: Record<string, EvidenceLoad> = Object.fromEntries(openFindings.map((findingId, i) => [findingId, evidenceLoadOf(evidenceReads[i])]));

  return {
    evidence,
    foldAll: () => setOpenFindings(NO_IDS),
    /** 읽기라 쓰기 길(run)을 타지 않는다. commander가 아니면 부르지 않는다(서버도 403이다) */
    toggleEvidence: (findingId: string) => {
      if (openFindings.includes(findingId)) setOpenFindings(openFindings.filter((id) => id !== findingId));
      else if (role === 'commander') setOpenFindings([...openFindings, findingId]);
    },
  };
}
