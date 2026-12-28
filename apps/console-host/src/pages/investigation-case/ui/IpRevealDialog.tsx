// SCR-071 IP 원문 열기(UI-03, authz-matrix §4.3 5). 사유를 적어야 열리고, 연 기록과 사유가 접속기록에 남는다.
// 받은 원문은 부르는 쪽의 화면 상태로만 넘긴다. 캐시·저장소·주소에 두지 않는다.
import { useId, useState, type FormEvent } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import { IP_REVEAL_MAX, validateIpReveal, type GraphNode } from '../model/investigation-case';
import { investigations, type CaseDesk } from '../model/use-case-desk';

export interface IpRevealDialogProps {
  desk: CaseDesk;
  /** 아직 열지 않은 IP 점 */
  nodes: readonly GraphNode[];
  initialId: string;
  onRevealed(items: readonly (readonly [nodeId: string, ip: string])[]): void;
  onClose(): void;
}

export function IpRevealDialog({ desk, nodes, initialId, onRevealed, onClose }: IpRevealDialogProps) {
  const id = useId();
  const [nodeIds, setNodeIds] = useState<readonly string[]>([initialId]);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const others = nodes.filter((n) => n.nodeId !== initialId);
  const toggle = (nodeId: string, isOn: boolean) => setNodeIds((xs) => (isOn ? [...xs, nodeId] : xs.filter((x) => x !== nodeId)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const issue = validateIpReveal({ nodeIds, reason });
    if (issue) return setError(issue);
    setError('');
    const result = await desk.run(async () => {
      const { createOpsFraudCaseIpReveal } = await investigations();
      const { data } = await createOpsFraudCaseIpReveal(desk.caseId, { nodeIds: [...nodeIds], reason: reason.trim() });
      return (data.items ?? []).map((x) => [x.nodeId ?? '', x.ip ?? ''] as const);
    });
    if (!result.isDone) return setError(result.message);
    onRevealed(result.value);
    onClose();
  };

  return (
    <Overlay onClose={() => (desk.isBusy ? undefined : onClose())}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`} style={{ maxWidth: 480 }} onSubmit={(e) => void submit(e)}>
        <h2 className="dialog-title" id={`${id}-t`}>IP 원문 열기</h2>
        <p className="t-sm" id={`${id}-d`}>고른 IP 점 {nodeIds.length}개의 원문을 엽니다. 원문은 이 화면에만 잠깐 보이고 저장되지 않습니다. 연 기록과 사유는 접속기록에 남습니다</p>
        {others.length > 0 ? (
          <fieldset className="col plain-fieldset" style={{ gap: 4 }}>
            <legend className="label">함께 열 IP(필요한 것만)</legend>
            <div className="fraud-pick-list">
              {others.map((n) => (
                <label key={n.nodeId} className="check-row t-sm">
                  <input className="cb" type="checkbox" checked={nodeIds.includes(n.nodeId)} onChange={(e) => toggle(n.nodeId, e.target.checked)} />
                  <span className="mono">{n.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
        <div className="field">
          <label className="label" htmlFor={`${id}-why`}>열람 사유(필수)</label>
          <textarea className="textarea" id={`${id}-why`} maxLength={500} aria-describedby={`${id}-h`} placeholder="예: 같은 IP를 쓴 계정이 같은 사람인지 확인" value={reason} onChange={(e) => setReason(e.target.value)} />
          <span className="hint" id={`${id}-h`}>5~500자. 개인정보를 적지 마세요. 한 번에 {IP_REVEAL_MAX}개, 하루 200개까지 열 수 있습니다</span>
        </div>
        {error ? <p className="error-msg" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" disabled={desk.isBusy} onClick={onClose}>닫기</button>
          <button className="btn btn-primary" type="submit" disabled={desk.isBusy}>{desk.isBusy ? '여는 중…' : '사유를 남기고 원문을 엽니다'}</button>
        </div>
      </form>
    </Overlay>
  );
}
