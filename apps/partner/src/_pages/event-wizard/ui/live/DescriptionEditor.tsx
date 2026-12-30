// 공연 설명 편집기(CMP-070). 무거워서 이 칸을 그릴 때 늦게 싣는다(docs/frontend.md §5.6, 90KB). 등록 화면과 등록 정보 고치기가 함께 쓴다.
import dynamic from 'next/dynamic';

export const DescriptionEditor = dynamic(() => import('@/features/rich-text/LexicalEditor'), {
  ssr: false,
  loading: () => (
    <p className="t-sm muted" role="status">
      편집기를 불러오는 중입니다
    </p>
  ),
});
