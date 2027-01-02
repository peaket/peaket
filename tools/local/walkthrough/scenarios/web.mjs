// 팬 웹의 사용자 흐름. 갈래마다 scenarios/web/ 아래 파일로 나눴다
import aftersale from './web/aftersale.mjs';
import appeals from './web/appeals.mjs';
import browse from './web/browse.mjs';
import account from './web/account.mjs';
import goods from './web/goods.mjs';
import more from './web/more.mjs';
import purchase from './web/purchase.mjs';
import tickets from './web/tickets.mjs';

export default [...account, ...browse, ...purchase, ...tickets, ...goods, ...aftersale, ...more, ...appeals];
