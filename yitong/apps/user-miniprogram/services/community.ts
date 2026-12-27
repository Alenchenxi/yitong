import { request } from './request';

// 圈子（Community）：用户可加入/创建/切换的社区（非表白墙发帖分类 Circle）

export interface CommunityVo {
  id: string;
  name: string;
  logo: string | null;
  backgroundImage: string | null;
  description: string | null;
  category: string;
  region: string | null;
  location: string | null;
  memberCount: number;
  postCount: number;
  status: 'ACTIVE' | 'DISABLED' | 'PENDING'; // P2-26 加 PENDING
  rejectReason: string | null; // P2-26 仅被拒态有值
  isMember: boolean;
  myRole: 'OWNER' | 'ADMIN' | 'MEMBER' | null;
  /** P2-70 发岗免支付口径：该圈在我名下管理（圈内 OWNER/ADMIN 或管理端分配的圈子管理员授权）。仅 /community/list 计算 */
  managedByMe?: boolean;
  createdAt: string;
}

/** P2-26 创建圈子返回（带 pending 切 toast） */
export interface CreateCommunityResult extends CommunityVo {
  pending: boolean;
}

// P0-29 targetType：PAGE=站内页面路径（linkUrl）；MINI_PROGRAM=外部小程序（appId + linkUrl 为其页面路径，可空）；H5=网页链接（linkUrl）
export interface BannerVo {
  id: string;
  title: string;
  imageUrl: string;
  linkUrl: string | null;
  targetType: 'PAGE' | 'MINI_PROGRAM' | 'H5';
  appId: string | null;
}

/**
 * 圈子收敛（品牌化）：前端默认只展示「温州大学校园墙」一个圈子。
 * 现有其他圈子数据保留在库里不动，仅前端各圈子列表（加入页/圈子广场/圈子搜索/切换页）过滤不展示；
 * 后端接口与 schema 不动。
 */
export const FEATURED_COMMUNITY_NAME = '温州大学校园墙';

export function filterFeaturedCommunities(list: CommunityVo[]): CommunityVo[] {
  return list.filter((c) => c.name === FEATURED_COMMUNITY_NAME);
}

/** 圈子请求可选参数：静默/指定业务码不弹 toast（透传 request） */
export interface CommunityRequestOptions {
  silent?: boolean;
  silentBizCodes?: number[];
}

/** 全部 ACTIVE 圈子 + 当前用户 isMember/myRole；可选按 category 过滤（广场左侧分类） */
export function listCommunities(category?: string, options?: CommunityRequestOptions): Promise<CommunityVo[]> {
  const query = category ? `?category=${encodeURIComponent(category)}` : '';
  return request<CommunityVo[]>({ url: `/community/list${query}`, ...options });
}

/** 发岗选圈整理结果：列表 + picker 展示名（与列表按下标对齐）+ 是否圈子管理员 */
export interface JobCommunityPicker {
  list: CommunityVo[];
  names: string[];
  isCircleAdmin: boolean;
}

/**
 * P2-75 发岗选圈列表整理：圈子仅作归属锚点（治理/审计/联系方式展示），发布后全圈同步；
 * 圈子管理员/圈主发岗不再免费（原 P2-64/70/71 的「（免费发布）/（付费发布）」标注与
 * 管理圈排前一并移除），统一原顺序、原名称。
 */
export function buildJobCommunityPicker(list: CommunityVo[]): JobCommunityPicker {
  return { list, names: list.map((c) => c.name), isCircleAdmin: false };
}

/** 圈子搜索（name 模糊匹配，最多 20 条） */
export function searchCommunities(keyword: string): Promise<CommunityVo[]> {
  return request<CommunityVo[]>({ url: `/community/search?keyword=${encodeURIComponent(keyword)}` });
}

/** 我加入的圈子 + 当前 activeId */
export function listMyCommunities(): Promise<{ activeId: string | null; list: CommunityVo[] }> {
  return request<{ activeId: string | null; list: CommunityVo[] }>({ url: '/community/mine' });
}

/** P2-26 creator 视角分桶：我的全部圈子（已加入 / 待审核 / 未通过） */
export interface MyCommunitiesAll {
  activeId: string | null;
  joined: CommunityVo[];
  pending: CommunityVo[];
  rejected: CommunityVo[];
}
export function listMyCommunitiesAll(): Promise<MyCommunitiesAll> {
  return request<MyCommunitiesAll>({ url: '/community/mine/all' });
}

/** 当前圈子（未加入任何圈子 → null，由广场引导到加入页） */
export function getActiveCommunity(options?: CommunityRequestOptions): Promise<CommunityVo | null> {
  return request<CommunityVo | null>({ url: '/community/active', ...options });
}

/** 圈子详情 */
export function getCommunity(id: string, options?: CommunityRequestOptions): Promise<CommunityVo> {
  return request<CommunityVo>({ url: `/community/${id}`, ...options });
}
/** 生成圈子邀请小程序码（仅圈友可用） */
export interface CommunityInviteCodeVo {
  communityId: string;
  imageBase64: string;
  mimeType: 'image/png';
}
export function getCommunityInviteCode(id: string): Promise<CommunityInviteCodeVo> {
  return request<CommunityInviteCodeVo>({ url: `/community/${id}/invite-code` });
}

/** 创建圈子（creator → OWNER + 成员 + 置当前；category/region/location 必填）
 *  P2-26 返回 CreateCommunityResult 含 pending 标记，按此切 toast 文案 */
export function createCommunity(data: { name: string; logo?: string; backgroundImage?: string; description?: string; category: string; region: string; location: string }): Promise<CreateCommunityResult> {
  return request<CreateCommunityResult>({ url: '/community', method: 'POST', data });
}

/** P2-26 creator 重提被拒圈 */
export function resubmitCommunity(id: string): Promise<CreateCommunityResult> {
  return request<CreateCommunityResult>({ url: `/community/${id}/resubmit`, method: 'POST' });
}

// ===== P24-08 圈子审核结果订阅消息授权（认证组 communityAudit 模板）=====
// 模板 ID 由后端 GET /notifications/subscribe-templates 下发（WX_SUBSCRIBE_COMMUNITY_AUDIT_TEMPLATE_ID）；
// 未配置 / 低版本不支持 / 用户拒绝 / 请求失败均静默降级返回 false，不阻断提交审核或页面操作。
interface SubscribeTemplatesVo {
  communityAudit?: string | null;
  tmplIds?: string[];
}

export async function getCommunityAuditTemplateId(): Promise<string | null> {
  try {
    const r = await request<SubscribeTemplatesVo>({ url: '/notifications/subscribe-templates', silent: true });
    const id = r?.communityAudit;
    return typeof id === 'string' && id.trim() ? id.trim() : null;
  } catch {
    return null;
  }
}

export async function requestCommunityAuditSubscribe(): Promise<boolean> {
  if (!wx.requestSubscribeMessage) return false;
  const tmplId = await getCommunityAuditTemplateId();
  if (!tmplId) return false;
  return new Promise<boolean>((resolve) => {
    try {
      wx.requestSubscribeMessage({
        tmplIds: [tmplId],
        success: (res) => resolve(res[tmplId] === 'accept'),
        fail: () => resolve(false),
      });
    } catch {
      resolve(false);
    }
  });
}

/** 加入圈子（同时置为当前圈子） */
export function joinCommunity(id: string): Promise<{ id: string }> {
  return request<{ id: string }>({ url: `/community/${id}/join`, method: 'POST' });
}

/** 分享邀请幂等入圈：已是圈友时直接切换，不重复增加圈友数。 */
export function acceptCommunityInvite(id: string, options?: CommunityRequestOptions): Promise<{ id: string; joined: boolean }> {
  return request<{ id: string; joined: boolean }>({ url: `/community/${id}/invite-join`, method: 'POST', ...options });
}

/** 退出圈子（圈主不可退） */
export function leaveCommunity(id: string): Promise<{ id: string }> {
  return request<{ id: string }>({ url: `/community/${id}/leave`, method: 'POST' });
}

/** 切换当前圈子（须已是成员） */
export function switchCommunity(id: string): Promise<{ id: string }> {
  return request<{ id: string }>({ url: '/community/switch', method: 'POST', data: { communityId: id } });
}

/** 广告位轮播（仅当前圈子 Banner） */
export function listBanners(communityId: string): Promise<BannerVo[]> {
  return request<BannerVo[]>({ url: `/square/banners?communityId=${encodeURIComponent(communityId)}` });
}
