// 그 밖의 운영 명령(2·4·5·7·8·9·11·12) 작성 카드(F-03-7).
// - 명령 10(게시물 노출 차단)은 법정 조치 통보 상세의 경로로만 내므로 여기에 작성 카드를 두지 않고 길만 안내한다
//   (openapi POST /v1/ops/compliance/notices/{noticeId}/takedown '명령 10은 이 경로로만 낸다').
// - 막힘·본문은 model/command-form.ts가 정하고, 이 부품은 칸만 그린다. 8·9는 계약 확정 전 표지를 단다.
// - 작성 값이 차면 0.5초 멈춘 뒤 dry-run을 불러 결과를 그 자리에서 보인다. 재인증·멱등 키는 보내기 쪽(ConnectedPage)이 맡는다.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { commandAvailability, commandBodyOf, COMMAND_NAMES, type CommandDraft, type CommandKind, type ConsoleLayoutKind, type ConsoleRole } from '../../model/command-form';
import type { DryRunResult } from '../../model/command-actions';
import type { DryRunView } from '../../model/dry-run';
import { LOBBY_TEMPLATES_UNREADABLE, NO_APPROVED_TEMPLATES, loadLobbyTemplates, lobbyTemplateLabel, type LobbyTemplatesState } from '../../model/lobby-templates';
import { DryRunPanel } from './DryRunPanel';

const KINDS: readonly CommandKind[] = ['ADMISSION_PAUSE', 'BLOCK_ASN_IP', 'BOT_LEVEL', 'LOBBY_BANNER', 'LOG_LEVEL', 'FEATURE_OFF', 'AUTOMATION_STOP', 'PG_ASSIGN'];
const OPEN_CONTRACT = new Set<CommandKind>(['LOG_LEVEL', 'FEATURE_OFF']);
/** 작성 칸이 차고 이만큼 멈추면 dry-run을 부른다 [가정](계획 6-7) */
const DRY_RUN_DEBOUNCE_MS = 500;

function initial(kind: CommandKind, eventId: string): CommandDraft {
  switch (kind) {
    case 'ADMISSION_PAUSE':
      return { kind, eventId, reason: '' };
    case 'BLOCK_ASN_IP':
      return { kind, cidrsText: '', asnsText: '', expiresAt: '', reason: '' };
    case 'BOT_LEVEL':
      return { kind, level: 'STANDARD', reason: '' };
    case 'LOG_LEVEL':
      return { kind, service: '', level: 'DEBUG', reason: '' };
    case 'FEATURE_OFF':
      return { kind, flag: '', reason: '' };
    case 'LOBBY_BANNER':
      return { kind, eventId, templateId: '', reason: '' };
    case 'AUTOMATION_STOP':
      return { kind, reason: '' };
    case 'PG_ASSIGN':
      return { kind, eventId, primaryPg: 'TOSS', reason: '' };
    default:
      return { kind: 'ADMISSION_TARGET', eventId, target: Number.NaN, reason: '' };
  }
}

/** 명령 10의 자리: 작성 카드 대신 법정 조치 화면으로 보낸다(화면이 계약 밖 경로를 만들지 않는다) */
export function CommandTenGuide() {
  return (
    <section className="widget" aria-labelledby="cmd10-h">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="cmd10-h">게시물 노출 차단(명령 10)</h2>
      </div>
      <div className="widget-body col" style={{ gap: 6 }}>
        <p className="t-sm">공문에 적힌 게시물 ID만 차단합니다. 명령 10은 법정 조치의 통보 상세에서 내고, 감사·회신·철회 복원 기록이 그 통보에 함께 남습니다.</p>
        <Link className="btn btn-outline" to="/compliance?tab=requests">법정 조치 통보에서 열기</Link>
      </div>
    </section>
  );
}

/**
 * 명령 7의 승인 템플릿 선택(F-03-5). 자유 입력을 두지 않고 GET /v1/ops/notice-templates(status=APPROVED)의 행만 고른다.
 * 목록이 비었거나 읽지 못하면 선택을 막고 공지 관리에서 승인하라는 안내를 보인다. 이미 고른 값은 목록이 바뀌어도 지우지 않는다.
 */
export function LobbyTemplatePicker({
  state,
  value,
  onChange,
  onRetry,
}: {
  state: LobbyTemplatesState;
  value: string;
  onChange: (templateId: string) => void;
  onRetry: () => void;
}) {
  const templates = state.kind === 'ready' ? state.templates : [];
  const selectable = state.kind === 'ready' && templates.length > 0;
  const retained = value !== '' && !templates.some((t) => t.templateId === value);
  return (
    <div className="col" style={{ gap: 4 }}>
      <label className="field">
        <span className="label">승인된 문구 템플릿 ID</span>
        <select className="input" value={value} disabled={!selectable} aria-describedby="lobby-template-hint" onChange={(e) => onChange(e.target.value)}>
          <option value="">템플릿 고르기</option>
          {templates.map((t) => <option key={t.templateId} value={t.templateId}>{lobbyTemplateLabel(t)}</option>)}
          {retained ? <option value={value}>{`${value} (지금 승인 목록에 없음)`}</option> : null}
        </select>
      </label>
      {state.kind === 'loading' ? <p className="hint" id="lobby-template-hint">승인된 템플릿을 읽는 중입니다.</p> : null}
      {state.kind === 'failed' ? (
        <p className="hint" id="lobby-template-hint">
          {NO_APPROVED_TEMPLATES} {LOBBY_TEMPLATES_UNREADABLE}{' '}
          <button className="btn btn-outline" type="button" onClick={onRetry}>다시 읽기</button>
        </p>
      ) : null}
      {state.kind === 'ready' && templates.length === 0 ? (
        <p className="hint" id="lobby-template-hint">
          {NO_APPROVED_TEMPLATES}{' '}
          <button className="btn btn-outline" type="button" onClick={onRetry}>다시 읽기</button>
        </p>
      ) : null}
      {selectable ? (
        <p className="hint" id="lobby-template-hint">
          승인된 템플릿만 보냅니다. 문구를 고치면 공지 관리에서 다시 승인해야 이 목록에 나타납니다.
          {retained ? ` 이미 고른 ${value}는 지금 승인 목록에 없습니다.` : ''}
        </p>
      ) : null}
    </div>
  );
}

export function MoreCommands({
  role,
  layout,
  eventId,
  busy,
  error,
  onDirty,
  onDryRun,
  onSend,
}: {
  role: ConsoleRole;
  layout: ConsoleLayoutKind;
  eventId: string | null;
  busy: boolean;
  /** 접수·dry-run 문제 글(403·409·422·503 등) */
  error?: string | null;
  /** 작성 값을 고치면 앞서 난 문제 글을 지운다 */
  onDirty?: () => void;
  onDryRun: (draft: CommandDraft) => Promise<DryRunResult>;
  onSend: (draft: CommandDraft, opts: { reauth: boolean }) => void;
}) {
  const [kind, setKind] = useState<CommandKind>('ADMISSION_PAUSE');
  const [draft, setDraft] = useState<CommandDraft>(() => initial('ADMISSION_PAUSE', eventId ?? ''));
  const [dry, setDry] = useState<{ key: string; view: DryRunView | null; error?: string }>({ key: '', view: null });
  const [lobbyTemplates, setLobbyTemplates] = useState<LobbyTemplatesState>({ kind: 'loading' });
  const availability = commandAvailability({ role, layout, kind });
  const ready = commandBodyOf(draft) !== null;
  // 명령 7은 자유 입력 대신 승인된 템플릿 목록에서만 고른다(화면이 열릴 때 한 번 읽고, 실패하면 다시 읽기)
  const reloadLobbyTemplates = useCallback(() => {
    setLobbyTemplates({ kind: 'loading' });
    void loadLobbyTemplates().then(setLobbyTemplates);
  }, []);
  // 휴대폰에서는 안전 쪽 조치인 명령 11만 고를 수 있다(control-tower §12)
  const kinds: readonly CommandKind[] = layout === 'phone' ? ['AUTOMATION_STOP'] : KINDS;
  const pick = (k: CommandKind) => {
    onDirty?.();
    setKind(k);
    setDraft(initial(k, eventId ?? ''));
  };
  const set = (patch: Record<string, unknown>) => {
    onDirty?.();
    setDraft((d) => ({ ...d, ...patch }) as CommandDraft);
  };
  const draftKey = JSON.stringify(draft);

  useEffect(() => {
    reloadLobbyTemplates();
  }, [reloadLobbyTemplates]);

  // 작성 값이 차면 한 번, 그 뒤 값이 바뀔 때마다 dry-run을 다시 부른다(명령 1·3·6 폼과 같은 0.5초 [가정])
  useEffect(() => {
    setDry({ key: draftKey, view: null });
    if (!availability.canRequest || commandBodyOf(draft) === null) return undefined;
    let alive = true;
    const t = setTimeout(() => {
      void onDryRun(draft).then((r) => {
        if (!alive) return;
        if (r.kind === 'ok') setDry({ key: draftKey, view: r.view });
        else if (r.kind === 'problem') setDry({ key: draftKey, view: null, error: r.message });
        else if (r.kind === 'blocked') setDry({ key: draftKey, view: null, error: r.reason });
        else setDry({ key: draftKey, view: null });
      });
    }, DRY_RUN_DEBOUNCE_MS);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // draftKey가 draft의 값을 대신한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, availability.canRequest, onDryRun]);
  const currentDry: { view: DryRunView | null; error?: string } = dry.key === draftKey ? dry : { view: null };

  if (layout === 'phone' && kind !== 'AUTOMATION_STOP') {
    return (
      <div className="col" style={{ gap: 16 }}>
        <section className="widget" aria-labelledby="more-h">
          <div className="widget-head"><h2 className="t-sm fw-b" id="more-h">그 밖의 명령</h2></div>
          <div className="widget-body col" style={{ gap: 8 }}>
            <p className="t-sm muted">{availability.reason}</p>
            <p className="t-xs muted">명령 11(자동화 정지 스위치) 말고는 명령 요청을 태블릿이나 데스크톱에서 합니다. 자동화 정지는 안전 쪽 조치라 휴대폰에서도 낼 수 있습니다.</p>
            <button className="btn btn-outline" type="button" onClick={() => pick('AUTOMATION_STOP')}>자동화 정지 스위치 열기</button>
          </div>
        </section>
        <CommandTenGuide />
      </div>
    );
  }
  return (
    <div className="col" style={{ gap: 16 }}>
      <section className="widget" aria-labelledby="more-h">
        <div className="widget-head">
          <h2 className="t-sm fw-b" id="more-h">그 밖의 명령</h2>
          {OPEN_CONTRACT.has(kind) ? <span className="badge badge-warning">계약 확정 전</span> : null}
        </div>
        <div className="widget-body col" style={{ gap: 8 }}>
          <label className="field">
            <span className="label">명령</span>
            <select className="input" value={kind} onChange={(e) => pick(e.target.value as CommandKind)}>
              {kinds.map((k) => <option key={k} value={k}>{COMMAND_NAMES[k]}</option>)}
            </select>
          </label>
          {kind === 'ADMISSION_PAUSE' || kind === 'PG_ASSIGN' || kind === 'LOBBY_BANNER' ? (
            <label className="field"><span className="label">회차{kind === 'LOBBY_BANNER' ? '(비우면 전체 회차)' : ''}</span><input className="input" value={'eventId' in draft ? draft.eventId : ''} onChange={(e) => set({ eventId: e.target.value })} /></label>
          ) : null}
          {kind === 'BLOCK_ASN_IP' && draft.kind === 'BLOCK_ASN_IP' ? (
            <>
              <label className="field"><span className="label">CIDR(쉼표·줄바꿈)</span><textarea className="input" value={draft.cidrsText} onChange={(e) => set({ cidrsText: e.target.value })} /></label>
              <label className="field"><span className="label">ASN(쉼표·줄바꿈)</span><input className="input" value={draft.asnsText} onChange={(e) => set({ asnsText: e.target.value })} /></label>
              <label className="field"><span className="label">만료 시각(24시간 이하)</span><input className="input" type="datetime-local" value={draft.expiresAt ? draft.expiresAt.slice(0, 16) : ''} onChange={(e) => set({ expiresAt: e.target.value ? new Date(e.target.value).toISOString() : '' })} /></label>
            </>
          ) : null}
          {kind === 'BOT_LEVEL' && draft.kind === 'BOT_LEVEL' ? (
            <div className="row wrap" style={{ gap: 8 }}>
              <label className="field"><span className="label">강도</span><select className="input" value={draft.level} onChange={(e) => set({ level: e.target.value })}><option value="RELAXED">완화</option><option value="STANDARD">기본</option><option value="AGGRESSIVE">강화</option></select></label>
              <label className="field"><span className="label">대기 중 재평가</span><select className="input" value={draft.reassessMode ?? ''} onChange={(e) => set({ reassessMode: e.target.value || undefined })}><option value="">고르지 않음</option><option value="OFF">끔</option><option value="SHADOW">그림자</option><option value="ENFORCE">적용</option></select></label>
            </div>
          ) : null}
          {kind === 'LOG_LEVEL' && draft.kind === 'LOG_LEVEL' ? (
            <div className="row wrap" style={{ gap: 8 }}>
              <label className="field"><span className="label">서비스</span><input className="input" value={draft.service} onChange={(e) => set({ service: e.target.value })} /></label>
              <label className="field"><span className="label">레벨(30분 자동 복귀)</span><select className="input" value={draft.level} onChange={(e) => set({ level: e.target.value })}><option value="DEBUG">DEBUG</option><option value="TRACE">TRACE</option><option value="INFO">INFO</option></select></label>
            </div>
          ) : null}
          {kind === 'FEATURE_OFF' && draft.kind === 'FEATURE_OFF' ? (
            <label className="field"><span className="label">기능 플래그</span><input className="input" value={draft.flag} onChange={(e) => set({ flag: e.target.value })} /></label>
          ) : null}
          {kind === 'LOBBY_BANNER' && draft.kind === 'LOBBY_BANNER' ? (
            <LobbyTemplatePicker
              state={lobbyTemplates}
              value={draft.templateId}
              onChange={(templateId) => set({ templateId })}
              onRetry={reloadLobbyTemplates}
            />
          ) : null}
          {kind === 'PG_ASSIGN' && draft.kind === 'PG_ASSIGN' ? (
            <div className="row wrap" style={{ gap: 8 }}>
              <label className="field"><span className="label">기본 결제사</span><select className="input" value={draft.primaryPg} onChange={(e) => set({ primaryPg: e.target.value })}><option value="TOSS">토스페이먼츠</option><option value="PORTONE">포트원</option></select></label>
              <label className="field"><span className="label">대체 결제사(선택)</span><select className="input" value={draft.fallbackPg ?? ''} onChange={(e) => set({ fallbackPg: e.target.value || undefined })}><option value="">없음</option><option value="TOSS">토스페이먼츠</option><option value="PORTONE">포트원</option></select></label>
            </div>
          ) : null}
          {kind === 'AUTOMATION_STOP' ? <p className="t-xs muted">입장 제어의 모든 자동 제어 알고리즘을 멈춥니다. 오토스케일링은 대상이 아닙니다. 재개는 2인 승인입니다.</p> : null}
          <label className="field"><span className="label">실행 사유(필수)</span><textarea className="input" maxLength={2000} value={draft.reason} onChange={(e) => set({ reason: e.target.value })} /></label>
          {!availability.canRequest ? <p className="hint" id="more-hint">{availability.reason}</p> : null}
          {error ? <p className="t-sm" role="alert" style={{ color: 'var(--danger)' }}>{error}</p> : null}
          <button
            className="btn btn-primary"
            type="button"
            aria-disabled={!availability.canRequest || !ready || busy}
            aria-describedby={!availability.canRequest ? 'more-hint' : undefined}
            title={availability.reason}
            onClick={() => {
              if (!availability.canRequest || !ready || busy) return;
              onSend(draft, { reauth: currentDry.view ? currentDry.view.reauth : true });
            }}
          >
            {kind === 'AUTOMATION_STOP' ? '자동화 정지' : kind === 'LOBBY_BANNER' ? '대기실 공지 보내기' : '보내기'}
          </button>
          <DryRunPanel view={currentDry.view} {...(currentDry.error ? { error: currentDry.error } : {})} />
        </div>
      </section>
      <CommandTenGuide />
    </div>
  );
}
