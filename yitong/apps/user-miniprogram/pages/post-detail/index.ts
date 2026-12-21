import type { AppInstance } from '../../app';
import {
  getPost,
  listComments,
  listReplies,
  locateComment,
  createComment,
  toggleLike,
  toggleCommentLike,
  reportPost,
  editPost,
  deletePost,
  listPostLikers,
  castVote,
  type PostVo,
  type CommentVo,
  type PostVoteVo,
  type RecentLikerVo,
} from '../../services/confession';
import { checkFavorite, toggleFavorite } from '../../services/favorite';
import { toggleFollow } from '../../services/follow';
import { formatTime } from '../../utils/auth';
import { isSinglePageMode } from '../../utils/single-page';

// P0-30 陪诊信息小卡：TS 预计算展示行（WXML 无表达式，标签+值拼好整行透出）
// P0-31 投票卡视图：myOptionIndex/votable/expired 在 TS 预计算；barStyle 拼好 width 百分比串
interface VoteOptionView {
  index: number;
  text: string;
  count: number;
  percent: number;
  barStyle: string; // 'width:42%'（WXML 禁对象字面量/方法调用，TS 拼好）
  mine: boolean; // 我的选项
}
interface VoteCardView {
  options: VoteOptionView[];
  totalCount: number;
  voted: boolean; // 当前用户已投（myOptionIndex !== null）
  votable: boolean; // 未投 && 未截止（可点选投票）
  expired: boolean;
  statusText: string; // 单选 / 已投 / 已截止
  expireText: string; // '' / 'N 天后截止' / '已于 x 截止'
}
type PostVoView = Omit<PostVo, 'vote'> & {
  timeText: string;
  updatedText: string;
  imgLayout: '' | 'one' | 'two' | 'three';
  favorited?: boolean;
  following?: boolean;
  peizhenLines: string[];
  vote: VoteCardView | null; // P0-31 投票卡视图
  recentLikers: RecentLikerVo[]; // P0-31 点赞墙最近头像（后端已带 isMe）
};

// P1-01 回复分页：replyPage=下一个待加载页（1=尚未展开，先拉第 1 页替换预览）；replyLoading=展开加载中
interface CommentView {
  id: string;
  postId: string;
  authorId: string;
  authorNickname: string;
  authorAvatarUrl: string | null;
  content: string;
  parentId: string | null;
  replyToNickname: string | null;
  replies: CommentView[];
  replyCount: number;
  likeCount: number;
  liked: boolean;
  pinned: boolean;
  replyPage: number;
  replyLoading: boolean;
  createdAt: string;
  timeText: string;
}

// P0-10 回复态：parentId=顶级评论；replyToId=被回复的具体评论（回复顶级评论作者时 undefined）；nickname=展示用
interface ReplyState {
  parentId: string;
  replyToId?: string;
  nickname: string;
}

interface PageData {
  post: PostVoView | null;
  commentList: CommentView[];
  page: number;
  pageSize: number;
  total: number; // 顶级评论数（分页用）
  hasMore: boolean;
  loading: boolean;
  commentText: string;
  sending: boolean;
  focus: boolean;
  reply: ReplyState | null;
  anchorId: string; // P1-01 定位高亮的评论/回复 id
  isAuthor: boolean; // P1-10 当前用户是否为帖子作者
  notFound: boolean; // P0-31 分享进入的帖子已删除/下架（20003）明确状态
  likersVisible: boolean; // P0-31 点赞用户列表半屏弹层
  likersList: RecentLikerVo[];
  likersTotal: number;
  likersLoading: boolean;
  likersHasMore: boolean;
  likersNextCursor: string;
  voting: boolean; // P0-31 投票请求中（防连点）
}

function calcImgLayout(n: number): '' | 'one' | 'two' | 'three' {
  if (n <= 0) return '';
  if (n === 1) return 'one';
  if (n <= 4) return 'two';
  return 'three';
}

// P0-31 投票卡视图：数值/文案全在 TS 算好（百分比串、状态、截止文案）
function toVoteView(v: PostVoteVo | null | undefined): VoteCardView | null {
  if (!v) return null;
  const voted = v.myOptionIndex !== null && v.myOptionIndex !== undefined;
  const votable = !v.expired && !voted;
  const statusText = v.expired ? '已截止' : voted ? '已投' : '单选';
  let expireText = '';
  if (v.expireAt) {
    expireText = v.expired ? `已于 ${formatTime(v.expireAt)} 截止` : `${formatTime(v.expireAt)} 截止`;
  }
  return {
    options: v.options.map((o) => ({
      index: o.index,
      text: o.text,
      count: o.count,
      percent: o.percent,
      barStyle: `width:${o.percent}%`,
      mine: v.myOptionIndex === o.index,
    })),
    totalCount: v.totalCount,
    voted,
    votable,
    expired: v.expired,
    statusText,
    expireText,
  };
}

function toPostView(p: PostVo, favorited?: boolean): PostVoView {
  const isUpdated = !!p.updatedAt && p.updatedAt !== p.createdAt;
  // P0-30 陪诊信息小卡行（标签+值拼好；字段可空，只显示已填项）
  const info = p.peizhenInfo;
  const peizhenLines: string[] = [];
  if (info) {
    if (info.hospital) peizhenLines.push(`就诊医院：${info.hospital}`);
    if (info.visitDate || info.visitTime) {
      peizhenLines.push(`就诊时间：${info.visitDate ?? ''}${info.visitDate && info.visitTime ? ' ' : ''}${info.visitTime ?? ''}`);
    }
    if (info.department) peizhenLines.push(`科室：${info.department}`);
    if (info.services && info.services.length > 0) peizhenLines.push(`需要的服务：${info.services.join('、')}`);
    if (info.reward) peizhenLines.push(`报酬：${info.reward}`);
  }
  return {
    ...p,
    favorited,
    timeText: formatTime(p.createdAt),
    updatedText: isUpdated && p.updatedAt ? formatTime(p.updatedAt) : '', // CR-008 编辑过的帖子所有人可见更新时间
    imgLayout: calcImgLayout(p.images.length),
    peizhenLines,
    vote: toVoteView(p.vote), // P0-31 投票卡视图
    recentLikers: p.recentLikers ?? [], // P0-31 点赞墙最近头像
  };
}

function toCommentView(c: CommentVo): CommentView {
  return {
    ...c,
    timeText: formatTime(c.createdAt),
    replyPage: 1,
    replyLoading: false,
    replies: (c.replies ?? []).map((r) => toCommentView(r)),
  };
}

Page({
  data: {
    post: null,
    commentList: [],
    page: 1,
    pageSize: 20,
    total: 0,
    hasMore: true,
    loading: false,
    commentText: '',
    sending: false,
    focus: false,
    reply: null,
    anchorId: '',
    isAuthor: false,
    singlePage: false, // 朋友圈单页模式（scene 1154）：展示兜底引导
    notFound: false,
    likersVisible: false,
    likersList: [] as RecentLikerVo[],
    likersTotal: 0,
    likersLoading: false,
    likersHasMore: false,
    likersNextCursor: '',
    voting: false,
  } as PageData,

  postId: '',
  anchorCommentId: '',

  onLoad(options: { id?: string; focus?: string; commentId?: string }) {
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    if (isSinglePageMode()) {
      this.setData({ singlePage: true });
      return;
    }
    if (!options?.id) {
      wx.showToast({ title: '参数错误', icon: 'none' });
      return;
    }
    this.postId = options.id;
    if (options.focus === '1') {
      this.setData({ focus: true });
    }
    // P1-01 跳转定位：从消息/我的评论进入时带 commentId
    this.anchorCommentId = options.commentId ?? '';
    this.load();
  },

  // P1-10 作者编辑帖子
  onEdit() {
    const p = this.data.post;
    if (!p) return;
    wx.setStorageSync('yitong_edit_post_draft', { ...p });
    wx.navigateTo({ url: `/pages/post-create/index?editId=${p.id}` });
  },

  // 内容推广：作者提升曝光（付费置顶）
  onBoost() {
    const p = this.data.post;
    if (!p) return;
    wx.navigateTo({ url: `/pages/boost/index?type=post&id=${p.id}` });
  },

  // P1-10 作者删除帖子（软删）
  onDelete() {
    const p = this.data.post;
    if (!p) return;
    wx.showModal({
      title: '删除帖子',
      content: '确定删除吗？删除后无法恢复（仅你可见，已下架）。',
      success: async (r) => {
        if (r.confirm) {
          try {
            await deletePost(p.id);
            wx.showToast({ title: '已删除', icon: 'success' });
            setTimeout(() => wx.navigateBack({ delta: 1 }), 600);
          } catch {
            wx.showToast({ title: '删除失败', icon: 'none' });
          }
        }
      },
    });
  },

  async onShow() {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    if (this.postId && this.data.post) {
      // 返回时刷新点赞/评论数
      this.refreshPost();
    }
  },

  async load() {
    this.setData({ loading: true });
    try {
      const post = await getPost(this.postId);
      const anonymousContentEnabled = await getApp<AppInstance>().getAnonymousContentVisibility();
      if (post.isAnonymous && !anonymousContentEnabled) {
        wx.showToast({ title: '匿名内容暂未开放', icon: 'none' });
        wx.navigateTo({ url: '/pages/confession/index' });
        return;
      }
      const commentsResp = await listComments(this.postId, 1, this.data.pageSize);
      const favorite = await checkFavorite('post', this.postId).catch(() => null);
      const meId = (getApp<AppInstance>().globalData.user?.id ?? '') as string;
      this.setData({
        post: toPostView(post, favorite?.favorited ?? false),
        commentList: commentsResp.list.map(toCommentView),
        total: commentsResp.total,
        page: 1,
        hasMore: commentsResp.list.length < commentsResp.total,
        isAuthor: !!post.authorId && post.authorId === meId,
      });
      if (this.anchorCommentId) {
        await this.locateAnchor(this.anchorCommentId);
      }
    } catch (e) {
      // P0-31 分享深链进入已删除/下架帖：20003 → 明确状态页；其他错误 → toast
      const code = e && typeof e === 'object' && 'code' in e ? Number((e as { code?: unknown }).code) : null;
      if (code === 20003) {
        this.setData({ notFound: true });
      } else {
        wx.showToast({ title: '加载失败，请稍后重试', icon: 'none' });
      }
    } finally {
      this.setData({ loading: false });
    }
  },

  // P1-01 定位：locate 找到目标评论所在页 -> 补齐分页 -> 展开所属 thread 全部回复 -> 滚动高亮
  async locateAnchor(commentId: string) {
    try {
      const loc = await locateComment(this.postId, commentId, this.data.pageSize);
      // 补齐顶级评论分页直到目标页
      while (this.data.page < loc.page) {
        const nextPage = this.data.page + 1;
        const resp = await listComments(this.postId, nextPage, this.data.pageSize);
        this.setData({
          commentList: [...this.data.commentList, ...resp.list.map(toCommentView)],
          page: nextPage,
          total: resp.total,
          hasMore: this.data.commentList.length + resp.list.length < resp.total,
        });
      }
      // 展开目标 thread 的全部回复
      await this.expandAllReplies(loc.threadRootId);
      this.setData({ anchorId: commentId });
      // 等渲染后滚动到锚点
      setTimeout(() => {
        wx.pageScrollTo({ selector: `#c-${commentId}`, duration: 300, offsetTop: -160 });
      }, 300);
    } catch {
      wx.showToast({ title: '评论不存在或已删除', icon: 'none' });
    }
  },

  // P1-01 展开某顶级评论的全部回复（分页拉取直至完整）
  async expandAllReplies(threadRootId: string) {
    const thread = this.data.commentList.find((c) => c.id === threadRootId);
    if (!thread) return;
    const views: CommentView[] = [];
    let page = 1;
    for (;;) {
      const resp = await listReplies(this.postId, threadRootId, page, 10);
      views.push(...resp.list.map((r) => toCommentView(r)));
      if (views.length >= resp.total || resp.list.length === 0) break;
      page += 1;
    }
    this.setData({
      commentList: this.data.commentList.map((c) =>
        c.id === threadRootId ? { ...c, replies: views, replyPage: page + 1 } : c,
      ),
    });
  },

  // P1-01 回复分页：查看全部 / 展开更多回复
  async loadMoreReplies(e: WechatMiniprogram.TouchEvent) {
    const { id } = e.currentTarget.dataset as { id: string };
    const thread = this.data.commentList.find((c) => c.id === id);
    if (!thread || thread.replyLoading) return;
    this.setData({
      commentList: this.data.commentList.map((c) =>
        c.id === id ? { ...c, replyLoading: true } : c,
      ),
    });
    try {
      // replyPage=1 时拉第 1 页替换预览（预览仅前 3 条），否则追加
      const resp = await listReplies(this.postId, id, thread.replyPage, 10);
      const fetched = resp.list.map((r) => toCommentView(r));
      const replies = thread.replyPage === 1 ? fetched : [...thread.replies, ...fetched];
      this.setData({
        commentList: this.data.commentList.map((c) =>
          c.id === id ? { ...c, replies, replyPage: c.replyPage + 1, replyLoading: false } : c,
        ),
      });
    } catch {
      this.setData({
        commentList: this.data.commentList.map((c) =>
          c.id === id ? { ...c, replyLoading: false } : c,
        ),
      });
    }
  },

  async refreshPost() {
    try {
      const p = await getPost(this.postId);
      const anonymousContentEnabled = await getApp<AppInstance>().getAnonymousContentVisibility();
      if (p.isAnonymous && !anonymousContentEnabled) {
        wx.navigateTo({ url: '/pages/confession/index' });
        return;
      }
      const favorite = await checkFavorite('post', this.postId).catch(() => null);
      const meId = (getApp<AppInstance>().globalData.user?.id ?? '') as string;
      this.setData({
        post: toPostView(p, favorite?.favorited ?? this.data.post?.favorited ?? false),
        isAuthor: !!p.authorId && p.authorId === meId,
      });
    } catch {
      // ignore
    }
  },

  previewImage(e: WechatMiniprogram.TouchEvent) {
    const { src } = e.currentTarget.dataset as { src: string };
    const imgs = this.data.post?.images ?? [];
    wx.previewImage({ current: src, urls: imgs });
  },

  async loadMore() {
    if (this.data.loading || !this.data.hasMore || this.data.sending) return;
    this.setData({ loading: true });
    try {
      const nextPage = this.data.page + 1;
      const resp = await listComments(this.postId, nextPage, this.data.pageSize);
      const newViews = resp.list.map(toCommentView);
      this.setData({
        commentList: [...this.data.commentList, ...newViews],
        page: nextPage,
        total: resp.total,
        hasMore: this.data.commentList.length + newViews.length < resp.total,
      });
    } catch {
      // ignore
    } finally {
      this.setData({ loading: false });
    }
  },

  onReachBottom() {
    this.loadMore();
  },

  onInput(e: WechatMiniprogram.Input) {
    this.setData({ commentText: e.detail.value });
  },

  // P0-10 回复：点"回复"设回复态（parentId=顶级评论；回复某条回复时带 replyToId）
  startReply(e: WechatMiniprogram.TouchEvent) {
    const { parentId, replyToId, nickname } = e.currentTarget.dataset as {
      parentId: string;
      replyToId?: string;
      nickname: string;
    };
    this.setData({ reply: { parentId, replyToId, nickname }, focus: true });
  },
  cancelReply() {
    this.setData({ reply: null });
  },

  async sendComment() {
    const text = this.data.commentText.trim();
    if (!text || this.data.sending) return;
    const reply = this.data.reply;
    this.setData({ sending: true });
    try {
      const c = await createComment(this.postId, text, {
        parentId: reply?.parentId,
        replyToId: reply?.replyToId,
      });
      const view = toCommentView(c);
      const post = this.data.post;
      if (reply) {
        // 回复：追加到对应顶级评论的 replies 并更新回复总数
        const list = this.data.commentList.map((item) =>
          item.id === reply.parentId
            ? { ...item, replies: [...item.replies, view], replyCount: item.replyCount + 1 }
            : item,
        );
        this.setData({
          commentList: list,
          commentText: '',
          reply: null,
          post: post ? { ...post, commentCount: post.commentCount + 1 } : post,
        });
      } else {
        // 顶级评论：prepend
        this.setData({
          commentList: [view, ...this.data.commentList],
          total: this.data.total + 1,
          commentText: '',
          post: post ? { ...post, commentCount: post.commentCount + 1 } : post,
        });
      }
      wx.showToast({ title: '评论成功', icon: 'success' });
    } catch {
      // toast
    } finally {
      this.setData({ sending: false });
    }
  },

  // P0-31 notFound 状态页：逛逛表白墙
  goConfession() {
    wx.navigateTo({ url: '/pages/confession/index' });
  },

  // ===== P0-31 点赞墙 / 投票 =====

  // 点赞墙「查看全部」：打开半屏弹层并拉第一页
  async openLikers() {
    const p = this.data.post;
    if (!p) return;
    this.setData({ likersVisible: true, likersList: [], likersTotal: p.likeCount, likersHasMore: false, likersNextCursor: '' });
    await this.loadLikers(true);
  },

  closeLikers() {
    this.setData({ likersVisible: false });
  },

  stopBubble() {},

  // 点赞用户列表分页（游标 = 点赞时间倒序）
  async loadLikers(reset: boolean) {
    if (this.data.likersLoading) return;
    this.setData({ likersLoading: true });
    try {
      const cursor = reset ? undefined : this.data.likersNextCursor || undefined;
      const r = await listPostLikers(this.postId, cursor, 30);
      this.setData({
        likersList: reset ? r.list : [...this.data.likersList, ...r.list],
        likersTotal: r.total,
        likersHasMore: r.hasMore,
        likersNextCursor: r.nextCursor ?? '',
      });
    } catch {
      // 服务层已 toast
    } finally {
      this.setData({ likersLoading: false });
    }
  },

  async loadMoreLikers() {
    if (!this.data.likersHasMore || this.data.likersLoading) return;
    await this.loadLikers(false);
  },

  // 投一票（单选）：votable 才可点；成功后用服务端最新 VO 替换渲染
  async onVoteOption(e: WechatMiniprogram.TouchEvent) {
    const post = this.data.post;
    if (!post || !post.vote || !post.vote.votable) return;
    const idx = Number((e.currentTarget.dataset as { index?: unknown }).index);
    if (!Number.isInteger(idx)) return;
    if (this.data.voting) return; // 防连点
    this.setData({ voting: true } as Partial<PageData>);
    try {
      const vo = await castVote(this.postId, idx);
      this.setData({ 'post.vote': toVoteView(vo) } as Record<string, unknown>);
      wx.showToast({ title: '投票成功', icon: 'success' });
    } catch {
      // 服务层已 toast（20011 已截止 / 20012 已投过 / 20013 选项无效）
      const post2 = await getPost(this.postId).catch(() => null);
      if (post2) this.setData({ 'post.vote': toVoteView(post2.vote) } as Record<string, unknown>);
    } finally {
      this.setData({ voting: false } as Partial<PageData>);
    }
  },

  async onLike() {
    if (!this.data.post) return;
    const p = this.data.post;
    const nextLiked = !p.liked;
    const nextCount = p.likeCount + (nextLiked ? 1 : -1);
    this.setData({
      'post.liked': nextLiked,
      'post.likeCount': Math.max(0, nextCount),
    });
    try {
      await toggleLike(p.id);
      // P0-31 点赞/取消后刷新点赞墙最近头像（轻量接口失败不阻塞）
      void this.refreshRecentLikers();
    } catch {
      this.setData({ 'post.liked': p.liked, 'post.likeCount': p.likeCount });
    }
  },

  // P0-31 刷新详情的点赞墙头像（不动其余字段）
  async refreshRecentLikers() {
    try {
      const p = await getPost(this.postId);
      if (p.recentLikers) {
        this.setData({ 'post.recentLikers': p.recentLikers } as Record<string, unknown>);
        this.setData({ 'post.likeCount': p.likeCount } as Record<string, unknown>);
      }
    } catch {
      // ignore
    }
  },

  // P1-02 评论点赞（含回复）。乐观更新 + 失败回滚

  // P1-02 评论点赞（含回复）。乐观更新 + 失败回滚
  async onCommentLike(e: WechatMiniprogram.TouchEvent) {
    const { id } = e.currentTarget.dataset as { id: string };
    const list = this.data.commentList;
    const update = (arr: CommentView[]): { next: CommentView[]; found: { liked: boolean; likeCount: number } | null } => {
      let found: { liked: boolean; likeCount: number } | null = null;
      const next = arr.map((c) => {
        if (c.id === id && c.parentId === null) {
          const liked = !c.liked;
          const likeCount = Math.max(0, c.likeCount + (liked ? 1 : -1));
          found = { liked, likeCount };
          return { ...c, liked, likeCount };
        }
        if (c.replies.length > 0) {
          let touched = false;
          const replies = c.replies.map((r) => {
            if (r.id === id) {
              const liked = !r.liked;
              const likeCount = Math.max(0, r.likeCount + (liked ? 1 : -1));
              found = { liked, likeCount };
              touched = true;
              return { ...r, liked, likeCount };
            }
            return r;
          });
          if (touched) return { ...c, replies };
        }
        return c;
      });
      return { next, found };
    };
    const { next, found } = update(list);
    if (!found) return;
    this.setData({ commentList: next });
    try {
      const r = await toggleCommentLike(id);
      // 用服务端返回值对齐（防并发偏差）
      const align = (arr: CommentView[]): CommentView[] =>
        arr.map((c) => {
          if (c.id === id && c.parentId === null) return { ...c, liked: r.liked, likeCount: r.likeCount };
          if (c.replies.length > 0) {
            const replies = c.replies.map((rr) => (rr.id === id ? { ...rr, liked: r.liked, likeCount: r.likeCount } : rr));
            return { ...c, replies };
          }
          return c;
        });
      this.setData({ commentList: align(this.data.commentList) });
    } catch {
      // 回滚到乐观更新之前
      this.setData({ commentList: list });
    }
  },

  async onFavorite() {
    if (!this.data.post) return;
    const p = this.data.post;
    try {
      const r = await toggleFavorite({ targetType: 'post', targetId: p.id });
      this.setData({ 'post.favorited': r.favorited });
      wx.showToast({ title: r.favorited ? '已收藏' : '已取消', icon: 'success' });
    } catch {
      wx.showToast({ title: '操作失败', icon: 'none' });
    }
  },

  async onFollow() {
    if (!this.data.post || !this.data.post.authorId) return;
    try {
      const r = await toggleFollow(this.data.post.authorId);
      this.setData({ 'post.following': r.following });
      wx.showToast({ title: r.following ? '已关注' : '已取关', icon: 'none' });
    } catch {
      /* toast */
    }
  },

  openUserProfile(e: WechatMiniprogram.TouchEvent) {
    const userId = e.currentTarget.dataset.id as string;
    if (!userId) return;
    wx.navigateTo({
      url: `/pages/user-profile/index?id=${encodeURIComponent(userId)}`,
    });
  },

  onReport() {
    wx.showModal({
      title: '举报',
      editable: true,
      placeholderText: '选填：举报原因（如虚假信息/违规）',
      confirmText: '举报',
      confirmColor: '#E63946',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          await reportPost(this.postId, r.content || undefined);
          wx.showToast({ title: '已举报，平台将核实', icon: 'success' });
        } catch {
          /* toast */
        }
      },
    });
  },

  // P0-31 分享标题带上下文：{作者昵称}：{内容前 20 字}（匿名帖 authorNickname 即匿名昵称）；
  // 卡片图取帖子首图（视频帖取封面，无图不传走微信默认截图）；path 沿用 id 参数保持兼容
  sharePayload() {
    const p = this.data.post;
    const title = p ? `${p.authorNickname}：${p.content.slice(0, 20)}` : '温州大学校园墙';
    const imageUrl = p ? (p.images[0] || p.videoCover || undefined) : undefined;
    return { title, imageUrl };
  },

  // 转发给微信好友：详情页转发按钮 + 右上角菜单分享都走这里
  onShareAppMessage() {
    const { title, imageUrl } = this.sharePayload();
    return {
      title,
      path: `/pages/post-detail/index?id=${this.postId}`,
      imageUrl,
    };
  },

  // 分享到朋友圈：仅 Android 右上角入口，打开为单页模式
  onShareTimeline() {
    const { title, imageUrl } = this.sharePayload();
    return {
      title,
      query: `id=${this.postId}`,
      imageUrl,
    };
  },
});
