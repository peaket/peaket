'use client';
// 현장 하위 탭 [스태프] [현장 운영] [매표소](CMP-030 Tabs, 보드 .tabs.tabs-sm role=tablist). 패널은 서버에서 그려 넘긴다.
// 휴대폰은 탭이 폭을 똑같이 나눈다(보드 SCR-037-m flex:1). [매표소]는 보드에 없는 탭이다(ADR-0648).
import type { ReactNode } from 'react';
import { Tabs } from '@peaket/ds/Tabs';

export type SubTab = 'staff' | 'ops' | 'box-office';

const ITEMS = [
  { value: 'staff', label: '스태프' },
  { value: 'ops', label: '현장 운영' },
  { value: 'box-office', label: '매표소' },
] as const;

export interface SubTabsProps {
  initial: SubTab;
  staff: ReactNode;
  ops: ReactNode;
  boxOffice: ReactNode;
}

export function SubTabs({ initial, staff, ops, boxOffice }: SubTabsProps) {
  const panels: Record<SubTab, ReactNode> = { staff, ops, 'box-office': boxOffice };
  return (
    <Tabs
      label="현장 하위 메뉴"
      size="sm"
      items={ITEMS}
      defaultValue={initial}
      className="max-md:[&>.tab]:flex-1 max-md:[&>.tab]:justify-center"
      panelClassName="col gap-4"
    >
      {(v) => panels[v as SubTab]}
    </Tabs>
  );
}
