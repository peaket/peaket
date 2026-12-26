// 시험·시연 빌드의 [파일 불러오기]가 파일을 거절했을 때의 본문(정본 §2.2 '파일 거절'). 머리 아래에 danger 띠 제목과 이유 한 줄만 두고
// 좌석 리플레이·요약·타임라인·교차 필터·후보 패널·상태 띠는 그리지 않는다. 띠 모양은 보드의 '파일 거절' 띠와 같다.
// 운영 빌드의 ProblemMain('기록을 열 수 없습니다'와 관제 콘솔 링크)은 정본 문구와 달라 쓰지 않는다(계획 §16.2 4).
// 제목은 이 화면의 글이라 여기에 둔다. 첫 화면 묶음이 이 파일을 정적으로 가져오므로 apache-arrow를 끌어오는 scenario-file-io.ts에 두지 않는다.
export const REJECT_TITLE = '이 파일은 열 수 없습니다(형식이 다릅니다)';

export function FileRejectMain({ reason }: { reason: string }) {
  return (
    <main id="main" className="col">
      <div className="banner banner-danger" role="alert" style={{ margin: '16px 20px 0' }}>
        <i className="ic ic-alert-circle" aria-hidden="true" />
        <div className="banner-body">
          <span className="banner-title">{REJECT_TITLE}</span>
          {reason}
        </div>
      </div>
    </main>
  );
}
