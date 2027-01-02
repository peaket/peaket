'use client';
// SCR-027 [다운로드 이력] 실제 API 판(openapi listPartnerEventAttendeeExports). 파트너 관리자만 본다.
import { useQuery } from '@tanstack/react-query';
import { useAdminGate } from '@/features/admin-only';
import { isPartnerAdminRequired } from '@/shared/api/problem';
import { attendeeExportsQuery } from '@/shared/api/queries/events';
import { asyncReadOf, EmptyCard, ErrorCard, LoadingCard } from '@/shared/ui/Async';
import { BigScreenNotice } from '@/shared/ui/BigScreenNotice';
import { useIsPhone } from '@/shared/lib/use-is-phone';
import { exportCount, exportFormatLabel, exportResult, exportWhen } from '../../model/roster-live';
import type { LiveRosterPanelProps } from './RosterLive';
import { useRoundChoice } from './use-round-choice';

/** 한 번에 읽는 기록의 수. 그보다 앞의 기록은 이 화면에서 보지 않는다 */
const LATEST_COUNT = 100;

export type LiveExportLogPanelProps = Omit<LiveRosterPanelProps, 'productionId'>;
type AdminExportLogProps = LiveExportLogPanelProps;

function LogLock() {
  return (
    <div className="card-flat pad col" style={{ gap: 6 }}>
      <p className="t-sm fw-b">
        <i className="ic ic-lock" aria-hidden="true" /> 다운로드 이력은 파트너 관리자만 볼 수 있습니다
      </p>
    </div>
  );
}

export function LiveExportLogPanel(props: LiveExportLogPanelProps) {
  const { isMember, pending } = useAdminGate();
  const isPhone = useIsPhone();
  if (props.rounds.length === 0) return <EmptyCard title="회차가 없습니다">다운로드 이력을 볼 회차가 아직 없습니다.</EmptyCard>;
  if (isMember) return <LogLock />;
  if (pending || isPhone === null) return <LoadingCard label="다운로드 이력을 불러오는 중입니다" />;
  if (isPhone) return <BigScreenNotice always title="다운로드 이력 보기는 태블릿이나 데스크톱에서 합니다" />;
  return <AdminExportLog {...props} />;
}

function AdminExportLog({ eventName, rounds, startRound }: AdminExportLogProps) {
  const [selected, setSelected] = useRoundChoice(rounds, startRound);
  const page = asyncReadOf(useQuery({ ...attendeeExportsQuery(selected, LATEST_COUNT), enabled: selected !== '' }));
  if (page.status === 'error' && isPartnerAdminRequired(page.error)) return <LogLock />;

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="field" style={{ maxWidth: 360 }}>
        <label className="label" htmlFor="log-round">
          회차
        </label>
        <div className="input-group input-group-sm">
          <select id="log-round" value={selected} onChange={(e) => setSelected(e.target.value)}>
            {rounds.map((r) => (
              <option key={r.eventId} value={r.eventId}>
                {r.label}
              </option>
            ))}
          </select>
          <i className="ic ic-chevron-down ic-16" aria-hidden="true" />
        </div>
      </div>
      <div className="banner banner-info" role="note">
        <i className="ic ic-history" aria-hidden="true" />
        <div className="banner-body">예매자 명단을 내려받은 기록입니다. 같은 기록이 PEAKET 접속기록에 2년 이상 남습니다.</div>
      </div>
      <div className="row between wrap" style={{ gap: 8 }}>
        <h3 className="t-md fw-b">내려받은 기록</h3>
        <span className="badge badge-outline">파트너 관리자만 봅니다</span>
      </div>
      {page.status === 'loading' ? <LoadingCard label="다운로드 이력을 불러오는 중입니다" /> : null}
      {page.status === 'error' ? <ErrorCard error={page.error} onRetry={page.reload} fallback="다운로드 이력을 불러오지 못했습니다" /> : null}
      {page.status === 'ready' && page.data.items.length === 0 ? <EmptyCard title="내려받은 기록이 없습니다" /> : null}
      {page.status === 'ready' && page.data.items.length >= LATEST_COUNT ? <p className="t-xs muted">가장 최근 {LATEST_COUNT}건만 보입니다.</p> : null}
      {page.status === 'ready' && page.data.items.length > 0 ? (
        <div className="table-wrap table-scroll" role="region" aria-label="다운로드 이력 표" tabIndex={0}>
          <table className="table dense">
            <caption className="sr-only">{eventName} 예매자 명단 다운로드 이력: 일시, 내려받은 사람, 사유, 건수, 형식, 결과</caption>
            <thead>
              <tr>
                <th scope="col">일시(KST)</th>
                <th scope="col">내려받은 사람</th>
                <th scope="col">사유</th>
                <th scope="col" className="r">
                  건수
                </th>
                <th scope="col">형식</th>
                <th scope="col">결과</th>
              </tr>
            </thead>
            <tbody>
              {page.data.items.map((r) => {
                const result = exportResult(r);
                return (
                  <tr key={r.exportId}>
                    <td className="num">{exportWhen(r)}</td>
                    <td>
                      <div className="col" style={{ gap: 2 }}>
                        <span className="fw-b">{r.actorDisplayName}</span>
                        <span className="t-xs muted">{r.actorRole}</span>
                      </div>
                    </td>
                    <td>{r.reason}</td>
                    <td className={r.result === 'COMPLETED' ? 'r' : 'r muted'}>{exportCount(r)}</td>
                    <td>{exportFormatLabel(r.format)}</td>
                    <td>
                      <span className={result.badge}>{result.label}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
