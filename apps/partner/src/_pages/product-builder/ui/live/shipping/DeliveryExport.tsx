'use client';
// 배송 명단 내려받기(POL-037, openapi createPartnerMerchDeliveryExport). 여러 건의 개인정보를 한 번에 받으므로 파트너 관리자만,
// 사유와 재인증(비밀번호·인증 앱 코드·패스키) 뒤에만 된다. 태블릿·데스크톱에서만 한다(d5 §3.9).
import { useState } from 'react';
import { adminButtonProps, useAdminGate } from '@/features/admin-only';
import { createDeliveryExport } from '@/shared/api/partner-live';
import { requestBookerExportReauth } from '@/shared/api/reauth';
import { reauthErrorView } from '@/shared/api/reauth-error';
import { saveBlob } from '@/shared/lib/save-blob';
import { useSending } from '@/shared/lib/use-sending';
import { Modal } from '@/shared/ui/Modal';
import { checkExportReason } from '../../../model/shipping-live';
import { NoticeBanner, type Notice } from '../NoticeBanner';

const FORMATS = ['CSV', 'XLSX', 'PDF'] as const;
const EXPORTED_STATUSES = ['READY', 'SHIPPED', 'DELIVERED', 'RETURN_REQUESTED'];

export interface DeliveryExportProps {
  /** 실무자에게 까닭을 적은 배너의 id */
  roleReasonId: string;
  say: (notice: Notice | null) => void;
}

export function DeliveryExport({ roleReasonId, say }: DeliveryExportProps) {
  const { isMember, noteRefusal } = useAdminGate();
  const { isSending, send } = useSending();
  const [isOpen, setIsOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [format, setFormat] = useState<(typeof FORMATS)[number]>('CSV');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  function clearSecrets() {
    setPassword('');
    setCode('');
  }

  async function download() {
    const reasonError = checkExportReason(reason);
    if (reasonError) {
      setError(reasonError);
      return;
    }
    if (!password || !/^[0-9]{3} ?[0-9]{3}$/.test(code.trim())) {
      setError('비밀번호와 인증 앱 6자리 코드를 적어 주세요.');
      return;
    }
    setError(null);
    try {
      const token = await requestBookerExportReauth({ password, code: code.trim() });
      const file = await createDeliveryExport(token, { reason: reason.trim(), format, status: EXPORTED_STATUSES });
      saveBlob(file.blob, file.filename);
      setIsOpen(false);
      setReason('');
      clearSecrets();
      say({ kind: 'ok', text: '배송 명단을 내려받았습니다. 사유와 건수는 접속기록에 남았습니다.' });
    } catch (e) {
      const { message } = reauthErrorView(e);
      if (noteRefusal(e)) {
        setIsOpen(false);
        clearSecrets();
        say({ kind: 'error', text: message });
      } else {
        setError(message);
      }
    }
  }

  return (
    <div className="flex flex-col items-end gap-1 max-md:hidden">
      <button className="btn btn-outline" type="button" {...adminButtonProps(isMember, roleReasonId, { onClick: () => setIsOpen(true), describedBy: 's-dl-h' })}>
        <i className="ic ic-download" aria-hidden="true" />
        배송 명단 내려받기
      </button>
      <span className="t-xs muted" id="s-dl-h">
        파트너 관리자 · 사유와 재인증이 필요합니다
      </span>
      {isOpen ? (
        <Modal id="ship-dl-live" defaultOpen labelledBy="sdl-t" describedBy="sdl-d" maxWidth={520} persistent={isSending} onClose={() => setIsOpen(false)}>
          <h2 className="dialog-title" id="sdl-t">
            배송 명단 내려받기
          </h2>
          <p className="t-sm muted" id="sdl-d">
            동의 범위 항목만 담습니다(받는 분 이름·연락처·배송 주소, 주문번호, 상품·수량). 사유와 건수는 접속기록에 남습니다.
          </p>
          <NoticeBanner notice={error === null ? null : { kind: 'error', text: error }} />
          <fieldset className="col" role="radiogroup" aria-labelledby="sdl-fmt-l">
            <legend className="label" id="sdl-fmt-l" style={{ marginBottom: 10 }}>
              파일 형식 (필수)
            </legend>
            <div className="row" style={{ gap: 24 }}>
              {FORMATS.map((f) => (
                <label key={f} className="check-row">
                  <input className="rd" type="radio" name="sdl-fmt" checked={format === f} onChange={() => setFormat(f)} />
                  {f}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="field">
            <label className="label" htmlFor="sdl-reason">
              다운로드 사유 (필수)
            </label>
            <textarea className="input textarea" id="sdl-reason" style={{ minHeight: 96 }} placeholder="예: 10/15(목) 발송분 송장 출력" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <div className="field">
            <label className="label" htmlFor="sdl-pw">
              비밀번호 (필수)
            </label>
            <input className="input" id="sdl-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div className="field">
            <label className="label" htmlFor="sdl-code">
              인증 앱 코드 (필수)
            </label>
            <input className="input" id="sdl-code" type="text" inputMode="numeric" autoComplete="one-time-code" placeholder="000 000" value={code} onChange={(e) => setCode(e.target.value)} />
            <span className="hint">확인 뒤 등록한 패스키로 한 번 더 확인합니다.</span>
          </div>
          <div className="dialog-actions">
            <button className="btn btn-ghost" type="button" data-modal-close>
              닫기
            </button>
            <button className="btn btn-primary" type="button" disabled={isSending} onClick={() => void send(download)}>
              {isSending ? <span className="spinner" aria-hidden="true" /> : <i className="ic ic-download" aria-hidden="true" />}
              명단 내려받기
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
