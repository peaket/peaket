// SCR-047 일괄 환불 작업의 일시정지·재개(F-07-15 I-06). commander만 사유를 적고 누른다. 재개 조건이 나빠도 막지 않는다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';
import { cancellationAnswered } from '../model/cancellation-queries';
import type { CancellationDesk, JobAction } from '../model/use-cancellation-desk';

type PgChoice = 'ALL' | 'TOSS' | 'PORTONE' | 'SIMULATOR';

export function JobControls({ requestId, role, desk }: { requestId: string; role: ConsoleRole; desk: CancellationDesk }) {
  const { setNotice, actionBusy, setActionBusy, tellWriteProblem } = desk;
  const client = useQueryClient();
  const [actionPg, setActionPg] = useState<PgChoice>('ALL');
  const [actionReason, setActionReason] = useState('');

  const pauseOrResume = async (kind: JobAction) => {
    if (role !== 'commander') return;
    if (!actionReason.trim()) {
      setNotice({ tone: 'bad', text: '사유를 적어 주세요' });
      return;
    }
    setActionBusy(kind);
    setNotice(null);
    try {
      const [{ createOpsEventCancellationPause, createOpsEventCancellationResumption }] = await Promise.all([import('@peaket/api-client/endpoints/ops')]);
      const call = kind === 'pause' ? createOpsEventCancellationPause : createOpsEventCancellationResumption;
      const pgChoice = actionPg === 'ALL' ? null : actionPg;
      const body = { reason: actionReason.trim(), pg: pgChoice };
      const r = await call(requestId, body);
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

  return (
    <div className="col" style={{ gap: 8 }}>
      <p className="hint">재개 조건은 결제사 몫마다 최근 5분 호출·실패율과 서킷 상태로 보입니다. 조건이 나빠도 commander는 사유를 적고 판단해 재개할 수 있습니다.</p>
      <div className="row wrap" style={{ gap: 8 }}>
        <label className="field" style={{ minWidth: 180 }}>
          <span className="label">결제사 몫</span>
          <select className="input" value={actionPg} onChange={(e) => setActionPg(e.target.value as PgChoice)} disabled={role !== 'commander' || actionBusy !== null}>
            <option value="ALL">전체</option>
            <option value="TOSS">TOSS</option>
            <option value="PORTONE">PORTONE</option>
            <option value="SIMULATOR">SIMULATOR</option>
          </select>
        </label>
        <label className="field" style={{ flex: 1, minWidth: 220 }}>
          <span className="label">일시정지·재개 사유 (필수)</span>
          <input
            className="input"
            value={actionReason}
            maxLength={500}
            onChange={(e) => setActionReason(e.target.value)}
            disabled={role !== 'commander' || actionBusy !== null}
          />
        </label>
        <div className="row" style={{ gap: 8, alignSelf: 'flex-end' }}>
          <button
            className="btn btn-outline"
            type="button"
            onClick={() => void pauseOrResume('pause')}
            disabled={role !== 'commander' || actionBusy !== null}
            title={role === 'commander' ? undefined : 'commander만 일시정지할 수 있습니다'}
          >
            {actionBusy === 'pause' ? '일시정지 중…' : '일시정지'}
          </button>
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => void pauseOrResume('resume')}
            disabled={role !== 'commander' || actionBusy !== null}
            title={role === 'commander' ? undefined : 'commander만 재개할 수 있습니다'}
          >
            {actionBusy === 'resume' ? '재개 중…' : '재개'}
          </button>
        </div>
      </div>
      {role === 'commander' ? null : <p className="hint">commander만 일시정지·재개할 수 있습니다.</p>}
    </div>
  );
}
