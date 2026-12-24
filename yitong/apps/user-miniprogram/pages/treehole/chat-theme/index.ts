// P8 聊天气泡皮肤（duoduo packagesChat/chatTheme）：列表 + 预览（swiper）+ 使用皮肤
import type { AppInstance } from '../../../app';
import { CHAT_SKINS, getChatSkinId, setChatSkinId, type ChatSkin } from '../../../utils/chat-theme';

Page({
  data: {
    theme: 'light' as 'light' | 'dark',
    skins: CHAT_SKINS as ChatSkin[],
    curId: 'default', // 当前使用中的皮肤
    selectId: 'default', // 预览中选中的皮肤
    curIndex: 0,
    detailMode: false,
  },

  onLoad() {
    const app = getApp<AppInstance>();
    const curId = getChatSkinId();
    const curIndex = Math.max(0, CHAT_SKINS.findIndex((s) => s.id === curId));
    this.setData({
      theme: app.globalData.theme,
      curId,
      selectId: curId,
      curIndex,
    });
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