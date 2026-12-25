import {
  FALLBACK_REPORT_REASONS,
  fetchReportReasons,
  REPORT_CUSTOM_REASON_LABEL,
} from '../../services/report';

// P13 统一举报原因弹层：单选后台内置原因，选中「其他」展示自定义输入框。
// 页面通过 selectComponent('#reportSheet').open({ title }) 打开，bind:submit 接收 { reasonId, customReason }。
Component({
  options: {
    addGlobalClass: true,
  },

  data: {
    visible: false,
    title: '举报',
    reasons: [...FALLBACK_REPORT_REASONS],
    selectedIndex: -1,
    isOther: false,
    customReason: '',
  },

  methods: {
    async open(options?: { title?: string }) {
      this.setData({
        visible: true,
        title: options?.title || '举报',
        selectedIndex: -1,
        isOther: false,
        customReason: '',
      });
      // P0 返工：通知宿主隐藏底部原生输入栏，避免 fixed 遮罩内原生 textarea 与宿主 input 层级互相穿透
      this.triggerEvent('visibilitychange', { visible: true });
      const reasons = await fetchReportReasons();
      if (!this.data.visible) return;
      this.setData({ reasons });
    },

    close() {
      const wasVisible = this.data.visible;
      this.setData({ visible: false });
      if (wasVisible) this.triggerEvent('visibilitychange', { visible: false });
    },

    noop() {},

    onSelect(e: WechatMiniprogram.TouchEvent) {
      const index = Number(e.currentTarget.dataset.index);
      const reasons = this.data.reasons;
      if (!Number.isInteger(index) || index < 0 || index >= reasons.length) return;
      const label = reasons[index];
      this.setData({
        selectedIndex: index,
        isOther: label === REPORT_CUSTOM_REASON_LABEL,
      });
    },

    onCustomInput(e: WechatMiniprogram.Input) {
      this.setData({ customReason: e.detail.value });
    },

    onTip() {
      wx.showModal({
        title: '举报说明',
        content: '你可以根据《社区规范》选择被举报内容违反的条目，平台会核实并处理你提交的举报内容，共同维护良好的社区氛围。',
        confirmText: '了解',
        showCancel: false,
      });
    },

    onConfirm() {
      const { selectedIndex, reasons, isOther, customReason } = this.data;
      if (selectedIndex < 0) return;
      const reasonId = reasons[selectedIndex] ?? '';
      const trimmed = customReason.trim();
      if (isOther && !trimmed) {
        wx.showToast({ title: '请填写具体举报原因', icon: 'none' });
        return;
      }
      if (isOther && trimmed.length > 200) {
        wx.showToast({ title: '自定义举报原因最多 200 字', icon: 'none' });
        return;
      }
      const detail = isOther
        ? { reasonId, customReason: trimmed }
        : { reasonId, customReason: '' };
      this.triggerEvent('submit', detail);
      this.close();
    },
  },
});
