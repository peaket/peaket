'use client';
// 로그아웃 대화상자. 로그아웃은 묻지 않고 바로 하므로(ADR-0504) 셸은 서버 로그아웃이 실패했을 때만 이 대화상자로 다시 시도를 안내한다.
// 예전 확인(승인 설계 2026-12-19)도 사용자에게 "티켓 QR을 지울지"를 묻지 않았다.
// 로그아웃하면 이 기기의 티켓 화면 캐시는 자동으로 지우고, 입장 기기 등록은 유지한다. 공용 기기는 마이페이지 설정에서 한 번 정한다.
import { useId } from "react";
import { WebShellModal, webModalButtonClass } from "./WebShellModal";

export interface LogoutDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (opts: { clearEntryKeys: boolean }) => void;
  /** 서버 로그아웃 실패 글(있으면 role="alert"로 보이고 확인 버튼이 '다시 시도'가 된다) */
  error?: string | null;
  /** 로그아웃을 보내는 중 */
  busy?: boolean;
  /** 예전 호출과의 호환용. 이제 쓰지 않는다 */
  askKeyChoice?: boolean;
}

export function LogoutDialog({ open, onClose, onConfirm, error = null, busy = false }: LogoutDialogProps) {
  const id = useId();
  return (
    <WebShellModal
      open={open}
      onClose={onClose}
      title={error ? "로그아웃하지 못했습니다" : "로그아웃할까요?"}
      describedBy={`${id}-d`}
      maxWidth={460}
      actions={
        <>
          <button
            className={webModalButtonClass("primary")}
            type="button"
            aria-disabled={busy ? true : undefined}
            onClick={() => (busy ? undefined : onConfirm({ clearEntryKeys: false }))}
          >
            {error ? "다시 시도" : "로그아웃"}
          </button>
          <button className={webModalButtonClass("ghost")} type="button" onClick={onClose}>
            취소
          </button>
        </>
      }
    >
      {error ? (
        <p className="t-sm fw-b" role="alert" id={`${id}-d`}>
          {error}
        </p>
      ) : (
        <p className="t-sm" id={`${id}-d`}>
          이 기기의 티켓 화면은 지워지고, 입장 기기 등록은 유지됩니다. 공용 기기라면 마이페이지의 입장 기기 관리에서 “로그아웃할 때 기기 등록도 해제”를 켜 둘 수 있어요.
        </p>
      )}
    </WebShellModal>
  );
}
