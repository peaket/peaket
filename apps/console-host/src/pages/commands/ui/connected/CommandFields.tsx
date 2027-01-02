// 명령마다 다른 매개변수 칸(d5 §7.3 명령 표 '파라미터'). 고를 수 있는 값은 서버가 받는 것만 둔다(openapi Command.params).
import { useQuery } from '@tanstack/react-query';
import { BOT_LEVEL_LABELS, FEATURE_LABELS, LOG_SERVICE_LABELS, NextNoticeSelect, PG_LABELS, REASSESS_LABELS } from '@/entities/command';
import { EventField } from '@/features/event-picker';
import { noticeTemplatesQuery } from '@/shared/api/notice-templates-query';
import { fromKstInput, toKstInput } from '@/shared/lib/kst-input';
import { isTargetChosen, type BotLevel, type CommandDraft, type CommandScope, type PgName, type ReassessMode, type ReleasePg } from '../../model/command-form';
import { lobbyTemplatesOf, lobbyTemplatesStateOf } from '../../model/lobby-templates';
import { BlockRangeFields } from './BlockRangeFields';
import { LobbyTemplatePicker } from './LobbyTemplatePicker';
import { MoreEvents } from './MoreEvents';

const HOUR_MS = 60 * 60_000;
const EXPIRY_CHOICES = [1, 6, 24] as const;

export interface CommandFieldsProps {
  draft: CommandDraft;
  onChange(next: CommandDraft): void;
  /** 대상 회차를 골랐다. 화면이 지켜보는 회차를 바꾸고, 작성 값은 그 회차를 따라온다(위 줄과 양식의 회차가 어긋나지 않게) */
  onChooseEvent(eventId: string): void;
  /** 자동 제어가 알린 지금 목표(모르면 없음) */
  currentTarget?: number | undefined;
  /** 해제 갈래에서 결제사 흉내 서버(SIMULATOR)를 고를 수 있는가(local·ci 서버에 붙었을 때만, openapi Command.params 설명) */
  allowSimulator: boolean;
}

function SelectField({ label, value, options, placeholder, isDisabled = false, onChange }: { label: string; value: string; options: readonly (readonly [string, string])[]; placeholder?: string; isDisabled?: boolean; onChange(value: string): void }) {
  return (
    <label className="field">
      <span className="label">{label}</span>
      <select className="input" value={value} disabled={isDisabled} onChange={(e) => onChange(e.currentTarget.value)}>
        {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

const pgOptions = (withSimulator: boolean) => Object.entries(PG_LABELS).filter(([pg]) => withSimulator || pg !== 'SIMULATOR');

/** 한 회차에 걸지 전체 회차에 걸지 고른다 */
function ScopeFields({ scope, eventId, onScope, onChooseEvent }: { scope: CommandScope; eventId: string; onScope(scope: CommandScope): void; onChooseEvent(eventId: string): void }) {
  return (
    <>
      <fieldset className="row wrap cmd-scope">
        <legend className="label">대상</legend>
        <label className="check-row">
          <input className="rd" type="radio" name="cmd-scope" checked={scope === 'EVENT'} onChange={() => onScope('EVENT')} /> 회차 하나
        </label>
        <label className="check-row">
          <input className="rd" type="radio" name="cmd-scope" checked={scope === 'PLATFORM'} onChange={() => onScope('PLATFORM')} /> 전체 회차
        </label>
      </fieldset>
      {scope === 'EVENT' ? <EventField value={eventId} onChange={onChooseEvent} /> : null}
    </>
  );
}

function ExpiryField({ value, onChange }: { value: string; onChange(expiresAt: string): void }) {
  return (
    <div className="field">
      <label className="label" htmlFor="cmd-expires">
        만료 시각(KST, 지금부터 24시간 안)
      </label>
      <input id="cmd-expires" className="input" type="datetime-local" value={toKstInput(value)} onChange={(e) => onChange(fromKstInput(e.currentTarget.value) ?? '')} />
      <div className="row wrap" style={{ gap: 6 }} role="group" aria-label="만료 빨리 정하기">
        {EXPIRY_CHOICES.map((hours) => (
          <button key={hours} className="btn btn-outline btn-sm" type="button" onClick={() => onChange(new Date(Date.now() + hours * HOUR_MS).toISOString())}>
            {hours}시간 뒤
          </button>
        ))}
      </div>
    </div>
  );
}

function LobbyTemplateField({ value, isDisabled, onChange }: { value: string; isDisabled: boolean; onChange(templateId: string): void }) {
  const templates = useQuery({ ...noticeTemplatesQuery({ status: 'APPROVED' }), select: lobbyTemplatesOf });
  return <LobbyTemplatePicker state={lobbyTemplatesStateOf(templates)} value={value} isDisabled={isDisabled} onChange={onChange} onRetry={() => void templates.refetch()} />;
}

export function CommandFields({ draft, onChange, onChooseEvent, currentTarget, allowSimulator }: CommandFieldsProps) {
  /** 어디에 걸지 정하기 전에는 다른 값을 고르지 못하게 한다 */
  const isLocked = !isTargetChosen(draft);
  switch (draft.kind) {
    case 'ADMISSION_TARGET':
      return (
        <>
          <EventField value={draft.eventId} onChange={onChooseEvent} />
          <label className="field">
            <span className="label">새 동시 예매 인원(명)</span>
            <input
              className="input"
              type="number"
              inputMode="numeric"
              min={1000}
              max={8000}
              step={1}
              aria-describedby="cmd-target-hint"
              disabled={isLocked}
              value={Number.isFinite(draft.target) ? String(draft.target) : ''}
              onChange={(e) => onChange({ ...draft, target: e.currentTarget.value === '' ? Number.NaN : Number(e.currentTarget.value) })}
            />
            <span className="hint" id="cmd-target-hint">
              {currentTarget !== undefined ? `지금 목표 ${currentTarget.toLocaleString('ko-KR')}명 · ` : ''}1,000~8,000명 안에서 정합니다. 결제사 상한이 더 낮으면 그 값까지입니다. 실행하면 자동 조절이 15분 멈춥니다.
            </span>
          </label>
        </>
      );
    case 'ADMISSION_PAUSE':
      return (
        <>
          <EventField value={draft.eventId} onChange={onChooseEvent} />
          <p className="hint">대기 순번은 그대로 두고 새로 들이는 것만 멈춥니다. 10분이 지났을 때 서버와 결제가 정상이면 다시 들이고, 아니면 멈춘 채로 두고 담당자를 부릅니다. 끝나기 1분 전에 연장할지 묻습니다.</p>
        </>
      );
    case 'KILL_SWITCH':
      return (
        <>
          <ScopeFields scope={draft.scope} eventId={draft.eventId ?? ''} onScope={(scope) => onChange({ ...draft, scope })} onChooseEvent={onChooseEvent} />
          {draft.scope === 'EVENT' && draft.eventId ? <MoreEvents eventId={draft.eventId} value={draft.moreEventIds ?? []} onChange={(moreEventIds) => onChange({ ...draft, moreEventIds })} /> : null}
          <p className="hint">새 좌석 선점과 결제 접수가 막히고 입장도 멈춥니다. 처리 중인 결제는 끝까지 처리합니다. 되돌리기(판매 재개)는 2인 승인입니다.</p>
        </>
      );
    case 'BLOCK_ASN_IP':
      return (
        <>
          <BlockRangeFields cidrsText={draft.cidrsText} asnsText={draft.asnsText} onChange={(next) => onChange({ ...draft, ...next })} />
          <ExpiryField value={draft.expiresAt} onChange={(expiresAt) => onChange({ ...draft, expiresAt })} />
        </>
      );
    case 'BOT_LEVEL':
      return (
        <div className="cmd-columns">
          <SelectField label="강도" value={draft.level} options={Object.entries(BOT_LEVEL_LABELS)} onChange={(v) => onChange({ ...draft, level: v as BotLevel })} />
          <SelectField
            label="대기 중 재평가"
            value={draft.reassessMode ?? ''}
            placeholder="바꾸지 않음"
            options={Object.entries(REASSESS_LABELS)}
            onChange={(v) => {
              const { reassessMode: _before, ...rest } = draft;
              onChange(v ? { ...rest, reassessMode: v as ReassessMode } : rest);
            }}
          />
        </div>
      );
    case 'PG_FALLBACK':
      return (
        <>
          <ScopeFields scope={draft.scope} eventId={draft.eventId ?? ''} onScope={(scope) => onChange({ ...draft, scope })} onChooseEvent={onChooseEvent} />
          <SelectField
            label="보낼 결제사"
            isDisabled={isLocked}
            value={draft.toPg ?? ''}
            placeholder="회차에 정해 둔 대체 결제사"
            options={pgOptions(false)}
            onChange={(v) => {
              const { toPg: _before, ...rest } = draft;
              onChange(v ? { ...rest, toPg: v as PgName } : rest);
            }}
          />
        </>
      );
    case 'PG_ENTRY_RELEASE':
      return (
        <>
          <SelectField
            label="새 결제를 다시 열 결제사"
            value={draft.pg ?? ''}
            placeholder="결제사를 고르세요"
            options={pgOptions(allowSimulator)}
            onChange={(v) => {
              const { pg: _before, ...rest } = draft;
              onChange(v ? { ...rest, pg: v as ReleasePg } : rest);
            }}
          />
          <p className="hint">승인 대기 없이 다시 인증한 뒤 바로 보내고, 되돌리지 않습니다.</p>
        </>
      );
    case 'ENTRY_DEGRADED':
      return (
        <>
          <ExpiryField value={draft.expiresAt} onChange={(expiresAt) => onChange({ ...draft, expiresAt })} />
          <p className="hint">모든 공연에 걸립니다. 켜 둔 동안 들어온 사람은 순번이 최대 15초쯤 늦게 뜹니다. 화면이 알아서 다시 요청하므로 팬이 할 일은 없습니다.</p>
        </>
      );
    case 'STATE_DEGRADED':
      return (
        <>
          <ScopeFields scope={draft.scope} eventId={draft.eventId ?? ''} onScope={(scope) => onChange({ ...draft, scope })} onChooseEvent={onChooseEvent} />
          <p className="hint">기다리는 사람의 화면이 순번을 다시 묻는 간격을 두 배로 늘려 대기열 서버의 부담을 줄입니다.</p>
        </>
      );
    case 'STATE_MIRROR_FIXED':
      return <p className="hint">전체 회차에 걸립니다. 기다리는 사람에게 대기열 서버 대신 저장해 둔 사본을 보입니다. 순번이 조금 늦게 바뀝니다.</p>;
    case 'SOLD_OUT_STATIC':
      return <p className="hint">전체 회차에 걸립니다. 매진된 회차로 들어오는 사람에게 서버를 거치지 않고 매진 안내만 보입니다.</p>;
    case 'LOBBY_BANNER':
      return (
        <>
          <ScopeFields scope={draft.scope} eventId={draft.eventId} onScope={(scope) => onChange({ ...draft, scope })} onChooseEvent={onChooseEvent} />
          <LobbyTemplateField value={draft.templateId} isDisabled={isLocked} onChange={(templateId) => onChange({ ...draft, templateId })} />
          <NextNoticeSelect value={draft.nextNoticeAt ?? ''} isDisabled={isLocked} onChange={(nextNoticeAt) => onChange({ ...draft, nextNoticeAt })} />
        </>
      );
    case 'LOG_LEVEL':
      return (
        <div className="cmd-columns">
          <SelectField label="서비스" value={draft.service} placeholder="서비스를 고르세요" options={Object.entries(LOG_SERVICE_LABELS)} onChange={(service) => onChange({ ...draft, service })} />
          <SelectField
            label="기록 수준(30분 뒤 자동으로 돌아옴)"
            value={draft.level}
            options={[
              ['DEBUG', '자세히(DEBUG)'],
              ['TRACE', '가장 자세히(TRACE)'],
            ]}
            onChange={(v) => onChange({ ...draft, level: v as 'DEBUG' | 'TRACE' })}
          />
        </div>
      );
    case 'FEATURE_OFF':
      return <SelectField label="끌 기능" value={draft.flag} placeholder="기능을 고르세요" options={Object.entries(FEATURE_LABELS)} onChange={(flag) => onChange({ ...draft, flag })} />;
    case 'AUTOMATION_STOP':
      return (
        <p className="hint">
          입장 자동 조절, 허용한 실패를 많이 썼을 때의 자동 감축, 켤 수 있는 장애 대응 안내가 모두 멈추고 목표는 지금 자리에 머뭅니다. 서버 수를 늘리고 줄이는 일은 계속됩니다. 다시 켜기는 2인 승인이고, 48시간 안에 사후 검토 보고서를 씁니다.
        </p>
      );
    case 'PG_ASSIGN':
      return (
        <>
          <EventField value={draft.eventId} onChange={onChooseEvent} />
          <div className="cmd-columns">
            <SelectField label="기본 결제사" isDisabled={isLocked} value={draft.primaryPg} options={pgOptions(false)} onChange={(v) => onChange({ ...draft, primaryPg: v as PgName })} />
            <SelectField
              label="대체 결제사(선택)"
              isDisabled={isLocked}
              value={draft.fallbackPg ?? ''}
              placeholder="없음"
              options={pgOptions(false)}
              onChange={(v) => {
                const { fallbackPg: _before, ...rest } = draft;
                onChange(v ? { ...rest, fallbackPg: v as PgName } : rest);
              }}
            />
          </div>
          <p className="hint">판매 시작 10분 전부터 60분 뒤까지는 바꿀 수 없습니다.</p>
        </>
      );
  }
}
