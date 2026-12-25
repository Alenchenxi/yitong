// P10 攒局卡片（P18-6 对齐逆向 components/party/PartyCard：94rpx 徽章 + 细进度条 + 局长名可点）
Component({
  options: {
    addGlobalClass: true,
  },

  properties: {
    party: {
      type: Object,
      value: {},
    },
  },

  methods: {
    onSelect() {
      const party = this.data.party as { id?: string };
      if (party?.id) this.triggerEvent('select', { id: party.id });
    },

    // 局长名点击：通知页面跳详情并自动打开局长卡（不原地弹卡）
    onHostTap() {
      const party = this.data.party as { id?: string };
      if (party?.id) this.triggerEvent('hosttap', { id: party.id });
    },
  },
});
