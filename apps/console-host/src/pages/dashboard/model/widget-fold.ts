// 접은 위젯(d5 §3.3): 태블릿·데스크톱에서 접은 것은 이 브라우저에 남고, 휴대폰은 처음부터 모두 접힌 목록이라 펼친 것만 이 화면에서 기억한다.
import { create } from 'zustand';
import { useLayout } from '@/shared/lib/layout';
import { useUiPrefs } from '@/shared/lib/theme';

const usePhoneOpened = create<{ names: readonly string[] }>()(() => ({ names: [] }));

export interface WidgetFold {
  isFolded(name: string): boolean;
  setFolded(name: string, isFolded: boolean): void;
}

export function useWidgetFold(): WidgetFold {
  const isPhone = useLayout() === 'phone';
  const folded = useUiPrefs((s) => s.collapsed);
  const setCollapsed = useUiPrefs((s) => s.setCollapsed);
  const opened = usePhoneOpened((s) => s.names);
  if (isPhone) {
    return {
      isFolded: (name) => !opened.includes(name),
      setFolded: (name, isFolded) => usePhoneOpened.setState(({ names }) => ({ names: isFolded ? names.filter((n) => n !== name) : [...names, name] })),
    };
  }
  return { isFolded: (name) => folded.includes(name), setFolded: setCollapsed };
}
