// 자리 표시 페이지 = 셸 + <h1> 화면 이름 + "퍼블리싱 예정 · SCR-0NN" 한 줄. 셸 변형은 d5 §2 인벤토리의 셸 열을 따른다.
// 각 담당은 자기 src/_pages/<화면 폴더>/의 페이지를 실제 화면으로 바꾼다(app/ 경로 파일은 그대로 둔다).
import { ScreenPlaceholder } from '@/shared/ui/ScreenPlaceholder';
import { AppShell } from './AppShell';

export interface PlaceholderScreenProps {
  scr: string;
  name: string;
  shell?: 'default' | 'staff';
  note?: string;
  current?: 'home' | 'events' | 'upcoming' | 'shop';
}

export function PlaceholderScreen({ scr, name, shell = 'default', note, current }: PlaceholderScreenProps) {
  return (
    <AppShell
      variant={shell}
      current={current ?? null}
      staff={shell === 'staff' ? { closeHref: '/' } : undefined}
    >
      <ScreenPlaceholder scr={scr} name={name} note={note} />
    </AppShell>
  );
}
