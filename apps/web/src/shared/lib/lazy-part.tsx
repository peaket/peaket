'use client';
// 누르거나 로그인한 뒤에만 보이는 조각을 첫 화면 JS에서 뺀다(docs/frontend.md §5.8). 받는 동안에는 아무것도 그리지 않는다.
// 조각을 받지 못해도 화면 전체가 오류 화면이 되지 않게 한다. fallback을 주면 그것을 대신 그린다.
import { lazy, Suspense, type ComponentType } from 'react';

const Nothing = () => null;

export function lazyPart<P extends object>(load: () => Promise<ComponentType<P>>, fallback: ComponentType<P> = Nothing): ComponentType<P> {
  const Part = lazy<ComponentType<P>>(() => load().then((c) => ({ default: c }), () => ({ default: fallback })));
  return function LazyPart(props: P) {
    return (
      <Suspense fallback={null}>
        <Part {...props} />
      </Suspense>
    );
  };
}
