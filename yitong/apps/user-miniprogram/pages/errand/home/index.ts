import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  errCode,
  errMsg,
  formatErrandTime,
  getErrandActiveCount,
  getRunnerMe,
  listErrandHall,
  takeErrandOrder,
  type ErrandActiveCountVo,
  type ErrandCardVo,
  type ErrandRunnerVo,
  type ErrandType,
} from '../../../services/errand';

const TYPE_TABS: Array<{ value: ErrandType | ''; label: string }> = [
  { value: '', label: '全部' },
  { value: 'ERRAND', label: '校内跑腿' },
  { value: 'HELP', label: '代办小事' },
];

interface HomeCard extends ErrandCardVo {
  isHelp: boolean;
  startText: string;
  endText: string;
  amountText: string;
  metaText: string;
  showTake: boolean;
}

function decorateCard(card: ErrandCardVo): HomeCard {
  const startText = card.startPoint?.addressName || '取货地址待沟通';
  const endText = card.endPoint?.addressName || '送达地址待沟通';
  const authorName = card.author?.nickname || '同学';
  const metaText = `${formatErrandTime(card.createdAt)} · ${authorName}`;
  return {
    ...card,
    isHelp: card.type === 'HELP',
    startText,
    endText,
    amountText: card.amount || '0.00',
    metaText,
    // 大厅仅展示他人待接单任务：非本人且等待接单时提供快捷接单
    showTake: !card.isAuthor && !card.isRunner && card.state === 'WAITING_TAKE',
  };
}

function runnerBannerText(runner: ErrandRunnerVo | null): string {
  if (!runner || !runner.hasApplied) return '成为跑腿员，接单赚酬金';
  if (runner.status === 'DISABLED') return '接单资格已停用，请联系平台管理员';
  if (runner.agreementOutdated) return '服务协议已更新，请重新阅读并同意';
  if (runner.isRunner && runner.enabled) return '接单中 · 进入跑者中心';
  if (runner.isRunner && !runner.enabled) return '接单已暂停 · 去开启接单';
  return '查看跑者入驻状态';
}

function badgeText(count: number): string {
  if (!count) return '';
  return count > 99 ? '99+' : String(count);
}

Page({
  data: {
    ...themePageInitData(),
    typeTabs: TYPE_TABS,
    activeType: '' as ErrandType | '',
    keyword: '',
    list: [] as HomeCard[],
    nextCursor: '' as string | null,
    hasMore: false,
    loading: false,
    loadingMore: false,
    loaded: false,
    error: false,
    runnerBannerText: '成为跑腿员，接单赚酬金',
    mineBadge: '',
    takenBadge: '',
    takingId: '',
  },

  themeUnsubscribe: null as (() => void) | null,
  requestSeq: 0,

  onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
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
    await Promise.all([this.loadMeta(), this.loadList(true)]);
  },

  async loadMeta() {
    try {
      const [runner, active]: [ErrandRunnerVo, ErrandActiveCountVo] = await Promise.all([
        getRunnerMe(),
        getErrandActiveCount(),
      ]);
      this.setData({
        runnerBannerText: runnerBannerText(runner),
        mineBadge: badgeText(active.authorActive?.total ?? 0),
        takenBadge: badgeText(active.takenActive?.total ?? 0),
      });
    } catch {
      // 跑者状态/角标失败不阻塞大厅列表
    }
  },

  async loadList(reset: boolean) {
    const seq = ++this.requestSeq;
    if (reset) this.setData({ loading: true, error: false });
    else this.setData({ loadingMore: true });
    try {
      const res = await listErrandHall({
        type: this.data.activeType || undefined,
        keyword: this.data.keyword.trim() || undefined,
        cursor: reset ? undefined : (this.data.nextCursor || undefined),
        limit: 20,
      });
      if (seq !== this.requestSeq) return;
      const cards = (res.list || []).map(decorateCard);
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

  onKeywordInput(e: WechatMiniprogram.Input) {
    this.setData({ keyword: e.detail.value });
  },

  onSearch() {
    void this.loadList(true);
  },

  onTypeTap(e: WechatMiniprogram.TouchEvent) {
    const value = (e.currentTarget.dataset.value as ErrandType | '') ?? '';
    if (value === this.data.activeType) return;
    this.setData({ activeType: value });
    void this.loadList(true);
  },

  onRetry() {
    void this.reload();
  },

  openDetail(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    wx.navigateTo({ url: `/pages/errand/detail/index?id=${encodeURIComponent(id)}` });
  },

  // P26-W3 列表卡快捷操作（catchtap 阻止冒泡，不破坏整卡进详情）
  onQuickView(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    wx.navigateTo({ url: `/pages/errand/detail/index?id=${encodeURIComponent(id)}` });
  },

  onQuickTake(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id || this.data.takingId) return;
    wx.showModal({
      title: '确认接单',
      content: '接单后请按时取货并配送，确认接单？',
      confirmText: '确认接单',
      success: (res) => {
        if (res.confirm) void this.doQuickTake(id);
      },
    });
  },

  async doQuickTake(id: string) {
    if (this.data.takingId) return;
    this.setData({ takingId: id });
    try {
      await takeErrandOrder(id);
      wx.showToast({ title: '接单成功', icon: 'success' });
      await this.reload();
    } catch (e) {
      const code = errCode(e);
      if (code === 73004 || code === 73013 || code === 73014) {
        wx.showModal({
          title: '需要先成为接单员',
          content: errMsg(e, '请先完成跑者入驻并开启接单开关'),
          confirmText: '去入驻',
          success: (res) => {
            if (res.confirm) wx.navigateTo({ url: '/pages/errand/runner/index' });
          },
        });
      }
    } finally {
      this.setData({ takingId: '' });
    }
  },

  goPublish() {
    wx.navigateTo({ url: '/pages/errand/publish/index?type=ERRAND' });
  },

  goPublishHelp() {
    wx.navigateTo({ url: '/pages/errand/publish/index?type=HELP' });
  },

  goRunner() {
    wx.navigateTo({ url: '/pages/errand/runner/index' });
  },

  goMineAuthor() {
    wx.navigateTo({ url: '/pages/errand/mine/index?identity=author' });
  },

  goMineTaker() {
    wx.navigateTo({ url: '/pages/errand/mine/index?identity=taker' });
  },

  goAddress() {
    wx.navigateTo({ url: '/pages/errand/address/index' });
  },

  goWallet() {
    wx.navigateTo({ url: '/pages/errand/wallet/index' });
  },
});
