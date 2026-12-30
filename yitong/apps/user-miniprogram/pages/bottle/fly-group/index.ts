import { bindThemePage, themePageInitData } from '../../../stores/theme';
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
import { getAnonymousToken, hasAnonToken } from '../../../services/treehole';
import {
  exchangeFlyCards,
  getFlyStatus,
  type BottleFlyRequirement,
} from '../../../services/bottle';

Page({
  data: {
    ...themePageInitData(),
    loading: true,
    loaded: false,
    mySchool: '',
    canFly: false,
    requirements: [] as BottleFlyRequirement[],
    schools: [] as string[],
    flyCards: 0,
    beanTotal: 0,
    beanPerm: 0,
    beanTemp: 0,
    exchangeCostBeans: 100,
    count: 1,
    maxCount: 10,
    costPreview: 100,
    exchanging: false,
    canExchange: false,
    exchangeTip: '',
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
    if (!hasAnonToken()) {
      try {
        await getAnonymousToken();
      } catch {
        this.setData({ loading: false, loaded: true });
        return;
      }
    }
    await this.loadStatus();
  },

  applyWallet(beanTotal: number, beanPerm: number, beanTemp: number, flyCards: number, costPer: number) {
    const count = this.data.count;
    const costPreview = count * costPer;
    const canExchange = beanTotal >= costPreview;
    this.setData({
      beanTotal,
      beanPerm,
      beanTemp,
      flyCards,
      exchangeCostBeans: costPer,
      costPreview,
      canExchange,
      exchangeTip: canExchange ? '' : `校园豆不足，还差 ${costPreview - beanTotal} 豆`,
      loading: false,
      loaded: true,
    });
  },

  async loadStatus() {
    try {
      const resp = await getFlyStatus();
      this.setData({
        mySchool: resp.mySchool || '',
        canFly: !!resp.canFly,
        requirements: resp.requirements || [],
        schools: resp.schools || [],
      });
      this.applyWallet(
        resp.wallet.beanTotal,
        resp.wallet.beanPerm,
        resp.wallet.beanTemp,
        resp.wallet.flyCard,
        resp.exchangeCostBeans,
      );
    } catch {
      this.setData({ loading: false, loaded: true });
    }
  },

  decCount() {
    const next = Math.max(1, this.data.count - 1);
    this.setData({ count: next });
    this.applyWallet(
      this.data.beanTotal,
      this.data.beanPerm,
      this.data.beanTemp,
      this.data.flyCards,
      this.data.exchangeCostBeans,
    );
  },

  incCount() {
    const next = Math.min(this.data.maxCount, this.data.count + 1);
    this.setData({ count: next });
    this.applyWallet(
      this.data.beanTotal,
      this.data.beanPerm,
      this.data.beanTemp,
      this.data.flyCards,
      this.data.exchangeCostBeans,
    );
  },

  async doExchange() {
    if (this.data.exchanging || !this.data.canExchange) {
      if (!this.data.canExchange && this.data.exchangeTip) {
        wx.showToast({ title: this.data.exchangeTip, icon: 'none' });
      }
      return;
    }
    this.setData({ exchanging: true });
    const requestId = `fly_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
    try {
      const resp = await exchangeFlyCards(this.data.count, requestId);
      this.applyWallet(
        resp.wallet.beanTotal,
        resp.wallet.beanPerm,
        resp.wallet.beanTemp,
        resp.wallet.flyCard,
        this.data.exchangeCostBeans,
      );
      wx.showToast({
        title: `已兑换 ${resp.count} 张飞行卡，消耗 ${resp.costBeans} 豆`,
        icon: 'none',
      });
    } catch {
      /* anonRequest 已提示 */
    } finally {
      this.setData({ exchanging: false });
    }
  },

  goAccount() {
    wx.navigateTo({ url: '/pages/bottle/account/index' });
  },

  goBeforeMatch() {
    wx.navigateTo({ url: '/pages/bottle/match/index' });
  },
});
