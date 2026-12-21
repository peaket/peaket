'use client';
// SCR-057 ① 문서 선택(CMP-010 Select, MenuSelect 목록 상자). 고르면 그 문서 주소(/policy/[slug])로 간다.
import { useRouter } from 'next/navigation';
import { useId } from 'react';
import { MenuSelect } from '@peaket/ds/MenuSelect';
import type { PolicySlug } from '@/entities/policy-doc';

export interface DocSelectProps {
  docs: readonly { slug: PolicySlug; title: string }[];
  /** 없는 문서면 null(첫 줄 '문서를 고르세요') */
  current: PolicySlug | null;
  className?: string;
}

export function DocSelect({ docs, current, className }: DocSelectProps) {
  const router = useRouter();
  const id = useId();
  return (
    <MenuSelect
      id={id}
      label="문서"
      fieldClassName={className}
      placeholder="문서를 고르세요"
      options={docs.map((d) => ({ value: d.slug, label: d.title }))}
      value={current ?? ''}
      onChange={(e) => router.push(`/policy/${e.target.value}`)}
    />
  );
}
