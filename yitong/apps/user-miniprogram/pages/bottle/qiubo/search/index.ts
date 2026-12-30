import { bindThemePage, themePageInitData } from '../../../../stores/theme';
import {
  bindAnonymousContentPageGuard,
  requireAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../../utils/anonymous-content';
import {
  bindSocialModulePageGuard,
  requireSocialModuleVisibility,
  unbindSocialModuleVisibility,
} from '../../../../utils/social-module';
import {
  applaudQiubo,
  searchQiubo,
  type QiuboSearchItem,
} from '../../../../services/bottle';

// P26 秋波搜索隐私：结果仅展示暗号 + 「共收获 N 次秋波」+ 海报分享，不展示头像/昵称/学校/MBTI
interface SearchView {
  code: string;
  count: number;
  countText: string;
  applauseText: string;
  applaudCount: number;
  guessCount: number;
  sendCount: number;
  applauded: boolean;
  posterTitle: string;
  posterLines: string[];
}

function toView(item: QiuboSearchItem): SearchView {
  const count = typeof item.count === 'number' ? item.count : item.sendCount || 0;
  const lines = item.poster && item.poster.lines ? item.poster.lines : [];
  return {
    code: item.code,
    count,
    countText:
      count > 0
        ? `共收获 ${count} 次秋波，是谁在偷偷暗恋着 TA 呢？`
        : '还未收获秋波，别急，秋波正在传来的路上',
    applauseText: item.applaudCount > 0 ? `已收获 ${item.applaudCount} 次祝福` : '送祝福',
    applaudCount: item.applaudCount || 0,
    guessCount: item.guessCount || 0,
    sendCount: count,
    applauded: !!item.applauded,
    posterTitle: (item.poster && item.poster.title) || '秋波暗号',
    posterLines: lines,
  };
}

Page({
  data: {
    ...themePageInitData(),
    keyword: '',
    searching: false,
    searched: false,
    list: [] as SearchView[],
    total: 0,
    applaudingCode: '',
    posterVisible: false,
    posterCode: '',
    posterLines: [] as string[],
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
    await requireAnonymousContentVisibility();
    if (!(await requireSocialModuleVisibility())) return;
  },

  onKeywordInput(e: WechatMiniprogram.Input) {
    this.setData({ keyword: e.detail.value || '' });
  },

  async doSearch() {
    if (this.data.searching) return;
    const keyword = this.data.keyword.trim();
    if (!keyword) {
      wx.showToast({ title: '请输入完整暗号：入学年-首字母-性别', icon: 'none' });
      return;
    }
    this.setData({ searching: true });
    try {
      const resp = await searchQiubo(keyword);
      this.setData({
        list: (resp.list || []).map(toView),
        total: resp.total || 0,
        searched: true,
      });
    } catch {
      /* request 已提示 */
    } finally {
      this.setData({ searching: false });
    }
  },

  async applaud(e: WechatMiniprogram.TouchEvent) {
    const code = e.currentTarget.dataset.code as string;
    if (!code || this.data.applaudingCode) return;
    const hit = this.data.list.find((item) => item.code === code);
    if (hit && hit.applauded) {
      wx.showToast({ title: '已为 TA 送过祝福', icon: 'none' });
      return;
    }
    this.setData({ applaudingCode: code });
    try {
      const resp = await applaudQiubo(code);
      this.setData({
        list: this.data.list.map((item) =>
          item.code === code
            ? {
                ...item,
                applauded: true,
                applaudCount: resp.applaudCount,
                applauseText: `已收获 ${resp.applaudCount} 次祝福`,
              }
            : item,
        ),
      });
      wx.showToast({
        title: resp.already ? '已为 TA 送过祝福' : '祝福成功',
        icon: 'none',
      });
    } catch {
      /* request 已提示 */
    } finally {
      this.setData({ applaudingCode: '' });
    }
  },

  openPoster(e: WechatMiniprogram.TouchEvent) {
    const code = e.currentTarget.dataset.code as string;
    const hit = this.data.list.find((item) => item.code === code);
    if (!hit) return;
    const lines = hit.posterLines.length > 0
      ? hit.posterLines
      : [hit.countText, '来猜猜我是谁'];
    this.setData({
      posterVisible: true,
      posterCode: hit.code,
      posterLines: lines,
    });
  },

  closePoster() {
    this.setData({ posterVisible: false });
  },

  noop() {
    /* 阻止海报弹层点击冒泡关闭 */
  },

  savePoster() {
    const code = this.data.posterCode;
    const lines = this.data.posterLines;
    if (!code) return;
    const ctx = wx.createCanvasContext('qiuboPoster', this);
    ctx.setFillStyle('#F9C801');
    ctx.fillRect(0, 0, 600, 800);
    ctx.setFillStyle('#FFFFFF');
    ctx.fillRect(40, 40, 520, 720);
    ctx.setFillStyle('#1D2129');
    ctx.setFontSize(34);
    ctx.fillText('秋波暗号', 80, 130);
    ctx.setFillStyle('#F9C801');
    ctx.setFontSize(48);
    ctx.fillText(code, 80, 240);
    ctx.setFillStyle('#4E5969');
    ctx.setFontSize(24);
    lines.forEach((line, index) => {
      ctx.fillText(line, 80, 330 + index * 44);
    });
    ctx.draw(false, () => {
      wx.canvasToTempFilePath(
        {
          canvasId: 'qiuboPoster',
          width: 600,
          height: 800,
          destWidth: 600,
          destHeight: 800,
          success: (res) => {
            wx.saveImageToPhotosAlbum({
              filePath: res.tempFilePath,
              success: () => wx.showToast({ title: '已保存到相册', icon: 'success' }),
              fail: () => wx.showToast({ title: '保存失败，请检查相册权限', icon: 'none' }),
            });
          },
          fail: () => wx.showToast({ title: '海报生成失败', icon: 'none' }),
        },
        this,
      );
    });
  },

  onShareAppMessage() {
    const first = this.data.list[0];
    if (first) {
      return {
        title: `${first.code} 共收获 ${first.count} 次秋波，是谁在偷偷暗恋着 TA 呢？`,
        path: '/pages/bottle/qiubo/index',
      };
    }
    return {
      title: '来查查你的秋波暗号收获了多少次秋波',
      path: '/pages/bottle/qiubo/index',
    };
  },

  goSend(e: WechatMiniprogram.TouchEvent) {
    const code = e.currentTarget.dataset.code as string;
    wx.navigateTo({
      url: `/pages/bottle/qiubo/send/index${code ? `?code=${encodeURIComponent(code)}` : ''}`,
    });
  },

  goGuess(e: WechatMiniprogram.TouchEvent) {
    const code = e.currentTarget.dataset.code as string;
    wx.navigateTo({
      url: `/pages/bottle/qiubo/guess/index${code ? `?code=${encodeURIComponent(code)}` : ''}`,
    });
  },

  goLeaderboard() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/leaderboard/index' });
  },
});
