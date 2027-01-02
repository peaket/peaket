// SCR-066 팬 계정 찾기: 입력, 보내기, 결과. 계정이 하나면 그 계정의 주소로 옮기고, 여럿이면 고를 목록을 준다.
// 찾는 값은 주소에 남기지 않는다. 주소에는 고른 계정의 ID만 있다.
import { type FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { searchFan, type FanMatches } from '@/features/fan-desk';

export type MissedWhy = 'not-found' | 'forbidden';

/** 찾기가 계정 하나를 정하지 못했을 때 계정 자리에 보일 것. 다른 계정을 열 때까지 남는다 */
export type Unsettled = { kind: 'missed'; why: MissedWhy } | { kind: 'many'; matches: FanMatches; via: string };

export function useFanSearch(accountId: string) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [unsettled, setUnsettled] = useState<Unsettled | null>(null);

  useEffect(() => {
    setUnsettled(null);
    setNotice(null);
  }, [accountId]);

  const openAccount = (id: string) => {
    // 이미 열린 계정을 골라도 목록이 걷히게 여기서도 비운다(주소가 그대로면 위 효과가 돌지 않는다)
    setUnsettled(null);
    setSearchNote(null);
    setQuery('');
    navigate(`/customers/${id}`);
  };

  const submitSearch = async (e: FormEvent) => {
    e.preventDefault();
    setSearchNote(null);
    setNotice(null);
    if (query.trim().length === 0) {
      setNotice('찾을 값을 입력해 주세요');
      return;
    }
    setSearching(true);
    try {
      const r = await searchFan(query);
      switch (r.kind) {
        case 'config':
          return;
        case 'done':
          openAccount(r.accountId);
          setSearchNote(`계정 1개를 찾았습니다(${r.via})`);
          return;
        case 'many':
          setSearchNote(`같은 ${r.via}의 계정이 여럿입니다. 아래에서 고르세요`);
          setUnsettled({ kind: 'many', matches: r.matches, via: r.via });
          return;
        case 'not-found':
          setUnsettled({ kind: 'missed', why: 'not-found' });
          return;
        case 'problem':
          if (r.status === 403) setUnsettled({ kind: 'missed', why: 'forbidden' });
          else setNotice(r.message);
      }
    } finally {
      setSearching(false);
    }
  };

  return { query, setQuery, searchNote, searching, notice, unsettled, submitSearch, openAccount };
}

export type FanSearch = ReturnType<typeof useFanSearch>;
