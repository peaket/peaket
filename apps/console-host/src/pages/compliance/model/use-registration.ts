// SCR-032 통보·자료 요청·보안 사고 등록 창의 입력과 전송. 창을 열 때마다 빈 칸으로 시작한다.
import { useState } from 'react';
import { validateDataRequestDraft, validateIncidentDraft, validateNoticeDraft, type ComplianceTab } from './compliance';
import { dataRequestDraftOf, incidentDraftOf, noticeDraftOf, type RegisterChecks, type RegisterForm } from './register-draft';
import { type ComplianceDesk, ops } from './use-compliance-desk';

/** 접속기록의 이상 건에서 연 보안 사고 등록. 등록한 뒤 그 이상 건을 닫는다 */
export interface FindingOrigin {
  readonly findingId: string;
  readonly reason: string;
  /** 사고 요약에 미리 채울 글 */
  readonly summary: string;
}

type OpenedFor = { readonly kind: 'request' | 'incident'; readonly finding: FindingOrigin | null };

export function useRegistration({ tab, desk }: { tab: ComplianceTab; desk: ComplianceDesk }) {
  const { run, refuse, sendOnce, setNotice } = desk;
  const [opened, setOpened] = useState<OpenedFor | null>(null);
  const [form, setForm] = useState<RegisterForm>({});
  const [checks, setChecks] = useState<RegisterChecks>({});

  const show = (next: OpenedFor, initial: RegisterForm = {}) => {
    setForm(initial);
    setChecks({});
    setNotice(null);
    setOpened(next);
  };
  const close = () => {
    setNotice(null);
    setOpened(null);
  };

  const registerDataRequest = () => {
    const draft = dataRequestDraftOf(form, checks);
    const issue = validateDataRequestDraft(draft);
    if (issue) return refuse(issue);
    void run(async () => {
      const { createOpsComplianceDataRequest } = await ops();
      await sendOnce(['data-request', draft], (key) => createOpsComplianceDataRequest(draft as never, { headers: { 'Idempotency-Key': key } }));
      setOpened(null);
    }, '자료 요청을 접수했습니다. 아직 자료를 뽑지 않습니다. 목록에서 이 건을 열어 요청서와 허가서 원본을 올려 주세요.');
  };

  const registerNotice = () => {
    const draft = noticeDraftOf(form);
    const issue = validateNoticeDraft(draft);
    if (issue) return refuse(issue);
    void run(async () => {
      const { createOpsComplianceNotice } = await ops();
      await sendOnce(['notice', draft], (key) => createOpsComplianceNotice(draft as never, { headers: { 'Idempotency-Key': key } }));
      setOpened(null);
    }, '통보를 등록했습니다. 법정 처리 기한 타이머가 시작됐습니다. 목록에서 이 건을 열어 공문 원본을 올려 주세요.');
  };

  const registerIncident = (finding: FindingOrigin | null) => {
    const draft = incidentDraftOf(form, checks);
    const issue = validateIncidentDraft(draft);
    if (issue) return refuse(issue);
    let isRegistered = false;
    void run(
      async () => {
        const { createOpsComplianceIncident, createOpsComplianceAccessFindingResolution } = await ops();
        await sendOnce(['incident', draft], (key) => createOpsComplianceIncident(draft as never, { headers: { 'Idempotency-Key': key } }));
        // 등록은 끝났으므로 창을 닫는다. 종결만 실패했을 때 창이 남으면 같은 사고를 또 등록하게 된다
        isRegistered = true;
        setOpened(null);
        if (finding) await createOpsComplianceAccessFindingResolution(finding.findingId, { reason: finding.reason, action: 'INCIDENT' });
      },
      finding ? '보안 사고를 등록하고 이상 건을 종결했습니다. 보안 사고 탭에서 해당 판단을 이어 가세요.' : '보안 사고를 등록했습니다. 의무별 기한이 정해지고 SEV1 경보가 떴습니다.',
    ).then((isDone) => {
      if (!isDone && isRegistered) refuse("보안 사고는 등록했지만 이상 건은 종결하지 못했습니다. 사고를 또 등록하지 말고, 사후조치에서 '보안 사고로 등록'을 골라 이상 건 종결을 눌러 주세요");
    });
  };

  // 통보와 자료 요청 중 어느 쪽인지는 form.formKind가 정한다(빈 값이면 통보)
  const isDataRequest = form.formKind === 'data';
  return {
    /** 연 창. 닫혔으면 null */
    opened,
    open: () => show({ kind: tab === 'incidents' ? 'incident' : 'request', finding: null }),
    openIncidentFrom: (finding: FindingOrigin) => show({ kind: 'incident', finding }, { summary: finding.summary }),
    close,
    form,
    setField: (name: string, value: string) => setForm((f) => ({ ...f, [name]: value })),
    checks,
    setCheck: (name: string, checked: boolean) => setChecks((c) => ({ ...c, [name]: checked })),
    isDataRequest,
    submit: () => {
      if (opened?.kind === 'incident') registerIncident(opened.finding);
      else if (isDataRequest) registerDataRequest();
      else registerNotice();
    },
  };
}

export type Registration = ReturnType<typeof useRegistration>;
