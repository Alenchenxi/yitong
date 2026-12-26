import {
  activityDetail,
  cancelActivity,
  cancelMyEnrollment,
  delistActivity,
  finishActivity,
  setInterest,
  type ActivityDetailVo,
} from '../../../services/activity';
import { requestActivityRemindSubscribe } from '../../../services/subscribe-message';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

const STATUS_TEXT: Record<string, string> = {
  PUBLISHED: '报名中',
  UPCOMING: '待开始',
  ONGOING: '进行中',
  ENDED: '已结束',
  CANCELLED: '已取消',
  DELISTED: '已下架',
  DRAFT: '草稿',
};

const ENROLL_STATUS_TEXT: Record<string, string> = {
  PENDING_REVIEW: '待审核',
  APPROVED: '报名成功',
  WAITLIST: '候补中',
  CANCELLED: '已取消',
  REJECTED: '未通过',
  REVOKED: '资格已取消',
};

interface LinkSegment {
  text: string;
  isLink: boolean;
}

interface PosterImage {
  path: string;
  width: number;
  height: number;
}

// 分享海报设计稿尺寸（375 宽）；实际画布按 windowWidth（=750rpx）等比换算为 px
const POSTER_DESIGN_WIDTH = 375;
const POSTER_DESIGN_HEIGHT = 600;

function resolvePosterCanvasSize(): { width: number; height: number } {
  let windowWidth = POSTER_DESIGN_WIDTH;
  try {
    windowWidth = wx.getSystemInfoSync().windowWidth || POSTER_DESIGN_WIDTH;
  } catch {
    windowWidth = POSTER_DESIGN_WIDTH;
  }
  return {
    width: windowWidth,
    height: Math.round((windowWidth * POSTER_DESIGN_HEIGHT) / POSTER_DESIGN_WIDTH),
  };
}

Page({
  data: {
    ...themePageInitData(),
    id: '',
    loading: true,
    detail: null as ActivityDetailVo | null,
    statusText: '',
    enrollStatusText: '',
    timeText: '',
    segments: [] as LinkSegment[],
    canEnroll: false,
    chatReadonly: false,
    managing: false,
    posterCanvasWidth: POSTER_DESIGN_WIDTH,
    posterCanvasHeight: POSTER_DESIGN_HEIGHT,
  },

  themeUnsubscribe: null as (() => void) | null,
  posterBusy: false,

  onLoad(query: Record<string, string>) {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const posterSize = resolvePosterCanvasSize();
    this.setData({
      id: query.id ?? '',
      posterCanvasWidth: posterSize.width,
      posterCanvasHeight: posterSize.height,
    });
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    void this.reload();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async reload() {
    if (!this.data.id) return;
    try {
      const d = await activityDetail(this.data.id);
      const myStatus = d.myEnrollment?.status ?? '';
      const enrollClosed = ['CANCELLED', 'ENDED', 'DELISTED', 'DRAFT'].includes(d.status)
        || (d.enrollEndAt !== null && Date.now() >= new Date(d.enrollEndAt).getTime());
      this.setData({
        loading: false,
        detail: d,
        statusText: STATUS_TEXT[d.status] ?? d.status,
        enrollStatusText: myStatus ? ENROLL_STATUS_TEXT[myStatus] ?? myStatus : '',
        timeText: this.formatRange(d.startTime, d.endTime),
        segments: parseLinks(d.description),
        canEnroll: !myStatus && d.status === 'PUBLISHED',
        chatReadonly: d.chat.readonly,
      });
    } catch {
      this.setData({ loading: false });
    }
  },

  formatRange(start: string | null, end: string | null): string {
    if (!start) return '长期活动';
    const fmt = (iso: string) => {
      const d = new Date(iso);
      const pad = (n: number) => `${n}`.padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };
    return end ? `${fmt(start)} ~ ${fmt(end)}` : fmt(start);
  },

  // 首图横幅固定 400rpx aspectFill，竖版海报只露中段——点按全屏预览看完整图
  onPreviewCover() {
    const url = this.data.detail?.coverImage;
    if (url) wx.previewImage({ urls: [url] });
  },

  onSegmentTap(e: WechatMiniprogram.TouchEvent) {
    const { text, link } = e.currentTarget.dataset as { text: string; link: boolean };
    if (!link) return;
    // 统一行为：外链一律提示并支持复制（web-view 业务域名未配置，spec §7 允许统一为提示+复制）
    wx.showModal({
      title: '打开链接',
      content: text,
      confirmText: '复制链接',
      cancelText: '取消',
      success: (res) => {
        if (res.confirm) {
          wx.setClipboardData({ data: text });
        }
      },
    });
  },

  // 参与方式一键复制（链接/会议号等，统一 spec §7 复制提示口径）
  onCopyJoinLink() {
    const link = this.data.detail?.joinLink;
    if (!link) return;
    wx.setClipboardData({ data: link });
  },

  // 活动分享海报：隐藏 canvas 离屏绘制（主题色取当前 themeColor），生成后提供保存相册 / 转发好友
  async onOpenPoster() {
    const d = this.data.detail;
    if (!d || this.posterBusy) return;
    this.posterBusy = true;
    wx.showLoading({ title: '海报生成中', mask: true });
    try {
      const path = await this.createActivityPoster(d);
      wx.hideLoading();
      wx.showActionSheet({
        itemList: ['保存到相册', '转发给好友'],
        success: (res) => {
          if (res.tapIndex === 0) this.savePosterToAlbum(path);
          else if (res.tapIndex === 1) this.sharePosterToFriend(path);
        },
      });
    } catch {
      wx.hideLoading();
      wx.showToast({ title: '海报生成失败，请重试', icon: 'none' });
    } finally {
      this.posterBusy = false;
    }
  },

  async createActivityPoster(d: ActivityDetailVo): Promise<string> {
    const canvasId = 'activityPoster';
    const width = this.data.posterCanvasWidth || POSTER_DESIGN_WIDTH;
    const height = this.data.posterCanvasHeight || POSTER_DESIGN_HEIGHT;
    const scale = width / POSTER_DESIGN_WIDTH;
    const u = (v: number) => v * scale;
    const themeColor = this.data.themeColor || '#F9C801';
    const accentText = readableTextColor(themeColor);
    const onDark = this.data.onDark;
    const bg = onDark ? '#1A1A2A' : '#FFFFFF';
    const textMain = onDark ? '#E8E8F0' : '#1D2129';
    const textSub = onDark ? '#A9A9B8' : '#4E5969';
    const textMuted = onDark ? '#7C7C90' : '#86909C';
    const boxBg = onDark ? '#232338' : '#F5F6F8';
    const divider = onDark ? '#2E2E40' : '#E5E6EB';
    const cover = d.coverImage ? await resolvePosterImage(d.coverImage) : null;
    const ctx = wx.createCanvasContext(canvasId, this);

    ctx.setFillStyle(bg);
    ctx.fillRect(0, 0, width, height);
    // 顶部主题色品牌带
    ctx.setFillStyle(themeColor);
    ctx.fillRect(0, 0, width, u(112));
    ctx.setFillStyle(accentText);
    ctx.setTextAlign('center');
    ctx.setTextBaseline('middle');
    ctx.setFontSize(u(20));
    ctx.fillText('温州大学校园墙', width / 2, u(48));
    ctx.setFontSize(u(12));
    ctx.fillText('校园活动 · 邀请你一起参加', width / 2, u(80));

    // 封面：可用则 aspectFill 裁切，不可用画占位（不新增图片资源）
    const coverX = u(24);
    const coverY = u(130);
    const coverW = width - u(48);
    const coverH = u(148);
    if (cover) {
      ctx.save();
      traceRoundedRect(ctx, coverX, coverY, coverW, coverH, u(12));
      ctx.clip();
      const boxRatio = coverW / coverH;
      const imgRatio = cover.width / cover.height;
      let sx = 0;
      let sy = 0;
      let sw = cover.width;
      let sh = cover.height;
      if (imgRatio > boxRatio) {
        sw = cover.height * boxRatio;
        sx = (cover.width - sw) / 2;
      } else {
        sh = cover.width / boxRatio;
        sy = (cover.height - sh) / 2;
      }
      ctx.drawImage(cover.path, sx, sy, sw, sh, coverX, coverY, coverW, coverH);
      ctx.restore();
    } else {
      fillRoundedRect(ctx, coverX, coverY, coverW, coverH, u(12), boxBg);
      ctx.setFillStyle(textMuted);
      ctx.setFontSize(u(16));
      ctx.setTextAlign('center');
      ctx.setTextBaseline('middle');
      ctx.fillText('温州大学校园墙 · 活动', width / 2, coverY + coverH / 2);
    }

    ctx.setTextAlign('left');
    ctx.setTextBaseline('top');
    ctx.setFillStyle(textMain);
    ctx.setFontSize(u(22));
    const titleLines = wrapPosterText(ctx, d.title || '活动详情', u(327), 2);
    titleLines.forEach((line, i) => ctx.fillText(line, u(24), u(312) + i * u(30)));

    ctx.setFillStyle(textSub);
    ctx.setFontSize(u(13));
    const timeLines = wrapPosterText(ctx, `时间：${this.data.timeText || '长期活动'}`, u(327), 2);
    timeLines.forEach((line, i) => ctx.fillText(line, u(24), u(390) + i * u(21)));
    const location = d.locationVisible && d.location
      ? `地点：${d.location}`
      : d.location ? '地点：报名成功后可见' : '地点：详见活动详情';
    const locationLines = wrapPosterText(ctx, location, u(327), 1);
    ctx.fillText(locationLines[0] ?? '', u(24), u(452));

    ctx.setStrokeStyle(divider);
    ctx.setLineWidth(Math.max(1, u(1)));
    ctx.beginPath();
    ctx.moveTo(u(24), u(486));
    ctx.lineTo(width - u(24), u(486));
    ctx.stroke();

    // 底部：不伪造小程序码，用文案占位引导微信搜索品牌名
    fillRoundedRect(ctx, u(24), u(504), width - u(48), u(76), u(12), boxBg);
    ctx.setFillStyle(themeColor);
    ctx.beginPath();
    ctx.arc(u(58), u(542), u(22), 0, Math.PI * 2);
    ctx.fill();
    ctx.setFillStyle(accentText);
    ctx.setTextAlign('center');
    ctx.setTextBaseline('middle');
    ctx.setFontSize(u(20));
    ctx.fillText('墙', u(58), u(543));
    ctx.setTextAlign('left');
    ctx.setFillStyle(textMain);
    ctx.setFontSize(u(14));
    ctx.fillText('微信搜索「温州大学校园墙」', u(90), u(530));
    ctx.setFillStyle(textSub);
    ctx.setFontSize(u(12));
    ctx.fillText('查看活动详情 · 立即报名', u(90), u(553));

    return new Promise((resolve, reject) => {
      ctx.draw(false, () => {
        let pixelRatio = 2;
        try {
          pixelRatio = wx.getSystemInfoSync().pixelRatio || 2;
        } catch {
          pixelRatio = 2;
        }
        const dpr = Math.min(Math.max(pixelRatio, 1), 3);
        wx.canvasToTempFilePath({
          canvasId,
          x: 0,
          y: 0,
          width,
          height,
          destWidth: Math.round(width * dpr),
          destHeight: Math.round(height * dpr),
          fileType: 'png',
          success: (res) => resolve(res.tempFilePath),
          fail: reject,
        }, this);
      });
    });
  },

  savePosterToAlbum(path: string) {
    wx.saveImageToPhotosAlbum({
      filePath: path,
      success: () => wx.showToast({ title: '已保存到相册', icon: 'success' }),
      fail: (error) => {
        const errMsg = error?.errMsg ?? '';
        if (/cancel/i.test(errMsg)) return;
        if (/auth|authorize|deny|permission/i.test(errMsg)) {
          wx.showModal({
            title: '需要相册权限',
            content: '请在设置中允许保存图片到相册',
            confirmText: '去设置',
            success: (res) => {
              if (res.confirm) wx.openSetting({});
            },
          });
          return;
        }
        wx.showToast({ title: '保存失败，请重试', icon: 'none' });
      },
    });
  },

  // 优先微信原生图片分享菜单；基础库/机型不支持时回退预览并提示长按转发
  sharePosterToFriend(path: string) {
    const wxApi = wx as typeof wx & {
      showShareImageMenu?: (options: {
        path: string;
        fail?: (error: { errMsg?: string }) => void;
      }) => void;
    };
    if (typeof wxApi.showShareImageMenu !== 'function') {
      this.previewPosterForShare(path);
      return;
    }
    wxApi.showShareImageMenu({
      path,
      fail: (error) => {
        if ((error?.errMsg ?? '').includes('cancel')) return;
        this.previewPosterForShare(path);
      },
    });
  },

  previewPosterForShare(path: string) {
    wx.previewImage({ current: path, urls: [path] });
    wx.showToast({ title: '长按图片可转发给好友', icon: 'none' });
  },

  goEnroll() {
    const d = this.data.detail;
    if (!d) return;
    // 管理者优先拦截：发起人/管理员不参与报名，不能进报名表单页（含旧报名记录残留场景）
    if (d.canManage) {
      wx.showToast({ title: '发起人和活动管理员无需报名', icon: 'none' });
      return;
    }
    if (d.myEnrollment) {
      wx.navigateTo({ url: `/pages/activity/enroll/index?id=${d.id}` });
      return;
    }
    if (!this.data.canEnroll) {
      wx.showToast({ title: '当前不可报名', icon: 'none' });
      return;
    }
    wx.navigateTo({ url: `/pages/activity/enroll/index?id=${d.id}` });
  },

  // 报名用户随时续订活动开始提醒（一次性模板每条授权只能发一条，管理员 24h 内可发 3 次，需在此补额度）
  async onSubscribeRemind() {
    const accepted = await requestActivityRemindSubscribe();
    wx.showToast({ title: accepted ? '已开启，开始前将提醒你' : '未完成订阅，可稍后再试', icon: 'none' });
  },

  async onCancelEnroll() {
    const d = this.data.detail;
    if (!d) return;
    // 二次确认（AC §4.9）
    const { confirm } = await wx.showModal({ title: '退出报名', content: '确定退出该活动报名吗？退出后可在截止前重新报名。' });
    if (!confirm) return;
    try {
      await cancelMyEnrollment(d.id);
      wx.showToast({ title: '已退出报名', icon: 'success' });
      await this.reload();
    } catch {
      /* toast 已在 request 内 */
    }
  },

  async onInterest(e: WechatMiniprogram.TouchEvent) {
    const d = this.data.detail;
    if (!d) return;
    const state = e.currentTarget.dataset.state as 'INTERESTED' | 'NOT_INTERESTED';
    try {
      await setInterest(d.id, d.myInterest === state ? '' : state);
      await this.reload();
    } catch {
      /* toast 已在 request 内 */
    }
  },

  goChat() {
    wx.navigateTo({ url: `/pages/activity/chat/index?id=${this.data.id}` });
  },

  goManage() {
    wx.navigateTo({ url: `/pages/activity/manage/index?id=${this.data.id}` });
  },

  goRemind() {
    wx.navigateTo({ url: `/pages/activity/remind/index?id=${this.data.id}` });
  },

  goEdit() {
    wx.navigateTo({ url: `/pages/activity/publish/index?id=${this.data.id}` });
  },

  goSettings() {
    wx.navigateTo({ url: `/pages/activity/settings/index?id=${this.data.id}` });
  },

  goSync() {
    wx.navigateTo({ url: `/pages/activity/connections/index?activityId=${this.data.id}` });
  },

  async onLifecycle(e: WechatMiniprogram.TouchEvent) {
    const d = this.data.detail;
    if (!d) return;
    const action = e.currentTarget.dataset.action as 'cancel' | 'delist' | 'finish';
    const confirms: Record<string, { title: string; content: string }> = {
      cancel: { title: '取消活动', content: '取消后将通知全部参与人、群聊立即只读且不可恢复，确定取消吗？' },
      delist: { title: '下架活动', content: '下架后活动停止展示和报名，已报名用户仍可查看。确定下架吗？' },
      finish: { title: '结束活动', content: '结束后群聊保留 7 天再转只读。确定结束吗？' },
    };
    const cfg = confirms[action];
    const { confirm } = await wx.showModal(cfg);
    if (!confirm) return;
    try {
      if (action === 'cancel') await cancelActivity(d.id);
      if (action === 'delist') await delistActivity(d.id);
      if (action === 'finish') await finishActivity(d.id);
      wx.showToast({ title: '操作成功', icon: 'success' });
      await this.reload();
    } catch {
      /* toast 已在 request 内 */
    }
  },

  toggleManage() {
    this.setData({ managing: !this.data.managing });
  },
});

// 活动介绍链接识别：URL 高亮可点（其余纯文本）
function parseLinks(text: string): LinkSegment[] {
  const regex = /(https?:\/\/[^\s，。！？、）)】]+)/g;
  const segments: LinkSegment[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) segments.push({ text: text.slice(last, match.index), isLink: false });
    segments.push({ text: match[0], isLink: true });
    last = match.index + match[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last), isLink: false });
  return segments.length ? segments : [{ text, isLink: false }];
}

function readableTextColor(hex: string): string {
  const normalized = hex.replace('#', '');
  if (normalized.length !== 6) return '#FFFFFF';
  const r = parseInt(normalized.slice(0, 2), 16);
  const g = parseInt(normalized.slice(2, 4), 16);
  const b = parseInt(normalized.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return '#FFFFFF';
  return 0.299 * r + 0.587 * g + 0.114 * b > 170 ? '#1D2129' : '#FFFFFF';
}

function resolvePosterImage(src: string): Promise<PosterImage | null> {
  return new Promise((resolve) => {
    wx.getImageInfo({
      src,
      success: (res) => {
        if (!res.width || !res.height) {
          resolve(null);
          return;
        }
        resolve({ path: res.path, width: res.width, height: res.height });
      },
      fail: () => resolve(null),
    });
  });
}

function traceRoundedRect(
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

function fillRoundedRect(
  ctx: WechatMiniprogram.CanvasContext,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string,
) {
  ctx.setFillStyle(fill);
  traceRoundedRect(ctx, x, y, w, h, r);
  ctx.fill();
}

// 自动换行（按字符测量宽度），超过 maxLines 时末行截断加省略号
function wrapPosterText(
  ctx: WechatMiniprogram.CanvasContext,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const lines: string[] = [];
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  let current = '';
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i] ?? '';
    const next = current + ch;
    if (current && ctx.measureText(next).width > maxWidth) {
      if (lines.length === maxLines - 1) {
        let clipped = current;
        while (clipped && ctx.measureText(`${clipped}…`).width > maxWidth) clipped = clipped.slice(0, -1);
        lines.push(`${clipped}…`);
        return lines;
      }
      lines.push(current);
      current = ch;
    } else {
      current = next;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}
