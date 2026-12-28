// SCR-032 법정 조치의 쓰기들이 함께 쓰는 길: 알림, 보내는 중, 실패를 글로 바꾸기, 처리한 뒤 다시 읽기.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@peaket/api-client';
import { useSendOnce } from '@/shared/api/send-once';
import { OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';
import { complianceProblemMessage } from './compliance';
import { complianceDetailChanged, complianceListsChanged } from './compliance-queries';
import { obj } from './raw-values';

export const ops = () => import('@peaket/api-client/endpoints/ops');

function writeProblemText(e: unknown, status: number): string {
  if (status === 0) return OUTCOME_UNKNOWN_TEXT;
  if (status === 409) return '다른 곳에서 먼저 바뀌었습니다(409). 목록을 다시 읽었습니다.';
  if (status === 503 && e instanceof ApiError && e.type === 'compliance-document-storage-unavailable') return '파일 저장소에 닿지 못했습니다(503). 잠시 뒤 다시 시도해 주세요.';
  if (status === 503 && e instanceof ApiError && e.type === 'compliance-core-unavailable') return '게시물을 가리는 서버에 닿지 못했습니다(503). 다시 누르면 하던 처리를 이어서 합니다.';
  if (status === 503) return '지금은 처리하지 못했습니다(503). 잠시 뒤 다시 시도해 주세요.';
  return complianceProblemMessage(obj(e));
}

/** canWrite: 쓰기 역할이고 휴대폰이 아니다. onReload: 다시 읽을 때 함께 접을 것(펼친 근거) */
export function useComplianceDesk({ canWrite, onReload }: { canWrite: boolean; onReload(): void }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const sendOnce = useSendOnce();
  const [notice, setNotice] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  const loadList = () => complianceListsChanged(client);
  const loadDetail = () => complianceDetailChanged(client);
  /** 처리한 뒤 목록·상세·점검 보고 요약을 다시 읽는다. 펼친 근거는 접는다 */
  const reload = async () => {
    onReload();
    await Promise.all([loadList(), loadDetail()]);
  };

  /** 쓰기 하나를 보낸다. 됐으면 true라, 부른 쪽이 창을 닫거나 적은 글을 비운다 */
  const run = async (fn: () => Promise<unknown>, okText: string): Promise<boolean> => {
    if (busy || !canWrite) return false;
    setBusy(true);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      setNotice({ tone: 'bad', text: writeProblemText(e, status) });
      // 답을 듣지 못했거나, 409·503처럼 다른 곳의 변경이나 일시 장애면 지금 보고 있는 목록·상세를 다시 읽는다
      if (status === 0 || status === 409 || status === 503) await reload();
      setBusy(false);
      return false;
    }
    setNotice({ tone: 'ok', text: okText });
    // 부른 쪽이 창을 바로 닫게, 다시 읽기를 기다리지 않고 답한다. 다시 읽을 때까지 다른 쓰기는 잠근다
    void reload().finally(() => setBusy(false));
    return true;
  };

  return {
    busy,
    notice,
    setNotice,
    /** 보내기 전에 화면이 막은 까닭 */
    refuse: (why: string): false => {
      setNotice({ tone: 'bad', text: why });
      return false;
    },
    loadList,
    loadDetail,
    run,
    sendOnce,
  };
}

export type ComplianceDesk = ReturnType<typeof useComplianceDesk>;
