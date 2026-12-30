// [종료 후] 탭의 인시던트와 사후 분석 초안(SCR-029, C-T34, ADR-0704). 할 일은 탭 위 배너가 알리고, 여기서는 선언한 것을 본다.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { OpsIncident } from '@peaket/api-client/model';
import { kstDateTime } from '@/shared/lib/kst';
import { incidentsQuery, readPostmortem } from '../../../model/incident-queries';
import { saveMarkdown } from '../../../model/save-text-file';
import { ReadFailed, ReadPending } from '../../ReadState';
import { DeclareDialog } from './DeclareDialog';

const PATH_TEXT: Record<string, string> = { ALERT: '경보가 먼저 알림', HUMAN: '사람이 먼저 알아챔', EXTERNAL: '밖에서 먼저 알려 옴' };

function DraftButton({ incident }: { incident: OpsIncident }) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const { incidentId } = incident;
  if (!incidentId) return null;
  const save = async () => {
    setState('busy');
    try {
      saveMarkdown(await readPostmortem(incidentId), `postmortem-${incidentId.slice(-8)}.md`);
      setState('idle');
    } catch {
      setState('failed');
    }
  };
  return (
    <span className="row wrap" style={{ gap: 8 }}>
      {state === 'failed' ? (
        <span className="t-xs" role="alert">
          초안을 받지 못했습니다. 다시 눌러 주세요
        </span>
      ) : null}
      <button className="btn btn-outline btn-sm" type="button" disabled={state === 'busy'} onClick={() => void save()}>
        <i className="ic ic-download" aria-hidden="true" />
        {state === 'busy' ? '받는 중…' : '사후 분석 초안 받기'}
      </button>
    </span>
  );
}

function Declared({ incident }: { incident: OpsIncident }) {
  return (
    <li className="row between wrap" style={{ gap: '6px 12px' }}>
      <span className="col" style={{ gap: 2 }}>
        <span className="fw-b">{incident.summary}</span>
        <span className="t-xs muted">{`${kstDateTime(incident.declaredAt)} 선언 · ${PATH_TEXT[incident.detectionPath ?? ''] ?? '알아챈 길을 모름'} · 첫 경보 ${incident.firstAlertAt ? kstDateTime(incident.firstAlertAt) : '없음'}`}</span>
      </span>
      <DraftButton incident={incident} />
    </li>
  );
}

export function IncidentSection({ eventId, role }: { eventId: string; role: string }) {
  const { data, isPending, refetch } = useQuery(incidentsQuery(eventId));
  const [isOpen, setOpen] = useState(false);
  const declared = data?.filter((i) => i.status === 'DECLARED');
  return (
    <section className="widget" aria-labelledby="incident-list-h">
      <div className="widget-head wrap">
        <h2 className="t-sm fw-b" id="incident-list-h">
          인시던트와 사후 분석
        </h2>
        {role === 'commander' ? (
          <div className="actions">
            <button className="btn btn-outline btn-sm" type="button" onClick={() => setOpen(true)}>
              인시던트 선언
            </button>
          </div>
        ) : null}
      </div>
      <div className="widget-body">
        {isPending ? <ReadPending text="인시던트를 불러오는 중입니다…" /> : null}
        {!isPending && !declared ? <ReadFailed text="인시던트를 불러오지 못했습니다." onRetry={() => void refetch()} /> : null}
        {declared?.length === 0 ? <p className="t-sm muted">선언한 인시던트가 없습니다.</p> : null}
        {declared && declared.length > 0 ? (
          <ul className="col t-sm" style={{ gap: 10 }}>
            {declared.map((incident) => (
              <Declared key={incident.incidentId} incident={incident} />
            ))}
          </ul>
        ) : null}
      </div>
      {isOpen ? <DeclareDialog eventId={eventId} todo={null} onClose={() => setOpen(false)} /> : null}
    </section>
  );
}
