// P10 攒局卡片（对齐逆向 components/party/PartyCard + PartyFilter 进度色块）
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
  },
});
