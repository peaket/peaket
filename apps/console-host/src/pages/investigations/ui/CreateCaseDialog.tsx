// SCR-070 사건 만들기 확인 대화상자. 후보 묶음과 규칙 돌려 보기의 걸린 묶음이 함께 쓴다. 만들면 그 사건의 작업대(SCR-071)로 간다.
import { useId, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import type { FraudCaseCreate } from '@peaket/api-client/model';
import { CaseStatusBadge } from '@peaket/ds/CaseStatusBadge';
import { toast } from '@peaket/ds/Toast';
import { REASON_LABEL, linkKindsText, purchaseVsLimit, signalsText } from '@/entities/fraud-case';
import { Overlay } from '@/shared/ui/Overlay';
import { createCaseBody, type CaseSource, type ClusterRow } from '../model/investigations';
import { investigations, type InvestigationDesk } from '../model/use-investigation-desk';

export interface CreateCaseDialogProps {
  /** 확인해 보일 묶음의 요약 */
  cluster: Pick<ClusterRow, 'accountCount' | 'purchaseCount' | 'limitPerPerson' | 'sharedAttributes' | 'signals' | 'scoreBand'>;
  source: CaseSource;
  desk: InvestigationDesk;
  onClose(): void;
}

export function CreateCaseDialog({ cluster, source, desk, onClose }: CreateCaseDialogProps) {
  const id = useId();
  const navigate = useNavigate();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  /** 다른 조사관이 같은 묶음으로 먼저 만든 사건 */
  const [existingId, setExistingId] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (reason === '') return setError('사유 범주를 골라 주세요');
    setError('');
    const body = createCaseBody(source, reason) as FraudCaseCreate;
    const result = await desk.run(async (send) => {
      const { createOpsFraudCase } = await investigations();
      return (await send(['case', body], (key) => createOpsFraudCase(body, { headers: { 'Idempotency-Key': key } }))).data;
    });
    if (!result.isDone) {
      setError(result.message);
      if (result.type === 'fraud-case-exists') await findExisting();
      return;
    }
    toast.success('사건을 만들었습니다');
    navigate(`/investigations/${result.value.caseId}`);
  };

  /** 거절한 답에는 사건 번호가 없어 묶음을 다시 읽어 찾는다. 목록도 함께 새로 읽어 단추 대신 그 사건이 보이게 한다 */
  const findExisting = async () => {
    if (!('clusterId' in source)) return desk.reload('cases');
    const { getOpsFraudCluster } = await investigations();
    const found = await getOpsFraudCluster(source.clusterId).catch(() => null);
    setExistingId(found?.data.caseId ?? null);
    await desk.reload('overview', 'clusters', 'cases');
  };

  return (
    <Overlay onClose={() => (desk.isBusy ? undefined : onClose())}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`} style={{ maxWidth: 480 }} onSubmit={(e) => void submit(e)}>
        <h2 className="dialog-title" id={`${id}-t`}>사건 만들기</h2>
        <dl className="kv">
          <dt>점수 범주</dt>
          <dd><CaseStatusBadge variant="score" value={cluster.scoreBand} /></dd>
          <dt>계정</dt>
          <dd>{cluster.accountCount}개 · {purchaseVsLimit(cluster.purchaseCount, cluster.limitPerPerson)}</dd>
          <dt>공유 속성</dt>
          <dd>{linkKindsText(cluster.sharedAttributes)}</dd>
          <dt>근거 신호</dt>
          <dd>{signalsText(cluster.signals)}</dd>
        </dl>
        <label className="field">
          <span className="label">사유 범주(필수)</span>
          <select className="input" value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">고르세요</option>
            {Object.entries(REASON_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {'ruleTrialClusterId' in source ? <p className="banner banner-info" role="note">아직 채택하지 않은 규칙으로 찾은 묶음입니다. 사건과 승인 요약에 그렇게 남습니다</p> : null}
        <p className="t-sm" id={`${id}-d`}>사건을 만들어도 팬 계정·티켓은 바뀌지 않습니다. 양도 잠금은 소명을 요청할 때 겁니다. 만든 사람이 담당이 됩니다</p>
        {error ? (
          <p className="error-msg" role="alert">
            <span>{error}{existingId ? <> <Link className="link-more" to={`/investigations/${existingId}`}>사건 열기<i className="ic ic-chevron-right" aria-hidden="true" /></Link></> : null}</span>
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" disabled={desk.isBusy} onClick={onClose}>닫기</button>
          <button className="btn btn-primary" type="submit" disabled={desk.isBusy}>{desk.isBusy ? '만드는 중…' : '사건을 만들고 조사를 시작합니다'}</button>
        </div>
      </form>
    </Overlay>
  );
}
