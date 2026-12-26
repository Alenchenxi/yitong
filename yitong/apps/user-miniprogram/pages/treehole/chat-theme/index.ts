// P8 聊天气泡皮肤（duoduo packagesChat/chatTheme）：列表 + 预览（swiper）+ 使用皮肤
import type { AppInstance } from '../../../app';
import { CHAT_SKINS, getChatSkinId, setChatSkinId, type ChatSkin } from '../../../utils/chat-theme';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

// 预览图离屏画布尺寸（与详情大图 500×1082 同比例，输出 2 倍图）
const PREVIEW_CANVAS_WIDTH = 250;
const PREVIEW_CANVAS_HEIGHT = 541;

// 从 "[item.preview]"（linear-gradient）里取起止色；非法时回退默认白灰渐变
function parseGradientColors(preview: string): [string, string] {
  const matched = /linear-gradient\([^,]+,\s*(#[0-9a-fA-F]{3,8})[^,]*,\s*(#[0-9a-fA-F]{3,8})/.exec(preview);
  if (matched && matched[1] && matched[2]) return [matched[1], matched[2]];
  return ['#FFFFFF', '#F2F3F5'];
}

function drawRoundRect(
  ctx: WechatMiniprogram.CanvasContext,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
  ctx.fill();
}

Page({
  data: {
    ...themePageInitData(),
    theme: 'light' as 'light' | 'dark',
    themeColorName: 'yellow',
    skins: CHAT_SKINS as ChatSkin[],
    curId: 'default', // 当前使用中的皮肤
    selectId: 'default', // 预览中选中的皮肤
    curIndex: 0,
    detailMode: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    const curId = getChatSkinId();
    const curIndex = Math.max(0, CHAT_SKINS.findIndex((s) => s.id === curId));
    const state = app.getThemeState();
    this.setData({
      theme: state.theme,
      themeColorName: state.themeColorName,
      curId,
      selectId: curId,
      curIndex,
    });
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    const state = app.getThemeState();
    this.setData({ theme: state.theme, themeColorName: state.themeColorName });
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  onClickItem(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    const idx = CHAT_SKINS.findIndex((s) => s.id === id);
    if (idx < 0) return;
    this.setData({ detailMode: true, selectId: id, curIndex: idx });
  },

  backToList() {
    this.setData({ detailMode: false });
  },

  onChange(e: WechatMiniprogram.SwiperChange) {
    const idx = Number(e.detail.current);
    const skin = CHAT_SKINS[idx];
    if (!skin) return;
    this.setData({ curIndex: idx, selectId: skin.id });
  },

  // 用离屏画布按皮肤渐变现画预览图（不新增图片资源），供 wx.previewImage 使用
  renderSkinPreview(skin: ChatSkin): Promise<string> {
    return new Promise((resolve, reject) => {
      const width = PREVIEW_CANVAS_WIDTH;
      const height = PREVIEW_CANVAS_HEIGHT;
      const [from, to] = parseGradientColors(skin.preview);
      const ctx = wx.createCanvasContext('skinPreviewCanvas', this);
      const grd = ctx.createLinearGradient(0, 0, width, height);
      grd.addColorStop(0, from);
      grd.addColorStop(1, to);
      ctx.setFillStyle(grd);
      ctx.fillRect(0, 0, width, height);
      // 仿气泡占位，与页面预览观感一致
      ctx.setFillStyle('rgba(255, 255, 255, 0.85)');
      drawRoundRect(ctx, 20, 60, 120, 46, 16);
      ctx.setFillStyle('rgba(255, 255, 255, 0.6)');
      drawRoundRect(ctx, 110, 150, 120, 46, 16);
      ctx.draw(false, () => {
        wx.canvasToTempFilePath(
          {
            canvasId: 'skinPreviewCanvas',
            x: 0,
            y: 0,
            width,
            height,
            destWidth: width * 2,
            destHeight: height * 2,
            fileType: 'png',
            success: (res) => resolve(res.tempFilePath),
            fail: reject,
          },
          this,
        );
      });
    });
  },

  async previewBig(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    const skin = CHAT_SKINS.find((s) => s.id === id);
    if (!skin) return;
    try {
      const path = await this.renderSkinPreview(skin);
      wx.previewImage({ current: path, urls: [path] });
    } catch {
      wx.showToast({ title: '预览失败', icon: 'none' });
    }
  },

  onClickConfirm() {
    const id = this.data.selectId;
    if (id === this.data.curId) return;
    if (!setChatSkinId(id)) {
      wx.showToast({ title: '皮肤无效', icon: 'none' });
      return;
    }
    this.setData({ curId: id });
    wx.showToast({ title: '已使用该皮肤', icon: 'success' });
  },
});
