// SCR-053 기기 쓰기(등록·등록 코드·폐기)의 공통 자리: 한 번에 하나만 보내고, 결과를 화면 아래 안내 한 줄로 알린다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { OUTCOME_UNKNOWN_TEXT, isOutcomeUnknown } from '@/shared/api/write-outcome';
import { scannerDevicesChanged } from './devices-query';

const TOAST_MS = 5_000;

export const ops = () => import('@peaket/api-client/endpoints/ops');

export function useDeviceDesk() {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((text: string) => {
    clearTimeout(toastTimer.current);
    setToast(text);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  return {
    busy,
    toast,
    notify,
    /** 쓰기 하나를 보낸다. 보내는 중이면 보내지 않아, 두 번 눌러 같은 기기를 두 번 만들지 않는다(단추도 busy 동안 막는다) */
    send: async (write: () => Promise<void>, failureText: string) => {
      if (busy) return;
      setBusy(true);
      try {
        await write();
      } catch (e) {
        // 등록에는 멱등 키가 없다. 만들어졌을 수도 있는데 '하지 못했다'고 하면 같은 기기를 또 등록한다
        const isUnheard = isOutcomeUnknown(e);
        notify(isUnheard ? OUTCOME_UNKNOWN_TEXT : failureText);
        if (isUnheard) await scannerDevicesChanged(client);
      } finally {
        setBusy(false);
      }
    },
    reloadDevices: () => scannerDevicesChanged(client),
  };
}

export type DeviceDesk = ReturnType<typeof useDeviceDesk>;
