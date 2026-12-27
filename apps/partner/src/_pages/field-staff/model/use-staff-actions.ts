'use client';
// SCR-037 현장 스태프에게 하는 쓰기 셋: 초대, 재발송, 권한 해제(GAT-360). 한 번에 하나만 하고, 끝나면 명단을 다시 읽는다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { OPERATIONS, partnerApi } from '@/shared/api';
import { isAnswerLost, problemMessage } from '@/shared/api/problem';
import type { StaffRole, StaffRow } from './live';
import { staffQuery } from './staff-query';

export interface StaffNotice {
  tone: 'ok' | 'bad';
  text: string;
}

export interface Invitation {
  email: string;
  role: StaffRole;
}

/** 권한 해제의 대상을 부르는 말. 수락 전 초대는 닉네임이 없다 */
export const revokeTargetOf = (row: StaffRow): string => row.nickname ?? '수락 전 초대';

export function useStaffActions(eventId: string) {
  const queryClient = useQueryClient();
  /** 지금 하는 일의 이름. 하나라도 하는 동안 모든 쓰기 버튼을 끈다 */
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<StaffNotice | null>(null);
  /** 권한 해제를 물어보는 중인 배정 */
  const [revoking, setRevoking] = useState<StaffRow | null>(null);
  const loadRows = () => queryClient.invalidateQueries({ queryKey: staffQuery(eventId).queryKey });

  /** onSent는 초대가 접수된 바로 뒤, 명단을 다시 읽기 전에 부른다 */
  async function invite(invitations: Invitation[], onSent: () => void): Promise<void> {
    setBusy('invite');
    setNotice(null);
    try {
      await partnerApi().request(OPERATIONS.createPartnerEventStaffInvitation, { params: { eventId }, body: { invitations } });
      onSent();
      setNotice({ tone: 'ok', text: `${invitations.length}명을 초대했습니다` });
      await loadRows();
    } catch (e) {
      if (isAnswerLost(e)) {
        setNotice({ tone: 'bad', text: '답을 받지 못했습니다. 이미 초대됐을 수 있으니 아래 명단을 확인하고, 없는 사람만 다시 초대해 주세요.' });
        await loadRows();
      } else setNotice({ tone: 'bad', text: problemMessage(e, '초대하지 못했습니다. 잠시 뒤 다시 시도해 주세요') });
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
      if (isAnswerLost(e)) {
        setNotice({ tone: 'bad', text: '답을 받지 못했습니다. 메일이 이미 갔을 수 있으니 받는 사람에게 확인한 뒤 다시 보내 주세요.' });
        await loadRows();
      } else setNotice({ tone: 'bad', text: problemMessage(e, '초대를 다시 보내지 못했습니다') });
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

  return { busy, notice, loadRows, invite, resend, revoking, askRevoke: setRevoking, cancelRevoke: () => setRevoking(null), revoke };
}

export type StaffActions = ReturnType<typeof useStaffActions>;
