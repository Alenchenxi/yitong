// P11 社团列表项组件（对齐逆向 components/SocietyList + search/SocietyCard 精简版）
// 点击整行 → 社团主页；右侧关注按钮 → triggerEvent('follow', { id, level })
// P18-7：新增 keyword 名称分段高亮、showSlogan 控制口号显隐；不传新属性时渲染与原版一致
import { splitSocietyName, type SocietyNamePart } from '../../utils/society-text';

interface SocietyListItem {
  id: string;
  name: string;
  logo: string;
  slogan?: string | null;
  level?: number;
  nameParts?: SocietyNamePart[];
}

Component({
  properties: {
    list: {
      type: Array,
      value: [] as SocietyListItem[],
    },
    withRank: {
      type: Boolean,
      value: false,
    },
    showFollow: {
      type: Boolean,
      value: false,
    },
    keyword: {
      type: String,
      value: '',
    },
    showSlogan: {
      type: Boolean,
      value: true,
    },
  },
  data: {
    renderList: [] as SocietyListItem[],
  },
  observers: {
    'list, keyword': function (list: SocietyListItem[], keyword: string) {
      const source = Array.isArray(list) ? list : [];
      const kw = String(keyword ?? '').trim();
      const hasPrecomputed = source.some((it) => Array.isArray(it.nameParts) && it.nameParts.length > 0);
      if (!kw && !hasPrecomputed) {
        this.setData({ renderList: source });
        return;
      }
      const renderList = source.map((item) => {
        if (Array.isArray(item.nameParts) && item.nameParts.length > 0) return item;
        if (!kw) return item;
        return { ...item, nameParts: splitSocietyName(item.name, kw) };
      });
      this.setData({ renderList });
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
