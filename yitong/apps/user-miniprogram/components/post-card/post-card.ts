import { formatTime } from '../../utils/auth';

// 帖子卡片组件：展示头像/昵称/时间/内容/图片九宫格/点赞数/评论数/当前是否已赞
// 点击卡片 → 跳详情页；点赞按钮阻止冒泡 toggle 点赞；评论按钮跳详情并聚焦评论区
// CR-001: 扩展 anonymous / disabled / disabledReason props 支持广场匿名卡降级渲染
Component({
  properties: {
    post: {
      type: Object,
      value: null as WechatMiniprogram.IAnyObject | null,
    },
    // CR-001 匿名模式：去头像/昵称，显示「匿名」标识 + mood
    anonymous: {
      type: Boolean,
      value: false,
    },
    // CR-001 点赞/评论 disabled（anonToken 缺失时）
    disabled: {
      type: Boolean,
      value: false,
    },
    // CR-001 disabled 时点击 toast 文案
    disabledReason: {
      type: String,
      value: '该内容暂不支持互动',
    },
    // 转发给微信好友：宿主页传 true 时卡片显示转发按钮（open-type=share 触发宿主页 onShareAppMessage）
    // 默认 false —— 广场（square）不传则无转发按钮，避免宿主无 onShareAppMessage 时分享失效
    shareable: {
      type: Boolean,
      value: false,
    },
    // P17 广场/版块平铺时间线样式（duoduo timelineContent 列表卡）：无卡片圆角边距，昵称与时间内联
    flat: {
      type: Boolean,
      value: false,
    },
  },
  data: {
    timeText: '',
    isUpdated: false, // CR-008 编辑过的帖子（updatedAt !== createdAt），列表显示更新时间 + 已更新标
    isSold: false, // P22 W2 闲置交易：已售出（SOLD）标记 + 卡片置灰
    avatarChar: '',
    hasAvatar: false,
    commentClosed: false, // P25-W2 树洞匿名帖作者关闭评论（与详情页展示一致）
    // 图片九宫格布局：1 张大图 / 2-4 张 2 列 / 5-9 张 3 列
    imgLayout: '' as '' | 'one' | 'two' | 'three',
    // P0-30 陪诊信息小卡：TS 预计算展示行（WXML 无表达式，标签+值拼好整行透出）
    peizhenLines: [] as string[],
    hasPeizhen: false,
    // duoduo timeline 列表卡：长正文折叠（>100 字默认显示 80 字 + 展开）
    contentPostId: '',
    fullContent: '',
    collapsedContent: '',
    displayContent: '',
    needsExpand: false,
    expanded: false,
  },
  observers: {
    'post, anonymous': function (p: {
      id?: string;
      createdAt?: string;
      updatedAt?: string;
      content?: string;
      images?: string[];
      authorNickname?: string;
      authorAvatarUrl?: string | null;
      mood?: string | null; // CR-001 树洞 mood
      boardName?: string | null; // P0-30 版块名标签
      tradeStatus?: 'ON_SALE' | 'SOLD' | null; // P22 W2 闲置交易状态
      allowComment?: boolean; // P25-W2 树洞开放评论（false=作者关闭评论）
      peizhenInfo?: {
        hospital?: string | null;
        visitDate?: string | null;
        visitTime?: string | null;
        department?: string | null;
        services?: string[];
        reward?: string | null;
      } | null; // P0-30 陪诊结构化信息
    } | null) {
      if (!p) return;
      const isAnon = this.data.anonymous;
      const isUpdated = !!p.updatedAt && !!p.createdAt && p.updatedAt !== p.createdAt;
      // P0-30 陪诊信息小卡行（标签+值在 TS 拼好；字段可空，只显示已填项）
      const lines: string[] = [];
      const info = p.peizhenInfo;
      if (info) {
        if (info.hospital) lines.push(`就诊医院：${info.hospital}`);
        if (info.visitDate || info.visitTime) {
          lines.push(`就诊时间：${info.visitDate ?? ''}${info.visitDate && info.visitTime ? ' ' : ''}${info.visitTime ?? ''}`);
        }
        if (info.department) lines.push(`科室：${info.department}`);
        if (info.services && info.services.length > 0) lines.push(`需要的服务：${info.services.join('、')}`);
        if (info.reward) lines.push(`报酬：${info.reward}`);
      }
      const content = typeof p.content === 'string' ? p.content : '';
      const needsExpand = content.length > 100;
      const collapsedContent = needsExpand ? `${content.slice(0, 80)}…` : content;
      const postId = p.id ?? '';
      const expanded = this.data.contentPostId === postId && this.data.expanded;
      this.setData({
        timeText: formatTime(isUpdated && p.updatedAt ? p.updatedAt : p.createdAt ?? ''),
        isUpdated,
        isSold: p.tradeStatus === 'SOLD',
        avatarChar: isAnon ? '?' : ((p.authorNickname ?? '?').slice(0, 1)),
        hasAvatar: !isAnon && !!p.authorAvatarUrl,
        commentClosed: isAnon && p.allowComment === false,
        imgLayout: this.calcLayout(p.images?.length ?? 0),
        peizhenLines: lines,
        hasPeizhen: lines.length > 0,
        contentPostId: postId,
        fullContent: content,
        collapsedContent,
        displayContent: expanded ? content : collapsedContent,
        needsExpand,
        expanded,
      });
    },
  },
  methods: {
    toggleExpand() {
      if (!this.data.needsExpand) return;
      const expanded = !this.data.expanded;
      this.setData({
        expanded,
        displayContent: expanded ? this.data.fullContent : this.data.collapsedContent,
      });
    },
    calcLayout(n: number): '' | 'one' | 'two' | 'three' {
      if (n <= 0) return '';
      if (n === 1) return 'one';
      if (n <= 4) return 'two';
      return 'three';
    },
    onTap() {
      // CR-001: 匿名卡点击由父页面处理跃（父层 bindtap 决定跳表白墙/树洞详情）
      if (this.data.anonymous) return; // 父层处理
      const p = this.data.post as { id?: string } | null;
      if (!p?.id) return;
      wx.navigateTo({ url: `/pages/post-detail/index?id=${p.id}` });
    },
    onLike() {
      // CR-001: disabled 时弹出提示，不触发点赞
      if (this.data.disabled) {
        wx.showToast({ title: this.data.disabledReason, icon: 'none' });
        return;
      }
      this.triggerEvent('like', { id: (this.data.post as { id: string })?.id });
    },
    onComment() {
      // CR-001: disabled 时弹出提示，不触发跳转
      if (this.data.disabled) {
        wx.showToast({ title: this.data.disabledReason, icon: 'none' });
        return;
      }
      const p = this.data.post as { id?: string } | null;
      if (!p?.id) return;
      // 匿名卡（树洞）→ 树洞详情并聚焦评论；实名卡（表白墙）→ 表白墙详情并聚焦评论
      if (this.data.anonymous) {
        wx.navigateTo({ url: `/pages/treehole/detail/index?id=${p.id}&focus=1` });
        return;
      }
      wx.navigateTo({ url: `/pages/post-detail/index?id=${p.id}&focus=1` });
    },
    onAuthor() {
      const post = this.data.post as { anonId?: string; authorId?: string; isAnonymous?: boolean } | null;
      if (this.data.anonymous) {
        if (post?.anonId) this.triggerEvent('author', { anonId: post.anonId });
        return;
      }
      if (post?.isAnonymous) {
        this.onTap();
        return;
      }
      if (!post?.authorId) return;
      wx.navigateTo({
        url: `/pages/user-profile/index?id=${encodeURIComponent(post.authorId)}`,
      });
    },
    // 转发按钮 catchtap 吞冒泡：open-type=share 交给宿主页 onShareAppMessage，阻止冒泡到卡片 onTap 跳详情
    onShareTap() {
      // noop：仅阻止冒泡
    },
    // P17 版块标签 → 版块页（对齐逆向话题标签进版块）
    onBoardTag() {
      const post = this.data.post as { boardId?: string | null; boardName?: string | null } | null;
      if (!post?.boardId) return;
      const name = post.boardName || '版块';
      wx.navigateTo({
        url: `/pages/board/board/index?boardId=${encodeURIComponent(post.boardId)}&boardName=${encodeURIComponent(name)}`,
      });
    },
    previewImage(e: WechatMiniprogram.TouchEvent) {
      const { src } = e.currentTarget.dataset as { src: string };
      const imgs = ((this.data.post as { images: string[] })?.images ?? []);
      wx.previewImage({ current: src, urls: imgs });
    },
  },
});
