// 시험·시연 빌드의 [파일 불러오기]로 연 파일의 재생 화면(정본 §2.1 '시험·시연 빌드의 파일 단추'·§3.2).
// 운영 빌드와 같은 재생 화면 부품(ReplayMain: 좌석 리플레이·타임라인·교차 필터·후보 패널·상태 띠)을 쓰고, 운영 받기 화면(OperatingApp 등)은 넣지 않는다.
// App이 불러온 파일이 생겼을 때 동적 import로 받는다(첫 화면 JS에 재생 부품·apache-arrow를 넣지 않는다, 계획 §16.3).
import type { ReplaySession } from '../../../entities/replay';
import { ReplayMain } from '../../../widgets/replay-viewer';

export default function FileReplay({ session }: { session: ReplaySession }) {
  return <ReplayMain session={session} />;
}
