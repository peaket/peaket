'use client';
// SCR-037 권한 해제 확인: 무엇이 끊기고 되돌릴 수 없는지 알린 뒤에만 보낸다.
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import type { StaffRow } from '../model/live';
import { revokeTargetOf } from '../model/use-staff-actions';

export interface RevokeConfirmProps {
  row: StaffRow;
  isBusy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function RevokeConfirm({ row, isBusy, onConfirm, onCancel }: RevokeConfirmProps) {
  return (
    <ConfirmDialog title={`${revokeTargetOf(row)}의 권한을 해제합니다`} confirmLabel="권한 해제" isBusy={isBusy} onConfirm={onConfirm} onCancel={onCancel}>
      <p>
        {row.role} · {row.validity || '유효 시간 없음'}
      </p>
      {row.nickname === null ? (
        <p>보낸 초대 링크를 쓸 수 없게 됩니다.</p>
      ) : (
        <>
          <p>해제하면 그 스캐너는 다음 요청부터 막히고 다음 동기화 때 로그아웃됩니다</p>
          <p>인터넷에 연결되지 않은 스캐너는 연결될 때까지 계속 쓸 수 있습니다. 해제한 뒤에 찍은 기록은 &apos;세션 밖 기록&apos;으로 표시됩니다.</p>
        </>
      )}
      <p>되돌릴 수 없습니다. 다시 맡기려면 새로 초대하고, 받은 사람이 다시 수락해야 합니다.</p>
    </ConfirmDialog>
  );
}
