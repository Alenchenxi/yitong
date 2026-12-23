import type { AppInstance } from '../../../app';
import { getAccount, updateAccount } from '../../../services/account';
import { uploadImage } from '../../../services/upload';
import { updateCachedUser } from '../../../utils/auth';
import { bindThemePage } from '../../../stores/theme';

// P0-26 资料编辑页（duoduo pages/user/userInfo 形态）：头像/昵称/介绍/标签/相册，
// 保存统一走 PUT /auth/account；头像与相册图先上传 COS/MinIO 再随保存落库
const MAX_PHOTOS = 9;
const MAX_TAGS = 10;
const MAX_TAG_LEN = 20;
const MAX_INTRODUCTION = 200;

// 标签输入框 → 数组：中英文逗号分隔（duoduo tagsText 模式）
function parseTags(text: string): string[] {
  return text.split(/[,，]+/).map((t) => t.trim()).filter(Boolean);
}

Page({
  data: {
    theme: 'light' as 'light' | 'dark',
    avatarChar: '?',
    avatarUrl: null as string | null,
    nickname: '',
    introduction: '',
    tagsText: '',
    tagsCount: 0,
    photos: [] as string[],
    uploadingPhotos: false,
    saving: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    // 双主题跟随全局（明暗切换广播实时刷新；根节点类名保持 smoke 契约不变）
    this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    const app = getApp<AppInstance>();
    this.setData({ theme: app.globalData.theme });
    app.syncThemeChrome();
    if (!app.requireAuth()) return;
    try {
      const a = await getAccount();
      this.setData({
        avatarUrl: a.avatarUrl,
        avatarChar: a.nickname.slice(0, 1),
        nickname: a.nickname,
        introduction: a.introduction ?? '',
        tagsText: a.tags.join('，'),
        tagsCount: a.tags.length,
        photos: a.photos,
      });
    } catch {
      /* request 层已 toast */
    }
  },

  onNickname(e: WechatMiniprogram.Input) {
    this.setData({ nickname: e.detail.value });
  },

  onIntroduction(e: WechatMiniprogram.CustomEvent) {
    this.setData({ introduction: (e.detail as { value: string }).value });
  },

  onTagsInput(e: WechatMiniprogram.Input) {
    const tagsText = e.detail.value;
    this.setData({ tagsText, tagsCount: parseTags(tagsText).length });
  },

  // 换头像：选图 → 上传（avatars 文件夹）→ 暂存本地，随保存按钮落库
  onChooseAvatar() {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: async (res) => {
        const file = res.tempFiles[0];
        if (!file) return;
        try {
          const url = await uploadImage(file.tempFilePath, 'avatars');
          this.setData({ avatarUrl: url });
        } catch {
          /* upload 层已 toast */
        }
      },
    });
  },

  // 添加相册图：一次最多 3 张，总量上限 9 张（服务端 DTO 同步校验）
  onAddPhotos() {
    if (this.data.uploadingPhotos) return;
    const remain = MAX_PHOTOS - this.data.photos.length;
    if (remain <= 0) return;
    wx.chooseMedia({
      count: Math.min(3, remain),
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: async (res) => {
        const paths = res.tempFiles.map((f) => f.tempFilePath);
        if (paths.length === 0) return;
        this.setData({ uploadingPhotos: true });
        wx.showLoading({ title: '上传中', mask: true });
        try {
          for (const p of paths) {
            // eslint-disable-next-line no-await-in-loop
            const url = await uploadImage(p, 'profile');
            this.setData({ photos: [...this.data.photos, url] });
          }
        } catch {
          /* upload 层已 toast；已成功的张数保留在本地待保存 */
        } finally {
          wx.hideLoading();
          this.setData({ uploadingPhotos: false });
        }
      },
    });
  },

  onPhotoTap(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    const url = this.data.photos[index];
    if (!url) return;
    wx.previewImage({ current: url, urls: this.data.photos });
  },

  onPhotoRemove(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    if (index < 0 || index >= this.data.photos.length) return;
    const photos = this.data.photos.filter((_, i) => i !== index);
    this.setData({ photos });
  },

  async onSave() {
    if (this.data.saving) return;
    const nickname = this.data.nickname.trim();
    if (!nickname) {
      wx.showToast({ title: '昵称不能为空', icon: 'none' });
      return;
    }
    const tags = parseTags(this.data.tagsText);
    if (tags.length > MAX_TAGS) {
      wx.showToast({ title: `最多 ${MAX_TAGS} 个标签`, icon: 'none' });
      return;
    }
    if (tags.some((t) => t.length > MAX_TAG_LEN)) {
      wx.showToast({ title: `每个标签不超过 ${MAX_TAG_LEN} 字`, icon: 'none' });
      return;
    }
    const introduction = this.data.introduction.trim();
    if (introduction.length > MAX_INTRODUCTION) {
      wx.showToast({ title: `介绍不超过 ${MAX_INTRODUCTION} 字`, icon: 'none' });
      return;
    }
    this.setData({ saving: true });
    try {
      await updateAccount({
        nickname,
        ...(this.data.avatarUrl ? { avatarUrl: this.data.avatarUrl } : {}),
        introduction,
        photos: this.data.photos,
        tags,
      });
      // 同步登录缓存：我的 tab 头像/昵称/介绍直读 globalData.user
      updateCachedUser(getApp<AppInstance>(), {
        nickname,
        avatarUrl: this.data.avatarUrl,
        introduction: introduction || null,
      });
      wx.showToast({ title: '已保存', icon: 'success' });
      setTimeout(() => wx.navigateBack(), 400);
    } catch {
      /* request 层已 toast */
    } finally {
      this.setData({ saving: false });
    }
  },
});
