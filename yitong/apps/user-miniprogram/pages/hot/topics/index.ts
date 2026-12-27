import type { AppInstance } from '../../../app';
import {
  listTopics,
  listActivityTopics,
  type TopicVo,
  type ActivityTopicVo,
} from '../../../services/confession';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

// P23-01 话题广场：校园话题（GET /topics）+ 活动专题（GET /activity-topics）列表聚合页。
// 复用已有公开话题接口；两 tab 切换，卡片点击进入话题/专题详情页（pages/hot/topic/index?kind=topic|activity&id=）。
// 主题根 theme-{{theme}}，样式只用 --color-* / --yt-* 变量；WXML 零方法调用/零数组对象字面量；不新增图片。

type TopicTab = 'topic' | 'activity';

interface TopicDisplayItem {
  id: string;
  title: string;
  desc: string;
  coverUrl: string;
  coverChar: string;
  countText: string;
}

interface ActivityTopicDisplayItem {
  id: string;
  title: string;
  desc: string;
  coverUrl: string;
  coverChar: string;
  createdText: string;
}

function formatDateText(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function buildTopicItems(list: TopicVo[]): TopicDisplayItem[] {
  return list.map((topic) => ({
    id: topic.id,
    title: topic.name,
    desc: topic.description || '',
    coverUrl: topic.coverUrl || '',
    coverChar: (topic.name || '话').slice(0, 1),
    countText: `${topic.postCount} 篇帖子`,
  }));
}

function buildActivityTopicItems(list: ActivityTopicVo[]): ActivityTopicDisplayItem[] {
  return list.map((topic) => ({
    id: topic.id,
    title: topic.title,
    desc: topic.description || '',
    coverUrl: topic.coverUrl || '',
    coverChar: (topic.title || '专').slice(0, 1),
    createdText: topic.createdAt ? `创建于 ${formatDateText(topic.createdAt)}` : '',
  }));
}

Page({
  data: {
    ...themePageInitData(),
    tabs: [
      { key: 'topic', label: '校园话题' },
      { key: 'activity', label: '活动专题' },
    ],
    activeTab: 'topic' as TopicTab,
    topicList: [] as TopicDisplayItem[],
    activityList: [] as ActivityTopicDisplayItem[],
    loading: true,
    failed: false,
    refreshing: false, // P29 scroll-view 下拉刷新受控态
  },

  themeUnsubscribe: null as (() => void) | null,
  _seq: 0,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
  },

  async onShow() {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    await this.load();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  // P29 scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    try {
      await this.load();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  switchTab(e: WechatMiniprogram.TouchEvent) {
    const key = e.currentTarget.dataset.key as TopicTab;
    if (!key || key === this.data.activeTab) return;
    this.setData({ activeTab: key });
  },

  async load() {
    const seq = ++this._seq;
    this.setData({ loading: true, failed: false });
    try {
      const [topics, activityTopics] = await Promise.all([listTopics(), listActivityTopics()]);
      if (seq !== this._seq) return;
      this.setData({
        topicList: buildTopicItems(topics),
        activityList: buildActivityTopicItems(activityTopics),
        loading: false,
      });
    } catch {
      if (seq !== this._seq) return;
      this.setData({ loading: false, failed: true });
    }
  },

  retry() {
    void this.load();
  },

  onTapTopic(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined;
    if (!id) return;
    wx.navigateTo({ url: `/pages/hot/topic/index?kind=topic&id=${encodeURIComponent(id)}` });
  },

  onTapActivityTopic(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined;
    if (!id) return;
    wx.navigateTo({ url: `/pages/hot/topic/index?kind=activity&id=${encodeURIComponent(id)}` });
  },
});
