'use client';
// 저장하지 않은 좌석맵 편집이 이 브라우저나 내 계정에 남아 있을 때(ADR-0607 결정 5·9). 저절로 고르지 않는다.
// 판매가 시작돼 도형이 잠겼으면 반영할 수 없으므로 파일로 내보내거나 버리게 한다.
import { useState } from 'react';
import { savedAtText, type SeatmapDraft } from '@/features/partner-draft';
import { createEditorStore } from '../model/store';
import { exportDoc } from './controller';

export interface KeptEdit {
  place: 'browser' | 'account';
  seatmap: SeatmapDraft;
  savedAt: number | string;
}

const PLACE = {
  browser: { name: '이 브라우저', saved: '이 브라우저에 자동 저장' },
  account: { name: '내 계정', saved: '내 계정에 임시저장' },
} as const;

interface RestorePromptProps {
  productionId: string;
  edits: readonly KeptEdit[];
  serverVersion: number;
  isLocked: boolean;
  onResume: (edit: KeptEdit) => void;
  onDiscard: () => void;
}

export function RestorePrompt({ productionId, edits, serverVersion, isLocked, onResume, onDiscard }: RestorePromptProps) {
  const [hasExportFailed, setHasExportFailed] = useState(false);
  const onExport = ({ seatmap }: KeptEdit) => {
    exportDoc(createEditorStore(seatmap.doc, seatmap.version, false), productionId, 'JSON').catch(() => setHasExportFailed(true));
  };
  const isAlone = edits.length === 1;
  return (
    <section className="card pad-lg col" style={{ gap: 12 }} aria-labelledby="h-restore">
      <h2 className="t-lg" id="h-restore">
        저장하지 않은 좌석맵 편집이 있습니다
      </h2>
      <p className="t-sm">
        {isLocked ? '판매가 시작돼 도형과 좌석을 바꿀 수 없습니다. 이 편집은 저장할 수 없으니 필요하면 파일로 내보내 두세요.' : '아직 공연의 좌석맵에는 저장되지 않았습니다.'}
      </p>
      {hasExportFailed ? (
        <p className="error-msg" role="alert">
          파일로 내보내지 못했습니다. 다시 눌러 주세요
        </p>
      ) : null}
      <ul className="col" style={{ gap: 10 }}>
        {edits.map((edit) => {
          const { name, saved } = PLACE[edit.place];
          // 하나뿐이면 무엇을 고르는지 이름을 붙이지 않아도 된다
          const target = isAlone ? '' : `${name}의 편집 `;
          return (
            <li key={edit.place} className="card-flat row wrap" style={{ gap: 10 }}>
              <div className="col grow" style={{ gap: 2 }}>
                <span className="fw-b">{`${savedAtText(edit.savedAt)}에 ${saved}`}</span>
                {!isLocked && edit.seatmap.version !== serverVersion ? <span className="t-xs muted">그 뒤에 공연의 좌석맵이 바뀌었습니다. 이어서 하고 저장하면 지금 내용을 덮습니다.</span> : null}
              </div>
              {isLocked ? null : (
                <button className="btn btn-primary btn-sm" type="button" onClick={() => onResume(edit)}>
                  {`${target}이어서 하기`}
                </button>
              )}
              <button className="btn btn-outline btn-sm" type="button" onClick={() => onExport(edit)}>
                {`${target}JSON으로 내보내기`}
              </button>
            </li>
          );
        })}
      </ul>
      <button className="btn btn-outline" type="button" style={{ alignSelf: 'flex-start' }} onClick={onDiscard}>
        버리고 서버 내용 열기
      </button>
    </section>
  );
}
