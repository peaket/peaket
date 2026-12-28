'use client';
// 읽은 파일의 확인 결과: 무엇을 확인했고 얼마나 읽었는지, 배치의 윤곽, 올린 뒤 고칠 것을 보여 준다(ADR-0638). 고른 파일이 그 공연장이 맞는지는 사람이 보고 정한다.
import { useMemo } from 'react';
import { docFromLayout, sectionsInOrder } from '../model/doc';
import type { ImportView } from '../model/import-check';

/** 구역과 무대의 윤곽. 파일의 요소를 옮기지 않고 읽은 좌표(수)로만 새로 그린다(ASVS 1.3.4) */
function LayoutOutline({ layout }: { layout: unknown }) {
  const doc = useMemo(() => docFromLayout(layout), [layout]);
  const { width, height } = doc.canvas;
  const line = Math.max(width, height) / 400;
  const points = (shape: { points: readonly (readonly [number, number])[] }) => shape.points.map((p) => p.join(',')).join(' ');
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="가져온 좌석맵의 윤곽" style={{ width: '100%', height: 180, background: 'var(--surface-muted)', borderRadius: 'var(--r-md)' }}>
      {doc.stage.map((s, i) => (
        <polygon key={i} points={points(s)} fill="var(--border-input)" />
      ))}
      {sectionsInOrder(doc).map((s) => (
        <polygon key={s.sectionId} points={points(s.shape)} fill="var(--primary-subtle)" stroke="var(--border-primary)" strokeWidth={line} />
      ))}
    </svg>
  );
}

export function ImportResult({ view }: { view: ImportView }) {
  const { sections, seats, tiers } = view.summary;
  const count = (n: number) => n.toLocaleString('ko-KR');
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="banner banner-success" role="status">
        <i className="ic ic-check-circle" aria-hidden="true" />
        <div className="banner-body">
          <span className="banner-title">파일을 읽었습니다</span>
          형식과 안전 검사, 좌석 번호·좌표 검사를 지났습니다. 이 공연장이 맞는지 확인하고 올려 주세요.
        </div>
      </div>
      <LayoutOutline layout={view.layout} />
      <dl className="kv" data-testid="import-summary">
        <dt>구역</dt>
        <dd className="num">{count(sections)}개</dd>
        <dt>좌석</dt>
        <dd className="num">{count(seats)}석</dd>
        <dt>좌석 등급</dt>
        <dd className="num">{count(tiers)}개</dd>
      </dl>
      {view.cautions.length > 0 ? (
        <div className="banner banner-warning" role="status">
          <i className="ic ic-alert" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">올린 뒤 확인할 것</span>
            <ul style={{ margin: 0, paddingLeft: 18, listStyle: 'disc' }}>
              {view.cautions.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  );
}
