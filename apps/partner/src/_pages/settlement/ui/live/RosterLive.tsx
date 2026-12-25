'use client';
// SCR-027 [예매자 명단]·[다운로드 이력] 실제 API 판(openapi listPartnerEventAttendees·attendee-exports).
// 명단 보기·내려받기는 파트너 관리자만. 내려받기는 비밀번호·TOTP·패스키 재인증(act BOOKER_EXPORT) 뒤에만 된다.
import { useState } from 'react';
import { apiKey } from '@peaket/api-client/query/key';
import { useQuery } from '@tanstack/react-query';
import { useAdminGate } from '@/features/admin-only';
import { createAttendeeExport, listAttendees, type AttendeePage, type AttendeeRow } from '@/shared/api/partner-live';
import { isPartnerAdminRequired, isProblem, isRetentionEnded } from '@/shared/api/problem';
import { attendeeExportsQuery } from '@/shared/api/queries/events';
import { requestBookerExportReauth } from '@/shared/api/reauth';
import { saveBlob } from '@/shared/lib/save-blob';
import { usePagedList } from '@/shared/lib/use-paged-list';
import { asyncReadOf, EmptyCard, ErrorCard, LoadingCard } from '@/shared/ui/Async';
import { ListRest } from '@/shared/ui/ListRest';
import { Modal } from '@/shared/ui/Modal';
import { checkAttendeeExportReason, downloadName, exportCount, exportFormatLabel, exportResult, exportWhen, reauthErrorView } from '../../model/roster-live';
import { useRoundChoice } from './use-round-choice';

function AdminLock() {
  return (
    <div className="card-flat pad col" style={{ gap: 6 }}>
      <p className="t-sm fw-b">
        <i className="ic ic-lock" aria-hidden="true" /> 예매자 명단은 파트너 관리자만 볼 수 있습니다
      </p>
      <p className="t-sm muted">명단 내려받기도 파트너 관리자만 할 수 있습니다</p>
    </div>
  );
}

function LogLock() {
  return (
    <div className="card-flat pad col" style={{ gap: 6 }}>
      <p className="t-sm fw-b">
        <i className="ic ic-lock" aria-hidden="true" /> 다운로드 이력은 파트너 관리자만 볼 수 있습니다
      </p>
    </div>
  );
}

const PAGE_SIZE = 100;

/** 계약에는 PDF도 있지만 서버가 아직 만들지 못한다(503 export-format-unavailable). 만들 수 있는 형식만 고르게 한다 */
const ROSTER_FORMATS = ['XLSX', 'CSV'] as const;
type RosterFormat = (typeof ROSTER_FORMATS)[number];

export interface LiveRound {
  eventId: string;
  label: string;
}

export interface LiveRosterPanelProps {
  eventName: string;
  rounds: readonly LiveRound[];
  /** 처음 고를 회차. 없으면 첫 회차 */
  startRound?: string;
}
type AdminRosterProps = LiveRosterPanelProps;
export type LiveExportLogPanelProps = LiveRosterPanelProps;
type AdminExportLogProps = LiveRosterPanelProps;

/** 명단은 관리자 전용 읽기라 역할을 알기 전에는 부르지 않는다 */
export function LiveRosterPanel(props: LiveRosterPanelProps) {
  const { isMember, pending } = useAdminGate();
  if (props.rounds.length === 0) return <EmptyCard title="회차가 없습니다">명단을 볼 회차가 아직 없습니다.</EmptyCard>;
  if (isMember) return <AdminLock />;
  if (pending) return <LoadingCard label="예매자 명단을 불러오는 중입니다" />;
  return <AdminRoster {...props} />;
}

function AdminRoster({ eventName, rounds, startRound }: AdminRosterProps) {
  const { noteRefusal } = useAdminGate();
  const [selected, setSelected] = useRoundChoice(rounds, startRound);
  const { list, reload, readMore } = usePagedList<AttendeeRow, AttendeePage>({
    queryKey: apiKey('/v1/partner/events/{eventId}/attendees', { params: { eventId: selected }, query: { limit: PAGE_SIZE } }),
    start: () => (cursor, signal) => listAttendees(selected, { limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) }, signal),
    idOf: (row) => row.orderId,
    // 볼 때마다 접속기록이 남고 개인정보가 든 명단이다. 저절로 다시 읽지 않고, 떠나면 버린다
    freshness: 'decision',
  });
  const roundLabelOf = (eventId: string): string => rounds.find((r) => r.eventId === eventId)?.label ?? '회차를 확인할 수 없음';
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [format, setFormat] = useState<RosterFormat>('XLSX');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const retention = list.status === 'failed' && isRetentionEnded(list.error);
  const forbidden = list.status === 'failed' && isProblem(list.error) && list.error.status === 403;

  async function doExport() {
    const reasonError = checkAttendeeExportReason(reason);
    if (reasonError) {
      setError(reasonError);
      return;
    }
    if (!password || !/^[0-9]{3} ?[0-9]{3}$/.test(code.trim())) {
      setError('비밀번호와 인증 앱 6자리 코드를 적어 주세요.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const token = await requestBookerExportReauth({ password, code: code.trim() });
      const file = await createAttendeeExport(selected, token, { reason: reason.trim(), format });
      saveBlob(file.blob, file.filename || downloadName(eventName, format));
      setOpen(false);
      setReason('');
      setPassword('');
      setCode('');
      setMessage('명단을 내려받았습니다. 사유와 건수는 다운로드 이력과 접속기록에 남았습니다.');
    } catch (e) {
      // 역할 거절이면 이 판이 잠금 글로 바뀐다
      if (!noteRefusal(e)) setError(reauthErrorView(e).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="field" style={{ maxWidth: 360 }}>
        <label className="label" htmlFor="roster-round">
          회차
        </label>
        <div className="input-group input-group-sm">
          <select id="roster-round" value={selected} onChange={(e) => setSelected(e.target.value)}>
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
        <i className="ic ic-shield" aria-hidden="true" />
        <div className="banner-body">예매 때 받은 제3자 제공 동의 범위의 항목만 보입니다(예매자 이름·휴대폰 번호·예매번호·회차·좌석·매수). 회차가 끝나고 1개월까지 볼 수 있습니다.</div>
      </div>
      {message ? (
        <div className="banner banner-success" role="status">
          <i className="ic ic-check-circle" aria-hidden="true" />
          <div className="banner-body">{message}</div>
        </div>
      ) : null}
      {list.status === 'loading' ? <LoadingCard label="예매자 명단을 불러오는 중입니다" /> : null}
      {retention ? (
        <div className="card-flat pad col" style={{ gap: 6 }}>
          <p className="t-sm fw-b">
            <i className="ic ic-lock" aria-hidden="true" /> 회차가 끝나고 1개월이 지나 명단을 볼 수 없습니다
          </p>
          <p className="t-sm muted">예매 때 받은 제3자 제공 동의의 보유 기간이 끝났습니다.</p>
        </div>
      ) : null}
      {forbidden ? <AdminLock /> : null}
      {list.status === 'failed' && !retention && !forbidden ? <ErrorCard error={list.error} onRetry={reload} fallback="예매자 명단을 불러오지 못했습니다" /> : null}

      {list.status === 'ready' ? (
        <>
          <div className="row between wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
            <span className="t-sm muted num">
              {`예매 ${list.firstPage.bookingCount.toLocaleString('ko-KR')}건 · ${list.firstPage.ticketCount.toLocaleString('ko-KR')}매`}
            </span>
            <div className="col" style={{ gap: 4, alignItems: 'flex-end' }}>
              <button className="btn btn-outline" type="button" onClick={() => setOpen(true)} aria-describedby="rs-dl-h">
                <i className="ic ic-download" aria-hidden="true" />
                명단 내려받기
              </button>
              <span className="t-xs muted" id="rs-dl-h">
                파트너 관리자 · 사유를 적고 다시 인증한 뒤 내려받습니다
              </span>
            </div>
          </div>
          {list.items.length === 0 && list.nextCursor === null ? (
            <EmptyCard title="예매자가 없습니다" />
          ) : (
            <div className="table-wrap table-scroll" role="region" aria-label="예매자 명단 표" tabIndex={0}>
              <table className="table dense">
                <caption className="sr-only">{eventName} 예매자 명단, 동의 범위 항목만 가려서 표시</caption>
                <thead>
                  <tr>
                    <th scope="col">예매자</th>
                    <th scope="col">휴대폰</th>
                    <th scope="col">예매번호</th>
                    <th scope="col">회차(KST)</th>
                    <th scope="col">좌석</th>
                    <th scope="col" className="r">
                      매수
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.items.map((r) => (
                    <tr key={r.orderId}>
                      <td>{r.buyerNameMasked}</td>
                      <td className="mono">{r.buyerPhoneMasked}</td>
                      <td className="mono">{r.orderId}</td>
                      <td className="num">{roundLabelOf(r.eventId)}</td>
                      <td>{r.seats.map((s) => s.seatLabel).filter(Boolean).join(', ') || '—'}</td>
                      <td className="r">{r.ticketCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ListRest list={list} onMore={readMore} />
        </>
      ) : null}

      {open ? (
        <Modal id="roster-dl-live" defaultOpen labelledBy="dl-t" describedBy="dl-d" maxWidth={520} sheetOnMobile={false} persistent={busy} onClose={() => setOpen(false)}>
          <h2 className="dialog-title" id="dl-t">
            예매자 명단 내려받기
          </h2>
          <p className="t-sm muted" id="dl-d">
            {eventName} · 동의 범위 항목만 담습니다. 다운로드 사유는 접속기록에 남습니다.
          </p>
          {error ? (
            <div className="banner banner-danger" role="alert">
              <i className="ic ic-alert-circle" aria-hidden="true" />
              <div className="banner-body">{error}</div>
            </div>
          ) : null}
          <fieldset className="col" role="radiogroup" aria-labelledby="dl-fmt-l">
            <legend className="label" id="dl-fmt-l" style={{ marginBottom: 10 }}>
              파일 형식 (필수)
            </legend>
            <div className="row" style={{ gap: 24 }}>
              {ROSTER_FORMATS.map((f) => (
                <label key={f} className="check-row">
                  <input className="rd" type="radio" name="dl-fmt" checked={format === f} onChange={() => setFormat(f)} />
                  {f}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="field">
            <label className="label" htmlFor="dl-reason">
              다운로드 사유 (필수)
            </label>
            <textarea
              className="input textarea"
              id="dl-reason"
              style={{ minHeight: 96 }}
              placeholder="예: 현장 명단 대조(동문 입장 확인용)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
            />
            <span className="hint">사유와 내려받은 건수는 접속기록에 남고 다운로드 이력에서 볼 수 있습니다.</span>
          </div>
          <div className="field">
            <label className="label" htmlFor="dl-pw">
              비밀번호 (필수)
            </label>
            <input className="input" id="dl-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div className="field">
            <label className="label" htmlFor="dl-code">
              인증 앱 코드 (필수)
            </label>
            <input className="input" id="dl-code" type="text" inputMode="numeric" autoComplete="one-time-code" placeholder="000 000" value={code} onChange={(e) => setCode(e.target.value)} />
            <span className="hint">내려받기 전에 등록한 패스키로 한 번 더 확인합니다.</span>
          </div>
          <div className="dialog-actions">
            <button className="btn btn-ghost" type="button" onClick={() => setOpen(false)}>
              닫기
            </button>
            <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void doExport()}>
              {busy ? <span className="spinner" aria-hidden="true" /> : <i className="ic ic-download" aria-hidden="true" />}
              명단 내려받기
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

export function LiveExportLogPanel(props: LiveExportLogPanelProps) {
  const { isMember, pending } = useAdminGate();
  if (props.rounds.length === 0) return <EmptyCard title="회차가 없습니다">다운로드 이력을 볼 회차가 아직 없습니다.</EmptyCard>;
  if (isMember) return <LogLock />;
  if (pending) return <LoadingCard label="다운로드 이력을 불러오는 중입니다" />;
  return <AdminExportLog {...props} />;
}

function AdminExportLog({ eventName, rounds, startRound }: AdminExportLogProps) {
  const [selected, setSelected] = useRoundChoice(rounds, startRound);
  const page = asyncReadOf(useQuery({ ...attendeeExportsQuery(selected, PAGE_SIZE), enabled: selected !== '' }));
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
      {page.status === 'ready' && page.data.items.length >= PAGE_SIZE ? <p className="t-xs muted">가장 최근 {PAGE_SIZE}건만 보입니다.</p> : null}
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
