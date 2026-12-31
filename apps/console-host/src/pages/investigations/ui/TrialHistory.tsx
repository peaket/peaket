// SCR-070 ⑥ 이 회차에서 돌린 시험들. 누르면 위에 그 결과를 보인다.
import { StaffName } from '@/features/staff-name';
import { kstDateTime } from '@/shared/lib/kst';
import { changesText, isRunning, type Trial } from '../model/rule-trials';

export interface TrialHistoryProps {
  trials: readonly Trial[];
  chosenId: string | null;
  onChoose(trialId: string): void;
}

function outcomeText({ status, result }: Trial): string {
  if (status === 'FAILED') return '끝내지 못함';
  return result ? `후보 ${result.baseClusterCount} → ${result.changedClusterCount}(새로 ${result.addedCount} · 빠짐 ${result.droppedCount})` : '계산 중';
}

export function TrialHistory({ trials, chosenId, onChoose }: TrialHistoryProps) {
  return (
    <ul className="col" style={{ gap: 8 }} aria-label="지난 시험">
      {trials.map((t) => (
        <li key={t.trialId} className="card-flat pad row between wrap" style={{ gap: 8, alignItems: 'center' }}>
          <span className="col" style={{ gap: 2, minWidth: 0 }}>
            <span className="t-sm fw-b">{changesText(t)}</span>
            <span className="t-xs muted">{kstDateTime(t.requestedAt)} · <StaffName accountId={t.requestedBy} /> · {t.reason}</span>
            <span className="t-sm">{outcomeText(t)}</span>
          </span>
          <button className="btn btn-outline btn-sm" type="button" aria-pressed={t.trialId === chosenId} disabled={isRunning(t)} onClick={() => onChoose(t.trialId)}>{t.trialId === chosenId ? '보는 중' : '결과 보기'}</button>
        </li>
      ))}
    </ul>
  );
}
