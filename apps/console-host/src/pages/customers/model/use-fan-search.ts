// SCR-066 팬 계정 찾기: 입력, 보내기, 결과 글. 계정을 찾으면 그 계정의 주소로 옮긴다.
import { type FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { searchFan } from './fans-api';

export type MissedWhy = 'not-found' | 'forbidden';

export function useFanSearch(accountId: string) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** 찾기가 계정을 주지 못했다. 다른 계정을 열 때까지 계정 자리에 그 까닭을 보인다 */
  const [missed, setMissed] = useState<MissedWhy | null>(null);

  useEffect(() => {
    setMissed(null);
    setNotice(null);
  }, [accountId]);

  const submitSearch = async (e: FormEvent) => {
    e.preventDefault();
    setSearchNote(null);
    setNotice(null);
    if (query.trim().length === 0) {
      setNotice('주문번호·예매번호·회원 코드를 입력해 주세요');
      return;
    }
    setSearching(true);
    try {
      const r = await searchFan(query);
      if (r.kind === 'config') return;
      if (r.kind === 'done') {
        setMissed(null);
        setSearchNote(`${r.via}로 계정 1개를 찾았습니다`);
        setQuery('');
        // 병합된 흡수 계정이면 대표 계정으로 연다(계약 OpsFanSummary.mergedIntoAccountId)
        navigate(`/customers/${r.value.mergedIntoAccountId ?? r.value.accountId}`);
        return;
      }
      if (r.kind === 'not-found') {
        setMissed('not-found');
        return;
      }
      if (r.status === 403) setMissed('forbidden');
      else setNotice(r.message);
    } finally {
      setSearching(false);
    }
  };

  return { query, setQuery, searchNote, searching, notice, missed, submitSearch };
}

export type FanSearch = ReturnType<typeof useFanSearch>;
