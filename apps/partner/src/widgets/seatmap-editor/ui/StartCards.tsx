'use client';
// 좌석이 없는 배치의 시작 화면(d5 §6.5 '시작'): 빈 캔버스·템플릿·파일 가져오기 가운데 하나로 시작한다.
import { useState } from 'react';
import { docFromLayout, emptyDoc } from '../model/doc';
import type { EditorStore } from '../model/store';
import { versionOfEtag } from './controller';
import { ImportDialog } from './ImportDialog';
import { TemplatePicker } from './TemplatePicker';

interface StartCardProps {
  title: string;
  description: string;
  /** public/ 아래 그림. 셋 다 viewBox가 13580×11058이라 같은 크기로 보인다 */
  picture: string;
  onClick: () => void;
}
function StartCard({ title, description, picture, onClick }: StartCardProps) {
  return (
    <button className="card pad col cursor-pointer hover:border-(--border-primary) hover:shadow-md" type="button" style={{ gap: 6, textAlign: 'left' }} onClick={onClick}>
      <span className="t-md fw-b">{title}</span>
      <span className="t-sm muted">{description}</span>
      {/* 뜻은 글이 전한다. 설명 줄 수가 달라도 그림은 카드 아래에 나란히 선다 */}
      <span style={{ marginTop: 'auto', paddingTop: 8 }}>
        <img src={picture} alt="" style={{ width: '100%', height: 150, objectFit: 'contain', background: '#f7f9fc', borderRadius: 6 }} />
      </span>
    </button>
  );
}

interface StartCardsProps {
  store: EditorStore;
  /** 등록하기 전 초안이면 null */
  productionId: string | null;
  /** templateName은 템플릿으로 시작했을 때만 있다 */
  onStarted: (templateName?: string) => void;
  /** 템플릿으로 서버의 배치본을 새로 만들었다 */
  onCreated?: () => void;
  onNotFound?: () => void;
}

export function StartCards({ store, productionId, onStarted, onCreated, onNotFound }: StartCardsProps) {
  const [open, setOpen] = useState<'template' | 'import' | null>(null);
  const startEmpty = () => {
    store.getState().reset(emptyDoc(), 0, store.getState().locked);
    onStarted();
  };
  return (
    <>
      <section className="card pad-lg col" style={{ gap: 14 }} aria-labelledby="h-start">
        <h2 className="t-lg" id="h-start">
          어떻게 시작할까요?
        </h2>
        <div className="grid gap-3 md:grid-cols-3">
          <StartCard title="빈 캔버스에서 그리기" description="무대와 구역을 처음부터 그립니다" picture="/seatmap-start/blank.svg" onClick={startEmpty} />
          <StartCard
            title="템플릿으로 시작"
            description="KSPO DOME·고척스카이돔 같은 실제 공연장이나 흔한 모양에서 고릅니다"
            picture="/seatmap-templates/venue-kspo-dome.svg"
            onClick={() => setOpen('template')}
          />
          <StartCard title="파일 가져오기" description="SVG·JSON·CSV 좌석맵 파일을 불러옵니다" picture="/seatmap-start/import.svg" onClick={() => setOpen('import')} />
        </div>
      </section>
      {open === 'template' ? (
        <TemplatePicker
          productionId={productionId}
          onClose={() => setOpen(null)}
          onCreated={(layout, etag, templateName) => {
            const made = (layout as { layoutVersion?: unknown } | null)?.layoutVersion;
            const version = versionOfEtag(etag, typeof made === 'number' ? made : 0);
            store.getState().reset(docFromLayout(layout), version, false);
            onStarted(templateName);
            onCreated?.();
          }}
        />
      ) : null}
      {open === 'import' ? <ImportDialog store={store} productionId={productionId} onClose={() => setOpen(null)} onApplied={() => onStarted()} onNotFound={() => onNotFound?.()} /> : null}
    </>
  );
}
