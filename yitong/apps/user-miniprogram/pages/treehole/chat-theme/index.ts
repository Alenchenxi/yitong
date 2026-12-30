// P8/P24-06 聊天气泡皮肤 + VIP 皮肤门槛与装饰挂件（duoduo packagesChat/chatTheme）：
// 列表 + 预览（swiper）+ 使用皮肤 + 头像框/气泡装饰/称号选择（会员专属，后端保存跨设备同步）
import type { AppInstance } from '../../../app';
import {
  AVATAR_FRAMES,
  BUBBLE_DECOS,
  CHAT_SKINS,
  VIP_TITLES,
  getLocalCosmetics,
  normalizeSelection,
  resolveEffectiveCosmetics,
  setLocalCosmetics,
  type ChatCosmeticsSelection,
  type ChatDecoOption,
  type ChatSkin,
} from '../../../utils/chat-theme';
import { bindThemePage, themePageInitData, isVipUser } from '../../../stores/theme';
import { getMemberCosmetics, saveMemberCosmetics } from '../../../services/member';
import {
  bindSocialModulePageGuard,
  requireSocialModuleVisibility,
  unbindSocialModuleVisibility,
} from '../../../utils/social-module';

// 预览图离屏画布尺寸（与详情大图 500×1082 同比例，输出 2 倍图）
const PREVIEW_CANVAS_WIDTH = 250;
const PREVIEW_CANVAS_HEIGHT = 541;

interface SkinView extends ChatSkin {
  locked: boolean;
  active: boolean;
}

interface DecoView extends ChatDecoOption {
  selected: boolean;
  locked: boolean;
}

type DecoKind = 'frame' | 'deco' | 'title';

function buildSkinViews(selectedSkin: string, isVip: boolean): SkinView[] {
  return CHAT_SKINS.map((s) => ({
    ...s,
    locked: s.vipOnly && !isVip,
    active: s.id === selectedSkin,
  }));
}

function buildDecoViews(list: ChatDecoOption[], selected: string, isVip: boolean): DecoView[] {
  return list.map((o) => ({
    ...o,
    selected: o.id === selected,
    locked: o.vipOnly && !isVip,
  }));
}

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
    skins: [] as SkinView[],
    curId: 'default', // 当前生效中的皮肤（非会员会员皮肤回落默认）
    selectId: 'default', // 预览中选中的皮肤
    selectLocked: false,
    curIndex: 0,
    detailMode: false,
    isVip: false,
    loggedIn: false,
    cosmetics: normalizeSelection(null) as ChatCosmeticsSelection,
    avatarFrames: buildDecoViews(AVATAR_FRAMES, 'frame-none', false) as DecoView[],
    bubbleDecos: buildDecoViews(BUBBLE_DECOS, 'deco-none', false) as DecoView[],
    vipTitles: buildDecoViews(VIP_TITLES, 'title-none', false) as DecoView[],
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    bindSocialModulePageGuard(this);
    const app = getApp<AppInstance>();
    const state = app.getThemeState();
    this.setData({ theme: state.theme, themeColorName: state.themeColorName });
    void this.loadCosmetics();
  },

  async onShow() {
    if (!(await requireSocialModuleVisibility())) return;
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    const state = app.getThemeState();
    this.setData({ theme: state.theme, themeColorName: state.themeColorName });
    void this.loadCosmetics();
  },

  onUnload() {
    unbindSocialModuleVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  // 拉取会员状态/装扮选择（登录态优先后端，未登录/失败回落本地缓存）
  async loadCosmetics() {
    const app = getApp<AppInstance>();
    const loggedIn = !!app.globalData.token;
    if (loggedIn) {
      try {
        const resp = await getMemberCosmetics();
        this.applyCosmetics(resp.isVip, resp.raw, resp.effective);
        setLocalCosmetics(resp.raw);
        return;
      } catch {
        /* 回落本地缓存 */
      }
    }
    const isVip = loggedIn ? isVipUser(app.globalData.user) : false;
    const raw = getLocalCosmetics();
    this.applyCosmetics(isVip, raw, resolveEffectiveCosmetics(raw, isVip));
  },

  applyCosmetics(isVip: boolean, raw: ChatCosmeticsSelection, effective: ChatCosmeticsSelection) {
    const app = getApp<AppInstance>();
    const curIndex = Math.max(0, CHAT_SKINS.findIndex((s) => s.id === effective.skinId));
    this.setData({
      loggedIn: !!app.globalData.token,
      isVip,
      cosmetics: normalizeSelection(raw),
      curId: effective.skinId,
      selectId: effective.skinId,
      selectLocked: false,
      curIndex,
      skins: buildSkinViews(effective.skinId, isVip),
      avatarFrames: buildDecoViews(AVATAR_FRAMES, effective.avatarFrame, isVip),
      bubbleDecos: buildDecoViews(BUBBLE_DECOS, effective.bubbleDeco, isVip),
      vipTitles: buildDecoViews(VIP_TITLES, effective.title, isVip),
    });
  },

  promptUpgrade() {
    wx.showModal({
      title: '会员专属',
      content: '开通会员后可使用该皮肤/装饰挂件，是否前往开通？',
      confirmText: '去开通',
      success: (res) => {
        if (res.confirm) wx.navigateTo({ url: '/pages/settings/member/index' });
      },
    });
  },

  onClickItem(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    const skin = CHAT_SKINS.find((s) => s.id === id);
    if (!skin) return;
    if (skin.vipOnly && !this.data.isVip) {
      this.promptUpgrade();
      return;
    }
    const idx = CHAT_SKINS.findIndex((s) => s.id === id);
    this.setData({ detailMode: true, selectId: id, selectLocked: false, curIndex: idx });
  },

  backToList() {
    this.setData({ detailMode: false });
  },

  onChange(e: WechatMiniprogram.SwiperChange) {
    const idx = Number(e.detail.current);
    const skin = CHAT_SKINS[idx];
    if (!skin) return;
    this.setData({
      curIndex: idx,
      selectId: skin.id,
      selectLocked: skin.vipOnly && !this.data.isVip,
    });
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

  // 保存装扮选择：登录态走后端（会员门槛服务端二次校验），否则本地存储兜底
  async persistPatch(patch: Partial<ChatCosmeticsSelection>) {
    if (this.data.loggedIn) {
      try {
        const resp = await saveMemberCosmetics(patch);
        setLocalCosmetics(resp.raw);
        this.applyCosmetics(resp.isVip, resp.raw, resp.effective);
        return true;
      } catch (e) {
        if ((e as { code?: number })?.code === 56002) {
          this.promptUpgrade();
        }
        return false;
      }
    }
    const raw = setLocalCosmetics(patch);
    const isVip = this.data.isVip;
    this.applyCosmetics(isVip, raw, resolveEffectiveCosmetics(raw, isVip));
    return true;
  },

  async onClickConfirm() {
    const id = this.data.selectId;
    if (id === this.data.curId) return;
    const skin = CHAT_SKINS.find((s) => s.id === id);
    if (!skin) {
      wx.showToast({ title: '皮肤无效', icon: 'none' });
      return;
    }
    if (skin.vipOnly && !this.data.isVip) {
      this.promptUpgrade();
      return;
    }
    const ok = await this.persistPatch({ skinId: id });
    if (ok) wx.showToast({ title: '已使用该皮肤', icon: 'success' });
  },

  async onSelectDeco(e: WechatMiniprogram.TouchEvent) {
    const kind = String((e.currentTarget.dataset as { kind?: string }).kind ?? '') as DecoKind;
    const id = String((e.currentTarget.dataset as { id?: string }).id ?? '');
    if (!id) return;
    if (kind === 'frame') {
      const opt = AVATAR_FRAMES.find((o) => o.id === id);
      if (!opt) return;
      if (opt.vipOnly && !this.data.isVip) return this.promptUpgrade();
      if (await this.persistPatch({ avatarFrame: id })) wx.showToast({ title: '已更换头像框', icon: 'none' });
    } else if (kind === 'deco') {
      const opt = BUBBLE_DECOS.find((o) => o.id === id);
      if (!opt) return;
      if (opt.vipOnly && !this.data.isVip) return this.promptUpgrade();
      if (await this.persistPatch({ bubbleDeco: id })) wx.showToast({ title: '已更换气泡装饰', icon: 'none' });
    } else if (kind === 'title') {
      const opt = VIP_TITLES.find((o) => o.id === id);
      if (!opt) return;
      if (opt.vipOnly && !this.data.isVip) return this.promptUpgrade();
      if (await this.persistPatch({ title: id })) wx.showToast({ title: '已更换称号', icon: 'none' });
    }
  },

  goMember() {
    wx.navigateTo({ url: '/pages/settings/member/index' });
  },
});
