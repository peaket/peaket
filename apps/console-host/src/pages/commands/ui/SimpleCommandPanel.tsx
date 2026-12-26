// SCR-030 명령 1·3·6(결제 갈래·해제) 작성 카드: 칸, 접수 실패 글, 실행 전 모의.
import { commandAvailability, commandBodyOf, type ConsoleLayoutKind, type ConsoleRole, type SimpleCommandDraft } from '../model/command-form';
import type { SimpleCommand } from '../model/use-simple-command';
import { CommandForm } from './connected/CommandForm';
import { DryRunPanel } from './connected/DryRunPanel';

/** 해제 갈래의 결제사 흉내 서버(SIMULATOR)는 local·ci만 받는다(openapi Command.params 설명). 루프백 관제 API에 붙은 빌드에서만 고르게 한다(서버가 다시 막는다) */
const SIMULATOR_ALLOWED = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/?$/.test(__OPS_API_ORIGIN__);

const TITLES: Record<SimpleCommandDraft['kind'], string> = {
  ADMISSION_TARGET: '동시 입장 목표 조정',
  KILL_SWITCH: '판매 일시정지',
  PG_ENTRY_RELEASE: '새 결제 진입 정지 열기',
  PG_FALLBACK: '대체 결제사 전환',
};

export interface SimpleCommandPanelProps {
  draft: SimpleCommandDraft;
  command: SimpleCommand;
  role: ConsoleRole;
  layout: ConsoleLayoutKind;
  eventId: string | null;
  busy: boolean;
}

export function SimpleCommandPanel({ draft, command, role, layout, eventId, busy }: SimpleCommandPanelProps) {
  const { setDraft, setKillOpen, send, formError, dryRun } = command;
  return (
    <section className="widget" aria-labelledby="h-form">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-form">
          {TITLES[draft.kind]}
        </h2>
        <button className="btn btn-ghost" type="button" onClick={() => setDraft(null)}>
          닫기
        </button>
      </div>
      {!eventId ? <p className="t-xs muted">위에서 회차를 고르면 이 회차 범위로 낼 수 있습니다.</p> : null}
      <CommandForm
        draft={draft}
        onChange={setDraft}
        availability={commandAvailability({ role, layout, kind: draft.kind })}
        busy={busy}
        ready={commandBodyOf(draft) !== null}
        allowSimulator={SIMULATOR_ALLOWED}
        onSubmit={() => (draft.kind === 'KILL_SWITCH' ? setKillOpen(true) : void send(draft))}
      />
      {formError ? (
        <p className="t-sm" role="alert" style={{ color: 'var(--danger)', marginTop: 8 }}>
          {formError}
        </p>
      ) : null}
      <div style={{ marginTop: 12 }}>
        <DryRunPanel view={dryRun.view} {...(dryRun.error ? { error: dryRun.error } : {})} />
      </div>
    </section>
  );
}
