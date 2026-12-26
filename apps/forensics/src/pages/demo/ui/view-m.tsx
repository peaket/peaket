// 배치 하나(m 보드)의 화면: 보드 머리(cs-bar)와 본문·겹침·바닥. 배치마다 따로 받아 휴대폰이 데스크톱 그림을 받지 않게 한다.
// 시험·시연의 [파일 불러오기]로 연 파일이 있으면(showBoard 거짓) 머리만 그린다. 그 재생 화면·거절 띠는 App이 이 배치 밖에 그려,
// 크기 경계를 넘어 배치가 바뀌어도 다시 붙지 않는다(F-04-17 2차 D11).
import { BarM, OverlaysM, valsM } from './board-m';
import type { Source } from '../model/source';

export default function ViewM({ state, close, source, showBoard }: { state: string; close: () => void; source: Source; showBoard: boolean }) {
  const v = valsM(state, source);
  return (
    <>
      <header className="cs-bar" style={{ flexWrap: 'wrap', whiteSpace: 'normal', gap: 8 }}>
        <BarM v={v} />
      </header>
      {showBoard ? <OverlaysM v={v} close={close} /> : null}
    </>
  );
}
