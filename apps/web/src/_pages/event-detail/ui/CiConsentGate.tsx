'use client';
// 일반 팬미팅을 예매하려는 계정에 연계정보 별도 동의가 없으면 예매 전에 묻는다(ADR-0550).
// 처음 본인확인할 때 받는 동의와 같은 문구이고, 다른 공연 때문에 이미 본인확인했거나 동의를 철회한 계정이 여기서 다시 답한다.
import { useCallback, useRef, useState } from 'react';
import { BoothConsentDialog, CI_CONSENT, recordCiConsent } from '@/features/identity-verify';

const COPY = { ...CI_CONSENT, confirm: '동의하고 계속' };
const PURPOSE = '이 공연은 공연법이 정한 본인확인 대상이 아니어서, 연계정보를 쓰려면 따로 동의를 받습니다';

async function hasCiConsent(): Promise<boolean> {
  const [identity, api] = await Promise.all([import('@peaket/api-client/endpoints/identity'), import('@/shared/api')]);
  api.ensureBrowserApi();
  const profile = (await api.withFanRefresh(() => identity.getIdentityProfile())).data;
  return profile.consents.some((c) => c.kind === 'CI_LINKAGE');
}

/** ask()는 동의가 있거나 새로 받아 남겼으면 참, 닫았으면 거짓이다. 읽지 못하거나 남기지 못하면 던진다. dialog는 화면에 그려 둔다 */
export function useCiConsentGate() {
  const [isOpen, setIsOpen] = useState(false);
  const answer = useRef<((agreed: boolean) => void) | null>(null);

  const ask = useCallback(async (): Promise<boolean> => {
    if (await hasCiConsent()) return true;
    answer.current?.(false);
    setIsOpen(true);
    const agreed = await new Promise<boolean>((resolve) => (answer.current = resolve));
    if (agreed && !(await recordCiConsent())) throw new Error('연계정보 동의를 남기지 못했다');
    return agreed;
  }, []);

  const reply = (agreed: boolean) => {
    setIsOpen(false);
    answer.current?.(agreed);
    answer.current = null;
  };

  const dialog = <BoothConsentDialog copy={COPY} purposeText={PURPOSE} open={isOpen} onClose={() => reply(false)} onAgree={() => reply(true)} />;
  return { ask, dialog };
}
