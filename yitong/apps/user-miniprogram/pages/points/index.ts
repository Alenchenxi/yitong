// P18-9 人品页对齐逆向（packagesMy/score 余额面板 + 记录列表 / packagesA/scoreShop 签到日历 + 补签）：
// 顶部主题色数字 + 人品值 + 双胶囊 tab（record 记录 / gain 获得）；记录 tab 描边卡自动触底加载；
// 获得 tab 由 getPointsTasks 动态拼规则说明（无图片）；签到日历（连接条/可补描边/已补「亡羊补牢」）。
// 几何隔离骨架：.page 纵向 flex + 100vh，顶部面板普通布局（非 fixed），内容收进 scroll-view.page-body 内滚；
// 页面级下拉刷新走 scroll-view refresher，触底加载走 bindscrolltolower，goTasks 走 scroll-into-view。
// 配色全部走主题变量（默认主色 #F9C801），不写死主题色；WXML 复杂计算全部在 TS 预计算。
import type { AppInstance } from '../../app';
import { bindThemePage, themePageInitData } from '../../stores/theme';
import { formatTime } from '../../utils/auth';
import {
  POINTS_INSUFFICIENT_CODE,
  POINT_SOURCE_LABELS,
  checkinPoints,
  getCheckinCalendar,
  getPointLedger,
  getPointsSummary,
  getPointsTasks,
  makeupCheckin,
  reportShareTask,
  type CheckinCalendarVo,
  type PointLedgerVo,
  type PointsSummaryVo,
  type PointsTaskVo,
} from '../../services/points';

interface CalendarCellView {
  key: string;
  blank: boolean;
  date: string;
  dayText: string;
  checkedIn: boolean;
  isMakeup: boolean;
  isToday: boolean;
  canMakeup: boolean;
  linkLeft: boolean;
  linkRight: boolean;
  cellClass: string;
}

interface TaskItemView {
  code: string;
  title: string;
  rewardText: string;
  progressText: string;
  progressStyle: string;
  completed: boolean;
  actionText: string;
  actionType: string; // checkin / share / post / profile / square
}

interface LedgerItemView {
  id: string;
  title: string;
  timeText: string;
  deltaText: string;
}

interface GainRuleView {
  key: string;
  title: string;
  rewardText: string;
}

interface GainLineView {
  key: string;
  text: string;
}

// 获得 tab 备注/使用说明（对齐逆向 score 规则长图的三段卡）
function buildGainNotes(dailyCap: number): GainLineView[] {
  return [
    { key: 'note-cap', text: `A. 每日校园豆获取上限 ${dailyCap}（北京时间 0 点重置）；` },
    { key: 'note-audit', text: 'B. 评论、发帖等任务需审核通过或有效操作后发放；' },
    { key: 'note-streak', text: 'C. 连续签到每满 7 天额外 +15，每满 30 天赠送 1 张补签卡（补签不发放校园豆）；' },
    { key: 'note-cheat', text: 'D. 恶意刷屏、灌水等异常行为不发放校园豆，平台有权回收违规所得。' },
  ];
}

const GAIN_USAGE_LINES: GainLineView[] = [
  { key: 'use-admire', text: 'A. 可用于表白墙 / 秘密校园帖子赞赏；' },
  { key: 'use-party', text: 'B. 可用于攒局相关消费；' },
  { key: 'use-bottle', text: 'C. 可用于校园漂流瓶 / 秋波相关消费；' },
  { key: 'use-rule', text: 'D. 校园豆不可提现、不可转让，具体以页面展示为准。' },
];

type ActiveTab = 'record' | 'gain';

const WEEK_DAYS = ['日', '一', '二', '三', '四', '五', '六'];
const LEDGER_PAGE_SIZE = 20;
const LEDGER_MAX = 500; // 明细分页追加上限：达到后截断并停止继续加载
const LEDGER_MAX_TEXT = `仅展示最近 ${LEDGER_MAX} 条记录`;
const LOW_BALANCE_THRESHOLD = 20;
const MAKEUP_RANGE_DAYS = 30;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function localDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function localTodayStr(): string {
  return localDateStr(new Date());
}

function localMonthStr(): string {
  return localTodayStr().slice(0, 7);
}

function shiftMonth(month: string, delta: number): string {
  const parts = month.split('-');
  const year = Number(parts[0]) || new Date().getFullYear();
  const mon = Number(parts[1]) || 1;
  const d = new Date(Date.UTC(year, mon - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
}

//date 距今过去天数（正数=过去，0=今天，负数=未来）
function pastDays(date: string): number {
  const today = localTodayStr();
  const t = Date.parse(`${today}T00:00:00Z`);
  const d = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(t) || Number.isNaN(d)) return 0;
  return Math.round((t - d) / 86400000);
}

function monthText(month: string): string {
  const parts = month.split('-');
  const y = Number(parts[0]) || 0;
  const m = Number(parts[1]) || 0;
  return `${y}年${m}月`;
}

function defaultSummary(): PointsSummaryVo {
  return {
    balance: 0,
    makeupCards: 0,
    checkinStreak: 0,
    todayCheckedIn: false,
    todayEarned: 0,
    dailyCap: 100,
    remaining: 100,
    capped: false,
  };
}

// 日历单元格预计算：今日显示「今」；可补日主题描边+「补」角标；已补签浅色填充无角标；
// 已签到连续日左右连接条（列首不画左、列尾不画右）。
function buildCalendarCells(cal: CheckinCalendarVo): CalendarCellView[] {
  const cells: CalendarCellView[] = [];
  const first = `${cal.month}-01`;
  const weekday = new Date(`${first}T00:00:00Z`).getUTCDay();
  for (let i = 0; i < weekday; i += 1) {
    cells.push({
      key: `blank-${i}`,
      blank: true,
      date: '',
      dayText: '',
      checkedIn: false,
      isMakeup: false,
      isToday: false,
      canMakeup: false,
      linkLeft: false,
      linkRight: false,
      cellClass: 'calendar-cell cell-blank',
    });
  }
  cal.days.forEach((d) => {
    const diff = pastDays(d.date);
    const canMakeup = !d.checkedIn && !d.isToday && diff >= 1 && diff <= MAKEUP_RANGE_DAYS;
    let cellClass = 'calendar-cell';
    if (d.checkedIn) cellClass += d.isMakeup ? ' cell-makeup' : ' cell-checked';
    else if (d.isToday) cellClass += ' cell-today';
    else if (canMakeup) cellClass += ' cell-missed';
    else cellClass += ' cell-dim';
    cells.push({
      key: d.date,
      blank: false,
      date: d.date,
      dayText: d.isToday ? '今' : String(Number(d.date.slice(8, 10))),
      checkedIn: d.checkedIn,
      isMakeup: d.isMakeup,
      isToday: d.isToday,
      canMakeup,
      linkLeft: false,
      linkRight: false,
      cellClass,
    });
  });
  // 连接条：仅已签到（含已补签）日与相邻已签到日相连；按所在列判断行首/行尾
  cells.forEach((cell, idx) => {
    if (cell.blank || !cell.checkedIn) return;
    const col = idx % 7;
    const prev = cells[idx - 1];
    const next = cells[idx + 1];
    cell.linkLeft = col !== 0 && !!prev && !prev.blank && prev.checkedIn;
    cell.linkRight = col !== 6 && !!next && !next.blank && next.checkedIn;
  });
  return cells;
}

function toTaskView(t: PointsTaskVo): TaskItemView {
  const target = t.target > 0 ? t.target : 1;
  const progress = Math.min(t.progress, target);
  const pct = Math.round((progress / target) * 100);
  let actionType = 'square';
  if (t.code === 'checkin') actionType = 'checkin';
  else if (t.code === 'share') actionType = 'share';
  else if (t.code === 'post' || t.code === 'first_post') actionType = 'post';
  else if (t.code === 'profile') actionType = 'profile';
  return {
    code: t.code,
    title: t.title,
    rewardText: `+${t.reward}`,
    progressText: `已完成 ${progress}/${target}`,
    progressStyle: `width:${pct}%`,
    completed: t.completed,
    actionText: t.completed ? '已完成' : (t.code === 'checkin' ? '签到' : '去完成'),
    actionType,
  };
}

function toLedgerView(item: PointLedgerVo): LedgerItemView {
  const remark = (item.remark || '').trim();
  return {
    id: item.id,
    title: remark || POINT_SOURCE_LABELS[item.source] || '校园豆变动',
    timeText: formatTime(item.createdAt),
    deltaText: item.delta >= 0 ? `+${item.delta}` : `${item.delta}`,
  };
}

function toGainRuleView(prefix: string, t: PointsTaskVo): GainRuleView {
  return {
    key: `${prefix}-${t.code}`,
    title: t.title,
    rewardText: `+${t.reward}`,
  };
}

// 获得 tab 规则说明：任务标题/奖励动态取自 getPointsTasks，静态规则只补后端未下发的口径
function buildGainRules(tasks: {
  dailyCap: number;
  dailyTasks: PointsTaskVo[];
  oneTimeTasks: PointsTaskVo[];
}): { daily: GainRuleView[]; oneTime: GainRuleView[]; staticRules: GainRuleView[] } {
  return {
    daily: tasks.dailyTasks.map((t) => toGainRuleView('daily', t)),
    oneTime: tasks.oneTimeTasks.map((t) => toGainRuleView('once', t)),
    staticRules: [
      { key: 'rule-cap', title: `每日校园豆获取上限 ${tasks.dailyCap}`, rewardText: '' },
      { key: 'rule-streak', title: '连续签到每满 7 天额外 +15', rewardText: '' },
      { key: 'rule-card', title: '连续签到每满 30 天赠送 1 张补签卡（补签不发放校园豆）', rewardText: '' },
    ],
  };
}

Page({
  data: {
    ...themePageInitData(),
    weekDays: WEEK_DAYS,
    loaded: false,
    loadError: false,
    summary: defaultSummary(),
    lowBalance: false,
    lowBalanceText: '',
    activeTab: 'record' as ActiveTab,
    refreshing: false,
    scrollIntoView: '',
    calendarMonth: localMonthStr(),
    calendarCells: [] as CalendarCellView[],
    calendarCheckedDays: 0,
    calendarCanNext: false,
    calendarIsCurrent: true,
    calendarLoading: false,
    monthText: monthText(localMonthStr()),
    bonusTip: '',
    checkinTip: '每日签到 +5，连续 7 天额外 +15',
    checkingIn: false,
    makingUp: false,
    tasks: {
      dailyCap: 100,
      todayEarned: 0,
      remaining: 100,
      capped: false,
      dailyTasks: [] as PointsTaskVo[],
      oneTimeTasks: [] as PointsTaskVo[],
    },
    dailyTasks: [] as TaskItemView[],
    oneTimeTasks: [] as TaskItemView[],
    gainDailyRules: [] as GainRuleView[],
    gainOneTimeRules: [] as GainRuleView[],
    gainStaticRules: [] as GainRuleView[],
    gainNotes: buildGainNotes(100),
    gainUsageLines: GAIN_USAGE_LINES,
    ledgerList: [] as LedgerItemView[],
    ledgerCursor: '',
    ledgerHasMore: false,
    ledgerLimitReached: false,
    ledgerLimitText: LEDGER_MAX_TEXT,
    ledgerLoaded: false,
    ledgerLoading: false,
    ledgerLoadMoreFailed: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    if (!app.requireAuth()) return;
    await this.reloadAll();
  },

  // scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    try {
      await this.reloadAll();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  // scroll-view 触底：记录 tab 自动加载下一屏明细；上次失败后改由「加载更多」手动重试
  onScrollLower() {
    if (this.data.activeTab !== 'record') return;
    if (this.data.ledgerLoadMoreFailed) return;
    void this.loadLedger(false);
  },

  switchTab(e: WechatMiniprogram.TouchEvent) {
    const tab = String(e.currentTarget.dataset.tab ?? '');
    if (tab !== 'record' && tab !== 'gain') return;
    if (this.data.activeTab === tab) return;
    this.setData({ activeTab: tab });
  },

  onShareAppMessage() {
    void reportShareTask('miniprogram').catch(() => undefined);
    return {
      title: '温州大学校园墙 · 我的校园豆',
      path: '/pages/square/index',
    };
  },

  onShareTimeline() {
    void reportShareTask('miniprogram').catch(() => undefined);
    return {
      title: '温州大学校园墙 · 我的校园豆',
      query: '',
    };
  },

  // ===== 加载 =====

  async reloadAll() {
    const ok = await this.refreshCore(true);
    if (ok) this.setData({ loaded: true, loadError: false });
  },

  // 核心数据刷新：概览 + 任务 + 日历（当前查看月）+ 明细首页；返回是否成功（失败置 loadError）
  async refreshCore(resetLedger: boolean): Promise<boolean> {
    try {
      const [summary, tasks, calendar] = await Promise.all([
        getPointsSummary(),
        getPointsTasks(),
        getCheckinCalendar(this.data.calendarMonth),
      ]);
      this.applySummary(summary);
      this.applyTasks(tasks);
      this.applyCalendar(calendar);
      this.setData({ loadError: false });
    } catch (e) {
      this.handleError(e);
      this.setData({ loadError: true });
      return false;
    }
    if (resetLedger) await this.loadLedger(true);
    return true;
  },

  applySummary(summary: PointsSummaryVo) {
    const low = summary.balance < LOW_BALANCE_THRESHOLD;
    this.setData({
      summary,
      lowBalance: low,
      lowBalanceText: low ? `校园豆不足，当前余额仅 ${summary.balance}，完成下方任务可获取校园豆` : '',
    });
    this.applyCheckinHint(summary.checkinStreak, summary.todayCheckedIn);
  },

  applyCheckinHint(streak: number, todayCheckedIn: boolean) {
    let bonusTip = '连续签到第 7 天额外 +15，第 30 天赠补签卡';
    if (streak > 0) {
      const mod = streak % 7;
      if (mod === 0) bonusTip = `连续第 ${streak} 天已含额外 +15`;
      else bonusTip = `再连续 ${7 - mod} 天可得额外 +15`;
    }
    this.setData({
      bonusTip,
      checkinTip: todayCheckedIn ? '今日已签到，明天记得再来哦' : '每日签到 +5，连续 7 天额外 +15',
    });
  },

  applyTasks(tasks: {
    dailyCap: number;
    todayEarned: number;
    remaining: number;
    capped: boolean;
    dailyTasks: PointsTaskVo[];
    oneTimeTasks: PointsTaskVo[];
  }) {
    const rules = buildGainRules(tasks);
    this.setData({
      tasks,
      dailyTasks: tasks.dailyTasks.map(toTaskView),
      oneTimeTasks: tasks.oneTimeTasks.map(toTaskView),
      gainDailyRules: rules.daily,
      gainOneTimeRules: rules.oneTime,
      gainStaticRules: rules.staticRules,
      gainNotes: buildGainNotes(tasks.dailyCap),
      gainUsageLines: GAIN_USAGE_LINES,
    });
  },

  applyCalendar(cal: CheckinCalendarVo) {
    const current = localMonthStr();
    this.setData({
      calendarMonth: cal.month,
      calendarCells: buildCalendarCells(cal),
      calendarCheckedDays: cal.checkedDays,
      calendarCanNext: cal.month < current,
      calendarIsCurrent: cal.month === current,
      monthText: monthText(cal.month),
    });
    this.applyCheckinHint(cal.checkinStreak, cal.todayCheckedIn);
  },

  async loadCalendar(month: string) {
    if (this.data.calendarLoading) return;
    this.setData({ calendarLoading: true });
    try {
      const cal = await getCheckinCalendar(month);
      this.applyCalendar(cal);
    } catch (e) {
      this.handleError(e);
    } finally {
      this.setData({ calendarLoading: false });
    }
  },

  async loadLedger(reset: boolean) {
    if (this.data.ledgerLoading) return;
    if (!reset && (!this.data.ledgerHasMore || !this.data.ledgerCursor || this.data.ledgerLimitReached)) return;
    this.setData({ ledgerLoading: true, ledgerLoadMoreFailed: false });
    try {
      const cursor = reset ? undefined : (this.data.ledgerCursor || undefined);
      const page = await getPointLedger(cursor, LEDGER_PAGE_SIZE);
      const items = page.list.map(toLedgerView);
      let list = reset ? items : [...this.data.ledgerList, ...items];
      let hasMore = !!page.hasMore && !!page.nextCursor;
      let limitReached = false;
      if (list.length >= LEDGER_MAX) {
        list = list.slice(0, LEDGER_MAX);
        hasMore = false;
        limitReached = true;
      }
      this.setData({
        ledgerList: list,
        ledgerCursor: page.nextCursor || '',
        ledgerHasMore: hasMore,
        ledgerLimitReached: limitReached,
        ledgerLoaded: true,
        ledgerLoadMoreFailed: false,
      });
    } catch {
      if (reset) {
        this.setData({
          ledgerList: [],
          ledgerCursor: '',
          ledgerHasMore: false,
          ledgerLimitReached: false,
          ledgerLoaded: true,
          ledgerLoadMoreFailed: false,
        });
      } else {
        // 自动触底加载失败：保留已加载记录，底部露出「加载更多」供点击重试
        this.setData({ ledgerLoadMoreFailed: true });
      }
    } finally {
      this.setData({ ledgerLoading: false });
    }
  },

  // 仅失败时可见的「加载更多」重试
  onLedgerMore() {
    if (this.data.ledgerLoading) return;
    void this.loadLedger(false);
  },

  // ===== 签到 / 补签 =====

  prevMonth() {
    if (this.data.calendarLoading) return;
    void this.loadCalendar(shiftMonth(this.data.calendarMonth, -1));
  },

  nextMonth() {
    if (this.data.calendarLoading || !this.data.calendarCanNext) return;
    void this.loadCalendar(shiftMonth(this.data.calendarMonth, 1));
  },

  backToCurrentMonth() {
    if (this.data.calendarLoading || this.data.calendarIsCurrent) return;
    void this.loadCalendar(localMonthStr());
  },

  async doCheckin() {
    if (this.data.checkingIn) return;
    if (this.data.summary.todayCheckedIn) {
      wx.showToast({ title: '今日已签到', icon: 'none' });
      return;
    }
    this.setData({ checkingIn: true });
    try {
      const res = await checkinPoints();
      if (res.alreadyCheckedIn) {
        wx.showToast({ title: '今日已签到', icon: 'none' });
      } else {
        const lines: string[] = [`获得 ${res.amount} 校园豆`];
        if (res.bonusAmount > 0) lines.push(`含连续第 ${res.streakDay} 天额外奖励 +${res.bonusAmount}`);
        if (res.makeupCardAwarded) lines.push('获赠 1 张补签卡');
        if (res.capped && res.message) lines.push(res.message);
        wx.showModal({
          title: '签到成功',
          content: lines.join('，'),
          showCancel: false,
          confirmText: '好的',
          confirmColor: this.data.themeColor,
        });
      }
      await this.refreshCore(true);
    } catch (e) {
      this.handleError(e);
    } finally {
      this.setData({ checkingIn: false });
    }
  },

  onDayTap(e: WechatMiniprogram.TouchEvent) {
    const idx = Number(e.currentTarget.dataset.index);
    const cell = this.data.calendarCells[idx];
    if (!cell || cell.blank) return;
    if (cell.checkedIn) {
      if (cell.isMakeup) {
        wx.showModal({
          content: '亡羊补牢 未为晚也',
          showCancel: false,
          confirmColor: this.data.themeColor,
        });
      }
      return;
    }
    if (cell.isToday) {
      void this.doCheckin();
      return;
    }
    const diff = pastDays(cell.date);
    if (diff < 1) return;
    if (diff > MAKEUP_RANGE_DAYS) {
      wx.showToast({ title: '仅支持补签近 30 天内的日期', icon: 'none' });
      return;
    }
    this.confirmMakeup(cell.date);
  },

  confirmMakeup(date: string) {
    if (this.data.summary.makeupCards <= 0) {
      wx.showModal({
        title: '补签卡不足',
        content: '连续签到每满 30 天可获赠 1 张补签卡，补签不发放校园豆奖励。',
        showCancel: false,
        confirmText: '知道了',
        confirmColor: this.data.themeColor,
      });
      return;
    }
    const label = `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
    wx.showModal({
      title: '使用补签卡',
      content: `使用 1 张补签卡补签 ${label}？补签当日不发放校园豆奖励。`,
      confirmText: '补签',
      confirmColor: this.data.themeColor,
      success: (r) => {
        if (r.confirm) void this.doMakeup(date);
      },
    });
  },

  async doMakeup(date: string) {
    if (this.data.makingUp) return;
    this.setData({ makingUp: true });
    try {
      await makeupCheckin(date);
      wx.showToast({ title: '补签成功', icon: 'success' });
      await this.refreshCore(true);
    } catch (e) {
      this.handleError(e);
    } finally {
      this.setData({ makingUp: false });
    }
  },

  // ===== 任务去完成 =====

  onTaskAction(e: WechatMiniprogram.TouchEvent) {
    const actionType = String(e.currentTarget.dataset.type ?? '');
    if (actionType === 'checkin') {
      void this.doCheckin();
      return;
    }
    if (actionType === 'share') {
      wx.showModal({
        title: '分享任务',
        content: '点击右上角「···」转发给好友，分享帖子或小程序每日首次可得 +5 校园豆。',
        showCancel: false,
        confirmText: '去广场',
        confirmColor: this.data.themeColor,
        success: (r) => {
          if (r.confirm) wx.switchTab({ url: '/pages/square/index' });
        },
      });
      return;
    }
    if (actionType === 'post') {
      wx.navigateTo({ url: '/pages/post-create/index' });
      return;
    }
    if (actionType === 'profile') {
      wx.navigateTo({ url: '/pages/profile/edit/index' });
      return;
    }
    wx.switchTab({ url: '/pages/square/index' });
  },

  // 几何隔离骨架下 wx.pageScrollTo 失效：改用 scroll-view scroll-into-view 定位任务列表
  goTasks() {
    const scroll = () => {
      this.setData({ scrollIntoView: '' }, () => {
        this.setData({ scrollIntoView: 'points-tasks' });
      });
    };
    if (this.data.activeTab !== 'gain') {
      this.setData({ activeTab: 'gain' }, scroll);
      return;
    }
    scroll();
  },

  handleError(e: unknown) {
    const err = e as { code?: number; message?: string } | undefined;
    if (err?.code === POINTS_INSUFFICIENT_CODE) {
      wx.showModal({
        title: '校园豆不足',
        content: '当前校园豆不足，完成每日任务可以获取校园豆。',
        confirmText: '去做任务',
        cancelText: '取消',
        confirmColor: this.data.themeColor,
        success: (r) => {
          if (r.confirm) this.goTasks();
        },
      });
    }
  },
});
