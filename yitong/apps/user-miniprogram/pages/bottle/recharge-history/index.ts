import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { formatTime } from '../../../utils/auth';
import {
  bindAnonymousContentPageGuard,
  requireAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';
import {
  bindSocialModulePageGuard,
  requireSocialModuleVisibility,
  unbindSocialModuleVisibility,
} from '../../../utils/social-module';
import { getBottleRechargeHistory, type BottleWalletLogVo } from '../../../services/bottle';

interface HistoryView extends BottleWalletLogVo {
  title: string;
  assetText: string;
  deltaText: string;
  balanceText: string;
  sourceText: string;
  timeText: string;
}

const SOURCE_TEXT: Record<string, string> = {
  RECHARGE: '充值到账',
  TASK_REWARD: '任务奖励',
  MATCH_COST: '匹配消耗',
  MATCH_EXPAND: '扩大范围',
  FLY_EXCHANGE: '兑换飞行卡',
  QIU_BO_SEND: '发送秋波',
  QIU_BO_GUESS: '猜秋波暗号',
  PERPETUATE_UNLOCK: '永久解冻',
  TEMP_EXPIRE: '临时豆过期',
  REFUND: '退款回滚',
  ADMIN_ADJUST: '后台调整',
};

function toView(log: BottleWalletLogVo): HistoryView {
  const assetText = log.asset === 'FLY_CARD' ? '飞行卡' : '校园豆';
  return {
    ...log,
    title: log.remark || SOURCE_TEXT[log.source] || '账户变动',
    assetText,
    deltaText: `${log.delta > 0 ? '+' : ''}${log.delta}`,
    balanceText: `变动后余额 ${log.balanceAfter} ${assetText}`,
    sourceText: SOURCE_TEXT[log.source] || log.source,
    timeText: formatTime(log.createdAt),
  };
}

Page({
  data: {
    ...themePageInitData(),
    list: [] as HistoryView[],
    loading: true,
    loadingMore: false,
    hasMore: false,
    nextCursor: '',
    loaded: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentPageGuard(this);
    bindSocialModulePageGuard(this);
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    unbindSocialModuleVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    if (!(await requireAnonymousContentVisibility())) return;
    if (!(await requireSocialModuleVisibility())) return;
    await this.loadFirst();
  },

  async loadFirst() {
    try {
      const resp = await getBottleRechargeHistory(undefined, 20);
      this.setData({
        list: (resp.list || []).map(toView),
        nextCursor: resp.nextCursor || '',
        hasMore: !!resp.hasMore,
        loading: false,
        loaded: true,
      });
    } catch {
      this.setData({ loading: false, loaded: true });
    }
  },

  async loadMore() {
    if (this.data.loadingMore || !this.data.hasMore) return;
    this.setData({ loadingMore: true });
    try {
      const resp = await getBottleRechargeHistory(this.data.nextCursor || undefined, 20);
      const next = (resp.list || []).map(toView);
      this.setData({
        list: [...this.data.list, ...next],
        nextCursor: resp.nextCursor || '',
        hasMore: !!resp.hasMore,
      });
    } catch {
      /* request 已提示 */
    } finally {
      this.setData({ loadingMore: false });
    }
  },
});
