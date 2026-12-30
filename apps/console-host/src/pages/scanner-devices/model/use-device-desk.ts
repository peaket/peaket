// SCR-053 기기 쓰기(등록·등록 코드·폐기)의 공통 자리: 한 번에 하나만 보내고, 된 일은 화면 아래 안내 한 줄로 알린다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { failureOf } from '@/shared/api/ops-read';
import { OUTCOME_UNKNOWN_TEXT, isOutcomeUnknown } from '@/shared/api/write-outcome';
import { scannerDevicesChanged } from './devices-query';

const TOAST_MS = 5_000;

export const ops = () => import('@peaket/api-client/endpoints/ops');

/** 서버가 거절한 까닭. 까닭을 가릴 수 없으면 부르는 쪽의 글을 쓴다 */
function problemText(e: unknown, fallback: string): string {
  const { status, type } = failureOf(e);
  if (status === 403) return '이 작업을 할 권한이 없습니다. 운영자 이상이 합니다.';
  if (status === 404) return '기기를 찾을 수 없습니다. 목록을 다시 불러와 주세요.';
  if (type === 'scanner-device-inactive') return '이미 폐기했거나 퇴역한 기기입니다. 목록을 새로 고친 뒤 상태를 확인해 주세요.';
  if (status === 503) return '지금은 기기 정보를 바꿀 수 없습니다. 잠시 뒤 다시 시도해 주세요.';
  return fallback;
}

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
    /**
     * 쓰기 하나를 보내고, 되지 않았으면 까닭을 돌려준다. 누른 곳이 그 글을 가까이에 보인다.
     * 보내는 중이면 보내지 않아, 두 번 눌러 같은 기기를 두 번 만들지 않는다(단추도 busy 동안 막는다)
     */
    send: async (write: () => Promise<void>, failureText: string): Promise<string | null> => {
      if (busy) return null;
      setBusy(true);
      try {
        await write();
        return null;
      } catch (e) {
        // 등록에는 멱등 키가 없다. 만들어졌을 수도 있는데 '하지 못했다'고 하면 같은 기기를 또 등록한다
        const isUnheard = isOutcomeUnknown(e);
        if (isUnheard) await scannerDevicesChanged(client);
        return isUnheard ? OUTCOME_UNKNOWN_TEXT : problemText(e, failureText);
      } finally {
        setBusy(false);
      }
    },
    reloadDevices: () => scannerDevicesChanged(client),
  };
}

export type DeviceDesk = ReturnType<typeof useDeviceDesk>;
