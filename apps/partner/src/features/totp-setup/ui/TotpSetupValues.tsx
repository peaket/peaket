'use client';
// 인증 앱에 등록할 값(SCR-020 ④ 초대 수락, ⑦ 인증 앱 다시 등록). QR을 크게 보이고, 설정 키는 QR을 찍을 수 없는 사람이 펼칠 때만 그린다.
import { QrPattern } from '@peaket/ds/RotatingQR';
import { useId, useState } from 'react';
import { totpSecretText } from '@/shared/lib/otpauth';
import { CopyButton } from '@/shared/ui/CopyButton';
import type { TotpSetup } from '../model/totp-setup';

export function TotpSetupValues({ setup }: { setup: TotpSetup }) {
  const [isKeyOpen, setIsKeyOpen] = useState(false);
  const keyPanelId = useId();

  if (setup.qr === null) {
    return (
      <div className="col" style={{ gap: 12 }}>
        <p className="t-sm muted" role="status">
          QR을 그리지 못했습니다. 아래 설정 키를 인증 앱에 붙여 넣어 주세요
        </p>
        <SetupKey setupKey={setup.setupKey} />
      </div>
    );
  }
  return (
    <div className="col" style={{ gap: 12 }}>
      {/* 등록 주소를 담은 QR은 한 변이 49칸 안팎이라 휴대폰이 읽기 쉽게 크게 그린다 */}
      <div className="w-[220px] max-w-full self-center">
        <QrPattern matrix={setup.qr} label="인증 앱 등록 QR" />
      </div>
      <button className="btn btn-ghost btn-sm" type="button" aria-expanded={isKeyOpen} aria-controls={keyPanelId} style={{ alignSelf: 'center' }} onClick={() => setIsKeyOpen((open) => !open)}>
        QR을 찍을 수 없나요?
        <i className={isKeyOpen ? 'ic ic-chevron-up ic-16' : 'ic ic-chevron-down ic-16'} aria-hidden="true" />
      </button>
      <div id={keyPanelId}>{isKeyOpen ? <SetupKey setupKey={setup.setupKey} /> : null}</div>
    </div>
  );
}

/** QR과 같은 내용의 글자. 인증 앱이 이 기기에 있거나 카메라가 없을 때 쓴다 */
function SetupKey({ setupKey }: { setupKey: string }) {
  const labelId = useId();
  const hintId = useId();
  return (
    <div className="col" style={{ gap: 8 }}>
      <p className="label" id={labelId}>
        설정 키
      </p>
      <p className="code px-3.5 py-2.5 text-center text-[15px] leading-[22px]" aria-labelledby={labelId}>
        {totpSecretText(setupKey)}
      </p>
      <CopyButton text={setupKey} label="설정 키 복사" describedBy={hintId} />
      <span className="hint" id={hintId}>
        인증 앱에서 설정 키로 계정을 추가하는 메뉴를 고른 뒤 붙여 넣습니다. 이 키를 아는 사람은 같은 코드를 만들 수 있으니 다른 사람에게 보내지 마세요
      </span>
    </div>
  );
}
