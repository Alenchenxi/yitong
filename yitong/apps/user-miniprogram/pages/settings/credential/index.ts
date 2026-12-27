// P27 学生证件认证页：状态展示 / 提交表单（姓名/学号/学校/证件图）/ 驳回原因 / 认证记录
// 主题 token + 暗色适配 + 无新增图片；接口见 services/auth.ts（POST /credentials、GET /credentials/me）
import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { formatTime } from '../../../utils/auth';
import { uploadImage } from '../../../services/upload';
import {
  getMyCredential,
  submitCredential,
  type CredentialStatus,
  type StudentCredentialVo,
} from '../../../services/auth';

const MAX_NAME_LEN = 30;
const MIN_NAME_LEN = 2;
const MAX_STUDENT_NO_LEN = 30;
const MIN_STUDENT_NO_LEN = 4;
const MAX_SCHOOL_LEN = 50;
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;

const STATUS_TEXT: Record<CredentialStatus, string> = {
  PENDING: '审核中',
  APPROVED: '已通过',
  REJECTED: '未通过',
};

const STATUS_CLASS: Record<CredentialStatus, string> = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
};

interface CredentialRecordView {
  id: string;
  realName: string;
  studentNo: string;
  school: string;
  imageUrl: string;
  statusText: string;
  statusClass: string;
  reason: string;
  hasReason: boolean;
  timeText: string;
}

function toRecordView(item: StudentCredentialVo): CredentialRecordView {
  const reason = item.reason || '';
  return {
    id: item.id,
    realName: item.realName || '',
    studentNo: item.studentNo || '',
    school: item.school || '',
    imageUrl: item.imageUrl || '',
    statusText: STATUS_TEXT[item.status] || item.status,
    statusClass: STATUS_CLASS[item.status] || 'none',
    reason,
    hasReason: reason.length > 0,
    timeText: formatTime(item.createdAt),
  };
}

Page({
  data: {
    ...themePageInitData(),
    loading: true,
    errorText: '',
    studentVerified: false,
    latest: null as StudentCredentialVo | null,
    records: [] as CredentialRecordView[],
    hasRecords: false,
    pendingReview: false,
    rejected: false,
    rejectReason: '',
    showForm: true,
    statusText: '未认证',
    statusClass: 'none',
    statusDesc: '上传学生证/校园卡等证件照片，审核通过后完成学生身份认证',
    // 表单
    realName: '',
    studentNo: '',
    school: '',
    imageLocal: '',
    imageUrl: '',
    hasImage: false,
    uploading: false,
    submitting: false,
    maxNameLen: MAX_NAME_LEN,
    maxStudentNoLen: MAX_STUDENT_NO_LEN,
    maxSchoolLen: MAX_SCHOOL_LEN,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    void this.load();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  reload() {
    if (this.data.loading) return;
    void this.load();
  },

  async load() {
    this.setData({ loading: true, errorText: '' });
    try {
      const res = await getMyCredential();
      const latest = res.latest ?? null;
      const studentVerified = res.studentVerified === true;
      const pendingReview = !studentVerified && latest?.status === 'PENDING';
      const rejected = !studentVerified && latest?.status === 'REJECTED';
      const showForm = !studentVerified && !pendingReview;
      const records = (res.list ?? []).map(toRecordView);
      let statusText = '未认证';
      let statusClass = 'none';
      let statusDesc = '上传学生证/校园卡等证件照片，审核通过后完成学生身份认证';
      if (studentVerified) {
        statusText = '已认证';
        statusClass = 'approved';
        statusDesc = '你已完成学生证件认证，校园身份认证状态已生效';
      } else if (pendingReview) {
        statusText = '审核中';
        statusClass = 'pending';
        statusDesc = '认证申请已提交，请耐心等待管理员审核';
      } else if (rejected) {
        statusText = '未通过';
        statusClass = 'rejected';
        statusDesc = latest?.reason ? `驳回原因：${latest.reason}` : '认证申请未通过，请修改后重新提交';
      }
      const rejectReason = rejected ? (latest?.reason || '证件信息未通过审核') : '';
      const rejectedPatch =
        rejected && latest
          ? {
              realName: latest.realName || '',
              studentNo: latest.studentNo || '',
              school: latest.school || '',
              imageUrl: latest.imageUrl || '',
              imageLocal: latest.imageUrl || '',
              hasImage: !!latest.imageUrl,
            }
          : {};
      this.setData({
        loading: false,
        studentVerified,
        latest,
        records,
        hasRecords: records.length > 0,
        pendingReview,
        rejected,
        rejectReason,
        showForm,
        statusText,
        statusClass,
        statusDesc,
        ...rejectedPatch,
      });
    } catch {
      this.setData({ loading: false, errorText: '加载失败，请稍后重试' });
    }
  },

  onRealNameInput(e: WechatMiniprogram.Input) {
    const value = String(e.detail.value ?? '').slice(0, MAX_NAME_LEN);
    this.setData({ realName: value });
    return value;
  },

  onStudentNoInput(e: WechatMiniprogram.Input) {
    const value = String(e.detail.value ?? '').slice(0, MAX_STUDENT_NO_LEN);
    this.setData({ studentNo: value });
    return value;
  },

  onSchoolInput(e: WechatMiniprogram.Input) {
    const value = String(e.detail.value ?? '').slice(0, MAX_SCHOOL_LEN);
    this.setData({ school: value });
    return value;
  },

  chooseImage() {
    if (this.data.uploading || this.data.submitting) return;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: (res) => {
        const file = res.tempFiles?.[0];
        if (!file) return;
        if (typeof file.size === 'number' && file.size > MAX_IMAGE_SIZE) {
          wx.showToast({ title: '图片不能超过 5MB', icon: 'none' });
          return;
        }
        const local = file.tempFilePath;
        this.setData({ imageLocal: local, uploading: true });
        void uploadImage(local, 'common')
          .then((url) => {
            if (this.data.imageLocal !== local) return;
            this.setData({ imageUrl: url, hasImage: true, uploading: false });
          })
          .catch(() => {
            if (this.data.imageLocal === local) {
              this.setData({
                imageLocal: this.data.imageUrl || '',
                hasImage: !!this.data.imageUrl,
                uploading: false,
              });
            }
          });
      },
    });
  },

  previewImage(e: WechatMiniprogram.TouchEvent) {
    const url = String(e.currentTarget.dataset.url ?? '');
    if (!url) return;
    wx.previewImage({ current: url, urls: [url] });
  },

  removeImage() {
    if (this.data.uploading || this.data.submitting) return;
    this.setData({ imageLocal: '', imageUrl: '', hasImage: false });
  },

  async submit() {
    if (this.data.uploading || this.data.submitting) return;
    const realName = this.data.realName.trim();
    const studentNo = this.data.studentNo.trim();
    const school = this.data.school.trim();
    if (realName.length < MIN_NAME_LEN || realName.length > MAX_NAME_LEN) {
      wx.showToast({ title: `请填写真实姓名（${MIN_NAME_LEN}-${MAX_NAME_LEN} 字）`, icon: 'none' });
      return;
    }
    if (studentNo.length < MIN_STUDENT_NO_LEN || studentNo.length > MAX_STUDENT_NO_LEN) {
      wx.showToast({ title: `请填写学号（${MIN_STUDENT_NO_LEN}-${MAX_STUDENT_NO_LEN} 位）`, icon: 'none' });
      return;
    }
    if (school.length > MAX_SCHOOL_LEN) {
      wx.showToast({ title: `学校名称最多 ${MAX_SCHOOL_LEN} 字`, icon: 'none' });
      return;
    }
    if (!this.data.imageUrl) {
      wx.showToast({ title: '请上传学生证件照片', icon: 'none' });
      return;
    }
    this.setData({ submitting: true });
    try {
      await submitCredential({
        realName,
        studentNo,
        ...(school ? { school } : {}),
        imageUrl: this.data.imageUrl,
      });
      wx.showToast({ title: '已提交，等待审核', icon: 'success' });
      this.setData({
        submitting: false,
        realName: '',
        studentNo: '',
        school: '',
        imageLocal: '',
        imageUrl: '',
        hasImage: false,
      });
      await this.load();
    } catch {
      /* 失败 toast 已由 request 统一提示，保留表单内容 */
      this.setData({ submitting: false });
    }
  },
});
