import { getNavigationLayout } from '../../utils/navigation';

Component({
  options: {
    multipleSlots: true,
    addGlobalClass: true,
  },

  properties: {
    title: {
      type: String,
      value: '',
    },
    // 显示左侧返回按钮（从 tabBar 降级为二级页的页面使用；tab 页保持 false）
    back: {
      type: Boolean,
      value: false,
    },
  },

  data: getNavigationLayout(),

  lifetimes: {
    attached() {
      this.setData(getNavigationLayout());
    },
  },

  methods: {
    onBack() {
      wx.navigateBack({
        fail: () => {
          // 无上级页面可返回（如直接从分享进入）时兜底回广场
          wx.switchTab({ url: '/pages/square/index' });
        },
      });
    },
  },
});
