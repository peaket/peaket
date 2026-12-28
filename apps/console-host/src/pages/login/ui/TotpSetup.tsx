// 인증 앱에 등록할 값의 모양. QR을 크게 보이고, 설정 키는 QR을 찍을 수 없는 사람이 펼칠 때만 그린다(ADR-0641 결정 5).
import { useId, useState } from 'react';
import { copyText } from '@/shared/lib/clipboard';
import { ENROLLMENT_QR_PX, type TotpEnrollment } from '../model/totp-setup';

export function TotpSetup({ enrollment }: { enrollment: TotpEnrollment }) {
  const { qr, key } = enrollment;
  const [isKeyOpen, setIsKeyOpen] = useState(false);
  const panelId = useId();
  if (qr === null) {
    return (
      <div className="col" style={{ gap: 12 }}>
        <p className="t-sm muted" role="status">
          QR을 그리지 못했습니다. 아래 설정 키를 인증 앱에 붙여 넣어 주세요
        </p>
        {key ? <SetupKey value={key} /> : null}
      </div>
    );
  }
  return (
    <div className="col" style={{ gap: 12 }}>
      <img src={qr} width={ENROLLMENT_QR_PX} height={ENROLLMENT_QR_PX} alt="인증 앱 등록 QR" style={{ alignSelf: 'center', background: '#fff', borderRadius: 8 }} />
      {key ? (
        <>
          <button className="btn btn-ghost btn-sm" type="button" aria-expanded={isKeyOpen} aria-controls={panelId} style={{ alignSelf: 'center' }} onClick={() => setIsKeyOpen((open) => !open)}>
            QR을 찍을 수 없나요?
            <i className={isKeyOpen ? 'ic ic-chevron-up ic-16' : 'ic ic-chevron-down ic-16'} aria-hidden="true" />
          </button>
          <div id={panelId}>{isKeyOpen ? <SetupKey value={key} /> : null}</div>
        </>
      ) : null}
    </div>
  );
}

function SetupKey({ value }: { value: string }) {
  const [isCopied, setIsCopied] = useState(false);
  const labelId = useId();
  return (
    <div className="col" style={{ gap: 8 }}>
      <p className="label" id={labelId}>
        설정 키
      </p>
      <p className="code" aria-labelledby={labelId} style={{ padding: '8px 10px', overflowWrap: 'anywhere' }}>
        {value.match(/.{1,4}/g)?.join(' ')}
      </p>
      <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => void copyText(value).then(setIsCopied)}>
        <i className="ic ic-copy" aria-hidden="true" />
        {isCopied ? '복사했습니다' : '설정 키 복사'}
      </button>
      <p className="hint">인증 앱에서 설정 키로 계정을 추가하는 메뉴를 고른 뒤 붙여 넣습니다. 이 키를 아는 사람은 같은 코드를 만들 수 있으니 다른 사람에게 보내지 마세요</p>
    </div>
  );
}
