// 선언 기준에 든 명령을 냈는데 선언하지 않았으면 탭 위에 알린다(C-T34). 할 일이 없거나 읽지 못하면 그리지 않는다.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { OpsIncident } from '@peaket/api-client/model';
import { typeLabel } from '@/entities/command';
import { kstDateTime } from '@/shared/lib/kst';
import { canReadIncidents, incidentsQuery } from '../../../model/incident-queries';
import { DeclareDialog } from './DeclareDialog';

export function IncidentTodoBanner({ eventId, role }: { eventId: string; role: string }) {
  const { data = [] } = useQuery({ ...incidentsQuery(eventId), enabled: canReadIncidents(role) });
  const [chosen, setChosen] = useState<OpsIncident | null>(null);
  const todos = data.filter((i) => i.status === 'TODO');
  if (todos.length === 0) return null;
  return (
    <section className="banner banner-warning" aria-labelledby="incident-todo-h">
      <i className="ic ic-alert" aria-hidden="true" />
      <div className="banner-body col t-sm" style={{ gap: 8 }}>
        <h2 className="banner-title" id="incident-todo-h">
          선언할 인시던트가 있습니다
        </h2>
        <ul className="col" style={{ gap: 6 }}>
          {todos.map((todo) => (
            <li key={todo.commandId} className="row wrap" style={{ gap: '4px 12px' }}>
              <span>{`${kstDateTime(todo.occurredAt)} · ${typeLabel(todo.commandType ?? '')}${todo.eventId ? '' : ' · 모든 회차'}`}</span>
              {role === 'commander' ? (
                <button className="btn btn-outline btn-sm" type="button" onClick={() => setChosen(todo)}>
                  선언하기
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        {role === 'commander' ? null : <span className="t-xs">선언은 총괄 책임자가 합니다.</span>}
      </div>
      {chosen ? <DeclareDialog eventId={eventId} todo={chosen} onClose={() => setChosen(null)} /> : null}
    </section>
  );
}
