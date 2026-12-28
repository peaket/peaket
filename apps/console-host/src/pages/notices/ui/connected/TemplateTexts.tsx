// 템플릿의 네 언어 문구. 한국어는 바로 보이고 나머지는 펼쳐 읽는다. 승인하기 전에 편집을 열지 않고도 모두 읽을 수 있다(d5 §7.16 표의 '문구').
import { NOTICE_LANGS, NOTICE_LANG_LABEL, missingLanguages, type NoticeTexts } from '../../model/notices';

export function TemplateTexts({ texts }: { texts: Partial<NoticeTexts> | undefined }) {
  if (!texts) return <span className="t-xs muted">문구를 받지 못했습니다</span>;
  const missing = missingLanguages(texts);
  const others = NOTICE_LANGS.filter((lang) => lang !== 'ko');
  return (
    <div className="col" style={{ gap: 4 }}>
      <p lang="ko">{texts.ko?.trim() || '한국어 문구가 없습니다'}</p>
      <details>
        <summary className="t-xs muted" style={{ cursor: 'pointer' }}>
          {others.map((lang) => NOTICE_LANG_LABEL[lang]).join('·')} 문구 보기{missing.length > 0 ? ` (${missing.map((lang) => NOTICE_LANG_LABEL[lang]).join('·')} 빠짐)` : ''}
        </summary>
        <dl className="col" style={{ gap: 6, marginTop: 6 }}>
          {others.map((lang) => (
            <div key={lang}>
              <dt className="t-xs muted">{NOTICE_LANG_LABEL[lang]}</dt>
              <dd lang={lang}>{texts[lang]?.trim() || '없음'}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}
