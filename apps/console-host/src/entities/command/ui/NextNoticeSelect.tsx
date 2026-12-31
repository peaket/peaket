// 대기실 공지의 다음 안내 시각 고르기(명령 7, ADR-0709). 운영 명령 화면과 No-Go 뒤 대화상자가 함께 쓴다.
import { useState } from 'react';
import { nextNoticeChoices, nextNoticeLabelOf } from '../model/next-notice';

export interface NextNoticeSelectProps {
  /** 고른 시각(ISO). 정하지 않으면 빈 글 */
  value: string;
  isDisabled?: boolean;
  onChange(at: string): void;
}

export function NextNoticeSelect({ value, isDisabled = false, onChange }: NextNoticeSelectProps) {
  // 선택지는 칸을 누를 때 다시 센다. 화면을 오래 열어 두었다가 지난 시각을 고르지 않게 한다
  const [choices, setChoices] = useState(() => nextNoticeChoices(Date.now()));
  const recount = () => setChoices(nextNoticeChoices(Date.now()));
  const isKept = value !== '' && !choices.some((c) => c.at === value);
  return (
    <label className="field">
      <span className="label">다음 안내 시각(KST)</span>
      <select className="input" value={value} disabled={isDisabled} onFocus={recount} onChange={(e) => onChange(e.currentTarget.value)}>
        <option value="">시각을 알리지 않음</option>
        {isKept ? <option value={value}>{nextNoticeLabelOf(value)}</option> : null}
        {choices.map((c) => (
          <option key={c.at} value={c.at}>
            {c.label}
          </option>
        ))}
      </select>
      <span className="hint">문구 뒤에 &ldquo;다음 안내는 20:30에 이 자리에 올립니다. 다시 시작하는 시각이 아닙니다&rdquo;처럼 붙고, 그 시각이 지나면 저절로 사라집니다. 고른 시각에는 바뀐 것이 없어도 새 공지를 보내 주세요.</span>
    </label>
  );
}
