// 명령 7의 승인 템플릿 고르기(F-03-5). 자유 입력을 두지 않고 GET /v1/ops/notice-templates(status=APPROVED)의 행만 고른다.
// 목록이 비었거나 읽지 못하면 선택을 막고 공지 관리에서 승인하라는 안내를 보인다. 이미 고른 값은 목록이 바뀌어도 지우지 않는다.
import { Link } from 'react-router';
import { LOBBY_TEMPLATES_UNREADABLE, NO_APPROVED_TEMPLATES, lobbyTemplateLabel, type LobbyTemplatesState } from '../../model/lobby-templates';

export interface LobbyTemplatePickerProps {
  state: LobbyTemplatesState;
  value: string;
  /** 대상 회차를 정하기 전 */
  isDisabled?: boolean;
  onChange: (templateId: string) => void;
  onRetry: () => void;
}

export function LobbyTemplatePicker({ state, value, isDisabled = false, onChange, onRetry }: LobbyTemplatePickerProps) {
  const templates = state.kind === 'ready' ? state.templates : [];
  const isSelectable = templates.length > 0;
  const isRetained = value !== '' && !templates.some((t) => t.templateId === value);
  return (
    <div className="col" style={{ gap: 6 }}>
      <label className="field">
        <span className="label">승인된 문구 템플릿</span>
        <select className="input" value={value} disabled={!isSelectable || isDisabled} aria-describedby="lobby-template-hint" onChange={(e) => onChange(e.target.value)}>
          <option value="">템플릿 고르기</option>
          {templates.map((t) => (
            <option key={t.templateId} value={t.templateId}>
              {lobbyTemplateLabel(t)}
            </option>
          ))}
          {isRetained ? <option value={value}>{`${value} (지금 승인 목록에 없음)`}</option> : null}
        </select>
      </label>
      <div className="hint" id="lobby-template-hint">
        {state.kind === 'loading' ? '승인된 템플릿을 읽는 중입니다.' : null}
        {isSelectable ? '문구를 고치면 공지 관리에서 다시 승인해야 이 목록에 나타납니다.' : null}
        {state.kind !== 'loading' && !isSelectable ? (
          <>
            {state.kind === 'failed' ? LOBBY_TEMPLATES_UNREADABLE : NO_APPROVED_TEMPLATES} <Link to="/notices">공지 관리로 가기</Link>
          </>
        ) : null}
      </div>
      {state.kind !== 'loading' && !isSelectable ? (
        <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={onRetry}>
          다시 읽기
        </button>
      ) : null}
    </div>
  );
}
