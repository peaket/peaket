'use client';
// GAT-360 파트너 SCR-037 실제 명단·초대(F-05-8). identity-svc 계약(openapi partner staff)만 부른다.
// - 명단: GET /v1/partner/events/{eventId}/staff (이메일·계정 ID 없음)
// - 초대: POST /v1/partner/events/{eventId}/staff-invitations (1~200명, gate_staff·gate_lead·box_office)
// - 재발송: POST /v1/partner/staff/{assignmentId}/invitation, 해제: DELETE /v1/partner/staff/{assignmentId}
// 미리보기(?state=)에서는 기존 목업 StaffPanel을 그대로 쓰고, 이 부품은 실제 경로에서만 쓴다.
// 이 부품은 명단을 읽어 놓기만 한다. 초대 칸은 StaffInviteForm, 쓰기는 use-staff-actions가 갖는다.
import { useQuery } from '@tanstack/react-query';
import { problemMessage } from '@/shared/api/problem';
import { staffQuery } from '../model/staff-query';
import { useStaffActions } from '../model/use-staff-actions';
import { RevokeConfirm } from './RevokeConfirm';
import { StaffInviteForm } from './StaffInviteForm';
import { StaffRoster } from './StaffRoster';

export function LiveStaffPanel({ eventId }: { eventId: string }) {
  const staff = useQuery(staffQuery(eventId));
  const actions = useStaffActions(eventId);
  const { revoking } = actions;
  const rows = staff.data ?? [];

  return (
    <div className="col" style={{ gap: 16 }}>
      {revoking ? <RevokeConfirm row={revoking} isBusy={actions.busy !== null} onConfirm={() => void actions.revoke(revoking)} onCancel={actions.cancelRevoke} /> : null}
      <StaffInviteForm
        isLocked={actions.busy !== null}
        isInviting={actions.busy === 'invite'}
        notice={actions.notice}
        onInvite={(invitations, onSent) => void actions.invite(invitations, onSent)}
      />

      <section className="card col gap-3 p-4 md:p-6" aria-labelledby="ros-h">
        <div className="row between wrap" style={{ gap: 8 }}>
          <h3 className="t-md fw-b" id="ros-h">
            배정 명단
          </h3>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void actions.loadRows()} disabled={actions.busy !== null || staff.isFetching} aria-busy={staff.isFetching}>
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
        {rows.length > 0 ? <StaffRoster rows={rows} actions={actions} /> : null}
      </section>
    </div>
  );
}
