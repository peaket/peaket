'use client';
// 겹침 창을 화면 맨 위 층(셸 루트 바로 아래)에 그린다. 창을 연 버튼이 sticky·transform 영역 안에 있으면 그 안에 쌓임 순서가 갇혀
// 바탕 막이 다른 고정 띠(섹션 탭, 예매 띠) 아래에 깔리기 때문이다.
// 처음부터 열린 채 그려지는 화면(서버 그림, 상태 미리보기)은 닫힐 때까지 제자리에 둔다(서버 그림과 어긋나지 않게).
import { useRef, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const never = () => () => {};

/** 셸 루트(.pk.page, 다크 미리보기 값도 여기 있다)가 없으면 키트 루트(.pk), 그것도 없으면 body */
const layerRoot = () => document.querySelector('.pk.page') ?? document.querySelector('.pk') ?? document.body;

export function ModalLayer({ children }: { children: ReactNode }) {
  const hydrated = useSyncExternalStore(never, () => true, () => false);
  const inPlace = useRef(!hydrated);
  return inPlace.current ? children : createPortal(children, layerRoot());
}
