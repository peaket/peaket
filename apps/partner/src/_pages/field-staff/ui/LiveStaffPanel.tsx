'use client';
// GAT-360 파트너 SCR-037 실제 명단·초대(F-05-8). identity-svc 계약(openapi partner staff)만 부른다.
// - 명단: GET /v1/partner/events/{eventId}/staff (이메일·계정 ID 없음)
// - 초대: POST /v1/partner/events/{eventId}/staff-invitations (1~200명, gate_staff·gate_lead)
// - 재발송: POST /v1/partner/staff/{assignmentId}/invitation, 해제: DELETE /v1/partner/staff/{assignmentId}
// 미리보기(?state=)에서는 기존 목업 StaffPanel을 그대로 쓰고, 이 부품은 실제 경로에서만 쓴다.
import { useState } from 'react';
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { OPERATIONS, partnerApi } from '@/shared/api';
import { isAnswerLost, problemMessage } from '@/shared/api/problem';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { invitationInputOf, staffRowsOf, type StaffRole, type StaffRow } from '../model/live';

const revokeTargetOf = (row: StaffRow): string => row.nickname ?? '수락 전 초대';

/** 배정 명단 전체. 초대·해제를 이 상태로 정하고 닉네임이 들어, 열 때마다 새로 읽고 떠나면 버린다 */
const staffQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/events/{eventId}/staff', { params: { eventId } }),
    queryFn: async ({ signal }) => {
      const items: unknown[] = [];
      let cursor: string | null = null;
      // 한 쪽은 100명이다. 끝까지 읽어 명단이 잘린 것을 전부로 보이지 않는다
      do {
        const r: { items: unknown[]; nextCursor?: string | null } = await partnerApi().request(OPERATIONS.listPartnerEventStaff, { params: { eventId }, query: { limit: 100, ...(cursor ? { cursor } : {}) }, signal });
        items.push(...r.items);
        cursor = r.nextCursor && r.nextCursor !== cursor ? r.nextCursor : null;
      } while (cursor);
      return { items };
    },
    select: staffRowsOf,
    ...FRESHNESS.decision,
  });

const STATUS_BADGE: Record<string, string> = {
  '초대 중': 'badge badge-warning',
  수락: 'badge badge-success',
  해제: 'badge badge-danger',
  종료: 'badge',
  만료: 'badge',
};

function Badge({ status }: { status: string }) {
  return <span className={STATUS_BADGE[status] ?? 'badge'}>{status}</span>;
}

export function LiveStaffPanel({ eventId }: { eventId: string }) {
  const queryClient = useQueryClient();
  const { queryKey } = staffQuery(eventId);
  const staff = useQuery(staffQuery(eventId));
  const loadRows = () => queryClient.invalidateQueries({ queryKey });
  const [emails, setEmails] = useState('');
  const [role, setRole] = useState<StaffRole>('gate_staff');
  const [inviteErrors, setInviteErrors] = useState<{ line: number; input: string; reason: string }[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  const [revoking, setRevoking] = useState<StaffRow | null>(null);

  async function invite(): Promise<void> {
    const input = invitationInputOf(emails, role);
    setInviteErrors(input.errors);
    if (input.errors.length > 0) return;
    setBusy('invite');
    setNotice(null);
    try {
      await partnerApi().request(OPERATIONS.createPartnerEventStaffInvitation, { params: { eventId }, body: { invitations: input.invitations } });
      setEmails('');
      setNotice({ tone: 'ok', text: `${input.invitations.length}명을 초대했습니다` });
      await loadRows();
    } catch (e) {
      setNotice({ tone: 'bad', text: problemMessage(e, '초대하지 못했습니다. 잠시 뒤 다시 시도해 주세요') });
    } finally {
      setBusy(null);
    }
  }

  async function resend(row: StaffRow): Promise<void> {
    setBusy(`resend:${row.id}`);
    setNotice(null);
    try {
      await partnerApi().request(OPERATIONS.createPartnerStaffInvitation, { params: { assignmentId: row.id } });
      setNotice({ tone: 'ok', text: '초대를 다시 보냈습니다' });
      await loadRows();
    } catch (e) {
      setNotice({ tone: 'bad', text: problemMessage(e, '초대를 다시 보내지 못했습니다') });
    } finally {
      setBusy(null);
    }
  }

  async function revoke(row: StaffRow): Promise<void> {
    setBusy(`revoke:${row.id}`);
    setNotice(null);
    try {
      await partnerApi().request(OPERATIONS.deletePartnerStaff, { params: { assignmentId: row.id } });
      setNotice({ tone: 'ok', text: `${revokeTargetOf(row)}의 권한을 해제했습니다` });
      await loadRows();
    } catch (e) {
      // 이미 끝난 배정을 다시 해제해도 같은 답이라 다시 눌러도 된다
      if (isAnswerLost(e)) {
        setNotice({ tone: 'bad', text: '답을 받지 못했습니다. 이미 해제됐을 수 있으니 아래 명단의 상태를 확인하고, 그대로면 다시 해제해 주세요.' });
        await loadRows();
      } else setNotice({ tone: 'bad', text: problemMessage(e, '권한을 해제하지 못했습니다') });
    } finally {
      setBusy(null);
      setRevoking(null);
    }
  }

  const rows = staff.data ?? [];

  return (
    <div className="col" style={{ gap: 16 }}>
      {revoking ? (
        <ConfirmDialog title={`${revokeTargetOf(revoking)}의 권한을 해제합니다`} confirmLabel="권한 해제" isBusy={busy !== null} onConfirm={() => void revoke(revoking)} onCancel={() => setRevoking(null)}>
          <p>
            {revoking.role} · {revoking.validity || '유효 시간 없음'}
          </p>
          {revoking.nickname === null ? (
            <p>보낸 초대 링크를 쓸 수 없게 됩니다.</p>
          ) : (
            <>
              <p>해제하면 그 스캐너는 다음 요청부터 막히고 다음 동기화 때 로그아웃됩니다</p>
              <p>인터넷에 연결되지 않은 스캐너는 연결될 때까지 계속 쓸 수 있습니다. 해제한 뒤에 찍은 기록은 &apos;세션 밖 기록&apos;으로 표시됩니다.</p>
            </>
          )}
          <p>되돌릴 수 없습니다. 다시 맡기려면 새로 초대하고, 받은 사람이 다시 수락해야 합니다.</p>
        </ConfirmDialog>
      ) : null}
      <section className="card col gap-4 p-4 md:p-6" aria-labelledby="inv-h">
        <h3 className="t-md fw-b" id="inv-h">
          현장 스태프 초대
        </h3>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="field">
            <span className="label">초대할 이메일 (한 줄에 하나, 최대 200명)</span>
            <textarea className="textarea min-h-32" value={emails} onChange={(e) => setEmails(e.target.value)} inputMode="email" autoComplete="off" />
          </label>
          <fieldset className="col" style={{ gap: 10 }}>
            <legend className="label">역할</legend>
            <label className="check-row">
              <input className="rd" type="radio" name="live-inv-role" checked={role === 'gate_staff'} onChange={() => setRole('gate_staff')} />
              현장 스태프
            </label>
            <label className="check-row">
              <input className="rd" type="radio" name="live-inv-role" checked={role === 'gate_lead'} onChange={() => setRole('gate_lead')} />
              현장 책임자
            </label>
            <button className="btn btn-primary self-start max-md:w-full" type="button" onClick={() => void invite()} disabled={busy !== null}>
              <i className="ic ic-mail" aria-hidden="true" />
              {busy === 'invite' ? '보내는 중…' : '초대 보내기'}
            </button>
          </fieldset>
        </div>
        {inviteErrors.length > 0 ? (
          <div className="banner banner-danger" role="alert">
            <i className="ic ic-alert-circle" aria-hidden="true" />
            <div className="banner-body">
              <span className="banner-title">형식이 맞지 않는 행이 있어 아무도 초대하지 않았습니다({inviteErrors.length}건)</span>
              <ul className="col" style={{ gap: 4, margin: 0, paddingLeft: 18 }}>
                {inviteErrors.map((e) => (
                  <li key={`${e.line}-${e.input}`} className="t-sm">
                    {e.line === 0 ? '' : `${e.line}행 `}
                    {e.input ? `${e.input} — ` : ''}
                    {e.reason}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}
        {notice ? (
          <div className={`banner ${notice.tone === 'ok' ? 'banner-info' : 'banner-danger'}`} role="status">
            <div className="banner-body">{notice.text}</div>
          </div>
        ) : null}
      </section>

      <section className="card col gap-3 p-4 md:p-6" aria-labelledby="ros-h">
        <div className="row between wrap" style={{ gap: 8 }}>
          <h3 className="t-md fw-b" id="ros-h">
            배정 명단
          </h3>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void loadRows()} disabled={busy !== null || staff.isFetching} aria-busy={staff.isFetching}>
            <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
          </button>
        </div>
        {staff.isPending ? <p className="t-sm muted">불러오는 중…</p> : null}
        {staff.isError ? (
          <p className="t-sm" role="alert">
            {problemMessage(staff.error, '명단을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요')}
            {rows.length > 0 ? ' 아래는 앞서 불러온 명단입니다.' : null}
          </p>
        ) : null}
        {staff.isSuccess && rows.length === 0 ? <p className="t-sm muted">배정된 현장 스태프가 없습니다.</p> : null}
        {rows.length > 0 ? (
          <>
            <div className="table-wrap table-scroll max-md:hidden">
              <table className="table dense">
                <caption className="sr-only">현장 스태프 배정 명단(닉네임·역할·상태·권한 유효 시간)</caption>
                <thead>
                  <tr>
                    <th scope="col">닉네임</th>
                    <th scope="col">역할</th>
                    <th scope="col">상태</th>
                    <th scope="col">권한 유효 시간</th>
                    <th scope="col">관리</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className={r.nickname ? 'fw-b' : 'muted'}>{r.nickname ?? '수락 전'}</td>
                      <td>{r.role}</td>
                      <td>
                        <Badge status={r.status} />
                      </td>
                      <td className="num">{r.validity || '—'}</td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          {r.canResend ? (
                            <button className="btn btn-outline btn-sm" type="button" disabled={busy !== null} onClick={() => void resend(r)}>
                              재발송
                            </button>
                          ) : null}
                          {r.canRevoke ? (
                            <button className="btn btn-danger-outline btn-sm" type="button" disabled={busy !== null} aria-haspopup="dialog" onClick={() => setRevoking(r)}>
                              권한 해제
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="col md:hidden" style={{ gap: 8 }}>
              {rows.map((r) => (
                <li key={r.id} className="card col" style={{ padding: 14, gap: 8 }}>
                  <div className="row between" style={{ gap: 8 }}>
                    <span className={r.nickname ? 't-md fw-b' : 't-md muted'}>{r.nickname ?? '수락 전'}</span>
                    <Badge status={r.status} />
                  </div>
                  <p className="t-sm muted">
                    {r.role} · {r.validity || '유효 시간 없음'}
                  </p>
                  <div className="row" style={{ gap: 8 }}>
                    {r.canResend ? (
                      <button className="btn btn-outline grow" type="button" disabled={busy !== null} onClick={() => void resend(r)}>
                        재발송
                      </button>
                    ) : null}
                    {r.canRevoke ? (
                      <button className="btn btn-danger-outline grow" type="button" disabled={busy !== null} aria-haspopup="dialog" onClick={() => setRevoking(r)}>
                        권한 해제
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>
    </div>
  );
}
