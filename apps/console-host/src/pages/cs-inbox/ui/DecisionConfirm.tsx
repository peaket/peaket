import type { DecisionDialog } from '../model/use-appeal-decision';
import { ActionDialog } from './ActionDialog';
import { ReloadBanner } from './ReloadBanner';

interface DecisionConfirmProps {
  dialog: DecisionDialog;
  busy: boolean;
  onConfirm(): void;
  onCancel(): void;
  onReload(): void;
}

/** 이의 결정 확인 대화상자(d5 §7.6 '이의 결정 확인') */
export function DecisionConfirm({ dialog, busy, onConfirm, onCancel, onReload }: DecisionConfirmProps) {
  const accept = dialog.outcome === 'ACCEPTED';
  return (
    <ActionDialog
      name="decision"
      title={accept ? '이의 인정' : '이의 기각'}
      description={accept ? '이의를 인정할까요? 대기 순번이 돌아가고 사람 라벨이 남습니다. 판정 근거가 차단 기기 목록이면 그 기기를 목록에서 지웁니다' : '이의를 기각할까요? 이 대기 참여가 끝납니다. 계정 제재는 아닙니다'}
      submitLabel={accept ? '인정' : '기각'}
      busy={busy}
      onSubmit={onConfirm}
      onClose={onCancel}
    >
      {dialog.pending ? <ReloadBanner text={dialog.pending} onReload={onReload} /> : null}
    </ActionDialog>
  );
}
