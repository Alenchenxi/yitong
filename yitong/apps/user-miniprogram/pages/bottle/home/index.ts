import type { AppInstance } from '../../../app';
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
import {
  BOTTLE_CHANNELS,
  channelLabel,
  createBottle,
  genderText,
  getBottleProfile,
  getBottleTasks,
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
  type BottleTaskVo,
} from '../../../services/bottle';
import { getAnonymousToken, hasAnonToken } from '../../../services/treehole';
import { getMyCredential } from '../../../services/auth';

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

interface PickedView extends BottlePickResp {
  channelText: string;
  timeText: string;
  authorView: AuthorView | null;
}

interface TaskView {
  code: string;
  name: string;
  description: string;
  rewardText: string;
  statusText: string;
}

interface FaqItem {
  q: string;
  a: string;
}

// 首页静态 FAQ（对齐逆向 FAQ 区块；不依赖后端新字段）
const BOTTLE_FAQ: FaqItem[] = [
  { q: '捞瓶为什么要先扔一个瓶子？', a: '至少先扔一个瓶子，才能开启捞瓶权限，让海里一直有新的心事可捞。' },
  { q: '收下瓶子后对方会知道我是谁吗？', a: '不会。瓶聊全程使用匿名身份，只有双方同意解锁或付费永久解冻后才会看到真实资料。' },
  { q: '秋波暗号会被别人看到我的身份吗？', a: '不会。搜索和收到秋波只展示暗号（FROM / TO），不会展示头像、昵称、学校或 MBTI。' },
  { q: '校园豆可以用来做什么？', a: '校园豆可用于漂流瓶匹配、扩大匹配范围、兑换飞行卡、发送秋波与永久解冻等站内功能，不可提现。' },
  { q: '遇到违规内容怎么办？', a: '可在瓶子、瓶聊或秋波记录中直接举报，平台会按内容安全规则审核处理。' },
];

function computeDegree(card: BottleCardVo | null): number {
  if (!card) return 0;
  let score = 0;
  if (card.avatar) score += 20;
  if (card.gender) score += 15;
  if (card.school) score += 20;
  if (card.mbti) score += 20;
  const tagCount = (card.tags || []).length;
  if (tagCount >= 3) score += 15;
  else if (tagCount > 0) score += 8;
  if (card.moodState) score += 10;
  return Math.min(100, score);
}

function toTaskView(task: BottleTaskVo): TaskView {
  let statusText = '去完成';
  if (task.claimed) statusText = '已领取';
  else if (task.done) statusText = '待领取';
  else if (!task.claimable) statusText = '未完成';
  return {
    code: task.code,
    name: task.name,
    description: task.description,
    rewardText: `+${task.rewardBeans} 豆`,
    statusText,
  };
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
    // P26 首页补齐：我的标签 / 诚意度 / 任务 / FAQ / 证件认证说明 / 捞瓶门槛
    myTags: [] as string[],
    degree: 0,
    hasThrown: false,
    profileLoaded: false,
    tasks: [] as TaskView[],
    tasksLoaded: false,
    faqList: BOTTLE_FAQ,
    credentialTip: '参与游戏前须完成学生证件认证，提交证件信息等待审核',
    credentialLink: '去认证 ›',
    studentVerified: false,
    ruleModalVisible: false,
  },

  themeUnsubscribe: null as (() => void) | null,
  pickTimer: null as ReturnType<typeof setTimeout> | null,
  throwTimer: null as ReturnType<typeof setTimeout> | null,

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
    if (this.pickTimer) clearTimeout(this.pickTimer);
    if (this.throwTimer) clearTimeout(this.throwTimer);
  },

  async onShow() {
    if (!(await requireAnonymousContentVisibility())) return;
    if (!(await requireSocialModuleVisibility())) return;
    if (!(await this.ensureAnonToken())) return;
    void this.loadUnread();
    void this.loadProfile();
    void this.loadTasks();
    void this.loadCredentialStatus();
  },

  // P27 证件认证状态：studentVerified → 已认证；否则按最近一条 PENDING/REJECTED 提示
  async loadCredentialStatus() {
    try {
      const app = getApp<AppInstance>();
      if (!app.globalData.token) return;
      const res = await getMyCredential();
      const studentVerified = res.studentVerified === true;
      const latest = res.latest;
      let credentialTip = '参与游戏前须完成学生证件认证，提交证件信息等待审核';
      let credentialLink = '去认证 ›';
      if (studentVerified) {
        credentialTip = '已完成学生证件认证，校园身份认证已生效';
        credentialLink = '已认证 ›';
      } else if (latest && latest.status === 'PENDING') {
        credentialTip = '学生证件认证审核中，请耐心等待';
        credentialLink = '查看 ›';
      } else if (latest && latest.status === 'REJECTED') {
        credentialTip = latest.reason ? `证件认证未通过：${latest.reason}` : '证件认证未通过，请修改后重新提交';
        credentialLink = '重新提交 ›';
      }
      this.setData({ studentVerified, credentialTip, credentialLink });
    } catch {
      /* 未登录或接口失败时保留默认状态，不影响主流程 */
    }
  },

  async loadProfile() {
    try {
      const resp = await getBottleProfile();
      const card = resp.card || null;
      const tags = card && card.tags ? card.tags.slice(0, 8) : [];
      this.setData({
        myTags: tags,
        degree: computeDegree(card),
        hasThrown: !!resp.hasThrown,
        profileLoaded: true,
      });
    } catch {
      this.setData({ profileLoaded: true });
    }
  },

  async loadTasks() {
    const app = getApp<AppInstance>();
    if (!app.globalData.token) {
      this.setData({ tasksLoaded: true });
      return;
    }
    try {
      const resp = await getBottleTasks();
      const list = (resp.list || []).slice(0, 5).map(toTaskView);
      this.setData({ tasks: list, tasksLoaded: true });
    } catch {
      this.setData({ tasksLoaded: true });
    }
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
        hasThrown: true,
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
    // P26 捞瓶前置门槛（对齐逆向）：至少先扔一个瓶子，才能开启捞瓶权限
    if (!this.data.hasThrown) {
      this.setData({ ruleModalVisible: true });
      return;
    }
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
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (msg.indexOf('先扔一个') >= 0) {
        this.setData({ ruleModalVisible: true });
      }
      /* 无瓶子等错误已由 anonRequest toast */
    } finally {
      this.setData({ picking: false });
    }
  },

  closeRuleModal() {
    this.setData({ ruleModalVisible: false });
  },

  noop() {
    /* 阻止弹层点击冒泡关闭 */
  },

  goThrowFromRule() {
    this.setData({ ruleModalVisible: false, showThrowForm: true });
  },

  goProfileEdit() {
    wx.navigateTo({ url: '/pages/profile/edit/index' });
  },

  goCredential() {
    wx.navigateTo({ url: '/pages/settings/credential/index' });
  },

  goHelp() {
    wx.navigateTo({ url: '/pages/help/faq/index' });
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
