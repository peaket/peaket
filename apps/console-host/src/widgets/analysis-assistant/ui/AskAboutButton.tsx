// 리포트의 차트마다 붙는 [이 차트에 대해 묻기](d5 §7.2). 켜지 않은 도우미로 보내지 않는다.
import { useQuery } from '@tanstack/react-query';
import { opsApiAvailable } from '@/shared/api';
import { assistantQuery } from '../model/assistant-queries';
import { assistant } from '../model/assistant-store';

export interface AskAboutButtonProps {
  title: string;
}

export function AskAboutButton({ title }: AskAboutButtonProps) {
  const { data } = useQuery({ ...assistantQuery, enabled: opsApiAvailable() });
  if (data?.state !== 'READY') return null;
  return (
    <button className="btn btn-text btn-sm" type="button" aria-label={`${title}에 대해 묻기`} onClick={() => assistant.open(`${title}에 대해 알려 주세요. `)}>
      이 차트에 대해 묻기
    </button>
  );
}
