import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  bindAnonymousContentPageGuard,
  requireAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';
import { getAnonymousToken, hasAnonToken } from '../../../services/treehole';
import {
  genderText,
  getBottleProfile,
  matchBottleCard,
  openMatchChat,
  setMatchPool,
  type BottleCardVo,
  type BottleMatchQuery,
} from '../../../services/bottle';

const MBTI_OPTIONS = [
  '不限', 'ISTJ', 'ISFJ', 'INFJ', 'INTJ',
  'ISTP', 'ISFP', 'INFP', 'INTP',
  'ESTP', 'ESFP', 'ENFP', 'ENTP',
  'ESTJ', 'ESFJ', 'ENFJ', 'ENTJ',
];

interface CardView {
  anonId: string;
  nickname: string;
  avatarText: string;
  genderLabel: string;
  school: string;
  mbti: string;
  tags: string[];
}

function toCardView(card: BottleCardVo | null): CardView | null {
  if (!card) return null;
  return {
    anonId: card.anonId,
    nickname: card.nickname || '匿名同学',
    avatarText: card.avatar || '🌊',
    genderLabel: genderText(card.gender),
    school: card.school || '',
    mbti: card.mbti || '',
    tags: card.tags || [],
  };
}

interface GenderOption {
  value: '' | 'male' | 'female';
  label: string;
}

const GENDER_OPTIONS: GenderOption[] = [
  { value: '', label: '不限' },
  { value: 'male', label: '男' },
  { value: 'female', label: '女' },
];

Page({
  data: {
    ...themePageInitData(),
    isInPool: false,
    myCard: null as CardView | null,
    genderOptions: GENDER_OPTIONS,
    genderIndex: 0,
    school: '',
    mbtiOptions: MBTI_OPTIONS,
    mbtiIndex: 0,
    tagOptions: [] as string[],
    selectedTag: '',
    matching: false,
    toggling: false,
    matchedCard: null as CardView | null,
    matchedTagText: '',
    matchScore: 0,
    loaded: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentPageGuard(this);
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    if (!(await requireAnonymousContentVisibility())) return;
    if (!hasAnonToken()) {
      try {
        await getAnonymousToken();
      } catch {
        return;
      }
    }
    await this.loadProfile();
  },

  async loadProfile() {
    try {
      const resp = await getBottleProfile();
      const card = toCardView(resp.card);
      const tagOptions = card ? card.tags : [];
      const selectedTag = tagOptions.includes(this.data.selectedTag) ? this.data.selectedTag : '';
      this.setData({
        isInPool: !!resp.isInPool,
        myCard: card,
        tagOptions,
        selectedTag,
        loaded: true,
      });
    } catch {
      this.setData({ loaded: true });
    }
  },

  async togglePool() {
    if (this.data.toggling) return;
    this.setData({ toggling: true });
    try {
      const next = !this.data.isInPool;
      const resp = await setMatchPool(next);
      this.setData({ isInPool: !!resp.isInPool, myCard: toCardView(resp.card) });
      wx.showToast({ title: next ? '已加入匹配池' : '已退出匹配池', icon: 'none' });
    } catch {
      /* anonRequest 已提示 */
    } finally {
      this.setData({ toggling: false });
    }
  },

  onGenderChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ genderIndex: Number(e.detail.value) || 0 });
  },

  onSchoolInput(e: WechatMiniprogram.Input) {
    this.setData({ school: e.detail.value || '' });
  },

  onMbtiChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ mbtiIndex: Number(e.detail.value) || 0 });
  },

  pickTag(e: WechatMiniprogram.TouchEvent) {
    const tag = e.currentTarget.dataset.tag as string;
    this.setData({ selectedTag: tag === this.data.selectedTag ? '' : tag });
  },

  async startMatch() {
    if (this.data.matching) return;
    if (!this.data.isInPool) {
      wx.showToast({ title: '请先开启匹配池', icon: 'none' });
      return;
    }
    const query: BottleMatchQuery = {};
    const gender = this.data.genderOptions[this.data.genderIndex];
    if (gender && gender.value) query.gender = gender.value;
    const school = this.data.school.trim();
    if (school) query.school = school;
    const mbti = this.data.mbtiOptions[this.data.mbtiIndex];
    if (mbti && mbti !== '不限') query.mbti = mbti;
    if (this.data.selectedTag) query.tag = this.data.selectedTag;

    this.setData({ matching: true, matchedCard: null });
    try {
      const resp = await matchBottleCard(query);
      this.setData({
        matchedCard: toCardView(resp.card),
        matchedTagText: (resp.matchedTags || []).join('、'),
        matchScore: resp.matchScore || 0,
      });
    } catch {
      /* 无匹配对象等已由 anonRequest toast */
    } finally {
      this.setData({ matching: false });
    }
  },

  async openChat() {
    const card = this.data.matchedCard;
    if (!card) return;
    try {
      await openMatchChat(card.anonId);
      wx.navigateTo({
        url: `/pages/bottle/chat/index?peerAnonId=${encodeURIComponent(card.anonId)}&nickname=${encodeURIComponent(card.nickname)}`,
      });
    } catch {
      /* anonRequest 已提示 */
    }
  },

  openCard() {
    const card = this.data.matchedCard;
    if (card) {
      wx.navigateTo({ url: `/pages/bottle/card/index?anonId=${encodeURIComponent(card.anonId)}` });
    }
  },
});
