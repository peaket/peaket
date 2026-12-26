// SCR-032 보안 사고의 처리: 해당 판단·신고 기록·종결(FR-063, control-tower §9).
import { validateDeterminationDraft, validateFilingDraft } from './compliance';
import { text } from './raw-values';
import { type ComplianceDesk, idem, ops } from './use-compliance-desk';

type Incident = Record<string, unknown>;

export const incidentActionsOf = ({ run, refuse }: ComplianceDesk) => ({
  determine: (incident: Incident, outcome: string, reason: string) => {
    const issue = validateDeterminationDraft({ outcome, reason });
    if (issue) return refuse(issue);
    const id = text(incident.incidentId);
    void run(async () => {
      const { createOpsComplianceIncidentDetermination } = await ops();
      await createOpsComplianceIncidentDetermination(id, { outcome: outcome as never, reason }, { headers: idem() });
    }, '해당 판단을 기록했습니다. 이제 신고·통지를 기록할 수 있습니다.');
  },
  file: (incident: Incident, d: { duty: string; channel: string; doneAt: string; summary: string }) => {
    const issue = validateFilingDraft(d);
    if (issue) return refuse(issue);
    const id = text(incident.incidentId);
    void run(async () => {
      const { createOpsComplianceIncidentFiling } = await ops();
      await createOpsComplianceIncidentFiling(id, { duty: d.duty as never, channel: d.channel, doneAt: d.doneAt, summary: d.summary });
    }, '신고·통지를 기록했습니다.');
  },
  close: (incident: Incident) => {
    const id = text(incident.incidentId);
    void run(async () => {
      const { createOpsComplianceIncidentClosure } = await ops();
      await createOpsComplianceIncidentClosure(id, { headers: idem() });
    }, '보안 사고를 종결했습니다.');
  },
});
