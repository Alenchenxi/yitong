// P11 社团列表项组件（对齐逆向 components/SocietyList + search/SocietyCard 精简版）
// 点击整行 → 社团主页；右侧关注按钮 → triggerEvent('follow', { id, followed })
Component({
  properties: {
    list: {
      type: Array,
      value: [] as Array<{
        id: string;
        name: string;
        logo: string;
        slogan?: string | null;
        level?: number;
      }>,
    },
    withRank: {
      type: Boolean,
      value: false,
    },
    showFollow: {
      type: Boolean,
      value: false,
    },
  },
  methods: {
    onTap(e: WechatMiniprogram.TouchEvent) {
      const id = String(e.currentTarget.dataset.id ?? '');
      if (!id) return;
      wx.navigateTo({ url: `/pages/society/homepage/index?societyId=${encodeURIComponent(id)}` });
    },
    onFollow(e: WechatMiniprogram.TouchEvent) {
      const id = String(e.currentTarget.dataset.id ?? '');
      const level = Number(e.currentTarget.dataset.level ?? -1);
      if (!id) return;
      this.triggerEvent('follow', { id, level });
    },
  },
});
