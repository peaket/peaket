// 지금 대기 화면에 떠 있는 공지(SCR-068, control-tower §3 명령 7). 저절로 내려가지 않으므로 어느 회차에 무엇이 떠 있는지 보이고, 내리러 가는 길을 둔다.
import { useQueries, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { EventName } from '@/features/event-picker';
import { opsApiAvailable } from '@/shared/api';
import { countText } from '@/shared/lib/count';
import { kstDateTime } from '@/shared/lib/kst';
import { lobbyNoticeDetailQuery, lobbyNoticesQuery } from '../../model/notice-queries';

export function LobbyNoticesShown({ titleOf }: { titleOf(templateId: string): string | undefined }) {
  const read = useQuery({ ...lobbyNoticesQuery, enabled: opsApiAvailable() });
  const commands = read.data?.items ?? [];
  const details = useQueries({ queries: commands.map((c) => lobbyNoticeDetailQuery(c.commandId ?? '')) });
  return (
    <section className="widget" aria-labelledby="h-shown">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-shown">
          지금 떠 있는 대기실 공지
        </h2>
        <span className="badge">{countText(read.data !== undefined, commands.length)}</span>
      </div>
      <div className="widget-body">
        {read.isLoadingError ? (
          <p className="t-sm" role="alert">
            떠 있는 공지를 불러오지 못했습니다.{' '}
            <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>
              다시 시도
            </button>
          </p>
        ) : null}
        {read.data && commands.length === 0 ? <p className="t-sm muted">떠 있는 공지가 없습니다. 아래에서 승인된 문구의 [회차에 띄우기]를 누르면 회차를 골라 띄웁니다.</p> : null}
        {commands.length > 0 ? (
          <ul className="notice-shown">
            {commands.map((c, i) => {
              const templateId = details[i]?.data;
              return (
                <li key={c.commandId}>
                  <span className="col" style={{ gap: 2, minWidth: 0 }}>
                    <strong className="t-sm">{templateId ? (titleOf(templateId) ?? templateId) : '문구를 읽는 중…'}</strong>
                    <span className="t-xs muted">
                      {c.eventId ? <EventName eventId={c.eventId} /> : '전체 회차'} · {kstDateTime(c.createdAt)}부터
                    </span>
                  </span>
                  <Link className="btn btn-outline btn-sm" to={`/commands/${c.commandId}`}>
                    내리기
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
