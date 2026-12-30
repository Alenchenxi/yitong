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
import { getAnonymousToken, hasAnonToken } from '../../../services/treehole';
import {
  channelLabel,
  deleteBottle,
  genderText,
  getBottleDetail,
  keepBottle,
  reportBottle,
  returnBottle,
  type BottleCardVo,
  type BottleDetailVo,
} from '../../../services/bottle';

interface AuthorView {
  anonId: string;
  nickname: string;
  avatarUrl: string;
  avatarText: string;
  genderLabel: string;
  school: string;
  mbti: string;
  tags: string[];
}

interface DetailView extends BottleDetailVo {
  channelText: string;
  timeText: string;
  statusText: string;
  authorView: AuthorView | null;
  pickAction: string;
  canAct: boolean;
  canChat: boolean;
  canDelete: boolean;
}

function buildAuthor(author: BottleCardVo | null): AuthorView | null {
  if (!author) return null;
  return {
    anonId: author.anonId,
    nickname: author.nickname || '匿名同学',
    avatarUrl: /^\/assets\//.test(author.avatar || '') ? author.avatar || '' : '',
    avatarText: (author.nickname || '').slice(0, 1) || '匿',
    genderLabel: genderText(author.gender),
    school: author.school || '',
    mbti: author.mbti || '',
    tags: author.tags || [],
  };
}

function toDetailView(detail: BottleDetailVo): DetailView {
  const pickAction = detail.pick ? detail.pick.action : '';
  const statusText =
    detail.status === 'TAKEDOWN' ? '已被下架' : detail.status === 'DELETED' ? '已删除' : '漂流中';
  return {
    ...detail,
    channelText: channelLabel(detail.channel),
    timeText: formatTime(detail.createdAt),
    statusText,
    authorView: buildAuthor(detail.author),
    pickAction,
    canAct: !detail.isOwner && pickAction === 'PICKED',
    canChat: !detail.isOwner && pickAction === 'KEPT',
    canDelete: detail.isOwner,
  };
}

Page({
  data: {
    ...themePageInitData(),
    id: '',
    detail: null as DetailView | null,
    loading: true,
    loaded: false,
    reportSheetVisible: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad(options: { id?: string }) {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentPageGuard(this);
    bindSocialModulePageGuard(this);
    this.setData({ id: options.id ? decodeURIComponent(options.id) : '' });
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
    await this.loadDetail();
  },

  async loadDetail() {
    if (!this.data.id) {
      this.setData({ loading: false, loaded: true });
      return;
    }
    try {
      const detail = await getBottleDetail(this.data.id);
      this.setData({ detail: toDetailView(detail), loading: false, loaded: true });
    } catch {
      this.setData({ detail: null, loading: false, loaded: true });
    }
  },

  async onPullDownRefresh() {
    await this.loadDetail();
    wx.stopPullDownRefresh();
  },

  async doReturn() {
    const detail = this.data.detail;
    if (!detail) return;
    try {
      await returnBottle(detail.id);
      wx.showToast({ title: '已扔回海里', icon: 'none' });
      await this.loadDetail();
    } catch {
      /* anonRequest 已提示 */
    }
  },

  async doKeep() {
    const detail = this.data.detail;
    if (!detail || !detail.authorView) return;
    try {
      await keepBottle(detail.id);
      wx.showToast({ title: '已收下回应', icon: 'none' });
      wx.navigateTo({
        url: `/pages/bottle/chat/index?peerAnonId=${encodeURIComponent(detail.authorView.anonId)}&bottleId=${encodeURIComponent(detail.id)}&nickname=${encodeURIComponent(detail.authorView.nickname)}`,
      });
    } catch {
      /* anonRequest 已提示 */
    }
  },

  doDelete() {
    const detail = this.data.detail;
    if (!detail) return;
    wx.showModal({
      title: '删除瓶子',
      content: '确定要删除这个漂流瓶吗？',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await deleteBottle(detail.id);
          wx.showToast({ title: '已删除', icon: 'none' });
          await this.loadDetail();
        } catch {
          /* anonRequest 已提示 */
        }
      },
    });
  },

  openReport() {
    const sheet = this.selectComponent('#reportSheet') as {
      open?: (options?: { title?: string }) => void;
    } | null;
    sheet?.open?.({ title: '举报漂流瓶' });
  },

  onReportSheetVisibility(e: WechatMiniprogram.CustomEvent<{ visible: boolean }>) {
    this.setData({ reportSheetVisible: !!e.detail.visible });
  },

  async onReportSheetSubmit(e: WechatMiniprogram.CustomEvent<{ reasonId?: string; customReason?: string }>) {
    const detail = this.data.detail;
    if (!detail) return;
    try {
      await reportBottle(detail.id, e.detail);
      wx.showToast({ title: '举报成功', icon: 'none' });
    } catch {
      /* anonRequest 已提示 */
    }
  },

  openAuthorCard() {
    const detail = this.data.detail;
    if (detail && detail.authorView) {
      wx.navigateTo({
        url: `/pages/bottle/card/index?anonId=${encodeURIComponent(detail.authorView.anonId)}`,
      });
    }
  },
});
