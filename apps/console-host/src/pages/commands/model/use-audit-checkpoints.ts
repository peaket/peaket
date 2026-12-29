// SCR-030 감사 체크포인트 탭: 읽기, 만들기, 검증. 탭을 오가도 쓰던 사유와 검증 결과가 남게 연결 화면이 부른다.
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ensureConsoleApi, opsApiAvailable } from '@/shared/api';
import { checkpointVerificationQuery, checkpointsChanged, checkpointsQuery } from '@/shared/api/audit-checkpoints-query';
import { onLive } from '@/shared/api/live';
import { failureOf } from '@/shared/api/ops-read';
import { isOutcomeUnknown, OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';
import type { CommandRunner } from './use-command-runner';

export type CheckpointRow = { checkpointId: string; fromSeq: number; toSeq: number; reason: string; createdAt: string };
/** 검증 하나의 상태. unread는 결과를 받지 못한 것이고 실패가 아니다 */
export type Verification = 'checking' | 'valid' | 'unread' | { reasons: string[] };

const BROKEN_REASONS = [
  ['rootValid', '봉한 뒤 기록이 바뀌었거나 빠졌습니다'],
  ['prevValid', '앞 체크포인트와 이어지지 않습니다'],
  ['signatureValid', '서명이 맞지 않습니다'],
  ['anchorValid', '외부에 남긴 시각 증명과 맞지 않습니다'],
] as const;

/** 서버가 다시 셈한 답을 화면 상태로. 어느 검사가 어긋났는지 함께 남긴다 */
export function verificationOf(answer: { valid?: boolean } & Partial<Record<(typeof BROKEN_REASONS)[number][0], boolean>>): Verification {
  return answer.valid === true ? 'valid' : { reasons: BROKEN_REASONS.flatMap(([key, text]) => (answer[key] === false ? [text] : [])) };
}

/** 한 번에 읽는 체크포인트 수 */
const CHECKPOINTS_LIMIT = 50;
/** 끝 상태: 이 상태가 되면 감사 탭이 체크포인트를 다시 읽는다(옛 audit 사건 대신, ADR-0360 결정 8) */
const TERMINAL = new Set<string>(['SUCCEEDED', 'FAILED', 'REVERTED', 'ACKED']);

function createProblem(e: unknown): string {
  if (isOutcomeUnknown(e)) return OUTCOME_UNKNOWN_TEXT;
  if (failureOf(e).status === 403) return '체크포인트는 총괄 책임자만 만들 수 있습니다';
  if (failureOf(e).type === 'checkpoint-empty') return '마지막 체크포인트 뒤로 새 감사 기록이 없어 봉할 것이 없습니다';
  return '체크포인트를 만들지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}

export function useAuditCheckpoints({ isOpen, runner, notify }: { isOpen: boolean; runner: CommandRunner; notify(text: string): void }) {
  const { busy, setBusy } = runner;
  const client = useQueryClient();
  const [verifications, setVerifications] = useState<Record<string, Verification>>({});
  const [checkpointReason, setCheckpointReason] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);

  const read = useQuery({ ...checkpointsQuery({ limit: CHECKPOINTS_LIMIT }), enabled: isOpen && opsApiAvailable() });
  const checkpoints = (read.data?.items ?? []) as CheckpointRow[];

  // 명령이 끝 상태가 되거나 reset이면 감사 체인이 달라졌다. 감사 탭이 열려 있으면 바로, 아니면 열 때 다시 읽는다
  useEffect(() => {
    if (!opsApiAvailable()) return undefined;
    const offCommand = onLive('command', (data) => {
      const state = (data as { state?: unknown } | null)?.state;
      if (typeof state === 'string' && TERMINAL.has(state)) void checkpointsChanged(client);
    });
    const offReset = onLive('reset', () => void checkpointsChanged(client));
    return () => {
      offCommand();
      offReset();
    };
  }, [client]);

  const createCheckpoint = async () => {
    if (busy || checkpointReason.trim() === '' || !ensureConsoleApi()) return;
    setBusy(true);
    setCreateError(null);
    try {
      const { createOpsAuditCheckpoint } = await import('@peaket/api-client/endpoints/ops');
      await createOpsAuditCheckpoint({ reason: checkpointReason.trim() });
      setCheckpointReason('');
      await checkpointsChanged(client);
      notify('감사 체크포인트를 만들었습니다.');
    } catch (e) {
      setCreateError(createProblem(e));
      if (isOutcomeUnknown(e)) void checkpointsChanged(client);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (checkpointId: string) => {
    const record = (result: Verification) => setVerifications((prev) => ({ ...prev, [checkpointId]: result }));
    record('checking');
    try {
      // 사람이 누른 검증은 늘 새로 셈한 결과를 보인다
      record(verificationOf(await client.fetchQuery({ ...checkpointVerificationQuery(checkpointId), staleTime: 0 })));
    } catch {
      record('unread');
    }
  };

  return {
    checkpoints,
    /** 한 번이라도 받았다(못 받은 것을 0건으로 보이지 않는다) */
    isKnown: read.data !== undefined,
    isError: read.isError,
    reload: () => void read.refetch(),
    verifications,
    verify,
    checkpointReason,
    setCheckpointReason,
    createError,
    createCheckpoint,
  };
}

export type AuditCheckpoints = ReturnType<typeof useAuditCheckpoints>;
