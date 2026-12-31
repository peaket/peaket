// 오픈을 늦출 때 보내는 두 명령(대기열 들여보내기 멈춤, 대기실 공지)을 한 번에 보낸다(C-T25 ②, ADR-0677 결정 3).
// 둘 다 운영 명령의 보통 길(POST /v1/ops/commands)로 간다. 사유·역할·재인증은 서버가 그대로 본다. 멈춤이 가야 공지를 보내고, 실패한 것부터 다시 보낸다.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Command } from '@peaket/api-client/model';
import { noticeTemplatesQuery } from '@/shared/api/notice-templates-query';
import { failureOf, readOps } from '@/shared/api/ops-read';
import { useSendOnce } from '@/shared/api/send-once';

export type HoldStep = 'pause' | 'notice';
export type StepResult = { isSent: true } | { isSent: false; problem: string };

function problemOf(e: unknown): string {
  const { status, type } = failureOf(e);
  if (type === 'reauth-required') return '다시 인증이 필요합니다. 운영 명령 화면에서 보내 주세요';
  if (type === 'event-cancelled') return '취소된 회차에는 명령을 낼 수 없습니다';
  if (status === 401) return '로그인이 만료되었습니다. 다시 로그인해 주세요';
  if (status === 403) return '이 역할로는 보낼 수 없습니다';
  if (status === 422 || status === 400) return '보낼 수 없는 값입니다. 사유와 문구를 다시 확인해 주세요';
  if (status === 503) return '지금은 처리하지 못했습니다. 잠시 뒤 다시 보내 주세요';
  return '받았는지 알 수 없습니다. 운영 명령의 기록을 확인한 뒤 다시 보내 주세요';
}

/** 대기실에 띄울 수 있게 승인된 문구. 네 언어가 모두 있어야 보낼 수 있다 */
export function useApprovedNotices() {
  const { data, isPending } = useQuery(noticeTemplatesQuery({ status: 'APPROVED' }));
  const notices = (data?.items ?? []).flatMap(({ templateId, title, texts }) =>
    templateId && [texts?.ko, texts?.en, texts?.ja, texts?.zh].every((text) => text?.trim()) ? [{ templateId, title: title?.trim() || '이름 없는 문구' }] : [],
  );
  return { notices, isPending };
}

export function useEntryHold(eventId: string) {
  const sendOnce = useSendOnce();
  const [isSending, setSending] = useState(false);
  const [results, setResults] = useState<Partial<Record<HoldStep, StepResult>>>({});

  /** templateId를 비우면 공지는 보내지 않는다. nextNoticeAt을 비우면 다음 안내 시각 없이 보낸다. 이미 보낸 명령은 다시 보내지 않는다 */
  const send = async ({ reason, templateId, nextNoticeAt }: { reason: string; templateId: string; nextNoticeAt: string }): Promise<void> => {
    const commands: [HoldStep, Command][] = [
      ['pause', { type: 'ADMISSION_PAUSE', reason, params: { eventId } }],
      ...(templateId ? [['notice', { type: 'LOBBY_BANNER', reason, params: { eventId, templateId, ...(nextNoticeAt === '' ? {} : { nextNoticeAt }) } }] as [HoldStep, Command]] : []),
    ];
    setSending(true);
    for (const [step, command] of commands) {
      if (results[step]?.isSent) continue;
      const result: StepResult = await sendOnce(command, (key) => readOps((ops) => ops.createOpsCommand(command, { headers: { 'Idempotency-Key': key } }))).then(
        () => ({ isSent: true }),
        (e: unknown) => ({ isSent: false, problem: problemOf(e) }),
      );
      setResults((r) => ({ ...r, [step]: result }));
      // 멈추지 못했는데 대기실에 늦어진다고 알리면 안 된다
      if (!result.isSent) break;
    }
    setSending(false);
  };
  return { isSending, results, send };
}
