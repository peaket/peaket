'use client';
// SCR-037 [배치 바꾸기]의 실제 창(openapi putPartnerEventDevicePlacement, d5 §6.11).
// 연 때의 판을 If-Match로 보낸다. 현장 책임자가 스캐너에서 먼저 바꿨으면(412) 지금 배치를 다시 읽어 보이고, 사람이 보고 다시 누르게 한다.
// 답을 잃으면 다시 읽어 이미 바뀌었는지 본다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { putDevicePlacement } from '@/shared/api/partner-live';
import { isAnswerLost, isPreconditionFailed } from '@/shared/api/problem';
import { gateStatusQuery } from '@/shared/api/queries/events';
import { useSending } from '@/shared/lib/use-sending';
import { Modal } from '@/shared/ui/Modal';
import { placementOf } from '../model/gate-view';
import type { OpsPlacementView } from '../model/ops-view';
import { placementRefusalText } from '../model/placement';

type Mode = 'IN' | 'OUT';

const placementText = (p: OpsPlacementView): string => (p.zone === null ? '배치 안 함' : `${p.zone} · ${p.mode ?? '입장'}`);

export interface PlacementLiveProps {
  eventId: string;
  placement: OpsPlacementView;
  gateZones: readonly string[];
  reentryAllowed: boolean;
  onClose: () => void;
  onDone: (text: string) => void;
  /** [배치 빼기]를 눌렀다. 이 창을 닫고 뺄지 묻는 창을 연다 */
  onRemove: (placement: OpsPlacementView) => void;
}

export function PlacementLive({ eventId, placement, gateZones, reentryAllowed, onClose, onDone, onRemove }: PlacementLiveProps) {
  /** 지금 배치. 다른 사람이 바꿨으면 다시 읽은 것이다 */
  const [current, setCurrent] = useState(placement);
  const [zone, setZone] = useState(placement.zone ?? '');
  const [mode, setMode] = useState<Mode>(placement.mode === '퇴장' && reentryAllowed ? 'OUT' : 'IN');
  const [error, setError] = useState<string | null>(null);
  const { isSending, send } = useSending();
  const queryClient = useQueryClient();

  const isWanted = (p: OpsPlacementView): boolean => p.zone === zone && p.mode === (mode === 'OUT' ? '퇴장' : '입장');
  const done = () => onDone(`${placement.device}의 배치를 ${zone} · ${mode === 'OUT' ? '퇴장' : '입장'}으로 바꿨습니다. 다음 동기화 때 그 스캐너에 적용됩니다.`);

  async function submit() {
    if (zone === '') {
      setError('구역을 골라 주세요.');
      return;
    }
    setError(null);
    try {
      await putDevicePlacement(eventId, placement.key, { gateZone: zone, mode }, current.version ?? 0);
    } catch (e) {
      await explain(e);
      return;
    }
    done();
  }

  async function explain(e: unknown) {
    const isLost = isAnswerLost(e);
    if (!isLost && !isPreconditionFailed(e)) {
      setError(placementRefusalText(e));
      return;
    }
    const now = await readCurrent();
    if (now && isWanted(now)) {
      done();
      return;
    }
    if (now) setCurrent(now);
    if (!now) setError('바뀌었는지 확인하지 못했습니다. 이 창을 닫고 기기 배치 표를 확인해 주세요.');
    else if (isLost) setError('답을 받지 못했고, 아직 바뀌지 않았습니다. 다시 눌러 주세요.');
    else setError(`다른 사람이 먼저 바꿨습니다. 지금 배치는 ${placementText(now)}입니다. 그래도 바꾸려면 다시 눌러 주세요.`);
  }

  async function readCurrent(): Promise<OpsPlacementView | undefined> {
    const query = gateStatusQuery(eventId);
    try {
      // 주기 조회가 쓰기보다 먼저 떠났을 수 있다. 그 답을 받지 않게 끊고 묻는다
      await queryClient.cancelQueries({ queryKey: query.queryKey });
      return placementOf(await queryClient.fetchQuery(query), placement.key);
    } catch {
      return undefined;
    }
  }

  return (
    <Modal id="placement-live" defaultOpen labelledBy="pc-t" describedBy="pc-d" maxWidth={440} persistent={isSending} onClose={onClose}>
      <h2 className="dialog-title" id="pc-t">
        {placement.device} 배치 바꾸기
      </h2>
      <p className="t-sm muted">지금 배치: {placementText(current)}</p>
      {error ? (
        <div className="banner banner-danger" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">{error}</div>
        </div>
      ) : null}
      <div className="field">
        <label className="label" htmlFor="pc-zone">
          구역
        </label>
        <div className="input-group">
          <select id="pc-zone" value={zone} onChange={(e) => setZone(e.target.value)} aria-describedby={gateZones.length === 0 ? 'pc-zone-h' : undefined}>
            <option value="">고르세요</option>
            {gateZones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
          <i className="ic ic-chevron-down" aria-hidden="true" />
        </div>
        {gateZones.length === 0 ? (
          <span className="hint" id="pc-zone-h">
            아직 발권한 티켓이 없어 고를 구역이 없습니다. 티켓이 팔리면 그 티켓의 게이트 구역이 나옵니다.
          </span>
        ) : null}
      </div>
      <div className="field">
        <label className="label" htmlFor="pc-mode">
          모드
        </label>
        <div className="input-group">
          <select id="pc-mode" value={mode} onChange={(e) => setMode(e.target.value as Mode)} aria-describedby={reentryAllowed ? undefined : 'pc-mode-h'}>
            <option value="IN">입장</option>
            <option value="OUT" disabled={!reentryAllowed}>
              {reentryAllowed ? '퇴장' : '퇴장(재입장 허용 회차만)'}
            </option>
          </select>
          <i className="ic ic-chevron-down" aria-hidden="true" />
        </div>
        {reentryAllowed ? null : (
          <span className="hint" id="pc-mode-h">
            재입장 불허 회차에서는 퇴장 모드를 쓸 수 없습니다
          </span>
        )}
      </div>
      <p className="t-sm" id="pc-d">
        다음 동기화 때 그 스캐너에 적용됩니다. 인터넷에 연결되지 않은 스캐너는 연결될 때까지 지금 배치로 판정합니다.
      </p>
      <div className="dialog-actions">
        {current.zone === null ? null : (
          <button className="btn btn-text" type="button" disabled={isSending} style={{ marginRight: 'auto' }} onClick={() => onRemove(current)}>
            배치 빼기
          </button>
        )}
        <button className="btn btn-outline" type="button" disabled={isSending} onClick={onClose}>
          바꾸지 않고 닫기
        </button>
        <button className="btn btn-primary" type="button" disabled={isSending} aria-busy={isSending || undefined} onClick={() => void send(submit)}>
          {isSending ? <span className="spinner" aria-hidden="true" /> : null}
          바꾸기
        </button>
      </div>
    </Modal>
  );
}
