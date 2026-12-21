'use client';
// 입장 기기 등록 한도(3대) 초과 모달. 새 기기를 등록하려면 기존 기기 하나를 고르게 한다.
// 사용자가 선택한 기기는 서버 트랜잭션에서 그 기기 폐기 + 티켓 키 연결 정리 + 새 기기 등록으로 한 번에 처리된다.
import { useEffect, useId, useState } from 'react';
import { WebShellModal, webModalButtonClass } from '@peaket/ds/WebShell';
import { platformIcon, type AdmissionDeviceView } from '../../../entities/admission-device/index.ts';

export interface AdmissionDeviceLimitDialogProps {
  open: boolean;
  devices: readonly AdmissionDeviceView[];
  /** 지금 이 브라우저의 기기 keyId(목록에 있으면 '이 기기'로 표시; 보통 아직 등록 전이라 없다) */
  keyId?: string;
  busy?: boolean;
  error?: string | null;
  onConfirm: (deviceId: string) => void;
  onClose: () => void;
}

function dateText(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  try {
    return new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
  } catch {
    return '';
  }
}

export function AdmissionDeviceLimitDialog({ open, devices, keyId, busy = false, error = null, onConfirm, onClose }: AdmissionDeviceLimitDialogProps) {
  const id = useId();
  const [selected, setSelected] = useState<string>('');
  useEffect(() => {
    setSelected((cur) => (devices.some((d) => d.deviceId === cur) ? cur : ''));
  }, [devices]);
  const disabled = busy || selected === '';
  return (
    <WebShellModal
      open={open}
      onClose={() => (busy ? undefined : onClose())}
      title="입장 기기 등록 한도를 넘었습니다"
      describedBy={`${id}-d`}
      maxWidth={500}
      actions={
        <>
          <button
            className={webModalButtonClass('primary')}
            type="button"
            aria-disabled={disabled ? true : undefined}
            onClick={() => (disabled ? undefined : onConfirm(selected))}
          >
            {busy ? '변경 중…' : '선택한 기기 삭제하고 등록'}
          </button>
          <button className={webModalButtonClass('ghost')} type="button" disabled={busy} onClick={onClose}>
            취소
          </button>
        </>
      }
    >
      <p className="t-sm" id={`${id}-d`}>
        등록할 수 있는 입장 기기는 최대 3대입니다. 새 기기를 등록하려면 기존 기기 하나를 삭제해 주세요. 삭제한 기기의 티켓 QR은 바로 사용할 수 없게 됩니다.
      </p>
      {error ? (
        <p className="t-sm fw-b" role="alert">
          {error}
        </p>
      ) : null}
      <ul className="col" aria-label="삭제할 입장 기기 선택">
        {devices.map((d) => (
          <li key={d.deviceId} className="li">
            <label className="check-row grow" htmlFor={`${id}-${d.deviceId}`} style={{ margin: 0, flex: 1 }}>
              <input
                className="cb"
                id={`${id}-${d.deviceId}`}
                type="radio"
                name={`${id}-device`}
                value={d.deviceId}
                checked={selected === d.deviceId}
                disabled={busy}
                onChange={() => setSelected(d.deviceId)}
              />
              <span className="state-icon" style={{ width: 40, height: 40 }} aria-hidden="true">
                <i className={`ic ic-${platformIcon(d.platform)}`} aria-hidden="true" />
              </span>
              <span className="col" style={{ gap: 2, minWidth: 0, alignItems: 'flex-start' }}>
                <span className="row" style={{ gap: 6 }}>
                  <strong className="t-sm fw-b">{d.name}</strong>
                  {d.active ? <span className="badge badge-primary">입장 기기</span> : <span className="badge">예비 기기</span>}
                  {keyId && d.keyId === keyId ? <span className="badge badge-outline">이 기기</span> : null}
                </span>
                {dateText(d.lastUsedAt) ? <span className="t-xs muted">마지막 사용 {dateText(d.lastUsedAt)}</span> : null}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </WebShellModal>
  );
}
