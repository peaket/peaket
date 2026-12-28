// SCR-053 등록 코드 카드: 코드·QR·만료 안내와 [코드 복사]·[새 코드 만들기].
import { enrollmentCodeNotice, isCodeExpired } from '../model/devices';
import type { DeviceDesk } from '../model/use-device-desk';
import type { EnrollmentCode } from '../model/use-enrollment-code';

export interface EnrollmentCodeCardProps {
  code: EnrollmentCode;
  deviceName: string;
  /** 만드는 중이면 null */
  qr: string | null;
  canIssue: boolean;
  onIssue(): void;
  notify: DeviceDesk['notify'];
}

export function EnrollmentCodeCard({ code: { code, expiresAt }, deviceName, qr, canIssue, onIssue, notify }: EnrollmentCodeCardProps) {
  const isExpired = isCodeExpired(expiresAt, Date.now());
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
      {isExpired ? null : (
        <>
          <p className="t-sm fw-b">등록 코드 <span className="mono">{code}</span></p>
          {qr ? <img src={qr} width={180} height={180} alt={`등록 코드 QR, ${code}`} /> : <p className="t-xs muted">QR을 만드는 중입니다…</p>}
        </>
      )}
      <p className={isExpired ? 'error-msg' : 't-xs muted'}>{enrollmentCodeNotice(expiresAt, Date.now())}</p>
      {isExpired ? null : (
        <p className="t-xs muted">{deviceName}에서 스캐너 앱의 기기 등록 화면을 열고 이 QR을 찍거나 코드를 입력하세요. 대문자와 하이픈은 구분하지 않습니다. 기기 안에서 만든 키가 이 기기 기록에 묶입니다. 새 코드를 만들면 앞 코드는 쓸 수 없습니다.</p>
      )}
      <div className="row" style={{ gap: 8 }}>
        {isExpired ? null : <button className="btn btn-secondary btn-sm" type="button" onClick={() => void copyCode()}>코드 복사</button>}
        <button className="btn btn-ghost btn-sm" type="button" onClick={onIssue} disabled={!canIssue}>새 코드 만들기</button>
      </div>
      <p className="t-xs muted">등록 코드로 기기 키를 등록합니다. 관리 앱(mTLS)을 쓰는 기기는 관리 앱이 등록을 이어 갑니다.</p>
    </div>
  );
}
