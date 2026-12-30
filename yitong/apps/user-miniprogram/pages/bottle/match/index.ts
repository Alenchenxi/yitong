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
  abortBottleMatch,
  createBottleMatchChat,
  expandBottleMatch,
  genderText,
  getBottleMatchConfig,
  getBottleMatchState,
  getBottleProfile,
  initBottleMatch,
  matchBottleCard,
  openMatchChat,
  setMatchPool,
  startBottleMatch,
  type BottleCardVo,
  type BottleMatchConfig,
  type BottleMatchExam,
  type BottleMatchExamOption,
  type BottleMatchQuery,
  type BottleMatchStateVo,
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
  avatarUrl: string;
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
    avatarUrl: /^\/assets\//.test(card.avatar || '') ? card.avatar || '' : '',
    avatarText: (card.nickname || '').slice(0, 1) || '匿',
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

type FlowPhase = 'idle' | 'exam' | 'init' | 'searching' | 'matched' | 'failed' | 'aborted';

Page({
  data: {
    ...themePageInitData(),
    // ===== 匹配池（保留既有入口，不回归）=====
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
    // ===== 快问快答匹配流程 =====
    flowPhase: 'idle' as FlowPhase,
    flowBusy: false,
    flowConfigLoaded: false,
    examTotal: 0,
    examIndex: 0,
    progressText: '',
    currentQuestion: '',
    currentOptions: [] as BottleMatchExamOption[],
    countdown: 0,
    questionSeconds: 5,
    flowGender: '' as '' | 'male' | 'female',
    flowTargetGroupId: '',
    flowUsedFree: false,
    flowCostBeans: 0,
    flowFreeChance: 0,
    flowStateText: '',
    flowPeer: null as CardView | null,
    flowExpandText: '',
    flowFailText: '',
    flowCostTip: '',
    expandFlyCard: 1,
    expandBeans: 50,
    searchTtlSec: 30,
  },

  themeUnsubscribe: null as (() => void) | null,
  countdownTimer: null as ReturnType<typeof setInterval> | null,
  pollTimer: null as ReturnType<typeof setInterval> | null,
  pollBusy: false,
  flowExams: [] as BottleMatchExam[],
  flowAnswers: {} as Record<string, string>,
  flowRecordId: '',
  flowGenderValue: '' as '' | 'male' | 'female',
  flowTargetGroup: '',
  pendingAutoFlow: false,

  onLoad(options: { flow?: string; gender?: string; targetGroupId?: string }) {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentPageGuard(this);
    bindSocialModulePageGuard(this);
    const genderRaw = options.gender ? decodeURIComponent(options.gender) : '';
    const targetRaw = options.targetGroupId ? decodeURIComponent(options.targetGroupId) : '';
    this.flowGenderValue = genderRaw === 'male' || genderRaw === 'female' ? genderRaw : '';
    this.flowTargetGroup = targetRaw;
    this.pendingAutoFlow = options.flow === '1';
    this.setData({
      flowGender: this.flowGenderValue,
      flowTargetGroupId: targetRaw,
    });
  },

  onUnload() {
    this.clearTimers();
    void this.abortIfActive();
    unbindAnonymousContentVisibility(this);
    unbindSocialModuleVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  onHide() {
    this.clearTimers();
    if (this.data.flowPhase === 'searching' || this.data.flowPhase === 'init') {
      void this.cancelFlow();
    } else if (this.data.flowPhase === 'exam') {
      this.flowAnswers = {};
      this.setData({
        flowPhase: 'idle',
        currentOptions: [],
        currentQuestion: '',
        progressText: '',
        countdown: 0,
      });
    }
  },

  async onShow() {
    if (!(await requireAnonymousContentVisibility())) return;
    if (!(await requireSocialModuleVisibility())) return;
    if (!hasAnonToken()) {
      try {
        await getAnonymousToken();
      } catch {
        return;
      }
    }
    await this.loadProfile();
    if (this.pendingAutoFlow) {
      this.pendingAutoFlow = false;
      await this.openFlow();
    }
  },

  clearTimers() {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  },

  async abortIfActive() {
    const recordId = this.flowRecordId;
    const phase = this.data.flowPhase;
    if (recordId && (phase === 'searching' || phase === 'init')) {
      try {
        await abortBottleMatch(recordId);
      } catch {
        /* 离开页面取消失败不阻塞 */
      }
    }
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

  // ===== 匹配池同步匹配（保留）=====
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

  // ===== 快问快答匹配流程 =====
  goBeforeMatch() {
    if (this.data.flowPhase === 'searching' || this.data.flowPhase === 'exam') {
      wx.showToast({ title: '当前正在匹配中，请先取消', icon: 'none' });
      return;
    }
    const gender = this.data.flowGender;
    const targetGroup = this.data.flowTargetGroupId;
    wx.navigateTo({
      url: `/pages/bottle/before-match/index?gender=${encodeURIComponent(gender)}&targetGroupId=${encodeURIComponent(targetGroup)}`,
    });
  },

  async loadFlowConfig() {
    if (this.flowExams.length > 0) return true;
    try {
      const cfg: BottleMatchConfig = await getBottleMatchConfig({
        ...(this.flowGenderValue ? { gender: this.flowGenderValue } : {}),
        ...(this.flowTargetGroup ? { targetGroupId: this.flowTargetGroup } : {}),
      });
      this.flowExams = cfg.exams || [];
      this.setData({
        flowConfigLoaded: true,
        examTotal: this.flowExams.length,
        questionSeconds: cfg.questionDurationSec || 5,
        expandFlyCard: cfg.expandCost.flyCard,
        expandBeans: cfg.expandCost.beans,
        searchTtlSec: cfg.searchTtlSec || 30,
        flowFreeChance: cfg.freeChance,
        flowCostTip:
          cfg.freeChance > 0
            ? `今日还有 ${cfg.freeChance} 次免费匹配机会`
            : `本次匹配将消耗 ${cfg.heidouCost} 校园豆（当前 ${cfg.beanBalance} 豆）`,
      });
      return this.flowExams.length > 0;
    } catch {
      return false;
    }
  },

  async openFlow() {
    if (this.data.flowBusy) return;
    this.setData({ flowBusy: true });
    const ok = await this.loadFlowConfig();
    if (!ok) {
      this.setData({ flowBusy: false });
      wx.showToast({ title: '匹配配置加载失败，请重试', icon: 'none' });
      return;
    }
    this.flowAnswers = {};
    this.flowRecordId = '';
    this.setData({
      flowBusy: false,
      flowPhase: 'exam',
      flowPeer: null,
      flowFailText: '',
      flowExpandText: '',
      flowUsedFree: false,
      flowCostBeans: 0,
      flowStateText: '',
    });
    this.showQuestion(0);
  },

  showQuestion(index: number) {
    this.clearCountdown();
    const questions = this.flowExams;
    if (index >= questions.length) {
      void this.submitAnswers();
      return;
    }
    const q = questions[index];
    if (!q) {
      void this.submitAnswers();
      return;
    }
    const seconds = q.seconds || this.data.questionSeconds || 5;
    this.setData({
      examIndex: index,
      progressText: `${index + 1}/${questions.length}`,
      currentQuestion: q.question,
      currentOptions: q.options || [],
      countdown: seconds,
      questionSeconds: seconds,
    });
    this.countdownTimer = setInterval(() => {
      const next = this.data.countdown - 1;
      if (next <= 0) {
        this.clearCountdown();
        const options = this.data.currentOptions;
        const fallback = options.length > 0 && options[0] ? options[0].key : '';
        if (fallback) this.recordAnswer(fallback);
      } else {
        this.setData({ countdown: next });
      }
    }, 1000);
  },

  clearCountdown() {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  },

  chooseOption(e: WechatMiniprogram.TouchEvent) {
    const key = e.currentTarget.dataset.key as string;
    if (!key || this.data.flowPhase !== 'exam') return;
    this.clearCountdown();
    this.recordAnswer(key);
  },

  recordAnswer(key: string) {
    const q = this.flowExams[this.data.examIndex];
    if (q) this.flowAnswers[q.id] = key;
    const next = this.data.examIndex + 1;
    if (next < this.flowExams.length) {
      this.showQuestion(next);
    } else {
      void this.submitAnswers();
    }
  },

  async submitAnswers() {
    if (this.data.flowPhase === 'init' && this.data.flowBusy) return;
    this.clearTimers();
    this.setData({ flowPhase: 'init', flowBusy: true, flowStateText: '正在提交快问快答…' });
    const requestId = `mt_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
    try {
      const record = await initBottleMatch({
        answers: this.flowAnswers,
        ...(this.flowGenderValue ? { gender: this.flowGenderValue } : {}),
        ...(this.flowTargetGroup ? { targetGroupId: this.flowTargetGroup } : {}),
        requestId,
      });
      this.flowRecordId = record.recordId;
      this.setData({
        flowUsedFree: !!record.usedFree,
        flowCostBeans: record.costBeans || 0,
        flowFreeChance: record.freeChance === undefined ? this.data.flowFreeChance : record.freeChance,
        flowPhase: 'searching',
        flowStateText: '正在为你寻找同频的同学…',
        flowBusy: false,
      });
      await this.requestStart(record.recordId);
    } catch {
      this.setData({
        flowBusy: false,
        flowPhase: 'failed',
        flowFailText: '发起匹配失败，请检查余额后重试',
      });
    }
  },

  async requestStart(recordId: string) {
    try {
      const state = await startBottleMatch(recordId);
      this.handleState(state);
    } catch {
      this.setData({
        flowBusy: false,
        flowPhase: 'failed',
        flowFailText: '开始匹配失败，请重试',
      });
    }
  },

  handleState(state: BottleMatchStateVo) {
    this.flowRecordId = state.recordId || this.flowRecordId;
    this.setData({
      flowUsedFree: !!state.usedFree,
      flowCostBeans: state.costBeans || 0,
      flowBusy: false,
    });
    if (state.state === 'MATCHED') {
      this.clearTimers();
      this.setData({
        flowPhase: 'matched',
        flowPeer: toCardView(state.peer),
        flowStateText: '匹配成功',
      });
      return;
    }
    if (state.state === 'SEARCHING' || state.state === 'INIT') {
      this.setData({
        flowPhase: 'searching',
        flowStateText: state.expanded ? '正在跨校扩大范围匹配…' : '正在为你寻找同频的同学…',
      });
      this.startPolling();
      return;
    }
    this.clearTimers();
    if (state.state === 'ABORTED') {
      this.setData({ flowPhase: 'aborted', flowFailText: '已取消匹配' });
    } else {
      this.setData({
        flowPhase: 'failed',
        flowFailText:
          state.state === 'EXPIRED'
            ? '本时段暂未匹配到合适的同学，可重试或扩大匹配范围'
            : '匹配暂时失败，可重试或扩大匹配范围',
      });
    }
  },

  startPolling() {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.pollState();
    }, 1000);
  },

  async pollState() {
    if (this.pollBusy || !this.flowRecordId) return;
    if (this.data.flowPhase !== 'searching') return;
    this.pollBusy = true;
    try {
      const state = await getBottleMatchState(this.flowRecordId);
      this.handleState(state);
    } catch {
      /* 轮询失败下次继续 */
    } finally {
      this.pollBusy = false;
    }
  },

  async retryFlow() {
    if (this.data.flowBusy) return;
    if (Object.keys(this.flowAnswers).length === 0) {
      await this.openFlow();
      return;
    }
    this.clearTimers();
    this.setData({
      flowBusy: true,
      flowPhase: 'init',
      flowStateText: '重新发起匹配…',
      flowFailText: '',
      flowPeer: null,
    });
    const requestId = `mt_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
    try {
      const record = await initBottleMatch({
        answers: this.flowAnswers,
        ...(this.flowGenderValue ? { gender: this.flowGenderValue } : {}),
        ...(this.flowTargetGroup ? { targetGroupId: this.flowTargetGroup } : {}),
        requestId,
      });
      this.flowRecordId = record.recordId;
      this.setData({
        flowUsedFree: !!record.usedFree,
        flowCostBeans: record.costBeans || 0,
        flowPhase: 'searching',
        flowStateText: '正在为你寻找同频的同学…',
        flowBusy: false,
      });
      await this.requestStart(record.recordId);
    } catch {
      this.setData({ flowBusy: false, flowPhase: 'failed', flowFailText: '重新匹配失败，请稍后再试' });
    }
  },

  async expandScope() {
    if (this.data.flowBusy || !this.flowRecordId) return;
    this.setData({ flowBusy: true });
    const requestId = `ex_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
    try {
      const resp = await expandBottleMatch(this.flowRecordId, requestId);
      const usedText =
        resp.usedAsset === 'FLY_CARD'
          ? `已消耗 ${this.data.expandFlyCard} 张飞行卡扩大匹配范围`
          : `已消耗 ${this.data.expandBeans} 校园豆扩大匹配范围`;
      this.setData({ flowExpandText: usedText });
      wx.showToast({ title: usedText, icon: 'none' });
      this.handleState(resp);
    } catch {
      /* anonRequest 已提示（如余额不足 / 状态不允许） */
      this.setData({ flowBusy: false });
    }
  },

  async cancelFlow() {
    this.clearTimers();
    const recordId = this.flowRecordId;
    this.flowRecordId = '';
    this.setData({
      flowPhase: 'idle',
      flowPeer: null,
      flowFailText: '',
      flowExpandText: '',
      flowBusy: false,
    });
    if (recordId) {
      try {
        await abortBottleMatch(recordId);
      } catch {
        /* 已匹配/已结束不阻塞 */
      }
    }
  },

  async openFlowChat() {
    if (this.data.flowBusy || !this.flowRecordId) return;
    this.setData({ flowBusy: true });
    try {
      const resp = await createBottleMatchChat(this.flowRecordId);
      const nickname = resp.card && resp.card.nickname ? resp.card.nickname : this.data.flowPeer ? this.data.flowPeer.nickname : '匿名同学';
      wx.navigateTo({
        url: `/pages/bottle/chat/index?peerAnonId=${encodeURIComponent(resp.peerAnonId)}&nickname=${encodeURIComponent(nickname)}`,
      });
    } catch {
      /* anonRequest 已提示 */
    } finally {
      this.setData({ flowBusy: false });
    }
  },

  openFlowPeerCard() {
    const peer = this.data.flowPeer;
    if (peer) {
      wx.navigateTo({ url: `/pages/bottle/card/index?anonId=${encodeURIComponent(peer.anonId)}` });
    }
  },

  goFly() {
    wx.navigateTo({ url: '/pages/bottle/fly-group/index' });
  },

  goAccount() {
    wx.navigateTo({ url: '/pages/bottle/account/index' });
  },

  // P24-06 会员续费入口（匹配池 VIP 折扣由后端 isVipActive 判定）
  goVip() {
    wx.navigateTo({ url: '/pages/settings/member/index' });
  },
});
