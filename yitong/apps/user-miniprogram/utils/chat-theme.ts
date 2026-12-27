// P8/P24-06 聊天气泡皮肤 + VIP 装饰挂件（duoduo packagesChat/chatTheme）：
// 本地存储兜底 + 会员体系门槛（与后端 member.constants.ts 目录同 id）。
// 皮肤 id 在聊天页根节点挂 skin-{{chatSkin}}；装饰挂件挂 frame-{{avatarFrame}} / deco-{{bubbleDeco}}。

export interface ChatSkin {
  id: string;
  name: string;
  preview: string; // 预览卡片渐变背景（图片缺失时兜底）
  thumb: string; // P32 皮肤缩略图（聊天皮肤页展示，空串表示仅用渐变）
  vipOnly: boolean;
}

export interface ChatDecoOption {
  id: string;
  name: string;
  symbol: string;
  icon?: string; // P32 挂件图标素材（替代 emoji symbol）
  vipOnly: boolean;
}

export const CHAT_SKINS: ChatSkin[] = [
  { id: 'default', name: '简约白', preview: 'linear-gradient(135deg, #ffffff 0%, #f2f3f5 100%)', thumb: '', vipOnly: false },
  { id: 'sakura', name: '樱花粉', preview: 'linear-gradient(135deg, #ffe3ef 0%, #ffc2d8 100%)', thumb: '/assets/images/chat-theme-sakura.jpg', vipOnly: false },
  { id: 'ocean', name: '晴空蓝', preview: 'linear-gradient(135deg, #e0f0ff 0%, #a8d4ff 100%)', thumb: '/assets/images/chat-theme-ocean.jpg', vipOnly: true },
  { id: 'matcha', name: '抹茶绿', preview: 'linear-gradient(135deg, #e6f5e3 0%, #b7e0ae 100%)', thumb: '/assets/images/chat-theme-matcha.jpg', vipOnly: true },
  { id: 'sunset', name: '落日橘', preview: 'linear-gradient(135deg, #fff0e0 0%, #ffc48a 100%)', thumb: '/assets/images/chat-theme-sunset.jpg', vipOnly: true },
  { id: 'night', name: '星夜黑', preview: 'linear-gradient(135deg, #2b2b3d 0%, #10101c 100%)', thumb: '/assets/images/chat-theme-night.jpg', vipOnly: true },
  { id: 'royal', name: '鎏金', preview: 'linear-gradient(135deg, #fff4c2 0%, #f9c801 100%)', thumb: '/assets/images/chat-theme-royal.jpg', vipOnly: true },
];

// P32 挂件改为图标素材
export const AVATAR_FRAMES: ChatDecoOption[] = [
  { id: 'frame-none', name: '无头像框', symbol: '', vipOnly: false },
  { id: 'frame-gold', name: '鎏金头像框', symbol: '', icon: '/assets/icons/ui-crown.png', vipOnly: true },
  { id: 'frame-spark', name: '星耀头像框', symbol: '', icon: '/assets/icons/ui-sparkles.png', vipOnly: true },
];

export const BUBBLE_DECOS: ChatDecoOption[] = [
  { id: 'deco-none', name: '无气泡装饰', symbol: '', vipOnly: false },
  { id: 'deco-star', name: '星光气泡', symbol: '', icon: '/assets/icons/ui-sparkles.png', vipOnly: true },
  { id: 'deco-crown', name: '皇冠气泡', symbol: '', icon: '/assets/icons/ui-crown.png', vipOnly: true },
];

export const VIP_TITLES: ChatDecoOption[] = [
  { id: 'title-none', name: '无称号', symbol: '', vipOnly: false },
  { id: 'title-vip', name: '会员', symbol: 'VIP', vipOnly: true },
  { id: 'title-star', name: '星耀会员', symbol: 'SVIP', vipOnly: true },
];

export interface ChatCosmeticsSelection {
  skinId: string;
  avatarFrame: string;
  bubbleDeco: string;
  title: string;
}

export const DEFAULT_COSMETICS: ChatCosmeticsSelection = {
  skinId: 'default',
  avatarFrame: 'frame-none',
  bubbleDeco: 'deco-none',
  title: 'title-none',
};

const CHAT_THEME_STORAGE_KEY = 'yt_chat_theme';
const CHAT_COSMETICS_STORAGE_KEY = 'yt_chat_cosmetics';

export function findChatSkin(id: string | null | undefined): ChatSkin | undefined {
  if (!id) return undefined;
  return CHAT_SKINS.find((s) => s.id === id);
}
export function findAvatarFrame(id: string | null | undefined): ChatDecoOption | undefined {
  if (!id) return undefined;
  return AVATAR_FRAMES.find((s) => s.id === id);
}
export function findBubbleDeco(id: string | null | undefined): ChatDecoOption | undefined {
  if (!id) return undefined;
  return BUBBLE_DECOS.find((s) => s.id === id);
}
export function findVipTitle(id: string | null | undefined): ChatDecoOption | undefined {
  if (!id) return undefined;
  return VIP_TITLES.find((s) => s.id === id);
}

// 历史单个皮肤 ↔ 选择对象兼容
export function getChatSkinId(): string {
  return normalizeSelection(getLocalCosmetics()).skinId;
}

export function setChatSkinId(id: string): boolean {
  if (!findChatSkin(id)) return false;
  const next = { ...getLocalCosmetics(), skinId: id };
  setLocalCosmetics(next);
  return true;
}

export function getLocalCosmetics(): ChatCosmeticsSelection {
  let raw: Partial<ChatCosmeticsSelection> | null = null;
  try {
    const stored = wx.getStorageSync(CHAT_COSMETICS_STORAGE_KEY);
    if (stored && typeof stored === 'object') raw = stored as Partial<ChatCosmeticsSelection>;
    else {
      const legacy = wx.getStorageSync(CHAT_THEME_STORAGE_KEY);
      if (typeof legacy === 'string') raw = { skinId: legacy };
    }
  } catch {
    /* storage 异常回落默认 */
  }
  return normalizeSelection(raw);
}

export function setLocalCosmetics(selection: Partial<ChatCosmeticsSelection>): ChatCosmeticsSelection {
  const next = normalizeSelection({ ...getLocalCosmetics(), ...selection });
  try {
    wx.setStorageSync(CHAT_COSMETICS_STORAGE_KEY, next);
    wx.setStorageSync(CHAT_THEME_STORAGE_KEY, next.skinId);
  } catch {
    /* ignore */
  }
  return next;
}

export function normalizeSelection(raw: Partial<ChatCosmeticsSelection> | null | undefined): ChatCosmeticsSelection {
  if (!raw) return { ...DEFAULT_COSMETICS };
  return {
    skinId: findChatSkin(raw.skinId)?.id ?? DEFAULT_COSMETICS.skinId,
    avatarFrame: findAvatarFrame(raw.avatarFrame)?.id ?? DEFAULT_COSMETICS.avatarFrame,
    bubbleDeco: findBubbleDeco(raw.bubbleDeco)?.id ?? DEFAULT_COSMETICS.bubbleDeco,
    title: findVipTitle(raw.title)?.id ?? DEFAULT_COSMETICS.title,
  };
}

// 按会员状态解析实际生效装扮：非会员回落免费默认项（raw 保留用户选择，续费后自动恢复）
export function resolveEffectiveCosmetics(
  raw: Partial<ChatCosmeticsSelection> | null | undefined,
  isVip: boolean,
): ChatCosmeticsSelection {
  const sel = normalizeSelection(raw);
  const skin = findChatSkin(sel.skinId);
  const frame = findAvatarFrame(sel.avatarFrame);
  const deco = findBubbleDeco(sel.bubbleDeco);
  const title = findVipTitle(sel.title);
  return {
    skinId: skin && (isVip || !skin.vipOnly) ? skin.id : DEFAULT_COSMETICS.skinId,
    avatarFrame: frame && (isVip || !frame.vipOnly) ? frame.id : DEFAULT_COSMETICS.avatarFrame,
    bubbleDeco: deco && (isVip || !deco.vipOnly) ? deco.id : DEFAULT_COSMETICS.bubbleDeco,
    title: title && (isVip || !title.vipOnly) ? title.id : DEFAULT_COSMETICS.title,
  };
}

export function getChatSkin(id?: string): ChatSkin {
  const target = id ?? getChatSkinId();
  return findChatSkin(target) ?? CHAT_SKINS[0]!;
}

export function decoSymbol(id: string): string {
  return (
    findAvatarFrame(id)?.symbol ||
    findBubbleDeco(id)?.symbol ||
    findVipTitle(id)?.symbol ||
    ''
  );
}
