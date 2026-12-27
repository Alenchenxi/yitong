import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  ERRAND_AGREEMENT_SECTIONS,
  ERRAND_AGREEMENT_TITLE,
  formatErrandTime,
  getErrandActiveCount,
  listMyErrand,
  type ErrandActiveCountVo,
  type ErrandCardVo,
  type ErrandState,
} from '../../../services/errand';

const IDENTITY_TABS: Array<{ key: 'author' | 'taker'; label: string }> = [
  { key: 'author', label: '我发的单' },
  { key: 'taker', label: '我接的单' },
];

interface StateOption {
  value: ErrandState | '';
  label: string;
  count: string;
}

const AUTHOR_STATES: Array<{ value: ErrandState | ''; label: string }> = [
  { value: '', label: '全部' },
  { value: 'PENDING_PAY', label: '待支付' },
  { value: 'WAITING_TAKE', label: '待接单' },
  { value: 'WAITING_PICKUP', label: '待取货' },
  { value: 'DELIVERING', label: '配送中' },
  { value: 'WAITING_CONFIRM', label: '待确认' },
  { value: 'COMPLETED', label: '已完成' },
  { value: 'CANCELLED', label: '已取消' },
  { value: 'CLOSE_AUDIT', label: '关单审核中' },
];

const TAKER_STATES: Array<{ value: ErrandState | ''; label: string }> = [
  { value: '', label: '全部' },
  { value: 'WAITING_PICKUP', label: '待取货' },
  { value: 'DELIVERING', label: '配送中' },
  { value: 'WAITING_CONFIRM', label: '待确认' },
  { value: 'COMPLETED', label: '已完成' },
  { value: 'CANCELLED', label: '已取消' },
  { value: 'CLOSE_AUDIT', label: '关单审核中' },
];

interface MineCard extends ErrandCardVo {
  isHelp: boolean;
  startText: string;
  endText: string;
  amountText: string;
  counterpartText: string;
  metaText: string;
}

function decorateCard(card: ErrandCardVo, identity: 'author' | 'taker'): MineCard {
  const isHelp = card.type === 'HELP';
  const startText = card.startPoint?.addressName || '取货地址待沟通';
  const endText = card.endPoint?.addressName || '送达地址待沟通';
  const counterpartText = identity === 'author'
    ? (card.runner ? `接单员：${card.runner.nickname || '同学'}` : '')
    : `发单人：${card.author?.nickname || '同学'}`;
  return {
    ...card,
    isHelp,
    startText,
    endText,
    amountText: card.amount || '0.00',
    counterpartText,
    metaText: formatErrandTime(card.createdAt),
  };
}

function badgeText(count: number): string {
  if (!count) return '';
  return count > 99 ? '99+' : String(count);
}

function buildStateOptions(
  identity: 'author' | 'taker',
  active: ErrandActiveCountVo | null,
): StateOption[] {
  const base = identity === 'author' ? AUTHOR_STATES : TAKER_STATES;
  const bucket = identity === 'author' ? active?.authorActive : active?.takenActive;
  return base.map((item) => {
    let count = 0;
    if (bucket) {
      count = item.value === '' ? bucket.total : (bucket.byState?.[item.value] ?? 0);
    }
    return { value: item.value, label: item.label, count: badgeText(count) };
  });
}

Page({
  data: {
    ...themePageInitData(),
    identityTabs: IDENTITY_TABS,
    identity: 'author' as 'author' | 'taker',
    authorBadge: '',
    takerBadge: '',
    stateOptions: buildStateOptions('author', null),
    activeState: '' as ErrandState | '',
    list: [] as MineCard[],
    nextCursor: '' as string | null,
    hasMore: false,
    loading: false,
    loadingMore: false,
    loaded: false,
    error: false,
    // P30 服务协议 / 联系客服入口（对齐详情页，不造假外部协议页）
    agreementExpanded: false,
    agreementTitle: ERRAND_AGREEMENT_TITLE,
    agreementSections: ERRAND_AGREEMENT_SECTIONS,
  },

  themeUnsubscribe: null as (() => void) | null,
  requestSeq: 0,
  countSeq: 0,

  onLoad(options: { identity?: string }) {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const identity: 'author' | 'taker' = options.identity === 'taker' ? 'taker' : 'author';
    this.setData({
      identity,
      stateOptions: buildStateOptions(identity, null),
    });
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    void this.reload();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onPullDownRefresh() {
    await this.reload();
    wx.stopPullDownRefresh();
  },

  onReachBottom() {
    if (this.data.hasMore && !this.data.loadingMore) void this.loadList(false);
  },

  async reload() {
    await Promise.all([this.loadCounts(), this.loadList(true)]);
  },

  async loadCounts() {
    const seq = ++this.countSeq;
    try {
      const active = await getErrandActiveCount();
      if (seq !== this.countSeq) return;
      this.setData({
        authorBadge: badgeText(active.authorActive?.total ?? 0),
        takerBadge: badgeText(active.takenActive?.total ?? 0),
        stateOptions: buildStateOptions(this.data.identity, active),
      });
    } catch {
      // 角标失败不阻塞列表
    }
  },

  async loadList(reset: boolean) {
    const seq = ++this.requestSeq;
    if (reset) this.setData({ loading: true, error: false });
    else this.setData({ loadingMore: true });
    try {
      const res = await listMyErrand({
        identity: this.data.identity,
        state: this.data.activeState,
        cursor: reset ? undefined : (this.data.nextCursor || undefined),
        limit: 20,
      });
      if (seq !== this.requestSeq) return;
      const cards = (res.list || []).map((card) => decorateCard(card, this.data.identity));
      this.setData({
        list: reset ? cards : [...this.data.list, ...cards],
        nextCursor: res.nextCursor,
        hasMore: res.hasMore,
        loaded: true,
      });
    } catch {
      if (seq !== this.requestSeq) return;
      this.setData({ error: true, loaded: true });
    } finally {
      if (seq === this.requestSeq) this.setData({ loading: false, loadingMore: false });
    }
  },

  switchIdentity(e: WechatMiniprogram.TouchEvent) {
    const key = e.currentTarget.dataset.key as 'author' | 'taker';
    if (!key || key === this.data.identity) return;
    this.setData({
      identity: key,
      activeState: '',
      stateOptions: buildStateOptions(key, null),
      list: [],
      loaded: false,
    });
    void this.reload();
  },

  pickState(e: WechatMiniprogram.TouchEvent) {
    const value = (e.currentTarget.dataset.value as ErrandState | '') ?? '';
    if (value === this.data.activeState) return;
    this.setData({ activeState: value });
    void this.loadList(true);
  },

  onRetry() {
    void this.reload();
  },

  goHall() {
    if (getCurrentPages().length > 1) {
      wx.navigateBack();
      return;
    }
    wx.redirectTo({ url: '/pages/errand/home/index' });
  },

  openDetail(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    wx.navigateTo({ url: `/pages/errand/detail/index?id=${encodeURIComponent(id)}` });
  },

  toggleAgreement() {
    this.setData({ agreementExpanded: !this.data.agreementExpanded });
  },

  // 联系客服：复用现有意见反馈/客服工单入口（/pages/feedback/index → POST /support/tickets）
  goSupport() {
    wx.navigateTo({ url: '/pages/feedback/index' });
  },
});
