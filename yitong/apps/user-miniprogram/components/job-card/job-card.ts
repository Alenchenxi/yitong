// 兼职岗位卡片组件：标题/薪资/店铺 logo·作者头像（字符占位）/城市/标签（P26 复用现有字段）/地点/急招·可线上 徽标
// 点击卡片 → 跳岗位详情页
import {
  JOB_CATEGORY_LABELS,
  SETTLEMENT_LABELS,
  type JobPostVo,
} from '../../services/job';

type JobCardJob = JobPostVo & {
  categoryLabel?: string;
  distance?: number;
};

const EMPTY_META = {
  categoryLabel: '',
  settlementLabel: '',
  logoUrl: '',
  merchantInitial: '商',
  avatarUrl: '',
  authorInitial: '作',
  authorName: '',
  cityText: '',
};

Component({
  properties: {
    job: {
      type: Object,
      value: null as WechatMiniprogram.IAnyObject | null,
    },
  },

  data: {
    meta: { ...EMPTY_META },
    logoFailed: false,
    avatarFailed: false,
  },

  observers: {
    job(job: JobCardJob | null) {
      if (!job) {
        this.setData({ meta: { ...EMPTY_META }, logoFailed: false, avatarFailed: false });
        return;
      }
      const shopName = (job.merchantShopName || job.publisherName || '').trim();
      const authorName = (job.publisherName || job.merchantShopName || '').trim();
      const categoryLabel = job.categoryLabel
        || job.customCategory
        || (job.category ? JOB_CATEGORY_LABELS[job.category] : '')
        || '';
      const settlementLabel = job.settlement ? (SETTLEMENT_LABELS[job.settlement] || '') : '';
      this.setData({
        meta: {
          categoryLabel,
          settlementLabel,
          logoUrl: job.merchantLogoUrl || '',
          merchantInitial: shopName.slice(0, 1) || '商',
          avatarUrl: job.publisherAvatarUrl || '',
          authorInitial: authorName.slice(0, 1) || '作',
          authorName: authorName || '发布方',
          cityText: job.locationCity || '',
        },
        logoFailed: false,
        avatarFailed: false,
      });
    },
  },

  methods: {
    onLogoError() {
      this.setData({ logoFailed: true });
    },
    onAvatarError() {
      this.setData({ avatarFailed: true });
    },
    onTap() {
      const job = this.data.job as { id?: string } | null;
      if (job?.id) {
        wx.navigateTo({ url: `/pages/job/detail/index?id=${job.id}` });
      }
    },
  },
});
