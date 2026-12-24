// P8 聊天气泡皮肤（duoduo packagesChat/chatTheme）：本地存储，无 schema 变更。
// 皮肤 id 在聊天页根节点挂 skin-{{chatSkin}}，wxss 内定义气泡/背景色变量。
// 项目暂无会员体系：全部皮肤一视同仁，不设等级标识/解锁门槛。

export interface ChatSkin {
  id: string;
  name: string;
  preview: string; // 预览卡片渐变背景
}

export const CHAT_SKINS: ChatSkin[] = [
  { id: 'default', name: '简约白', preview: 'linear-gradient(135deg, #ffffff 0%, #f2f3f5 100%)' },
  { id: 'sakura', name: '樱花粉', preview: 'linear-gradient(135deg, #ffe3ef 0%, #ffc2d8 100%)' },
  { id: 'ocean', name: '晴空蓝', preview: 'linear-gradient(135deg, #e0f0ff 0%, #a8d4ff 100%)' },
  { id: 'matcha', name: '抹茶绿', preview: 'linear-gradient(135deg, #e6f5e3 0%, #b7e0ae 100%)' },
  { id: 'sunset', name: '落日橘', preview: 'linear-gradient(135deg, #fff0e0 0%, #ffc48a 100%)' },
  { id: 'night', name: '星夜黑', preview: 'linear-gradient(135deg, #2b2b3d 0%, #10101c 100%)' },
  { id: 'royal', name: '鎏金', preview: 'linear-gradient(135deg, #fff4c2 0%, #f9c801 100%)' },
];

const CHAT_THEME_STORAGE_KEY = 'yt_chat_theme';

export function getChatSkinId(): string {
  try {
    const id = wx.getStorageSync(CHAT_THEME_STORAGE_KEY);
    if (typeof id === 'string' && CHAT_SKINS.some((s) => s.id === id)) return id;
  } catch {
    /* storage 异常回退默认皮肤 */
  }
  return 'default';
}

export function setChatSkinId(id: string): boolean {
  if (!CHAT_SKINS.some((s) => s.id === id)) return false;
  try {
    wx.setStorageSync(CHAT_THEME_STORAGE_KEY, id);
  } catch {
    /* ignore */
  }
  return true;
}

export function getChatSkin(id?: string): ChatSkin {
  const target = id ?? getChatSkinId();
  return CHAT_SKINS.find((s) => s.id === target) ?? CHAT_SKINS[0]!;
}
