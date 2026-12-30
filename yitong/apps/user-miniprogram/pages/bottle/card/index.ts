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
import { getAnonymousToken, getAnonId, hasAnonToken } from '../../../services/treehole';
import {
  genderText,
  getBottleCard,
  getBottleProfile,
  type BottleCardVo,
} from '../../../services/bottle';

interface CardView {
  anonId: string;
  nickname: string;
  avatarUrl: string;
  avatarText: string;
  genderLabel: string;
  school: string;
  mbti: string;
  moodState: string;
  tags: string[];
  personalityTags: string[];
  interestTags: string[];
}

function toView(card: BottleCardVo | null): CardView | null {
  if (!card) return null;
  return {
    anonId: card.anonId,
    nickname: card.nickname || '匿名同学',
    avatarUrl: /^\/assets\//.test(card.avatar || '') ? card.avatar || '' : '',
    avatarText: (card.nickname || '').slice(0, 1) || '匿',
    genderLabel: genderText(card.gender),
    school: card.school || '',
    mbti: card.mbti || '',
    moodState: card.moodState || '',
    tags: card.tags || [],
    personalityTags: card.personalityTags || [],
    interestTags: card.interestTags || [],
  };
}

Page({
  data: {
    ...themePageInitData(),
    targetAnonId: '',
    isSelf: false,
    card: null as CardView | null,
    loading: true,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad(options: { anonId?: string }) {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentPageGuard(this);
    bindSocialModulePageGuard(this);
    const target = options.anonId ? decodeURIComponent(options.anonId) : '';
    this.setData({
      targetAnonId: target,
      isSelf: !target || target === getAnonId(),
    });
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
        this.setData({ loading: false });
        return;
      }
    }
    await this.loadCard();
  },

  async loadCard() {
    try {
      const card = this.data.targetAnonId
        ? await getBottleCard(this.data.targetAnonId)
        : (await getBottleProfile()).card;
      this.setData({ card: toView(card), loading: false });
    } catch {
      this.setData({ card: null, loading: false });
    }
  },

  goBack() {
    wx.navigateBack();
  },
});
