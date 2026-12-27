// SCR-053 등록 코드 카드: 코드·QR·만료 안내와 [코드 복사]·[새 코드 만들기].
import { enrollmentCodeNotice } from '../model/devices';
import type { DeviceDesk } from '../model/use-device-desk';
import type { EnrollmentCode } from '../model/use-enrollment-code';

export interface EnrollmentCodeCardProps {
  code: EnrollmentCode;
  /** 만드는 중이면 null */
  qr: string | null;
  canIssue: boolean;
  onIssue(): void;
  notify: DeviceDesk['notify'];
}

export function EnrollmentCodeCard({ code: { code, expiresAt }, qr, canIssue, onIssue, notify }: EnrollmentCodeCardProps) {
  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      notify('등록 코드를 복사했습니다.');
    } catch {
      notify(`등록 코드를 직접 입력해 주세요: ${code}`);
    }
  };
  return (
    <div className="card col" style={{ gap: 8, padding: 12 }} role="status">
      <p className="t-sm fw-b">등록 코드 <span className="mono">{code}</span></p>
      {qr ? <img src={qr} width={180} height={180} alt={`등록 코드 QR, ${code}`} /> : <p className="t-xs muted">QR을 만드는 중입니다…</p>}
      <p className="t-xs muted">{enrollmentCodeNotice(expiresAt, Date.now())}</p>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn btn-secondary btn-sm" type="button" onClick={() => void copyCode()}>코드 복사</button>
        <button className="btn btn-ghost btn-sm" type="button" onClick={onIssue} disabled={!canIssue}>새 코드 만들기</button>
      </div>
    </div>
  );
}
