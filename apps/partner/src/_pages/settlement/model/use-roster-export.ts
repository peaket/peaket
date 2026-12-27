'use client';
// SCR-027 예매자 명단 내려받기의 입력과 전송(openapi createPartnerEventAttendeeExport, POL-020).
// 사유를 적고 비밀번호·TOTP·패스키로 다시 인증(act BOOKER_EXPORT)한 토큰으로만 내보낸다(I-T53, J-T26).
import { useState } from 'react';
import { useAdminGate } from '@/features/admin-only';
import { createAttendeeExport } from '@/shared/api/partner-live';
import { requestBookerExportReauth } from '@/shared/api/reauth';
import { saveBlob } from '@/shared/lib/save-blob';
import { checkAttendeeExportReason, downloadName, reauthErrorView } from './roster-live';

/** 계약에는 PDF도 있지만 서버가 아직 만들지 못한다(503 export-format-unavailable). 만들 수 있는 형식만 고르게 한다 */
export const ROSTER_FORMATS = ['XLSX', 'CSV'] as const;
export type RosterFormat = (typeof ROSTER_FORMATS)[number];

/** 인증 앱의 6자리 코드. 가운데 한 칸은 띄워도 된다 */
const TOTP_CODE = /^[0-9]{3} ?[0-9]{3}$/;

/** 입력은 창을 닫아도 남고, 내려받은 뒤에 치운다 */
export function useRosterExport({ eventId, eventName }: { eventId: string; eventName: string }) {
  const { noteRefusal } = useAdminGate();
  const [isOpen, setIsOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [format, setFormat] = useState<RosterFormat>('XLSX');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 내려받은 뒤 명단 위에 보이는 글 */
  const [doneText, setDoneText] = useState<string | null>(null);

  async function doExport() {
    const reasonError = checkAttendeeExportReason(reason);
    if (reasonError) {
      setError(reasonError);
      return;
    }
    if (!password || !TOTP_CODE.test(code.trim())) {
      setError('비밀번호와 인증 앱 6자리 코드를 적어 주세요.');
      return;
    }
    setIsSending(true);
    setError(null);
    try {
      const token = await requestBookerExportReauth({ password, code: code.trim() });
      const file = await createAttendeeExport(eventId, token, { reason: reason.trim(), format });
      saveBlob(file.blob, file.filename || downloadName(eventName, format));
      setIsOpen(false);
      setReason('');
      setPassword('');
      setCode('');
      setDoneText('명단을 내려받았습니다. 사유와 건수는 다운로드 이력과 접속기록에 남았습니다.');
    } catch (e) {
      // 역할 거절이면 이 판이 잠금 글로 바뀐다
      if (!noteRefusal(e)) setError(reauthErrorView(e).message);
    } finally {
      setIsSending(false);
    }
  }

  return {
    isOpen,
    open: () => setIsOpen(true),
    close: () => setIsOpen(false),
    reason,
    setReason,
    format,
    setFormat,
    password,
    setPassword,
    code,
    setCode,
    isSending,
    error,
    doneText,
    doExport,
  };
}

export type RosterExport = ReturnType<typeof useRosterExport>;
