'use client';
// 저장하지 않은 좌석맵 편집이 이 브라우저에 남아 있을 때(ADR-0607 결정 5·9). 저절로 고르지 않는다.
// 판매가 시작돼 도형이 잠겼으면 반영할 수 없으므로 파일로 내보내거나 버리게 한다.
import { useState } from 'react';
import type { SeatmapDraft } from '@/features/partner-draft';
import { createEditorStore } from '../model/store';
import { exportDoc } from './controller';

const SAVED_AT = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

interface RestorePromptProps {
  productionId: string;
  kept: SeatmapDraft;
  savedAt: number;
  serverVersion: number;
  isLocked: boolean;
  onResume: () => void;
  onDiscard: () => void;
}

function guideOf(isLocked: boolean, hasServerMoved: boolean): string {
  if (isLocked) return '판매가 시작돼 도형과 좌석을 바꿀 수 없습니다. 이 편집은 저장할 수 없으니 필요하면 파일로 내보내 두세요.';
  if (hasServerMoved) return '그 뒤에 서버의 좌석맵이 바뀌었습니다. 이어서 하고 저장하면 서버의 지금 내용을 덮습니다.';
  return '이 브라우저에 자동 저장된 내용입니다. 아직 서버에는 저장되지 않았습니다.';
}

export function RestorePrompt({ productionId, kept, savedAt, serverVersion, isLocked, onResume, onDiscard }: RestorePromptProps) {
  const [hasExportFailed, setHasExportFailed] = useState(false);
  const onExport = () => {
    exportDoc(createEditorStore(kept.doc, kept.version, false), productionId, 'JSON').catch(() => setHasExportFailed(true));
  };
  return (
    <section className="card pad-lg col" style={{ gap: 12 }} aria-labelledby="h-restore">
      <h2 className="t-lg" id="h-restore">
        저장하지 않은 좌석맵 편집이 있습니다
      </h2>
      <p className="t-sm">{`${SAVED_AT.format(savedAt)}에 자동 저장했습니다. ${guideOf(isLocked, kept.version !== serverVersion)}`}</p>
      {hasExportFailed ? (
        <p className="error-msg" role="alert">
          파일로 내보내지 못했습니다. 다시 눌러 주세요
        </p>
      ) : null}
      <div className="row wrap" style={{ gap: 8 }}>
        {isLocked ? null : (
          <button className="btn btn-primary" type="button" onClick={onResume}>
            이어서 하기
          </button>
        )}
        <button className="btn btn-outline" type="button" onClick={onExport}>
          JSON으로 내보내기
        </button>
        <button className="btn btn-outline" type="button" onClick={onDiscard}>
          버리고 서버 내용 열기
        </button>
      </div>
    </section>
  );
}
