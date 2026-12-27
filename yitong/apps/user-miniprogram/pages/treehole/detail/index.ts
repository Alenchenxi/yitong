import type { AppInstance } from '../../../app';
import {
  getAnonymousToken,
  getPost,
  hasAnonToken,
  getAnonId,
  toggleAnonPostLike,
  reportAnonPost,
  blockAnon,
  deleteAnonPost,
  listAnonComments,
  listAnonCommentReplies,
  createAnonComment,
  toggleAnonCommentLike,
  deleteAnonComment,
  reportAnonComment,
  getAnonPostAdmireInfo,
  admireAnonPost,
  getAnonCommentAdmireInfo,
  admireAnonComment,
  type AnonPostVo,
  type AnonCommentVo,
  type AnonCommentSort,
  type AnonPostAdmireInfoVo,
  type AnonPostAdmirerVo,
  type AnonCommentAdmireInfoVo,
  type AnonCommentAdmirerVo,
} from '../../../services/treehole';
import { uploadImages } from '../../../services/upload';
import { formatTime } from '../../../utils/auth';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  bindAnonymousContentPageGuard,
  requireAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';
import { isSinglePageMode } from '../../../utils/single-page';
import { reportShareTask } from '../../../services/points';
import { getPointsSummary } from '../../../services/points';
import { checkFavorite, toggleFavorite } from '../../../services/favorite';
import type { ReportSheetInstance, ReportSubmitDetail } from '../../../services/report';

// P24-10 评论视图：顶层评论带 replies 预览/回复分页态；回复为二级项
type AnonCommentView = Omit<AnonCommentVo, 'replies'> & {
  replies: AnonCommentView[];
  timeText: string;
  anonShort: string;
  isMine: boolean;
  replyToName: string; // 回复对象展示名（匿名昵称，兜底 anonId 前 8 位）
  replyPage: number; // 下一次展开回复要拉的页码（1=尚未展开完整回复）
  replyLoading: boolean;
};

interface ReplyTarget {
  parentId: string;
  replyToId?: string;
  nickname: string;
}

const MAX_COMMENT_IMAGES = 9;
const MAX_COMMENT_IMAGE_SIZE = 5 * 1024 * 1024;
// P24 匿名帖校园豆赞赏预设档位（对齐 P7 赞赏弹层）
const ADMIRE_PRESETS = [20, 66, 99, 233];

// 赞赏名单视图（仅匿名昵称/头像，预计算文案避免 WXML 方法调用）
type AnonAdmirerView = AnonPostAdmirerVo & {
  avatarText: string;
  amountText: string;
  timeText: string;
};

type AdmireListItem = AnonPostAdmirerVo | AnonCommentAdmirerVo;

function toAdmirerView(item: AdmireListItem): AnonAdmirerView {
  const nickname = item.nickname || '匿名同学';
  return {
    ...item,
    nickname,
    avatar: item.avatar ?? null,
    avatarText: nickname.slice(0, 1) || '匿',
    amountText: `${item.amount} 校园豆`,
    timeText: formatTime(item.createdAt),
  };
}

function buildAdmireActionText(total: number, admired: boolean): string {
  if (admired) return `已赞赏 ${total}`;
  return total > 0 ? `赞赏 ${total}` : '赞赏';
}

function buildAdmireSummaryText(count: number, total: number): string {
  return count > 0 ? `${count} 人已赞赏 · 共 ${total} 校园豆` : '';
}

function toCommentView(c: AnonCommentVo): AnonCommentView {
  const myAnonId = getAnonId() ?? '';
  return {
    ...c,
    content: c.content ?? '',
    images: c.images ?? [],
    parentId: c.parentId ?? null,
    replyToAnonId: c.replyToAnonId ?? null,
    replyToNickname: c.replyToNickname ?? null,
    deleted: c.deleted === true,
    replyCount: c.replyCount ?? 0,
    admireCount: c.admireCount ?? 0,
    admireTotal: c.admireTotal ?? 0,
    admired: c.admired === true,
    replies: (c.replies ?? []).map(toCommentView),
    timeText: formatTime(c.createdAt),
    anonShort: c.authorAnonId.slice(0, 8),
    isMine: !!myAnonId && c.authorAnonId === myAnonId,
    replyToName: c.replyToNickname ?? (c.replyToAnonId ? c.replyToAnonId.slice(0, 8) : ''),
    replyPage: 1,
    replyLoading: false,
  };
}

Page({
  data: {
    ...themePageInitData(),
    id: '',
    post: null as (AnonPostVo & { timeText: string; updatedText: string; anonShort: string }) | null,
    isAuthor: false, // 当前匿名态是否为帖子作者
    loading: false,
    // 评论（P24-10：顶层聚合 + 二级回复 + 图片 + 排序 + 软删占位）
    comments: [] as AnonCommentView[],
    commentPage: 1,
    commentTotal: 0,
    hasMoreComments: true,
    loadingComments: false,
    commentSort: 'time_desc' as AnonCommentSort, // P26 三态：热门 hot / 正序 time_asc / 倒序 time_desc（兼容 latest）
    commentText: '',
    commentImages: [] as string[], // 待上传本地图片（≤9）
    sendingComment: false,
    commentFocus: false, // focus=1 落地时聚焦评论区输入条
    anchorId: '', // P27 评论赞赏通知定位高亮评论 id
    bodyScrollTop: 0, // 几何隔离 scroll-view 滚动定位
    reply: null as ReplyTarget | null,
    needAnon: false, // 无 anonToken 时显示匿名引导（不再静默签发）
    singlePage: false, // 朋友圈单页模式（scene 1154）：展示兜底引导
    favorited: false, // P24-10 收藏（复用 Favorite targetType=anon_post，库内仅存 userId→anonPostId）
    reportSheetVisible: false, // P13 返工：举报弹层打开时隐藏底部原生输入栏
    // P24 开放评论 + 匿名帖赞赏
    commentEnabled: true, // 作者允许评论（false 时隐藏/禁用输入与回复按钮并提示）
    admireCount: 0,
    admireTotal: 0,
    admired: false,
    admirers: [] as AnonAdmirerView[],
    admireSummaryText: '',
    admireActionText: '赞赏',
    admireSheetVisible: false,
    admireWallVisible: false,
    admirePresets: ADMIRE_PRESETS,
    selectedAdmireIndex: 0, // -1 = 自定义金额
    customAdmireValue: '',
    admireBalance: 0,
    admireBalanceLoaded: false,
    admireBalanceText: '',
    admiring: false,
    // P26 评论级赞赏（目标评论 id + 弹层/名单态）
    commentAdmireTargetId: '',
    commentAdmireSheetVisible: false,
    commentAdmireWallVisible: false,
    selectedCommentAdmireIndex: 0,
    customCommentAdmireValue: '',
    commentAdmireBalance: 0,
    commentAdmireBalanceLoaded: false,
    commentAdmireBalanceText: '',
    commentAdmiring: false,
    commentAdmirers: [] as AnonAdmirerView[],
    commentAdmireSummaryText: '',
    commentAdmireCount: 0,
    commentAdmireTotal: 0,
  },

  themeUnsubscribe: null as (() => void) | null,
  anchorCommentId: '', // 通知带 commentId 进入时待定位的评论 id
  currentScrollTop: 0,
  commentSeq: 0, // 排序切换请求序号，防旧请求回写
  admireRequestId: '', // 赞赏幂等键（同笔提交重试复用；金额/目标变更或成功后重置）
  commentAdmireRequestId: '', // P26 评论赞赏幂等键
  pendingReport: null as { type: 'post' } | { type: 'comment'; commentId: string } | null,

  async onLoad(query: Record<string, string | undefined>) {
    this.themeUnsubscribe = bindThemePage(this);
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    if (isSinglePageMode()) {
      this.setData({ singlePage: true });
      return;
    }
    if (!await requireAnonymousContentVisibility()) return;
    bindAnonymousContentPageGuard(this);
    const id = query.id ?? '';
    const focus = query.focus === '1';
    this.anchorCommentId = query.commentId ?? '';
    this.setData({ id, commentFocus: focus });
    // 无 anonToken 时引导用户显式初始化匿名身份（转发落地 / 评论都需要）
    if (hasAnonToken()) {
      this.load();
    } else {
      this.setData({ needAnon: true });
    }
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  // 显式初始化匿名身份：requireAuth 换 user token → 签发 anonToken → 加载正文与评论
  async initAnon() {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    try {
      await getAnonymousToken();
      this.setData({ needAnon: false });
      await this.load();
    } catch {
      /* toast 已内置 */
    }
  },

  async load() {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    if (!this.data.id) {
      wx.showToast({ title: '帖子不存在', icon: 'none' });
      return;
    }
    this.setData({ loading: true });
    try {
      const [post, favorite, admire] = await Promise.all([
        getPost(this.data.id),
        checkFavorite('anon_post', this.data.id).catch(() => null),
        getAnonPostAdmireInfo(this.data.id).catch(() => null),
      ]);
      const isUpdated = !!post.updatedAt && post.updatedAt !== post.createdAt;
      this.setData({
        post: {
          ...post,
          allowComment: post.allowComment !== false,
          timeText: formatTime(post.createdAt),
          updatedText: isUpdated && post.updatedAt ? formatTime(post.updatedAt) : '', // CR-008 所有人可见更新时间
          anonShort: post.anonId.slice(0, 10),
        },
        favorited: favorite?.favorited ?? false,
        isAuthor: getAnonId() === post.anonId,
        commentEnabled: post.allowComment !== false,
      });
      this.applyAdmireInfo(admire);
      await this.loadComments(1);
      // P27 评论赞赏通知锚点：首屏评论加载后定位/展开/高亮评论（缺失则静默兜底）
      if (this.anchorCommentId) {
        const targetId = this.anchorCommentId;
        this.anchorCommentId = '';
        await this.locateAnchor(targetId);
      }
    } catch {
      /* toast */
    } finally {
      this.setData({ loading: false });
    }
  },

  // P24 匿名帖赞赏：刷新赞赏信息（人数/累计/已赞/匿名名单）
  async loadAdmire() {
    if (!this.data.id) return;
    try {
      const info = await getAnonPostAdmireInfo(this.data.id);
      this.applyAdmireInfo(info);
    } catch {
      /* 静默失败不影响正文 */
    }
  },

  applyAdmireInfo(info: AnonPostAdmireInfoVo | null) {
    if (!info) return;
    const count = info.count ?? 0;
    const total = info.total ?? 0;
    const admired = info.admired === true;
    this.setData({
      admireCount: count,
      admireTotal: total,
      admired,
      admirers: (info.list ?? []).map(toAdmirerView),
      admireSummaryText: buildAdmireSummaryText(count, total),
      admireActionText: buildAdmireActionText(total, admired),
    });
  },

  // 打开赞赏操作面板（底部普通布局面板，非 fixed，几何隔离不遮挡内容）
  openAdmireSheet() {
    const post = this.data.post;
    if (!post) return;
    if (this.data.isAuthor) {
      wx.showToast({ title: '不能给自己赞赏', icon: 'none' });
      return;
    }
    this.admireRequestId = '';
    this.setData({
      admireSheetVisible: true,
      admireWallVisible: false,
      commentAdmireSheetVisible: false,
      commentAdmireWallVisible: false,
      commentFocus: false,
      selectedAdmireIndex: 0,
      customAdmireValue: '',
      admireBalance: 0,
      admireBalanceLoaded: false,
      admireBalanceText: '',
    });
    getPointsSummary()
      .then((summary) => {
        if (!this.data.admireSheetVisible) return;
        const balance = summary?.balance ?? 0;
        this.setData({
          admireBalance: balance,
          admireBalanceLoaded: true,
          admireBalanceText: `当前校园豆：${balance}`,
        });
      })
      .catch(() => undefined);
  },

  closeAdmireSheet() {
    this.admireRequestId = '';
    this.setData({ admireSheetVisible: false });
  },

  selectAdmirePreset(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    if (!Number.isInteger(index) || index < 0 || index >= ADMIRE_PRESETS.length) return;
    this.admireRequestId = '';
    this.setData({ selectedAdmireIndex: index, customAdmireValue: '' });
  },

  onFocusCustomAdmire() {
    if (this.data.selectedAdmireIndex !== -1) {
      this.admireRequestId = '';
      this.setData({ selectedAdmireIndex: -1 });
    }
  },

  onCustomAdmireInput(e: WechatMiniprogram.Input) {
    const value = (e.detail.value ?? '').replace(/[^\d]/g, '');
    this.admireRequestId = '';
    this.setData({ selectedAdmireIndex: -1, customAdmireValue: value });
  },

  resolveAdmireAmount(): number {
    if (this.data.selectedAdmireIndex >= 0) {
      return ADMIRE_PRESETS[this.data.selectedAdmireIndex] ?? 0;
    }
    return parseInt(this.data.customAdmireValue, 10) || 0;
  },

  async confirmAdmire() {
    if (this.data.admiring) return;
    const post = this.data.post;
    if (!post) return;
    const amount = this.resolveAdmireAmount();
    if (!Number.isInteger(amount) || amount <= 0 || amount > 999999) {
      wx.showToast({ title: '请输入有效的校园豆数量', icon: 'none' });
      return;
    }
    if (this.data.admireBalanceLoaded && amount > this.data.admireBalance) {
      wx.showToast({ title: '校园豆不足', icon: 'none' });
      return;
    }
    this.setData({ admiring: true });
    try {
      if (!this.admireRequestId) {
        this.admireRequestId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      }
      const result = await admireAnonPost(this.data.id, amount, this.admireRequestId);
      this.admireRequestId = '';
      const summaryText = buildAdmireSummaryText(result.count, result.total);
      this.setData({
        admireSheetVisible: false,
        admireBalance: result.balance,
        admireBalanceLoaded: true,
        admireBalanceText: `当前校园豆：${result.balance}`,
        admireCount: result.count,
        admireTotal: result.total,
        admired: true,
        admireSummaryText: summaryText,
        admireActionText: buildAdmireActionText(result.total, true),
      });
      wx.showToast({ title: result.already ? '已赞赏' : '赞赏成功', icon: 'success' });
      void this.loadAdmire();
    } catch {
      /* 错误文案由 anonRequest 统一 toast（如校园豆不足） */
    } finally {
      this.setData({ admiring: false });
    }
  },

  openAdmireWall() {
    if (this.data.admireCount <= 0) return;
    this.admireRequestId = '';
    this.setData({
      admireWallVisible: true,
      admireSheetVisible: false,
      commentAdmireSheetVisible: false,
      commentAdmireWallVisible: false,
      commentFocus: false,
    });
    void this.loadAdmire();
  },

  closeAdmireWall() {
    this.setData({ admireWallVisible: false });
  },

  // ===== P26 评论级赞赏（对齐匿名帖赞赏：预设档位 + 自定义 + 幂等键 + 名单）=====

  buildCommentAdmireSummary(count: number, total: number): string {
    return count > 0 ? `${count} 人已赞赏 · 共 ${total} 校园豆` : '';
  },

  openCommentAdmire(e: WechatMiniprogram.TouchEvent) {
    const { id } = e.currentTarget.dataset as { id: string };
    const found = this.findComment(id);
    if (!found || found.view.deleted) return;
    if (found.view.isMine) {
      wx.showToast({ title: '不能给自己赞赏', icon: 'none' });
      return;
    }
    this.commentAdmireRequestId = '';
    this.setData({
      commentAdmireTargetId: id,
      commentAdmireSheetVisible: true,
      commentAdmireWallVisible: false,
      admireSheetVisible: false,
      admireWallVisible: false,
      commentFocus: false,
      selectedCommentAdmireIndex: 0,
      customCommentAdmireValue: '',
      commentAdmireBalance: 0,
      commentAdmireBalanceLoaded: false,
      commentAdmireBalanceText: '',
    });
    getPointsSummary()
      .then((summary) => {
        if (!this.data.commentAdmireSheetVisible) return;
        const balance = summary?.balance ?? 0;
        this.setData({
          commentAdmireBalance: balance,
          commentAdmireBalanceLoaded: true,
          commentAdmireBalanceText: `当前校园豆：${balance}`,
        });
      })
      .catch(() => undefined);
  },

  closeCommentAdmireSheet() {
    this.commentAdmireRequestId = '';
    this.setData({ commentAdmireSheetVisible: false });
  },

  selectCommentAdmirePreset(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    if (!Number.isInteger(index) || index < 0 || index >= ADMIRE_PRESETS.length) return;
    this.commentAdmireRequestId = '';
    this.setData({ selectedCommentAdmireIndex: index, customCommentAdmireValue: '' });
  },

  onFocusCustomCommentAdmire() {
    if (this.data.selectedCommentAdmireIndex !== -1) {
      this.commentAdmireRequestId = '';
      this.setData({ selectedCommentAdmireIndex: -1 });
    }
  },

  onCustomCommentAdmireInput(e: WechatMiniprogram.Input) {
    const value = (e.detail.value ?? '').replace(/[^\d]/g, '');
    this.commentAdmireRequestId = '';
    this.setData({ selectedCommentAdmireIndex: -1, customCommentAdmireValue: value });
  },

  resolveCommentAdmireAmount(): number {
    if (this.data.selectedCommentAdmireIndex >= 0) {
      return ADMIRE_PRESETS[this.data.selectedCommentAdmireIndex] ?? 0;
    }
    return parseInt(this.data.customCommentAdmireValue, 10) || 0;
  },

  applyCommentAdmireInfo(info: AnonCommentAdmireInfoVo | null) {
    if (!info) return;
    const count = info.count ?? 0;
    const total = info.total ?? 0;
    this.setData({
      commentAdmireCount: count,
      commentAdmireTotal: total,
      commentAdmirers: (info.list ?? []).map(toAdmirerView),
      commentAdmireSummaryText: this.buildCommentAdmireSummary(count, total),
    });
  },

  async loadCommentAdmireInfo(commentId: string) {
    try {
      const info = await getAnonCommentAdmireInfo(commentId);
      if (this.data.commentAdmireTargetId !== commentId) return;
      this.applyCommentAdmireInfo(info);
    } catch {
      /* 静默失败不影响评论列表 */
    }
  },

  async confirmCommentAdmire() {
    if (this.data.commentAdmiring) return;
    const commentId = this.data.commentAdmireTargetId;
    if (!commentId) return;
    const amount = this.resolveCommentAdmireAmount();
    if (!Number.isInteger(amount) || amount <= 0 || amount > 999999) {
      wx.showToast({ title: '请输入有效的校园豆数量', icon: 'none' });
      return;
    }
    if (this.data.commentAdmireBalanceLoaded && amount > this.data.commentAdmireBalance) {
      wx.showToast({ title: '校园豆不足', icon: 'none' });
      return;
    }
    this.setData({ commentAdmiring: true });
    try {
      if (!this.commentAdmireRequestId) {
        this.commentAdmireRequestId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      }
      const result = await admireAnonComment(commentId, amount, this.commentAdmireRequestId);
      this.commentAdmireRequestId = '';
      const found = this.findComment(commentId);
      const patch: Record<string, unknown> = {
        commentAdmireSheetVisible: false,
        commentAdmireBalance: result.balance,
        commentAdmireBalanceLoaded: true,
        commentAdmireBalanceText: `当前校园豆：${result.balance}`,
        commentAdmireCount: result.count,
        commentAdmireTotal: result.total,
        commentAdmireSummaryText: this.buildCommentAdmireSummary(result.count, result.total),
      };
      if (found) {
        patch[`${found.path}.admired`] = true;
        patch[`${found.path}.admireCount`] = result.count;
        patch[`${found.path}.admireTotal`] = result.total;
      }
      this.setData(patch);
      wx.showToast({ title: result.already ? '已赞赏' : '赞赏成功', icon: 'success' });
      void this.loadCommentAdmireInfo(commentId);
    } catch {
      /* 错误文案由 anonRequest 统一 toast（如校园豆不足） */
    } finally {
      this.setData({ commentAdmiring: false });
    }
  },

  openCommentAdmireWall(e: WechatMiniprogram.TouchEvent) {
    const { id } = e.currentTarget.dataset as { id: string };
    const found = this.findComment(id);
    if (!found || found.view.admireCount <= 0) return;
    this.commentAdmireRequestId = '';
    this.setData({
      commentAdmireTargetId: id,
      commentAdmireCount: found.view.admireCount,
      commentAdmireTotal: found.view.admireTotal,
      commentAdmireSummaryText: this.buildCommentAdmireSummary(found.view.admireCount, found.view.admireTotal),
      commentAdmireWallVisible: true,
      commentAdmireSheetVisible: false,
      admireSheetVisible: false,
      admireWallVisible: false,
      commentFocus: false,
    });
    void this.loadCommentAdmireInfo(id);
  },

  closeCommentAdmireWall() {
    this.setData({ commentAdmireWallVisible: false });
  },

  async loadComments(page: number) {
    if (this.data.loadingComments) return;
    if (!this.data.id) return;
    if (page > 1 && !this.data.hasMoreComments) return;
    const seq = this.commentSeq;
    this.setData({ loadingComments: true });
    try {
      const resp = await listAnonComments(this.data.id, page, 20, this.data.commentSort);
      if (seq !== this.commentSeq) return;
      const views = (resp.list ?? []).map(toCommentView);
      const merged = page === 1 ? views : [...this.data.comments, ...views];
      this.setData({
        comments: merged,
        commentPage: page,
        commentTotal: resp.total,
        hasMoreComments: merged.length < resp.total,
      });
    } catch {
      /* toast */
    } finally {
      if (seq === this.commentSeq) this.setData({ loadingComments: false });
    }
  },

  onReachBottom() {
    if (this.data.hasMoreComments) this.loadComments(this.data.commentPage + 1);
  },

  // ===== P27 评论锚点定位（通知评论赞赏 extraId=commentId 跳转）=====

  onBodyScroll(e: WechatMiniprogram.ScrollViewScroll) {
    this.currentScrollTop = e.detail.scrollTop;
  },

  // 在已加载顶层评论中查找目标；未命中时按当前排序翻页（最多 5 页），再展开未完整加载的回复
  async locateAnchor(commentId: string) {
    if (!commentId || !this.data.id) return;
    let found = this.findComment(commentId);
    let guard = 0;
    while (!found && this.data.hasMoreComments && guard < 5) {
      const nextPage = this.data.commentPage + 1;
      await this.loadComments(nextPage);
      found = this.findComment(commentId);
      guard += 1;
    }
    if (!found) {
      const threads = this.data.comments.slice();
      for (let i = 0; i < threads.length && !found; i += 1) {
        const thread = threads[i];
        if (!thread || thread.replies.length >= thread.replyCount) continue;
        const all: AnonCommentView[] = [];
        let page = 1;
        for (;;) {
          const resp = await listAnonCommentReplies(this.data.id, thread.id, page, 10);
          const fetched = (resp.list ?? []).map(toCommentView);
          all.push(...fetched);
          if (fetched.length === 0 || all.length >= (resp.total ?? 0) || page >= 10) break;
          page += 1;
        }
        const seen = new Set<string>();
        const deduped = all.filter((r) => {
          if (seen.has(r.id)) return false;
          seen.add(r.id);
          return true;
        });
        this.setData({
          [`comments[${i}].replies`]: deduped,
          [`comments[${i}].replyPage`]: page + 1,
          [`comments[${i}].replyLoading`]: false,
        });
        found = this.findComment(commentId);
      }
    }
    if (!found) return; // 评论不存在/已删除/未带 commentId：兜底停留在详情顶部
    this.setData({ anchorId: commentId });
    setTimeout(() => {
      this.scrollToAnchor(commentId);
    }, 300);
  },

  // 锚点滚动：测量目标评论相对 scroll-view 可视区位置换算 scroll-top
  scrollToAnchor(commentId: string) {
    const q = wx.createSelectorQuery();
    q.select('.page-body').boundingClientRect();
    q.select('.page-body').scrollOffset();
    q.select(`#c-${commentId}`).boundingClientRect();
    q.exec((res) => {
      const box = res[0] as { top?: number } | null;
      const offset = res[1] as { scrollTop?: number } | null;
      const rect = res[2] as { top?: number } | null;
      if (!box || !offset || !rect) return;
      if (typeof box.top !== 'number' || typeof offset.scrollTop !== 'number' || typeof rect.top !== 'number') return;
      const delta = rect.top - box.top - 10;
      let next = Math.max(0, offset.scrollTop + delta);
      // 相同 scroll-top 不触发 scroll-view 更新，错开 1px 保证重复定位同一评论也能滚动
      if (Math.abs(next - this.data.bodyScrollTop) < 1) next += 1;
      this.currentScrollTop = next;
      this.setData({ bodyScrollTop: next });
    });
  },

  // P26 评论排序三态：热门（点赞倒序）/ 正序（时间升序）/ 倒序（时间降序）
  onSwitchSort(e: WechatMiniprogram.TouchEvent) {
    const sort = e.currentTarget.dataset.sort as AnonCommentSort;
    if (sort !== 'hot' && sort !== 'time_asc' && sort !== 'time_desc') return;
    if (sort === this.data.commentSort) return;
    this.commentSeq += 1;
    this.setData({
      commentSort: sort,
      comments: [],
      commentPage: 1,
      commentTotal: 0,
      hasMoreComments: true,
      loadingComments: false,
    });
    void this.loadComments(1);
  },

  // 在顶层评论 / 回复中按 id 查找视图与 setData 路径
  findComment(commentId: string): { view: AnonCommentView; path: string } | null {
    const list = this.data.comments;
    for (let i = 0; i < list.length; i += 1) {
      const top = list[i];
      if (!top) continue;
      if (top.id === commentId) return { view: top, path: `comments[${i}]` };
      for (let j = 0; j < top.replies.length; j += 1) {
        const r = top.replies[j];
        if (r && r.id === commentId) return { view: r, path: `comments[${i}].replies[${j}]` };
      }
    }
    return null;
  },

  onCommentInput(e: WechatMiniprogram.Input) {
    this.setData({ commentText: e.detail.value });
  },

  // P24-10 选择评论图片（≤9，单张 ≤5MB，复用 anon 上传命名空间）
  chooseCommentImages() {
    const remaining = MAX_COMMENT_IMAGES - this.data.commentImages.length;
    if (remaining <= 0) {
      wx.showToast({ title: `最多 ${MAX_COMMENT_IMAGES} 张图片`, icon: 'none' });
      return;
    }
    wx.chooseMedia({
      count: remaining,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: (res) => {
        const files = res.tempFiles ?? [];
        if (files.length === 0) return;
        const valid = files.filter((f) => f.size <= MAX_COMMENT_IMAGE_SIZE);
        if (valid.length < files.length) {
          wx.showToast({ title: '单张图片不能超过 5MB', icon: 'none' });
        }
        const paths = [...this.data.commentImages, ...valid.map((f) => f.tempFilePath)].slice(
          0,
          MAX_COMMENT_IMAGES,
        );
        this.setData({ commentImages: paths });
      },
    });
  },

  removeCommentImage(e: WechatMiniprogram.TouchEvent) {
    const { index } = e.currentTarget.dataset as { index: number };
    this.setData({
      commentImages: this.data.commentImages.filter((_, itemIndex) => itemIndex !== index),
    });
  },

  previewCommentLocal(e: WechatMiniprogram.TouchEvent) {
    const src = e.currentTarget.dataset.src as string;
    if (src) wx.previewImage({ current: src, urls: this.data.commentImages });
  },

  // P24-10 评论图片预览（顶层/回复共用）
  previewCommentImage(e: WechatMiniprogram.TouchEvent) {
    const { src, commentId } = e.currentTarget.dataset as { src?: string; commentId?: string };
    if (!src || !commentId) return;
    const found = this.findComment(commentId);
    if (found && found.view.images.length > 0) {
      wx.previewImage({ current: src, urls: found.view.images });
    }
  },

  // 点击回复：目标为顶层评论或楼中楼（parentId 恒为顶层评论 id）
  startReply(e: WechatMiniprogram.TouchEvent) {
    const { parentId, replyToId, nickname } = e.currentTarget.dataset as {
      parentId?: string;
      replyToId?: string;
      nickname?: string;
    };
    if (!parentId) return;
    // P24 开放评论：作者关闭评论后禁用回复入口
    if (!this.data.commentEnabled) {
      wx.showToast({ title: '作者已关闭评论', icon: 'none' });
      return;
    }
    this.setData({
      reply: { parentId, replyToId: replyToId || undefined, nickname: nickname || '匿名同学' },
      commentFocus: false,
    });
    setTimeout(() => this.setData({ commentFocus: true }), 50);
  },

  cancelReply() {
    this.setData({ reply: null });
  },

  // P24-10 发布评论/回复：图片先上传（anon），成功写库后按顶层/回复就地更新
  async sendComment() {
    // P24 开放评论：作者关闭评论时前端拦截（服务端同口径 30004）
    if (!this.data.commentEnabled) {
      wx.showToast({ title: '作者已关闭评论', icon: 'none' });
      return;
    }
    const text = this.data.commentText.trim();
    const images = this.data.commentImages;
    if ((!text && images.length === 0) || this.data.sendingComment) return;
    const reply = this.data.reply;
    this.setData({ sendingComment: true });
    try {
      let urls: string[] = [];
      if (images.length > 0) {
        wx.showLoading({ title: '上传图片...' });
        urls = await uploadImages(images, 'anon');
        wx.hideLoading();
      }
      const c = await createAnonComment(this.data.id, text, {
        images: urls,
        parentId: reply?.parentId,
        replyToId: reply?.replyToId,
      });
      const view = toCommentView(c);
      const post = this.data.post;
      const nextPost = post ? { ...post, commentCount: post.commentCount + 1 } : post;
      if (reply) {
        const idx = this.data.comments.findIndex((item) => item.id === reply.parentId);
        if (idx >= 0) {
          const thread = this.data.comments[idx];
          const replies = thread ? [...thread.replies, view] : [view];
          this.setData({
            [`comments[${idx}].replies`]: replies,
            [`comments[${idx}].replyCount`]: (thread?.replyCount ?? 0) + 1,
            commentText: '',
            commentImages: [],
            reply: null,
            post: nextPost,
          });
        } else {
          this.setData({ commentText: '', commentImages: [], reply: null, post: nextPost });
          await this.loadComments(1);
        }
      } else {
        this.setData({
          comments: [view, ...this.data.comments],
          commentTotal: this.data.commentTotal + 1,
          hasMoreComments: true,
          commentText: '',
          commentImages: [],
          post: nextPost,
        });
      }
      wx.showToast({ title: reply ? '回复成功' : '评论成功', icon: 'success' });
    } catch {
      /* toast 已内置（上传/内容安全） */
    } finally {
      if (images.length > 0) wx.hideLoading();
      this.setData({ sendingComment: false });
    }
  },

  // P24-10 展开/加载更多回复（page1 替换预览，之后追加）
  async onLoadReplies(e: WechatMiniprogram.TouchEvent) {
    const { id } = e.currentTarget.dataset as { id: string };
    const idx = this.data.comments.findIndex((item) => item.id === id);
    if (idx < 0) return;
    const thread = this.data.comments[idx];
    if (!thread || thread.replyLoading) return;
    const page = thread.replyPage;
    this.setData({ [`comments[${idx}].replyLoading`]: true });
    try {
      const resp = await listAnonCommentReplies(this.data.id, id, page, 10);
      const fetched = (resp.list ?? []).map(toCommentView);
      const current = this.data.comments[idx];
      if (!current) return;
      const base = page === 1 ? fetched : [...current.replies, ...fetched];
      const seen = new Set<string>();
      const deduped = base.filter((r) => {
        if (seen.has(r.id)) return false;
        seen.add(r.id);
        return true;
      });
      this.setData({
        [`comments[${idx}].replies`]: deduped,
        [`comments[${idx}].replyPage`]: page + 1,
        [`comments[${idx}].replyLoading`]: false,
      });
    } catch {
      this.setData({ [`comments[${idx}].replyLoading`]: false });
    }
  },

  // 评论点赞：乐观更新 + 失败回滚（支持顶层与回复）
  async onCommentLike(e: WechatMiniprogram.TouchEvent) {
    const { id } = e.currentTarget.dataset as { id: string };
    const found = this.findComment(id);
    if (!found) return;
    const { view, path } = found;
    if (view.deleted) return;
    const nextLiked = !view.liked;
    const nextCount = Math.max(0, view.likeCount + (nextLiked ? 1 : -1));
    this.setData({
      [`${path}.liked`]: nextLiked,
      [`${path}.likeCount`]: nextCount,
    });
    try {
      const r = await toggleAnonCommentLike(id);
      this.setData({
        [`${path}.liked`]: r.liked,
        [`${path}.likeCount`]: r.likeCount,
      });
    } catch {
      this.setData({
        [`${path}.liked`]: view.liked,
        [`${path}.likeCount`]: view.likeCount,
      });
    }
  },

  // P24-10 删除本人评论（软删占位：内容替换为「该评论已删除」，回复楼层保留）
  onDeleteComment(e: WechatMiniprogram.TouchEvent) {
    const { id } = e.currentTarget.dataset as { id: string };
    const found = this.findComment(id);
    if (!found || !found.view.isMine || found.view.deleted) return;
    wx.showModal({
      title: '删除评论',
      content: '删除后不可恢复，确定删除吗？',
      confirmText: '删除',
      confirmColor: '#E63946',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await deleteAnonComment(id);
          const current = this.findComment(id);
          if (current) {
            this.setData({
              [`${current.path}.deleted`]: true,
              [`${current.path}.content`]: '该评论已删除',
              [`${current.path}.images`]: [],
              [`${current.path}.liked`]: false,
              [`${current.path}.isLZ`]: false,
              [`${current.path}.admired`]: false,
              [`${current.path}.admireCount`]: 0,
              [`${current.path}.admireTotal`]: 0,
            });
          }
          wx.showToast({ title: '已删除', icon: 'success' });
        } catch {
          /* toast */
        }
      },
    });
  },

  async onLike() {
    const post = this.data.post;
    if (!post) return;
    const nextLiked = !post.liked;
    const nextCount = Math.max(0, post.likeCount + (nextLiked ? 1 : -1));
    this.setData({
      'post.liked': nextLiked,
      'post.likeCount': nextCount,
    });
    try {
      const r = await toggleAnonPostLike(post.id);
      this.setData({
        'post.liked': r.liked,
        'post.likeCount': r.likeCount,
      });
    } catch {
      this.setData({
        'post.liked': post.liked,
        'post.likeCount': post.likeCount,
      });
    }
  },

  // P24-10 收藏 / 取消收藏树洞帖（复用 Favorite targetType=anon_post；需登录 user token）
  async onFavorite() {
    const post = this.data.post;
    if (!post) return;
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    try {
      const r = await toggleFavorite({ targetType: 'anon_post', targetId: post.id });
      this.setData({ favorited: r.favorited });
      wx.showToast({ title: r.favorited ? '已收藏' : '已取消收藏', icon: 'success' });
    } catch {
      wx.showToast({ title: '操作失败', icon: 'none' });
    }
  },

  previewImage(e: WechatMiniprogram.TouchEvent) {
    const src = e.currentTarget.dataset.src as string;
    const images = this.data.post?.images ?? [];
    if (src && images.length > 0) {
      wx.previewImage({ current: src, urls: images });
    }
  },

  goAuthor() {
    const anonId = this.data.post?.anonId;
    if (anonId) {
      wx.navigateTo({ url: `/pages/treehole/author/index?anonId=${encodeURIComponent(anonId)}` });
    }
  },

  // 内容推广：作者提升曝光（付费置顶；树洞帖真实用户以 access token 付费，库内 AnonymousPost 仍 0 uid）
  onBoost() {
    const post = this.data.post;
    if (!post) return;
    wx.navigateTo({ url: `/pages/boost/index?type=anon_post&id=${post.id}` });
  },

  // CR-007 编辑自己的树洞帖：storage 中转草稿 → 发布页 editId 回填（仅 isAuthor 可见入口）
  onEdit() {
    const post = this.data.post;
    if (!post) return;
    wx.setStorageSync('yitong_edit_anon_post_draft', post);
    wx.navigateTo({ url: `/pages/treehole/post/index?editId=${post.id}` });
  },

  // CR-007 删除自己的树洞帖（软删，全圈子不可见）
  onDelete() {
    const post = this.data.post;
    if (!post) return;
    wx.showModal({
      title: '删除帖子',
      content: '删除后所有圈子都不再可见，确定删除吗？',
      confirmText: '删除',
      confirmColor: '#E63946',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await deleteAnonPost(post.id);
          wx.showToast({ title: '已删除', icon: 'success' });
          setTimeout(() => wx.navigateBack(), 600);
        } catch {
          /* toast */
        }
      },
    });
  },

  // P0-16 屏蔽此用户（帖子作者）：屏蔽后互相隔离，屏蔽即返回广场
  blockAuthor() {
    const post = this.data.post;
    if (!post) return;
    wx.showModal({
      title: '屏蔽此用户',
      content: '屏蔽后将互相看不到帖子、不再匹配、不能聊天。',
      confirmText: '屏蔽',
      confirmColor: '#E63946',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await blockAnon(post.anonId);
          wx.showToast({ title: '已屏蔽', icon: 'success' });
          setTimeout(() => wx.navigateBack(), 600);
        } catch {
          /* toast */
        }
      },
    });
  },

  openReportSheet(title: string) {
    const sheet = this.selectComponent('#reportSheet') as unknown as ReportSheetInstance | null;
    if (sheet) void sheet.open({ title });
  },

  // P2-94 举报树洞帖（作者本人不显示入口；P13 统一举报原因弹层，经内容安全审核）
  onReport() {
    const post = this.data.post;
    if (!post) return;
    this.pendingReport = { type: 'post' };
    this.openReportSheet('举报');
  },

  // P24-10 举报评论（进入管理端举报队列 targetType=anon-comment）
  onReportComment(e: WechatMiniprogram.TouchEvent) {
    const { id } = e.currentTarget.dataset as { id: string };
    const found = this.findComment(id);
    if (!found || found.view.isMine || found.view.deleted) return;
    this.pendingReport = { type: 'comment', commentId: id };
    this.openReportSheet('举报评论');
  },

  onReportSheetVisibility(e: WechatMiniprogram.CustomEvent<{ visible: boolean }>) {
    this.setData({ reportSheetVisible: e.detail.visible === true });
  },

  async onReportSheetSubmit(e: WechatMiniprogram.CustomEvent<ReportSubmitDetail>) {
    const pending = this.pendingReport;
    this.pendingReport = null;
    if (!pending) return;
    if (pending.type === 'comment') {
      try {
        await reportAnonComment(pending.commentId, e.detail);
        wx.showToast({ title: '举报成功', icon: 'none' });
      } catch {
        /* toast */
      }
      return;
    }
    const post = this.data.post;
    if (!post) return;
    try {
      await reportAnonPost(post.id, e.detail);
      wx.showToast({ title: '举报成功', icon: 'none' });
    } catch {
      /* toast */
    }
  },

  // 转发给微信好友：详情页转发按钮 + 右上角菜单分享
  onShareAppMessage() {
    void reportShareTask('miniprogram').catch(() => undefined);
    const post = this.data.post;
    return {
      title: post ? post.content.slice(0, 20) : '秘密校园匿名分享',
      path: `/pages/treehole/detail/index?id=${this.data.id}`,
    };
  },

  // 分享到朋友圈：仅 Android 右上角入口，打开为单页模式
  onShareTimeline() {
    void reportShareTask('miniprogram').catch(() => undefined);
    const post = this.data.post;
    return {
      title: post ? post.content.slice(0, 20) : '秘密校园匿名分享',
      query: `id=${this.data.id}`,
    };
  },
});
