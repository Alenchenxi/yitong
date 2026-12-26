import type { AppInstance } from '../../../app';
import {
  PERSONALITY_THEMES,
  PURE_THEMES,
  getThemeOption,
  isVipUser,
  themePageInitData,
  type ThemeColorOption,
  type ThemeMode,
  type ThemeState,
} from '../../../stores/theme';

// 主题设置页（对齐 duoduo packagesA/themeSetting + packagesMy/generalsettings 主题段）：
// 1) 亮/暗模式：浅色/深色预览 + 切换方式（手动 / 跟随微信）；
// 2) 纯色主题：每日随机 + 9 种纯色（默认平台主色 #F9C801），点选即全局生效；
// 3) 个性主题：预览卡网格（VIP 角标 + 使用中蒙层），点击进预览浮层（swiper + 圆点 + 使用主题按钮）。
// 逆向原版为独立详情页 detail；本项目不改 app.json 注册新页，预览浮层在本页内实现，交互与结构对齐。
// WXML 限制：所有视图态（选中/使用中/描边色）均在 TS 预计算，模板零方法调用、零数组/对象字面量。

interface ThemeItemView {
  classPrefix: string;
  name: string;
  color: string;
  darkColor: string;
  swatchColor: string;
  isSelected: boolean;
}

interface VipItemView {
  classPrefix: string;
  name: string;
  color: string;
  darkColor: string;
  vip: boolean;
  isSelected: boolean;
  previewStyle: string;
  cardBg: string;
}

interface DetailSlide {
  key: string;
  label: string;
  variant: string;
  color: string;
  darkColor: string;
  previewStyle: string;
  pageBg: string;
  cardBg: string;
  textColor: string;
  strokeColor: string;
  accentTextColor: string;
}

interface ManualOption {
  key: ThemeMode;
  name: string;
  desc: string;
  active: boolean;
}

const PAGE_TITLE = '主题设置';

// 预览放大离屏画布尺寸（与 500×1083rpx 预览卡同比例，2rpx 折 1 画布 px，输出 2 倍图）
const PREVIEW_CANVAS_WIDTH = 250;
const PREVIEW_CANVAS_HEIGHT = 542;

function readableTextColor(hex: string): string {
  const normalized = hex.replace('#', '');
  if (normalized.length !== 6) return '#FFFFFF';
  const r = parseInt(normalized.slice(0, 2), 16);
  const g = parseInt(normalized.slice(2, 4), 16);
  const b = parseInt(normalized.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return '#FFFFFF';
  const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
  return luminance > 170 ? '#1D2129' : '#FFFFFF';
}

// 导航栏前景色（黑/白）按背景亮度计算（与 stores/theme.ts applyThemeChrome 同口径）
function resolveNavFrontColor(hex: string): '#ffffff' | '#000000' {
  const normalized = hex.replace('#', '');
  if (normalized.length === 6) {
    const r = parseInt(normalized.slice(0, 2), 16);
    const g = parseInt(normalized.slice(2, 4), 16);
    const b = parseInt(normalized.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
      return luminance > 170 ? '#000000' : '#ffffff';
    }
  }
  return '#ffffff';
}

function buildThemeItems(state: ThemeState): ThemeItemView[] {
  return PURE_THEMES.map((item) => {
    const darkColor = item.darkColor || item.color;
    return {
      classPrefix: item.classPrefix,
      name: item.name,
      color: item.color,
      darkColor,
      swatchColor: state.onDark ? darkColor : item.color,
      isSelected: !state.randomThemeFlag && item.classPrefix === state.themeColorName,
    };
  });
}

function buildVipItems(state: ThemeState): VipItemView[] {
  const cardBg = state.onDark ? '#1A1A2A' : '#FFFFFF';
  return PERSONALITY_THEMES.map((item) => {
    const darkColor = item.darkColor || item.color;
    return {
      classPrefix: item.classPrefix,
      name: item.name,
      color: item.color,
      darkColor,
      vip: !!item.vip,
      isSelected: item.classPrefix === state.themeColorName,
      previewStyle: `linear-gradient(160deg, ${item.color} 0%, ${darkColor} 100%)`,
      cardBg,
    };
  });
}

function buildManualOptions(state: ThemeState): ManualOption[] {
  return [
    { key: 'light', name: '浅色', desc: '默认外观', active: state.theme === 'light' },
    { key: 'dark', name: '深色', desc: '夜间外观', active: state.theme === 'dark' },
  ];
}

function buildDetailSlides(option: ThemeColorOption, onDark: boolean): DetailSlide[] {
  const color = option.color;
  const darkColor = option.darkColor || option.color;
  const previewStyle = `linear-gradient(160deg, ${color} 0%, ${darkColor} 100%)`;
  const pageBg = onDark ? '#10101C' : '#F6F7FB';
  const cardBg = onDark ? '#1A1A2A' : '#FFFFFF';
  const textColor = onDark ? '#E8E8F0' : '#1D2129';
  const strokeColor = onDark ? '#2E2E40' : '#E5E6EB';
  const accentTextColor = readableTextColor(color);
  const defs = [
    { key: 'home', label: '广场首页', variant: 'home' },
    { key: 'detail', label: '帖子详情', variant: 'detail' },
    { key: 'mine', label: '个人主页', variant: 'mine' },
  ];
  return defs.map((def) => ({
    ...def,
    color,
    darkColor,
    previewStyle,
    pageBg,
    cardBg,
    textColor,
    strokeColor,
    accentTextColor,
  }));
}

Page({
  data: {
    ...themePageInitData(),
    randomThemeFlag: false,
    themeList: [] as ThemeItemView[],
    vipList: [] as VipItemView[],
    settingThemeType: 'manual' as 'manual' | 'system',
    themeTypeText: '手动',
    settingThemeManualValue: 'light' as ThemeMode,
    manualOptions: [
      { key: 'light', name: '浅色', desc: '默认外观', active: true },
      { key: 'dark', name: '深色', desc: '夜间外观', active: false },
    ] as ManualOption[],
    detailVisible: false,
    detailName: '',
    detailText: '',
    detailIsUsing: false,
    detailIsVip: false,
    detailCurIndex: 0,
    detailSlides: [] as DetailSlide[],
    detailBtnStyle: '',
    detailDotStyle: '',
    detailSubmitting: false,
    // 节日主题覆盖层：只提示与拦截切换，不影响外观模式/切换方式/预览
    festivalActive: false,
    festivalName: '',
    festivalEndText: '',
    festivalForced: false,
    userThemeColorText: '',
  },

  themeUnsubscribe: null as (() => void) | null,
  detailSubmitTimer: null as ReturnType<typeof setTimeout> | null,
  previewRendering: false,

  onLoad() {
    const app = getApp<AppInstance>();
    this.themeUnsubscribe = app.subscribeThemeState((state) => this.syncThemeView(state));
  },

  onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    const state = app.getThemeState();
    this.syncThemeView(state);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
    if (this.detailSubmitTimer) {
      clearTimeout(this.detailSubmitTimer);
      this.detailSubmitTimer = null;
    }
  },

  syncThemeView(state: ThemeState) {
    const update: Record<string, unknown> = {
      theme: state.theme,
      onDark: state.onDark,
      themeColorName: state.themeColorName,
      themeColor: state.themeColor,
      rootBackgroundColor: state.rootBackgroundColor,
      randomThemeFlag: state.randomThemeFlag,
      themeList: buildThemeItems(state),
      vipList: buildVipItems(state),
      settingThemeType: state.settingThemeType,
      themeTypeText: state.settingThemeType === 'system' ? '跟随微信' : '手动',
      settingThemeManualValue: state.settingThemeManualValue,
      manualOptions: buildManualOptions(state),
      festivalActive: state.festivalActive,
      festivalName: state.festivalName,
      festivalEndText: state.festivalEndText,
      festivalForced: state.festivalForced === true,
      userThemeColorText: state.userThemeColorText,
    };
    if (this.data.detailVisible && this.data.detailName) {
      const option = getThemeOption(this.data.detailName);
      if (option) {
        Object.assign(update, this.buildDetailUpdate(this.data.detailName, option, state));
        this.applyPreviewNavChrome(option, state);
      }
    }
    this.setData(update);
  },

  buildDetailUpdate(name: string, option: ThemeColorOption, state: ThemeState) {
    const isUsing = state.themeColorName === name;
    const buttonColor = state.onDark && option.darkColor ? option.darkColor : option.color;
    return {
      detailName: name,
      detailText: option.name,
      detailIsUsing: isUsing,
      detailIsVip: !!option.vip,
      detailSlides: buildDetailSlides(option, state.onDark),
      detailBtnStyle: isUsing ? '' : `background: ${buttonColor}; color: ${readableTextColor(buttonColor)};`,
      // 预览圆点选中色取预览主题非暗色变体 color（duoduo detail: themeName + '-theme-background-color'）
      detailDotStyle: `background-color: ${option.color};`,
    };
  },

  // 预览浮层期：导航标题改为被预览主题名，导航底色取预览主题（暗色取 darkColor），前景黑白按亮度计算
  applyPreviewNavChrome(option: ThemeColorOption, state: ThemeState) {
    const backgroundColor = state.onDark && option.darkColor ? option.darkColor : option.color;
    try {
      wx.setNavigationBarTitle({ title: option.name });
      wx.setNavigationBarColor({
        frontColor: resolveNavFrontColor(backgroundColor),
        backgroundColor,
        animation: { duration: 0, timingFunc: 'linear' },
      });
    } catch {
      // 忽略非页面上下文调用
    }
  },

  openDetail(name: string) {
    const option = getThemeOption(name);
    if (!option) return;
    const app = getApp<AppInstance>();
    const state = app.getThemeState();
    this.setData({
      detailVisible: true,
      detailCurIndex: 0,
      detailSubmitting: false,
      ...this.buildDetailUpdate(name, option, state),
    });
    this.applyPreviewNavChrome(option, state);
  },

  showVipTip() {
    wx.showModal({
      title: 'VIP 专享主题',
      content: '该主题为 VIP 专享，开通 VIP 后即可使用',
      showCancel: false,
      confirmText: '知道了',
    });
  },

  // 节日主题生效期间拦截色块/每日随机/个性主题使用（外观模式、切换方式、预览不受影响）
  // 强制指定（运营/调试强制）不按日期自动恢复，提示文案区分
  showFestivalLockedToast() {
    const name = this.data.festivalName || '节日主题';
    const title = this.data.festivalForced
      ? `当前为运营指定的${name}主题，恢复时间以管理端设置为准`
      : `${name}生效中，节日结束后自动恢复原主题`;
    wx.showToast({ title, icon: 'none' });
  },

  // 纯色主题：点选即切换（同时关闭每日随机）
  onThemeTap(e: WechatMiniprogram.TouchEvent) {
    if (this.data.festivalActive) {
      this.showFestivalLockedToast();
      return;
    }
    const name = String((e.currentTarget.dataset as { name?: string }).name || '');
    if (!name) return;
    const app = getApp<AppInstance>();
    if (!app.selectThemeColor(name)) this.showVipTip();
  },

  // 每日随机：重洗纯色池并立即应用，跨天自动轮换
  onRandomTap() {
    if (this.data.festivalActive) {
      this.showFestivalLockedToast();
      return;
    }
    const app = getApp<AppInstance>();
    app.selectRandomTheme();
  },

  // 亮/暗手动切换
  onManualTap(e: WechatMiniprogram.TouchEvent) {
    const theme = String((e.currentTarget.dataset as { theme?: string }).theme || '');
    if (theme !== 'light' && theme !== 'dark') return;
    if (this.data.settingThemeType === 'manual' && this.data.theme === theme) return;
    const app = getApp<AppInstance>();
    app.setThemeManual(theme);
  },

  // 切换方式：手动 / 跟随微信
  onThemeTypeTap() {
    wx.showActionSheet({
      itemList: ['手动', '跟随微信'],
      success: (res) => {
        const app = getApp<AppInstance>();
        if (res.tapIndex === 0) {
          app.setThemeSettingType('manual');
        } else if (res.tapIndex === 1) {
          app.setThemeSettingType('system');
        }
      },
    });
  },

  // 个性主题：打开预览浮层（对应 duoduo themeSetting/detail）
  onVipTap(e: WechatMiniprogram.TouchEvent) {
    const name = String((e.currentTarget.dataset as { name?: string }).name || '');
    if (!name) return;
    this.openDetail(name);
  },

  onDetailChange(e: WechatMiniprogram.CustomEvent) {
    const current = Number((e.detail as { current?: number }).current);
    this.setData({ detailCurIndex: Number.isFinite(current) ? current : 0 });
  },

  // 点击当前预览卡：离屏 canvas 重绘当前 mock 后调用 wx.previewImage 放大；失败静默不阻塞
  async onDetailPreview(e: WechatMiniprogram.TouchEvent) {
    const index = Number((e.currentTarget.dataset as { index?: number }).index);
    if (!Number.isFinite(index) || index !== this.data.detailCurIndex) return;
    if (this.previewRendering) return;
    const slide = this.data.detailSlides[this.data.detailCurIndex];
    if (!slide) return;
    this.previewRendering = true;
    try {
      const path = await this.renderDetailPreview(slide);
      wx.previewImage({ current: path, urls: [path] });
    } catch {
      // 放大失败静默不阻塞预览浮层与主题切换
    } finally {
      this.previewRendering = false;
    }
  },

  renderDetailPreview(slide: DetailSlide): Promise<string> {
    return new Promise((resolve, reject) => {
      const width = PREVIEW_CANVAS_WIDTH;
      const height = PREVIEW_CANVAS_HEIGHT;
      const u = (rpx: number) => rpx / 2;
      const ctx = wx.createCanvasContext('themePreviewCanvas', this);
      ctx.setFillStyle(slide.pageBg);
      ctx.fillRect(0, 0, width, height);
      // 顶部导航 mock（对应 .mock-status 28rpx + .mock-head 84rpx）
      ctx.setFillStyle(slide.color);
      ctx.fillRect(0, 0, width, u(28));
      ctx.fillRect(0, u(28), width, u(84));
      ctx.setFillStyle(slide.accentTextColor);
      ctx.setFontSize(u(28));
      ctx.setTextBaseline('middle');
      ctx.setTextAlign('left');
      ctx.fillText(slide.label, u(26), u(28) + u(42));
      ctx.setTextAlign('right');
      ctx.fillText('···', width - u(26), u(28) + u(42));
      const bodyTop = u(28) + u(84);
      const pad = u(24);
      const contentW = width - pad * 2;
      if (slide.variant === 'home') {
        const bannerY = bodyTop + pad;
        drawGradientBlock(ctx, slide, pad, bannerY, contentW, u(180), u(16));
        const tileW = contentW * 0.47;
        const tilesTop = bannerY + u(180) + u(20);
        for (let i = 0; i < 4; i += 1) {
          const col = i % 2;
          const row = Math.floor(i / 2);
          const x = pad + col * (contentW - tileW);
          const y = tilesTop + row * (u(110) + u(16));
          drawMockCard(ctx, slide, x, y, tileW, u(110), 'tile');
        }
        const postTop = tilesTop + 2 * (u(110) + u(16)) + u(16);
        drawMockCard(ctx, slide, pad, postTop, contentW, u(92), 'post');
        drawMockCard(ctx, slide, pad, postTop + u(92) + u(16), contentW, u(92), 'post');
      } else if (slide.variant === 'detail') {
        const bigY = bodyTop + pad;
        drawGradientBlock(ctx, slide, pad, bigY, contentW, u(260), u(16));
        let y = bigY + u(260) + u(16);
        drawMockCard(ctx, slide, pad, y, contentW, u(92), 'post');
        y += u(92) + u(16);
        drawMockCard(ctx, slide, pad, y, contentW, u(84), 'comment');
        y += u(84) + u(16);
        drawMockCard(ctx, slide, pad, y, contentW, u(84), 'comment');
      } else {
        const cardY = bodyTop + pad;
        drawGradientBlock(ctx, slide, pad, cardY, contentW, u(240), u(16));
        ctx.setFillStyle('rgba(255, 255, 255, 0.75)');
        ctx.beginPath();
        ctx.arc(width / 2, cardY + u(86), u(50), 0, Math.PI * 2);
        ctx.fill();
        ctx.setFillStyle('rgba(255, 255, 255, 0.85)');
        fillRoundRect(ctx, width / 2 - u(80), cardY + u(154), u(160), u(22), u(11));
        ctx.setFillStyle('rgba(255, 255, 255, 0.55)');
        fillRoundRect(ctx, width / 2 - u(55), cardY + u(188), u(110), u(16), u(8));
        const menuY = cardY + u(240) + u(20);
        const menuH = u(72) * 3 + u(12);
        fillRoundRect(ctx, pad, menuY, contentW, menuH, u(14), slide.cardBg);
        for (let i = 0; i < 3; i += 1) {
          const rowTop = menuY + u(6) + i * u(72) + u(16);
          ctx.setFillStyle(slide.color);
          ctx.beginPath();
          ctx.arc(pad + u(18) + u(20), rowTop + u(20), u(20), 0, Math.PI * 2);
          ctx.fill();
          fillRoundRect(ctx, pad + u(18) + u(52), rowTop + u(12), contentW - u(36) - u(52), u(18), u(9), slide.textColor);
        }
      }
      ctx.draw(false, () => {
        wx.canvasToTempFilePath({
          canvasId: 'themePreviewCanvas',
          x: 0,
          y: 0,
          width,
          height,
          destWidth: width * 2,
          destHeight: height * 2,
          fileType: 'png',
          success: (res) => resolve(res.tempFilePath),
          fail: reject,
        }, this);
      });
    });
  },

  onDetailConfirm() {
    if (this.data.detailSubmitting || this.data.detailIsUsing) return;
    if (this.data.festivalActive) {
      this.showFestivalLockedToast();
      return;
    }
    const name = this.data.detailName;
    if (!name) return;
    const app = getApp<AppInstance>();
    const option = getThemeOption(name);
    if (option?.vip && !isVipUser(app.globalData.user)) {
      this.showVipTip();
      return;
    }
    // 提交锁：选中态回写前 400ms 内忽略重复点击，防连点重复切换/重复 toast
    this.setData({ detailSubmitting: true });
    if (!app.selectThemeColor(name)) {
      this.setData({ detailSubmitting: false });
      this.showVipTip();
      return;
    }
    wx.showToast({ title: '已切换主题', icon: 'none' });
    if (this.detailSubmitTimer) clearTimeout(this.detailSubmitTimer);
    this.detailSubmitTimer = setTimeout(() => {
      this.detailSubmitTimer = null;
      this.setData({ detailSubmitting: false });
    }, 400);
  },

  onCloseDetail() {
    if (this.detailSubmitTimer) {
      clearTimeout(this.detailSubmitTimer);
      this.detailSubmitTimer = null;
    }
    this.setData({ detailVisible: false, detailSubmitting: false });
    try {
      wx.setNavigationBarTitle({ title: PAGE_TITLE });
    } catch {
      // 忽略非页面上下文调用
    }
    getApp<AppInstance>().syncThemeChrome();
  },

  noop() {
    // 阻止预览浮层触摸穿透到页面滚动
  },
});

function traceRoundRect(
  ctx: WechatMiniprogram.CanvasContext,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

function fillRoundRect(
  ctx: WechatMiniprogram.CanvasContext,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color?: string,
) {
  if (color) ctx.setFillStyle(color);
  traceRoundRect(ctx, x, y, w, h, r);
  ctx.fill();
}

function drawGradientBlock(
  ctx: WechatMiniprogram.CanvasContext,
  slide: DetailSlide,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const gradient = ctx.createLinearGradient(x, y, x + w, y + h);
  gradient.addColorStop(0, slide.color);
  gradient.addColorStop(1, slide.darkColor);
  ctx.setFillStyle(gradient);
  traceRoundRect(ctx, x, y, w, h, r);
  ctx.fill();
}

function drawMockCard(
  ctx: WechatMiniprogram.CanvasContext,
  slide: DetailSlide,
  x: number,
  y: number,
  w: number,
  h: number,
  kind: 'tile' | 'post' | 'comment',
) {
  fillRoundRect(ctx, x, y, w, h, 7, slide.cardBg);
  if (kind === 'tile') {
    fillRoundRect(ctx, x + 8, y + h / 2 - 11, 22, 22, 6, slide.color);
    fillRoundRect(ctx, x + 38, y + h / 2 - 4, w - 46, 8, 4, slide.textColor);
    return;
  }
  const avatar = kind === 'comment' ? 20 : 28;
  ctx.setFillStyle(slide.color);
  ctx.beginPath();
  ctx.arc(x + 9 + avatar / 2, y + h / 2, avatar / 2, 0, Math.PI * 2);
  ctx.fill();
  const lx = x + 9 + avatar + 7;
  const lw = w - (lx - x) - 9;
  fillRoundRect(ctx, lx, y + h / 2 - 11, lw, 9, 4, slide.textColor);
  fillRoundRect(ctx, lx, y + h / 2 + 4, lw * 0.55, 9, 4, slide.strokeColor);
}
