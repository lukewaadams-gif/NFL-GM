import type { ComponentType } from 'preact';
import './deals/deals.css';
import { TradeScreen } from './deals/trade';
import { ShopScreen, TradePendingScreen, TradeLogScreen } from './deals/shop';
import { ScoutingScreen, WatchScreen, ProspectsScreen, BoardScreen } from './deals/scouting';
import { DraftScreen } from './deals/draft';
// Screens in this group register here: screen id -> component. Components receive the route params as props.
export const SCREENS_DEALS: Record<string, ComponentType<any>> = {
  trade: TradeScreen, shop: ShopScreen, tradepending: TradePendingScreen, tradelog: TradeLogScreen,
  scouting: ScoutingScreen, watch: WatchScreen, prospects: ProspectsScreen, board: BoardScreen, draft: DraftScreen,
};
