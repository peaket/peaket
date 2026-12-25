// 사람이 바뀌면 화면을 새로 그리게 하는 열쇠(docs/frontend.md §3.1.1 '캐시 비우기'). 캐시로 옮기지 않은 화면은 받은 값을 부품의 상태에 들고 있어,
// 캐시를 비우는 것만으로는 앞 사람의 자료가 남는다. 셸이 화면을 감싼 자리에 <Fragment key={useIdentityEpoch()}>로 쓴다.
import { useSyncExternalStore } from 'react';
import { identityEpoch, onIdentityChange } from './session';

export const useIdentityEpoch = (): number => useSyncExternalStore(onIdentityChange, identityEpoch, () => 0);
