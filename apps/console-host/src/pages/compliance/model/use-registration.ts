// SCR-032 통보·자료 요청·보안 사고 등록 창의 입력과 전송. 창을 열 때마다 빈 칸으로 시작한다.
import { useState } from 'react';
import { validateDataRequestDraft, validateNoticeDraft, type ComplianceTab } from './compliance';
import { dataRequestDraftOf, incidentDraftOf, noticeDraftOf, type RegisterChecks, type RegisterForm } from './register-draft';
import { type ComplianceDesk, ops } from './use-compliance-desk';

export function useRegistration({ tab, desk }: { tab: ComplianceTab; desk: ComplianceDesk }) {
  const { run, refuse, sendOnce } = desk;
  const [isOpen, setOpen] = useState(false);
  const [form, setForm] = useState<RegisterForm>({});
  const [checks, setChecks] = useState<RegisterChecks>({});

  const registerDataRequest = () => {
    const draft = dataRequestDraftOf(form, checks);
    const issue = validateDataRequestDraft(draft);
    if (issue) return refuse(issue);
    void run(async () => {
      const { createOpsComplianceDataRequest } = await ops();
      await sendOnce(['data-request', draft], (key) => createOpsComplianceDataRequest(draft as never, { headers: { 'Idempotency-Key': key } }));
      setOpen(false);
    }, '자료 요청을 접수했습니다. 아직 자료를 뽑지 않습니다.');
  };

  const registerNotice = () => {
    const draft = noticeDraftOf(form);
    const issue = validateNoticeDraft(draft);
    if (issue) return refuse(issue);
    void run(async () => {
      const { createOpsComplianceNotice } = await ops();
      await sendOnce(['notice', draft], (key) => createOpsComplianceNotice(draft as never, { headers: { 'Idempotency-Key': key } }));
      setOpen(false);
    }, '통보를 등록했습니다. 법정 처리 기한 타이머가 시작됐습니다.');
  };

  const registerIncident = () => {
    const draft = incidentDraftOf(form, checks);
    if (!draft.awareAt) return refuse('인지 시각을 골라 주세요');
    void run(async () => {
      const { createOpsComplianceIncident } = await ops();
      await sendOnce(['incident', draft], (key) => createOpsComplianceIncident(draft as never, { headers: { 'Idempotency-Key': key } }));
      setOpen(false);
    }, '보안 사고를 등록했습니다. 의무별 기한과 SEV1이 생겼습니다.');
  };

  // 통보와 자료 요청 중 어느 쪽인지는 form.formKind가 정한다(빈 값이면 통보)
  const isDataRequest = form.formKind === 'data';
  return {
    isOpen,
    open: () => {
      setForm({});
      setChecks({});
      setOpen(true);
    },
    close: () => setOpen(false),
    form,
    setField: (name: string, value: string) => setForm((f) => ({ ...f, [name]: value })),
    checks,
    setCheck: (name: string, checked: boolean) => setChecks((c) => ({ ...c, [name]: checked })),
    isDataRequest,
    submit: () => {
      if (tab === 'incidents') registerIncident();
      else if (tab === 'requests' && isDataRequest) registerDataRequest();
      else if (tab === 'requests') registerNotice();
    },
  };
}

export type Registration = ReturnType<typeof useRegistration>;
