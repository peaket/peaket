// 대기실 공지 템플릿 탭의 상태(SCR-068, d5 §7.16): 목록, 쓰던 템플릿, 저장과 승인.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { noticeTemplatesChanged, noticeTemplatesQuery } from '@/shared/api/notice-templates-query';
import type { ActionResult, NoticeActions } from './notice-actions';
import type { NoticeTexts } from './notices';

export type TemplateRow = {
  templateId: string;
  title: string;
  texts?: NoticeTexts;
  status?: 'IN_REVIEW' | 'APPROVED';
  version?: number;
  approvedBy?: { displayName?: string; role?: string } | null;
  approvedAt?: string | null;
  lastUsedAt?: string | null;
};
export type TemplateDraft = { templateId: string; title: string; texts: NoticeTexts };

const EMPTY_TEXTS: NoticeTexts = { ko: '', en: '', ja: '', zh: '' };

const ID_TAKEN = '이미 있는 템플릿 id입니다. 다른 id를 적거나, 목록에서 [편집]을 눌러 고쳐 주세요';
const EDITED_ELSEWHERE = '다른 운영자가 먼저 저장했습니다. 쓰던 글을 옮겨 두고, 편집을 닫은 뒤 다시 [편집]을 눌러 바뀐 내용에서 고쳐 주세요';

const versioned = (row: TemplateRow) => ({ ...row, version: row.version ?? 1 });

interface NoticeTemplatesInput {
  actions: NoticeActions | null;
  /** 이 탭이 열려 있고 목록을 읽어도 되는가 */
  active: boolean;
  /** 템플릿과 홈 구성은 한 번에 하나만 보낸다. 보내는 중 표시를 화면이 함께 갖는다 */
  setBusy: (busy: boolean) => void;
  notify: (text: string) => void;
}

export function useNoticeTemplates({ actions, active, setBusy, notify }: NoticeTemplatesInput) {
  const client = useQueryClient();
  const read = useQuery({ ...noticeTemplatesQuery(), enabled: active });
  const items = (read.data?.items ?? []) as TemplateRow[];
  const [draft, setDraft] = useState<TemplateDraft | null>(null);
  /** 고치기 시작할 때 본 템플릿. 새로 만드는 중이면 null이다. 그 뒤 목록이 새로 와도 처음 본 판으로 저장한다(남의 저장을 못 본 채 덮지 않게) */
  const [editing, setEditing] = useState<TemplateRow | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = () => noticeTemplatesChanged(client);
  const tellFailure = async (out: ActionResult) => {
    if (out.kind === 'problem') {
      setError(out.message);
      if (out.status === 412) await reload();
    } else if (out.kind === 'invalid') setError(out.message);
    else if (out.kind === 'blocked') setError(out.reason);
  };

  const save = async () => {
    if (!actions || !draft) return;
    if (!editing && items.some((t) => t.templateId === draft.templateId)) {
      setError(ID_TAKEN);
      return;
    }
    setBusy(true);
    setError(null);
    const out = editing ? await actions.updateTemplate(versioned(editing), draft) : await actions.createTemplate(draft);
    setBusy(false);
    if (out.kind === 'problem' && editing && out.status === 412) {
      setError(EDITED_ELSEWHERE);
      return reload();
    }
    if (out.kind !== 'done') return tellFailure(out);
    setDraft(null);
    notify('저장했습니다. commander가 승인하면 대기실 공지 명령에서 고를 수 있습니다.');
    await reload();
  };

  const approve = async (row: TemplateRow) => {
    if (!actions) return;
    setBusy(true);
    setError(null);
    const out = await actions.approveTemplate(versioned(row));
    setBusy(false);
    if (out.kind !== 'done') return tellFailure(out);
    notify('승인했습니다. 이제 대기실 공지 명령에서 고를 수 있습니다.');
    await reload();
  };

  return {
    read,
    items,
    draft,
    setDraft,
    error,
    /** 이미 만든 템플릿을 고치는 중인가. 그 id는 바꾸지 않는다 */
    isExisting: editing !== null,
    startNew: () => {
      setError(null);
      setEditing(null);
      setDraft({ templateId: '', title: '', texts: { ...EMPTY_TEXTS } });
    },
    startEdit: (row: TemplateRow) => {
      setError(null);
      setEditing(row);
      setDraft({ templateId: row.templateId, title: row.title, texts: { ...EMPTY_TEXTS, ...row.texts } });
    },
    /** 편집기를 닫거나 탭을 옮길 때 쓰던 템플릿과 오류를 지운다 */
    close: () => {
      setError(null);
      setDraft(null);
    },
    save,
    approve,
  };
}

export type NoticeTemplates = ReturnType<typeof useNoticeTemplates>;
