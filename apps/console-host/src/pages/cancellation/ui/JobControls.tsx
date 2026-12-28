// SCR-047 일괄 환불 작업의 일시정지·재개(F-07-15 I-06). commander만 사유를 적고 누른다. 재개 조건이 나빠도 막지 않는다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';
import { BigScreenNote } from '@/features/screen-access';
import { cancellationAnswered } from '../model/cancellation-queries';
import { pgLabel } from '../model/labels';
import type { ProgressPerPg } from '../model/live';
import type { CancellationDesk, JobAction } from '../model/use-cancellation-desk';

type Pg = 'TOSS' | 'PORTONE' | 'SIMULATOR';
const KNOWN_PGS: readonly string[] = ['TOSS', 'PORTONE', 'SIMULATOR'];
const ALL = 'ALL';

export interface JobControlsProps {
  requestId: string;
  role: ConsoleRole;
  isPhone: boolean;
  /** 결제사 몫들. 진행률을 읽지 못했으면 비어 있고, 그때는 작업 전체만 멈추거나 다시 연다 */
  shares: readonly ProgressPerPg[];
  desk: CancellationDesk;
}

export function JobControls({ requestId, role, isPhone, shares, desk }: JobControlsProps) {
  const { setNotice, actionBusy, setActionBusy, tellWriteProblem } = desk;
  const client = useQueryClient();
  const [actionPg, setActionPg] = useState<Pg | typeof ALL>(ALL);
  const [actionReason, setActionReason] = useState('');
  const [issue, setIssue] = useState<string | null>(null);

  const chosen = shares.filter((s) => actionPg === ALL || s.pg === actionPg);
  // 고른 몫의 상태를 모르면 막지 않고 서버에 맡긴다
  const canPause = chosen.length === 0 || chosen.some((s) => s.state !== 'PAUSED' && s.state !== 'COMPLETED');
  const canResume = chosen.length === 0 || chosen.some((s) => s.state === 'PAUSED');

  const pauseOrResume = async (kind: JobAction) => {
    if (role !== 'commander') return;
    setIssue(actionReason.trim() ? null : '사유를 적어 주세요');
    if (!actionReason.trim()) return;
    setActionBusy(kind);
    setNotice(null);
    try {
      const { createOpsEventCancellationPause, createOpsEventCancellationResumption } = await import('@peaket/api-client/endpoints/ops');
      const call = kind === 'pause' ? createOpsEventCancellationPause : createOpsEventCancellationResumption;
      const r = await call(requestId, { reason: actionReason.trim(), ...(actionPg === ALL ? {} : { pg: actionPg }) });
      cancellationAnswered(client, requestId, r.data);
      setActionReason('');
      setNotice({
        tone: 'ok',
        text: kind === 'pause' ? '일괄 환불 작업을 일시정지했습니다' : '일괄 환불 작업을 재개했습니다. 대기 중인 항목부터 다시 처리합니다.',
      });
    } catch (e) {
      await tellWriteProblem(e);
    } finally {
      setActionBusy(null);
    }
  };

  if (role !== 'commander') return <p className="hint">일시정지와 재개는 commander만 합니다.</p>;
  return (
    <div className="col" style={{ gap: 8 }}>
      <p className="hint">멈춰도 이미 보낸 취소의 답은 기다립니다. 재개는 멈춘 몫만 다시 열고, 결과를 모르는 건은 조회로 먼저 확인합니다. 재개 조건이 나빠도 사유를 적고 판단해 재개할 수 있습니다.</p>
      <div className="row wrap" style={{ gap: 8 }}>
        <label className="field" style={{ minWidth: 180 }}>
          <span className="label">결제사 몫</span>
          <select className="input" value={actionPg} onChange={(e) => setActionPg(e.target.value as Pg | typeof ALL)} disabled={actionBusy !== null}>
            <option value={ALL}>전체</option>
            {shares
              .filter((s) => KNOWN_PGS.includes(s.pg))
              .map((s) => (
                <option key={s.pg} value={s.pg}>
                  {pgLabel(s.pg)}
                </option>
              ))}
          </select>
        </label>
        <label className="field" style={{ flex: 1, minWidth: 220 }}>
          <span className="label">일시정지·재개 사유 (필수)</span>
          <input className="input" value={actionReason} maxLength={500} onChange={(e) => setActionReason(e.target.value)} disabled={actionBusy !== null} />
        </label>
        <div className="row" style={{ gap: 8, alignSelf: 'flex-end' }}>
          <button className="btn btn-outline" type="button" onClick={() => void pauseOrResume('pause')} disabled={!canPause || actionBusy !== null}>
            {actionBusy === 'pause' ? '일시정지 중…' : '일시정지'}
          </button>
          {isPhone ? null : (
            <button className="btn btn-primary" type="button" onClick={() => void pauseOrResume('resume')} disabled={!canResume || actionBusy !== null}>
              {actionBusy === 'resume' ? '재개 중…' : '재개'}
            </button>
          )}
        </div>
      </div>
      {issue ? (
        <p className="error-msg" role="alert">
          {issue}
        </p>
      ) : null}
      {canPause ? null : <p className="hint">고른 몫이 이미 멈췄습니다.</p>}
      {canResume ? null : <p className="hint">고른 몫에 멈춘 것이 없어 재개할 것이 없습니다.</p>}
      {isPhone ? <BigScreenNote what="일괄 환불 재개" /> : null}
    </div>
  );
}
