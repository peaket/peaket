// 배치 하나(m 보드)의 화면: 보드 머리(cs-bar)와 본문·겹침·바닥. 배치마다 따로 받아 휴대폰이 데스크톱 그림을 받지 않게 한다.
// body가 있으면(시험·시연의 [파일 불러오기]로 연 파일의 재생 화면이나 거절 띠) 보드 본문 대신 그린다.
import { BarM, OverlaysM, valsM } from './board-m';
import type { ReactNode } from 'react';
import type { Source } from '../lib/source';

export default function ViewM({ state, close, source, body }: { state: string; close: () => void; source: Source; body?: ReactNode }) {
  const v = valsM(state, source);
  return (
    <>
      <header className="cs-bar" style={{ flexWrap: 'wrap', whiteSpace: 'normal', gap: 8 }}>
        <BarM v={v} />
      </header>
      {body ?? <OverlaysM v={v} close={close} />}
    </>
  );
}
