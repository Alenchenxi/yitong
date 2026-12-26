import { getCommunity, getCommunityInviteCode, type CommunityInviteCodeVo, type CommunityVo } from '../../../services/community';
import { reportShareTask } from '../../../services/points';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

interface InvitePageData {
  community: CommunityVo | null;
  imagePath: string;
  loading: boolean;
  saving: boolean;
  error: string;
}

Page({
  data: {
    ...themePageInitData(),
    community: null,
    imagePath: '',
    loading: true,
    saving: false,
    error: '',
  } as InvitePageData,

  themeUnsubscribe: null as (() => void) | null,

  onLoad(options: Record<string, string | undefined>) {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    wx.showShareMenu({
      menus: ['shareAppMessage', 'shareTimeline'],
    });
    const id = options.id;
    if (!id) {
      this.setData({ loading: false, error: '圈子参数无效' });
      return;
    }
    void this.load(id);
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async load(id: string) {
    try {
      const [community, code] = await Promise.all([
        getCommunity(id),
        getCommunityInviteCode(id),
      ]);
      const codePath = await this.writeCodeFile(id, code);
      const imagePath = await this.createInvitePoster(community, codePath).catch(() => codePath);
      this.setData({ community, imagePath, loading: false });
    } catch {
      this.setData({ loading: false, error: '邀请二维码生成失败，请稍后重试' });
    }
  },

  writeCodeFile(id: string, code: CommunityInviteCodeVo): Promise<string> {
    return new Promise((resolve, reject) => {
      const filePath = `${wx.env.USER_DATA_PATH}/community-invite-${id}.png`;
      wx.getFileSystemManager().writeFile({
        filePath,
        data: code.imageBase64,
        encoding: 'base64',
        success: () => resolve(filePath),
        fail: reject,
      });
    });
  },


  async createInvitePoster(community: CommunityVo, codePath: string): Promise<string> {
    const logoPath = community.logo ? await this.resolveImagePath(community.logo) : '';
    const title = `温州大学校园墙-${community.name}`;
    const canvasId = 'invitePoster';
    const width = 375;
    const height = 530;
    const ctx = wx.createCanvasContext(canvasId, this);

    ctx.setFillStyle('#FFFFFF');
    ctx.fillRect(0, 0, width, height);
    ctx.setFillStyle('#F9C801');
    ctx.fillRect(0, 0, width, 125);

    ctx.setFillStyle('#FFFFFF');
    ctx.beginPath();
    ctx.arc(187.5, 62.5, 36, 0, Math.PI * 2);
    ctx.fill();
    if (logoPath) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(187.5, 62.5, 31, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(logoPath, 156.5, 31.5, 62, 62);
      ctx.restore();
    } else {
      ctx.setFillStyle('#1D2129');
      ctx.setFontSize(29);
      ctx.setTextAlign('center');
      ctx.setTextBaseline('middle');
      ctx.fillText(community.name.slice(0, 1), 187.5, 63.5);
    }

    ctx.setFillStyle('#1D2129');
    ctx.setTextAlign('center');
    ctx.setTextBaseline('normal');
    let fontSize = 20;
    ctx.setFontSize(fontSize);
    while (fontSize > 13 && ctx.measureText(title).width > 320) {
      fontSize -= 1;
      ctx.setFontSize(fontSize);
    }
    const displayTitle = ctx.measureText(title).width > 320 ? `${title.slice(0, 16)}...` : title;
    ctx.fillText(displayTitle, 187.5, 155);

    ctx.setFillStyle('#F5F6F8');
    ctx.fillRect(55, 175, 265, 265);
    ctx.drawImage(codePath, 67.5, 187.5, 240, 240);

    ctx.setFillStyle('#4E5969');
    ctx.setFontSize(15);
    ctx.fillText('微信扫一扫，加入这个圈子', 187.5, 475);
    ctx.setFillStyle('#86909C');
    ctx.setFontSize(12);
    ctx.fillText('温州大学校园墙', 187.5, 500);

    return new Promise((resolve, reject) => {
      ctx.draw(false, () => {
        wx.canvasToTempFilePath({
          canvasId,
          x: 0,
          y: 0,
          width,
          height,
          destWidth: 750,
          destHeight: 1060,
          fileType: 'png',
          success: (result) => resolve(result.tempFilePath),
          fail: reject,
        }, this);
      });
    });
  },

  resolveImagePath(src: string): Promise<string> {
    return new Promise((resolve) => {
      wx.getImageInfo({
        src,
        success: (result) => resolve(result.path),
        fail: () => resolve(''),
      });
    });
  },
  saveImage() {
    const path = this.data.imagePath;
    if (!path || this.data.saving) return;
    this.setData({ saving: true });
    wx.saveImageToPhotosAlbum({
      filePath: path,
      success: () => wx.showToast({ title: '已保存到相册', icon: 'success' }),
      fail: (error) => {
        if (error.errMsg.includes('auth deny')) {
          wx.showModal({
            title: '需要相册权限',
            content: '请在设置中允许保存图片到相册',
            success: (result) => {
              if (result.confirm) wx.openSetting({});
            },
          });
        }
      },
      complete: () => this.setData({ saving: false }),
    });
  },

  shareImage() {
    this.openImageShareMenu();
  },


  openImageShareMenu() {
    const path = this.data.imagePath;
    const wxApi = wx as typeof wx & {
      showShareImageMenu?: (options: {
        path: string;
        needShowEntrance?: boolean;
        entrancePath?: string;
        success?: () => void;
        fail?: (error: { errMsg?: string }) => void;
      }) => void;
    };
    if (!path) return;
    if (typeof wxApi.showShareImageMenu !== 'function') {
      wx.showModal({
        title: '暂不支持图片分享',
        content: '当前微信版本不支持直接分享二维码，请先保存图片后发送。',
        showCancel: false,
      });
      return;
    }
    wxApi.showShareImageMenu({
      path,
      needShowEntrance: true,
      entrancePath: this.data.community
        ? '/pages/square/index?inviteCommunityId=' + encodeURIComponent(this.data.community.id)
        : '/pages/square/index',
      fail: (error) => this.handleShareFailure(error),
    });
  },

  handleShareFailure(error: { errMsg?: string }) {
    const errMsg = error?.errMsg ?? '';
    if (errMsg.includes('cancel')) return;
    if (/(not support|unsupported|不支持)/i.test(errMsg)) {
      wx.showToast({ title: '当前微信基础库不支持图片分享，请升级微信', icon: 'none' });
      return;
    }
    if (/(invalid|path|image|图片|参数)/i.test(errMsg)) {
      wx.showToast({ title: '转发失败，请重试', icon: 'none' });
      return;
    }
    wx.showToast({ title: '分享失败，请稍后重试或先保存图片', icon: 'none' });
  },


  onShareAppMessage() {
    void reportShareTask('miniprogram').catch(() => undefined);
    const community = this.data.community;
    return {
      title: community ? `邀请你加入「${community.name}」圈子` : '邀请你加入圈子',
      path: community ? `/pages/square/index?inviteCommunityId=${encodeURIComponent(community.id)}` : '/pages/square/index',
      imageUrl: community?.backgroundImage || community?.logo || undefined,
    };
  },
  onShareTimeline() {
    void reportShareTask('miniprogram').catch(() => undefined);
    const community = this.data.community;
    return {
      title: community ? '邀请你加入「' + community.name + '」圈子' : '邀请你加入圈子',
      query: community ? 'id=' + encodeURIComponent(community.id) : '',
      imageUrl: community?.backgroundImage || community?.logo || undefined,
    };
  },
});