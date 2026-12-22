'use client';
// SCR-027 하위 탭 하나의 회차 고르기. 탭마다 제 회차를 따로 갖고, 다른 탭으로 옮기지 않는다(d5 §6.10).
import { useState } from 'react';

/** 고른 회차가 없거나 목록에 없으면 처음 회차(startRound, 없으면 첫 회차)다. 회차가 없으면 빈 글자다 */
export function useRoundChoice(rounds: readonly { eventId: string }[], startRound = rounds[0]?.eventId ?? ''): [string, (eventId: string) => void] {
  const [picked, setPicked] = useState<string | null>(null);
  const selected = rounds.some((r) => r.eventId === picked) ? picked! : startRound;
  return [selected, setPicked];
}
