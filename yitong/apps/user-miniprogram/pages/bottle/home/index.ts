import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { formatTime } from '../../../utils/auth';
import {
  bindAnonymousContentPageGuard,
  requireAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';
import {
  BOTTLE_CHANNELS,
  channelLabel,
  createBottle,
  genderText,
  getQiuboUnread,
  keepBottle,
  listBottleConversations,
  pickBottle,
  reportBottle,
  returnBottle,
  uploadBottleImage,
  type BottleCardVo,
  type BottleChannel,
  type BottlePickResp,
} from '../../../services/bottle';
import { getAnonymousToken, hasAnonToken } from '../../../services/treehole';

interface AuthorView {
  anonId: string;
  nickname: string;
  avatarText: string;
  genderLabel: string;
  school: string;
  mbti: string;
  tags: string[];
}

interface PickedView extends BottlePickResp {
  channelText: string;
  timeText: string;
  authorView: AuthorView | null;
}

function buildAuthor(author: BottleCardVo | null): AuthorView | null {
  if (!author) return null;
  return {
    anonId: author.anonId,
    nickname: author.nickname || '匿名同学',
    avatarText: author.avatar || '🌊',
    genderLabel: genderText(author.gender),
    school: author.school || '',
    mbti: author.mbti || '',
    tags: author.tags || [],
  };
}

Page({
  data: {
    ...themePageInitData(),
    channels: BOTTLE_CHANNELS,
    selectedChannel: 1 as BottleChannel,
    selectedChannelTip: BOTTLE_CHANNELS[0] ? BOTTLE_CHANNELS[0].tip : '',
    showThrowForm: false,
    content: '',
    contentLen: 0,
    imageLocal: '',
    imageUrl: '',
    throwing: false,
    picking: false,
    throwAni: false,
    getAni: false,
    picked: null as PickedView | null,
    unreadTotal: 0,
    qiuboUnread: 0,
    reportSheetVisible: false,
  },

  themeUnsubscribe: null as (() => void) | null,
  pickTimer: null as ReturnType<typeof setTimeout> | null,
  throwTimer: null as ReturnType<typeof setTimeout> | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentPageGuard(this);
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
    if (this.pickTimer) clearTimeout(this.pickTimer);
    if (this.throwTimer) clearTimeout(this.throwTimer);
  },

  async onShow() {
    if (!(await requireAnonymousContentVisibility())) return;
    if (!(await this.ensureAnonToken())) return;
    void this.loadUnread();
  },

  async ensureAnonToken(): Promise<boolean> {
    if (hasAnonToken()) return true;
    try {
      await getAnonymousToken();
      return true;
    } catch {
      return false;
    }
  },

  async loadUnread() {
    try {
      const resp = await listBottleConversations();
      this.setData({ unreadTotal: resp.unreadTotal || 0 });
    } catch {
      /* 未读角标失败不影响主流程 */
    }
    try {
      const qiubo = await getQiuboUnread();
      this.setData({ qiuboUnread: qiubo.unreadCount || 0 });
    } catch {
      /* 秋波未读静默失败，不影响主流程 */
    }
  },

  pickChannel(e: WechatMiniprogram.TouchEvent) {
    const channel = Number(e.currentTarget.dataset.channel) as BottleChannel;
    const hit = BOTTLE_CHANNELS.find((item) => item.value === channel);
    if (!hit) return;
    this.setData({ selectedChannel: channel, selectedChannelTip: hit.tip });
  },

  toggleThrowForm() {
    this.setData({ showThrowForm: !this.data.showThrowForm });
  },

  onContentInput(e: WechatMiniprogram.Input) {
    const value = e.detail.value || '';
    this.setData({ content: value, contentLen: value.length });
  },

  chooseImage() {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: (res) => {
        const file = res.tempFiles[0];
        if (!file) return;
        this.setData({ imageLocal: file.tempFilePath, imageUrl: '' });
      },
    });
  },

  clearImage() {
    this.setData({ imageLocal: '', imageUrl: '' });
  },

  async submitThrow() {
    if (this.data.throwing) return;
    const content = this.data.content.trim();
    if (!content) {
      wx.showToast({ title: '请输入瓶子内容', icon: 'none' });
      return;
    }
    if (!(await this.ensureAnonToken())) return;
    this.setData({ throwing: true });
    try {
      let imageUrl = this.data.imageUrl;
      if (this.data.imageLocal && !imageUrl) {
        imageUrl = await uploadBottleImage(this.data.imageLocal);
      }
      const channel = this.data.selectedChannel;
      await createBottle({ content, channel, imageUrl: imageUrl || undefined });
      this.setData({
        content: '',
        contentLen: 0,
        imageLocal: '',
        imageUrl: '',
        showThrowForm: false,
        throwAni: true,
      });
      if (this.throwTimer) clearTimeout(this.throwTimer);
      this.throwTimer = setTimeout(() => this.setData({ throwAni: false }), 900);
      wx.showToast({ title: `已扔进${channelLabel(channel)}里`, icon: 'none' });
    } catch {
      /* anonRequest 已提示 */
    } finally {
      this.setData({ throwing: false });
    }
  },

  async doPick() {
    if (this.data.picking) return;
    if (!(await this.ensureAnonToken())) return;
    this.setData({ picking: true, picked: null });
    try {
      const resp = await pickBottle(this.data.selectedChannel);
      this.setData({
        picked: {
          ...resp,
          channelText: channelLabel(resp.bottle.channel),
          timeText: formatTime(resp.bottle.createdAt),
          authorView: buildAuthor(resp.author),
        },
        getAni: true,
      });
      if (this.pickTimer) clearTimeout(this.pickTimer);
      this.pickTimer = setTimeout(() => this.setData({ getAni: false }), 900);
    } catch {
      /* 无瓶子等错误已由 anonRequest toast */
    } finally {
      this.setData({ picking: false });
    }
  },

  async keepPicked() {
    const picked = this.data.picked;
    if (!picked) return;
    const author = picked.authorView;
    if (!author) return;
    try {
      await keepBottle(picked.bottle.id);
      this.setData({ picked: null });
      wx.showToast({ title: '已收下回应', icon: 'none' });
      wx.navigateTo({
        url: `/pages/bottle/chat/index?peerAnonId=${encodeURIComponent(author.anonId)}&bottleId=${encodeURIComponent(picked.bottle.id)}&nickname=${encodeURIComponent(author.nickname)}`,
      });
    } catch {
      /* anonRequest 已提示 */
    }
  },

  async returnPicked() {
    const picked = this.data.picked;
    if (!picked) return;
    try {
      await returnBottle(picked.bottle.id);
      this.setData({ picked: null });
      wx.showToast({ title: '已扔回海里', icon: 'none' });
    } catch {
      /* anonRequest 已提示 */
    }
  },

  openReport() {
    const picked = this.data.picked;
    if (!picked) return;
    const sheet = this.selectComponent('#reportSheet') as {
      open?: (options?: { title?: string }) => void;
    } | null;
    sheet?.open?.({ title: '举报漂流瓶' });
  },

  onReportSheetVisibility(e: WechatMiniprogram.CustomEvent<{ visible: boolean }>) {
    this.setData({ reportSheetVisible: !!e.detail.visible });
  },

  async onReportSheetSubmit(e: WechatMiniprogram.CustomEvent<{ reasonId?: string; customReason?: string }>) {
    const picked = this.data.picked;
    if (!picked) return;
    try {
      await reportBottle(picked.bottle.id, e.detail);
      this.setData({ picked: null });
      wx.showToast({ title: '举报成功', icon: 'none' });
    } catch {
      /* anonRequest 已提示 */
    }
  },

  previewPickedImage() {
    const picked = this.data.picked;
    if (picked && picked.bottle.imageUrl) {
      wx.previewImage({ current: picked.bottle.imageUrl, urls: [picked.bottle.imageUrl] });
    }
  },

  openAuthorCard() {
    const picked = this.data.picked;
    const author = picked ? picked.authorView : null;
    if (!author) return;
    wx.navigateTo({ url: `/pages/bottle/card/index?anonId=${encodeURIComponent(author.anonId)}` });
  },

  goMy() {
    wx.navigateTo({ url: '/pages/bottle/my/index' });
  },

  goMatch() {
    wx.navigateTo({ url: '/pages/bottle/match/index' });
  },

  goBeforeMatch() {
    wx.navigateTo({ url: '/pages/bottle/before-match/index' });
  },

  goQiubo() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/index' });
  },

  goAccount() {
    wx.navigateTo({ url: '/pages/bottle/account/index' });
  },

  goFly() {
    wx.navigateTo({ url: '/pages/bottle/fly-group/index' });
  },

  goCard() {
    wx.navigateTo({ url: '/pages/bottle/card/index' });
  },

  goVip() {
    wx.navigateTo({ url: '/pages/settings/member/index' });
  },
});
