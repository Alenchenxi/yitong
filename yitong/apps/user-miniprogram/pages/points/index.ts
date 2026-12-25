// P1 人品积分页（「我的 → 人品」）：余额 / 签到日历（含补签）/ 人品任务（含去完成入口）/ 人品明细。
// 视觉参考逆向 packagesMy/score（余额面板 + 记录列表）与 packagesA/scoreShop（签到日历 + 补签）；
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
  markText: string;
  todayText: string;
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
  deltaClass: string;
  balanceText: string;
}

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
      markText: '',
      todayText: '',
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
    let markText = '';
    if (d.checkedIn) markText = d.isMakeup ? '补' : '✓';
    else if (canMakeup) markText = '补';
    cells.push({
      key: d.date,
      blank: false,
      date: d.date,
      dayText: String(Number(d.date.slice(8, 10))),
      checkedIn: d.checkedIn,
      isMakeup: d.isMakeup,
      isToday: d.isToday,
      markText,
      todayText: d.isToday && !d.checkedIn ? '今' : '',
      cellClass,
    });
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
  const income = item.delta >= 0;
  return {
    id: item.id,
    title: remark || POINT_SOURCE_LABELS[item.source] || '人品变动',
    timeText: formatTime(item.createdAt),
    deltaText: income ? `+${item.delta}` : `${item.delta}`,
    deltaClass: income ? 'ledger-delta ledger-income' : 'ledger-delta ledger-expense',
    balanceText: `余额 ${item.balanceAfter}`,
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
    calendarMonth: localMonthStr(),
    calendarCells: [] as CalendarCellView[],
    calendarCanNext: false,
    calendarIsCurrent: true,
    calendarLoading: false,
    monthText: monthText(localMonthStr()),
    streakTip: '',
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
    ledgerList: [] as LedgerItemView[],
    ledgerCursor: '',
    ledgerHasMore: false,
    ledgerLimitReached: false,
    ledgerLimitText: LEDGER_MAX_TEXT,
    ledgerLoaded: false,
    ledgerLoading: false,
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

  async onPullDownRefresh() {
    await this.reloadAll();
    wx.stopPullDownRefresh();
  },

  onReachBottom() {
    void this.loadLedger(false);
  },

  onShareAppMessage() {
    void reportShareTask('miniprogram').catch(() => undefined);
    return {
      title: '温州大学校园墙 · 我的人品',
      path: '/pages/square/index',
    };
  },

  onShareTimeline() {
    void reportShareTask('miniprogram').catch(() => undefined);
    return {
      title: '温州大学校园墙 · 我的人品',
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
      lowBalanceText: low ? `人品不足，当前余额仅 ${summary.balance}，完成下方任务可获取人品` : '',
    });
    this.applyCheckinHint(summary.checkinStreak, summary.todayCheckedIn);
  },

  applyCheckinHint(streak: number, todayCheckedIn: boolean) {
    let streakTip = '还没开始连续签到';
    let bonusTip = '连续签到第 7 天额外 +15，第 30 天赠补签卡';
    if (streak > 0) {
      streakTip = `已连续签到 ${streak} 天`;
      const mod = streak % 7;
      if (mod === 0) bonusTip = `连续第 ${streak} 天已含额外 +15`;
      else bonusTip = `再连续 ${7 - mod} 天可得额外 +15`;
    }
    this.setData({
      streakTip,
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
    this.setData({
      tasks,
      dailyTasks: tasks.dailyTasks.map(toTaskView),
      oneTimeTasks: tasks.oneTimeTasks.map(toTaskView),
    });
  },

  applyCalendar(cal: CheckinCalendarVo) {
    const current = localMonthStr();
    this.setData({
      calendarMonth: cal.month,
      calendarCells: buildCalendarCells(cal),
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
    this.setData({ ledgerLoading: true });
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
      });
    } catch {
      if (reset) {
        this.setData({
          ledgerList: [],
          ledgerCursor: '',
          ledgerHasMore: false,
          ledgerLimitReached: false,
          ledgerLoaded: true,
        });
      }
    } finally {
      this.setData({ ledgerLoading: false });
    }
  },

  onLedgerMore() {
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
        const lines: string[] = [`获得 ${res.amount} 人品`];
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
      if (cell.isMakeup) wx.showToast({ title: '该日已补签', icon: 'none' });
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
        content: '连续签到每满 30 天可获赠 1 张补签卡，补签不发放人品奖励。',
        showCancel: false,
        confirmText: '知道了',
        confirmColor: this.data.themeColor,
      });
      return;
    }
    const label = `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
    wx.showModal({
      title: '使用补签卡',
      content: `使用 1 张补签卡补签 ${label}？补签当日不发放人品奖励。`,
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
        content: '点击右上角「···」转发给好友，分享帖子或小程序每日首次可得 +5 人品。',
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

  goTasks() {
    wx.pageScrollTo({ selector: '#points-tasks', duration: 300, fail: () => undefined });
  },

  handleError(e: unknown) {
    const err = e as { code?: number; message?: string } | undefined;
    if (err?.code === POINTS_INSUFFICIENT_CODE) {
      wx.showModal({
        title: '人品不足',
        content: '当前人品不足，完成每日任务可以获取人品。',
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
