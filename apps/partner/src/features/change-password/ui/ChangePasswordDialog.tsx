'use client';
// 내 계정의 [비밀번호 바꾸기] 대화상자(d5 §6.1 ⑦). 지금 비밀번호를 폼에서 함께 받으므로 재인증을 따로 하지 않는다(ADR-0519 결정 2).
import { toast } from '@peaket/ds/Toast';
import { Modal } from '@/shared/ui/Modal';
import { ChangePasswordForm } from './ChangePasswordForm';

export function ChangePasswordDialog({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  return (
    <Modal id="change-password" defaultOpen persistent labelledBy="cp-t" describedBy="cp-d" maxWidth={440}>
      <h2 className="dialog-title" id="cp-t">
        비밀번호 바꾸기
      </h2>
      <p className="t-sm" id="cp-d">
        바꾸면 이 기기 말고 이 계정의 다른 로그인은 모두 끝납니다.
      </p>
      <ChangePasswordForm
        onChanged={() => {
          toast('비밀번호를 바꿨습니다. 이 계정의 다른 로그인은 모두 끝났습니다');
          onChanged();
        }}
        secondaryAction={
          <button className="btn btn-outline btn-lg" type="button" onClick={onClose}>
            닫기
          </button>
        }
      />
    </Modal>
  );
}
