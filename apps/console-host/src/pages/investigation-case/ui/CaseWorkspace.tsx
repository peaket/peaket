// SCR-071 사건 하나의 작업대: 읽기와 배치. 쓰기는 대상마다의 훅(model/use-*)이 갖는다.
// 훅을 구역이 아니라 여기서 부르는 까닭: 그래프나 증거 묶음을 읽지 못한 사건은 쓰기 뒤 다시 읽는 동안 화면이 '불러오는 중'으로 바뀐다.
// 구역이 상태를 가지면 그때 쓰던 글과 고른 계정이 사라진다.
import { failureOf } from '@/shared/api/ops-read';
import { lockText, reasonText, statusText, workbenchProblem } from '../model/investigation-case';
import { useAppealRequest } from '../model/use-appeal-request';
import { useCaseAction } from '../model/use-case-action';
import { useCaseDesk } from '../model/use-case-desk';
import { useCaseEdit } from '../model/use-case-edit';
import { useCaseRead } from '../model/use-case-read';
import { useEvidenceBundles } from '../model/use-evidence-bundles';
import { useIpReveal } from '../model/use-ip-reveal';
import { AppealRequestDialog } from './AppealRequestDialog';
import { CaseActionSection } from './CaseActionSection';
import { CaseGraphSection } from './CaseGraphSection';
import { CaseRecordSection } from './CaseRecordSection';
import { EvidenceBundleSection } from './EvidenceBundleSection';

export interface CaseWorkspaceProps {
  caseId: string;
}

export function CaseWorkspace({ caseId }: CaseWorkspaceProps) {
  const { detail, detailReadAt, bundles, graph, graphNotice, appeals, appealsNotice, loadError, isLoading, staleError, load } = useCaseRead(caseId);
  const desk = useCaseDesk(caseId, load);
  const reveal = useIpReveal(desk);
  const edit = useCaseEdit(desk, detail, detailReadAt);
  const appeal = useAppealRequest(desk, detail);
  const action = useCaseAction(desk, detail);
  const evidence = useEvidenceBundles(desk, action.reason);

  if (loadError && failureOf(loadError).status === 403) {
    return (
      <section className="state" role="alert">
        <h1 className="t-lg">이 화면을 볼 권한이 없습니다</h1>
        <p className="t-sm muted">부정 거래 조사관 지정이 있는 commander·cs_lead만 엽니다. 지정은 commander가 계정·세션에서 합니다.</p>
      </section>
    );
  }
  if (isLoading) return <p className="state">불러오는 중입니다</p>;
  if (!detail) return <p className="state">{loadError ? workbenchProblem(loadError) : '사건을 찾을 수 없습니다'}</p>;

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="page-head">
        <h1>사건 작업대</h1>
        <p className="t-sm">{detail.caseId} · {statusText(detail.status)} · {reasonText(detail.reasonCategory)}</p>
        {detail.transferLocked ? <p className="banner banner-warning">양도 잠금 · {lockText(detail.members[0]?.lockExpiresAt ?? null, true)}</p> : null}
      </div>
      {desk.message || staleError ? <p className="banner banner-warning" role="alert">{desk.message || workbenchProblem(staleError)}</p> : null}
      <section className="widget">
        <h2 className="t-sm fw-b">묶음 요약</h2>
        <p>{detail.accountCount}계정 · {detail.ticketCount}장 · 소명 {detail.appealOutcome}</p>
        <p className="t-sm muted">{detail.investigatorOpinion ?? '조사관 의견 없음'}</p>
      </section>

      <CaseGraphSection graph={graph} notice={graphNotice} reveal={reveal} />
      <CaseRecordSection detail={detail} edit={edit} appeals={appeals} appealsNotice={appealsNotice} />
      <CaseActionSection detail={detail} busy={desk.busy} action={action} onAskAppeal={appeal.open} />
      <EvidenceBundleSection bundles={bundles} busy={desk.busy} evidence={evidence} />
      {appeal.draft ? <AppealRequestDialog detail={detail} draft={appeal.draft} error={appeal.error} busy={desk.busy} onDraft={appeal.setDraft} onClose={appeal.close} onSend={() => void appeal.send()} /> : null}
    </div>
  );
}
