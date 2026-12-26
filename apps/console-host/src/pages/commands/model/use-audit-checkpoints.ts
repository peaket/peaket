// SCR-030 감사 체크포인트 탭: 읽기, 만들기, 검증. 탭을 오가도 쓰던 사유와 검증 결과가 남게 연결 화면이 부른다.
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ensureConsoleApi, opsApiAvailable } from '@/shared/api';
import { checkpointVerificationQuery, checkpointsChanged, checkpointsQuery } from '@/shared/api/audit-checkpoints-query';
import { onLive } from '@/shared/api/live';
import type { CommandRunner } from './use-command-runner';

export type CheckpointRow = { checkpointId: string; fromSeq: number; toSeq: number; rootHash: string; prevCheckpointHash: string; reason: string; actorRef: string; createdAt: string };
type Verification = { valid: boolean; rootValid: boolean; prevValid: boolean };

/** 한 번에 읽는 체크포인트 수 */
const CHECKPOINTS_LIMIT = 50;
/** 끝 상태: 이 상태가 되면 감사 탭이 체크포인트를 다시 읽는다(옛 audit 사건 대신, ADR-0360 결정 8) */
const TERMINAL = new Set<string>(['SUCCEEDED', 'FAILED', 'REVERTED', 'ACKED']);

export function useAuditCheckpoints({ isOpen, runner, notify }: { isOpen: boolean; runner: CommandRunner; notify(text: string): void }) {
  const { busy, setBusy } = runner;
  const client = useQueryClient();
  const [verifications, setVerifications] = useState<Record<string, Verification>>({});
  const [checkpointReason, setCheckpointReason] = useState('');

  const checkpointsRead = useQuery({ ...checkpointsQuery(CHECKPOINTS_LIMIT), enabled: isOpen && opsApiAvailable() });
  const checkpoints = (checkpointsRead.data?.items ?? []) as CheckpointRow[];
  const checkpointsError = checkpointsRead.error;
  useEffect(() => {
    if (checkpointsError) notify('감사 체크포인트를 불러오지 못했습니다.');
  }, [checkpointsError, notify]);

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
    try {
      const [{ createOpsAuditCheckpoint }] = await Promise.all([import('@peaket/api-client/endpoints/ops')]);
      await createOpsAuditCheckpoint({ reason: checkpointReason.trim() });
      setCheckpointReason('');
      await checkpointsChanged(client);
      notify('감사 체크포인트를 만들었습니다.');
    } catch {
      notify('처리하지 못했습니다. 권한과 명령 상태를 확인해 주세요.');
    } finally {
      setBusy(false);
    }
  };

  const verify = async (checkpointId: string) => {
    try {
      // 사람이 누른 검증은 늘 새로 셈한 결과를 보인다
      const verified = await client.fetchQuery({ ...checkpointVerificationQuery(checkpointId), staleTime: 0 });
      setVerifications((prev) => ({ ...prev, [checkpointId]: verified as Verification }));
    } catch {
      notify('검증하지 못했습니다.');
    }
  };

  return {
    checkpoints,
    /** 한 번이라도 받았다(못 받은 것을 0건으로 보이지 않는다) */
    isKnown: checkpointsRead.data !== undefined,
    reload: () => void checkpointsRead.refetch(),
    verifications,
    verify,
    checkpointReason,
    setCheckpointReason,
    createCheckpoint,
  };
}

export type AuditCheckpoints = ReturnType<typeof useAuditCheckpoints>;
