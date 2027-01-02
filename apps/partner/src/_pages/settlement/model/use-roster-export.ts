'use client';
// SCR-027 예매자 명단 내려받기의 입력과 전송(openapi createPartnerEventAttendeeExport, POL-020).
// 사유를 적고 비밀번호·TOTP·패스키로 다시 인증(act BOOKER_EXPORT)한 토큰으로만 내보낸다(I-T53, J-T26).
import { useState } from 'react';
import { useAdminGate } from '@/features/admin-only';
import { createAttendeeExport } from '@/shared/api/partner-live';
import { requestBookerExportReauth } from '@/shared/api/reauth';
import { saveBlob } from '@/shared/lib/save-blob';
import { useSending } from '@/shared/lib/use-sending';
import { checkAttendeeExportReason, downloadName, reauthErrorView } from './roster-live';

export const ROSTER_FORMATS = ['XLSX', 'CSV', 'PDF'] as const;
export type RosterFormat = (typeof ROSTER_FORMATS)[number];

/** 인증 앱의 6자리 코드. 가운데 한 칸은 띄워도 된다 */
const TOTP_CODE = /^[0-9]{3} ?[0-9]{3}$/;

/** 사유와 형식은 창을 닫아도 남는다. 비밀번호와 코드는 닫거나 보낸 뒤에 치운다(코드는 한 번만 쓰인다) */
export function useRosterExport({ eventId, eventName, roundLabel }: { eventId: string; eventName: string; roundLabel: string }) {
  const { noteRefusal } = useAdminGate();
  const [isOpen, setIsOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [format, setFormat] = useState<RosterFormat>('XLSX');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const { isSending, send } = useSending();
  const [error, setError] = useState<string | null>(null);
  /** 받은 비율(0~100). 파일을 만드는 동안이거나 서버가 크기를 알려 주지 않으면 null이다 */
  const [percent, setPercent] = useState<number | null>(null);
  /** 내려받은 뒤 명단 위에 보이는 글. 그 회차를 고른 동안에만 보인다 */
  const [done, setDone] = useState<{ eventId: string; text: string } | null>(null);

  function clearSecrets() {
    setPassword('');
    setCode('');
  }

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
    setError(null);
    setDone(null);
    try {
      const token = await requestBookerExportReauth({ password, code: code.trim() });
      const file = await createAttendeeExport(eventId, token, { reason: reason.trim(), format }, ({ received, total }) => setPercent(total === null ? null : Math.floor((received / total) * 100)));
      saveBlob(file.blob, file.filename || downloadName(eventName, format));
      setIsOpen(false);
      setReason('');
      setDone({ eventId, text: `${roundLabel} 회차의 명단을 내려받았습니다. 사유와 건수는 다운로드 이력과 접속기록에 남았습니다.` });
    } catch (e) {
      // 역할 거절이면 이 판이 잠금 글로 바뀐다
      if (!noteRefusal(e)) setError(reauthErrorView(e).message);
    } finally {
      clearSecrets();
      setPercent(null);
    }
  }

  return {
    isOpen,
    open: () => setIsOpen(true),
    close: () => {
      setIsOpen(false);
      setError(null);
      clearSecrets();
    },
    reason,
    setReason,
    format,
    setFormat,
    password,
    setPassword,
    code,
    setCode,
    isSending,
    percent,
    error,
    doneText: done?.eventId === eventId ? done.text : null,
    doExport: () => void send(doExport),
  };
}

export type RosterExport = ReturnType<typeof useRosterExport>;
