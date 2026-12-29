// 대기실 공지 템플릿 탭(SCR-068, d5 §7.16): 목록과 편집기를 나란히 둔다. 휴대폰은 보기만 한다.
import { PhoneScopeCard } from '@/shared/ui/PhoneScopeCard';
import { missingLanguages, type NoticeLayout, type NoticeRole } from '../../model/notices';
import type { NoticeTemplates } from '../../model/use-notice-templates';
import { LobbyNoticesShown } from './LobbyNoticesShown';
import { TemplateEditor } from './TemplateEditor';
import { TemplateTable } from './TemplateTable';

export function TemplateTabPanel({ role, layout, templates, busy }: { role: NoticeRole; layout: NoticeLayout; templates: NoticeTemplates; busy: boolean }) {
  const phone = layout === 'phone';
  const draft = phone ? null : templates.draft;
  return (
    <div className="col" style={{ gap: 16 }} role="tabpanel" id="np-templates" aria-labelledby="nt-templates">
      {phone ? <PhoneScopeCard title="템플릿 작성·승인" /> : null}
      <LobbyNoticesShown titleOf={(id) => templates.items.find((t) => t.templateId === id)?.title} />
      <div className="grid-12" style={{ rowGap: 16, alignItems: 'start' }}>
        <div className={draft ? 'span-7' : 'span-12'}>
          <TemplateTable
            role={phone ? 'viewer' : role}
            items={templates.items}
            known={templates.read.data !== undefined}
            onEdit={templates.startEdit}
            onNew={templates.startNew}
            onApprove={(row) => void templates.approve(row)}
            busy={busy}
          />
        </div>
        {draft ? (
          <div className="span-5">
            <TemplateEditor role={role} layout={layout} draft={draft} isExisting={templates.isExisting} error={templates.error} onChange={templates.setDraft} onSave={() => void templates.save()} onClose={templates.close} busy={busy} />
          </div>
        ) : null}
      </div>
      {draft && missingLanguages(draft.texts).length ? <p className="hint">네 언어(ko·en·ja·zh)가 모두 있어야 총괄 책임자가 승인할 수 있습니다.</p> : null}
    </div>
  );
}
