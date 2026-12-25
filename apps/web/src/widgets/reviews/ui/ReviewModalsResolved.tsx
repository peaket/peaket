'use client';
// 주소 값으로 어느 후기 모달을 띄울지 고른다(SCR-016, model/view.ts). 주소에 그 값이 있을 때만 받는다(ReviewModalsFromUrl.tsx).
import { useSearchParams } from 'next/navigation';
import { resolveReviewModal } from '../model/view';
import { ReviewModalsClient } from './ReviewModalsClient';
import type { ReviewModalsFromUrlProps } from './ReviewModalsFromUrl';

export type ReviewModalsResolvedProps = ReviewModalsFromUrlProps;

export function ReviewModalsResolved({ eventId, title, rounds, guest, moderator = false }: ReviewModalsResolvedProps) {
  const sp = new URLSearchParams(useSearchParams().toString());
  // 퍼블리싱 상태 고르기(?state=)는 개발 빌드에서만 읽는다(운영 화면에서 목업 상태 모달이 열리지 않게)
  if (process.env.NODE_ENV === 'production') sp.delete('state');
  const init = resolveReviewModal(sp, guest);
  if (!init) return null;
  const path = `/events/${encodeURIComponent(eventId)}`;
  const key = [init.kind, init.reviewId, init.photo, init.from].join('|');
  // 운영자 조치는 운영자 화면에서 moderator를 참으로 준다. 개발 빌드에서는 ?moderator=1로 눈으로 확인할 수 있다.
  const showModeration = moderator || (process.env.NODE_ENV !== 'production' && sp.get('moderator') === '1');
  return <ReviewModalsClient key={key} init={init} path={path} guest={guest} title={title} rounds={rounds} currentRound={eventId} loginHref={`/login?next=${encodeURIComponent(path)}`} moderator={showModeration} />;
}
