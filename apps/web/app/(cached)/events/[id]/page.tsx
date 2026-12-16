// 공연 상세 화면 경로(SCR-002). 화면과 메타데이터·정적 경로 만들기는 _pages/event-detail에 있다.
// 여기서는 Next.js 라우터가 읽는 파일 이름(route segment)만 맞춘다.
export { EventDetailPage as default, generateMetadata, generateStaticParams } from '@/_pages/event-detail';

// 미리 그리지 않은 회차는 처음 요청 때 끝까지 그려 회차 주소마다 ISR 항목으로 둔다(Next.js 'ISR with Cache Components'의 막는 길).
// 경로 값을 Suspense 밖에서 읽으므로 즉시 이동 셸을 두지 않는다고 표시한다(BUILD_ORDER HOT-311)
export const instant = false;
