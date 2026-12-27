'use client';
// 좌석이 없는 배치의 시작 화면(d5 §6.5 '시작'): 빈 캔버스·템플릿·파일 가져오기 가운데 하나로 시작한다.
import { useState } from 'react';
import { docFromLayout, emptyDoc } from '../model/doc';
import type { EditorStore } from '../model/store';
import { versionOfEtag } from './controller';
import { ImportDialog } from './ImportDialog';
import { TemplatePicker } from './TemplatePicker';

interface StartCardsProps {
  store: EditorStore;
  /** 등록하기 전 초안이면 null */
  productionId: string | null;
  onStarted: () => void;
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
          <button className="card pad col" type="button" style={{ gap: 6, textAlign: 'left' }} onClick={startEmpty}>
            <span className="t-md fw-b">빈 캔버스에서 그리기</span>
            <span className="t-sm muted">무대와 구역을 처음부터 그립니다</span>
          </button>
          <button className="card pad col" type="button" style={{ gap: 6, textAlign: 'left' }} onClick={() => setOpen('template')}>
            <span className="t-md fw-b">템플릿으로 시작</span>
            <span className="t-sm muted">KSPO DOME·고척스카이돔 같은 실제 공연장이나 흔한 모양에서 고릅니다</span>
          </button>
          <button className="card pad col" type="button" style={{ gap: 6, textAlign: 'left' }} onClick={() => setOpen('import')}>
            <span className="t-md fw-b">파일 가져오기</span>
            <span className="t-sm muted">SVG·JSON·CSV 좌석맵 파일을 불러옵니다</span>
          </button>
        </div>
      </section>
      {open === 'template' ? (
        <TemplatePicker
          productionId={productionId}
          onClose={() => setOpen(null)}
          onCreated={(layout, etag) => {
            const made = (layout as { layoutVersion?: unknown } | null)?.layoutVersion;
            const version = versionOfEtag(etag, typeof made === 'number' ? made : 0);
            store.getState().reset(docFromLayout(layout), version, false);
            onStarted();
            onCreated?.();
          }}
        />
      ) : null}
      {open === 'import' ? <ImportDialog store={store} productionId={productionId} onClose={() => setOpen(null)} onApplied={onStarted} onNotFound={() => onNotFound?.()} /> : null}
    </>
  );
}
