// SCR-037 스캐너 기기를 누가 어디서 등록·배치·교체하는가(offline-gate §0·§6.1·§6.2, identity §6.1).
// 이 화면에서 할 수 있는 일(배치)과 PEAKET·현장 스태프가 하는 일을 가른다. 아직 배치한 기기가 없으면 펼쳐 둔다.
import { SCANNER_ORIGIN } from '@/shared/config/origins';
import { PARTNER_SUPPORT_HREF } from '@/shared/config/routes';

export function DeviceGuide({ isOpen }: { isOpen: boolean }) {
  return (
    <details className="card pad" open={isOpen}>
      <summary className="t-md fw-b" style={{ cursor: 'pointer' }}>
        스캐너 기기 등록·배치·교체 방법
      </summary>
      <ol className="col t-sm" style={{ gap: 10, margin: '12px 0 0', paddingLeft: 20, listStyle: 'decimal' }}>
        <li>
          <b>기기 등록은 PEAKET이 합니다.</b> 기기 이름과 대수를 적어{' '}
          <a className="link" href={PARTNER_SUPPORT_HREF}>
            파트너 지원
          </a>
          에 요청하면 기기마다 등록 코드를 드립니다. 코드는 10분 동안 한 번만 쓸 수 있습니다.
        </li>
        <li>
          <b>검표할 휴대폰이나 태블릿에서 코드를 넣습니다.</b> 브라우저로{' '}
          <a className="link" href={`${SCANNER_ORIGIN}/enroll`} target="_blank" rel="noreferrer">
            스캐너 앱의 기기 등록 화면
            <span className="sr-only">(새 창)</span>
          </a>
          을 열고 등록 QR을 찍거나 코드를 적습니다. 등록하면 아래 [기기 배치]에 나타납니다.
        </li>
        <li>
          <b>[기기 배치]에서 구역과 모드를 정합니다.</b> 기기 줄의 [배치 바꾸기]를 누릅니다. 구역은 티켓이 팔린 게이트 구역에서 고르고, 입장 기록을 마감하기 전까지 언제든 바꿀 수 있습니다. 잘못 배치한 기기는 이 회차에 로그인하기 전이면 같은 창의 [배치 빼기]로 뺍니다. 현장 책임자도
          스캐너의 [현장 관리]에서 바꿀 수 있습니다.
        </li>
        <li>
          <b>[스태프] 탭에서 현장 스태프를 초대합니다.</b> 초대를 수락한 스태프는 입장 시작 3시간 전부터 스캐너 화면의 QR을 자기 휴대폰으로 찍어 로그인합니다. 로그인해 티켓 목록을 받으면 [기기 준비 상태]가
          &lsquo;준비&rsquo;로 바뀝니다.
        </li>
        <li>
          <b>고장이나 분실이면</b> 다른 기기를 같은 구역에 배치하고 파트너 지원에 알려 주세요. PEAKET이 옛 기기를 못 쓰게 하고, 다시 쓸 기기에는 새 등록 코드를 드립니다.
        </li>
      </ol>
    </details>
  );
}
