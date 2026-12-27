import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { MerchantStatus, Role, type Prisma, type User } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ModerationService } from '../moderation/moderation.service';
import { PointsService } from '../points/points.service';
import { ReferralService } from '../referral/referral.service';
import {
  computeSincerity,
  isVipActive,
  isValidBirthday,
  isValidGender,
  isValidMbti,
  normalizeHobbies,
} from '../../common/profile/profile.util';
import type { JwtPayload, WxSessionResult } from './types';
import type { WxLoginDto } from './dto/wx-login.dto';
import type { UpdateAccountDto } from './dto/update-account.dto';
import type { UpdateUsersettingDto } from './dto/update-usersetting.dto';

// P12 账号资料统一返回字段（不含 wechat 之外的其他隐私字段）
const ACCOUNT_SELECT = {
  id: true,
  nickname: true,
  avatarUrl: true,
  gender: true,
  birthday: true,
  phone: true,
  wechat: true,
  introduction: true,
  photos: true,
  tags: true,
  school: true,
  signature: true,
  mbti: true,
  height: true,
  weight: true,
  hometown: true,
  hobbies: true,
  numberId: true,
  showInfo: true,
  showVipBadge: true,
  numberIdDisplay: true,
  vipLevel: true,
  vipExpireAt: true,
  studentVerified: true,
  activeCommunity: { select: { name: true } },
} as const;

type AccountRow = Prisma.UserGetPayload<{ select: typeof ACCOUNT_SELECT }>;

const ACCESS_EXPIRES = '2h';
const REFRESH_EXPIRES = '7d';

// DTO 小写 role -> Prisma enum Role
const ROLE_MAP: Record<string, Role> = {
  user: Role.USER,
  merchant: Role.MERCHANT,
  admin: Role.ADMIN,
};

type RoleKey = 'user' | 'merchant' | 'admin';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly referral: ReferralService,
    private readonly moderation: ModerationService,
    @Optional() private readonly points?: PointsService,
  ) {}

  async wxLogin(dto: WxLoginDto) {
    const wx = await this.code2session(dto.code);
    if (wx.errcode) {
      throw new BizException(10004, `微信登录失败: ${wx.errmsg ?? '未知错误'}`);
    }
    // P12 登录昵称入口同样走内容安全（msgSecCheck v2 必传真实 openid）
    if (dto.nickname) {
      await this.moderation.checkText(dto.nickname.trim(), wx.openid);
    }
    // 先判断是否新用户（用于邀请码关联；老用户不重复记邀请）
    const existed = await this.prisma.user.findUnique({ where: { openid: wx.openid }, select: { id: true } });
    const isNew = !existed;
    const user = await this.prisma.user.upsert({
      where: { openid: wx.openid },
      create: {
        openid: wx.openid,
        unionid: wx.unionid ?? null,
        // session_key 每次登录刷新：虚拟支付用户态签名必需，不可暴露给前端
        sessionKey: wx.session_key || null,
        nickname: dto.nickname ?? `用户${wx.openid.slice(-6)}`,
        avatarUrl: dto.avatarUrl ?? null,
      },
      update: {
        sessionKey: wx.session_key || null,
        ...(dto.nickname ? { nickname: dto.nickname } : {}),
        ...(dto.avatarUrl ? { avatarUrl: dto.avatarUrl } : {}),
      },
    });
    // 封禁检查（soft delete）
    if (user.deletedAt) {
      throw new BizException(10005, '账号已被封禁', HttpStatus.FORBIDDEN);
    }
    // 人品账户：新用户初始 100（幂等；懒创建兜底），存量完善资料用户补发一次性任务奖励（不阻断登录）
    if (this.points) {
      await this.points.ensureAccount(user.id).catch((e) => this.logger.warn(`points ensureAccount failed: ${e instanceof Error ? e.message : String(e)}`));
      await this.points.maybeAwardProfileComplete(user.id).catch((e) => this.logger.warn(`points profile award failed: ${e instanceof Error ? e.message : String(e)}`));
    }
    // 新用户且带邀请码 -> 建立邀请关联（异步不阻断登录）
    if (isNew && dto.referralCode) {
      await this.referral.onUserRegistered(user.id, dto.referralCode).catch((e) => this.logger.error(`referral onUserRegistered failed: ${e}`));
    }
    const role = await this.ensureRole(user.id, dto.role, wx.openid);
    return this.issueTokens(user, role);
  }

  // 静默切换角色：已登录用户（uid）切换到 newRole，不需重新 wx.login
  // 🔒 与 wx-login 不同，switchRole 不允许自动创建 UserRole：用户必须已拥有目标角色
  // 才能切到该角色。修复"DB 删 MERCHANT 角色后用户切回商家端会被 ensureRole upsert 复活"
  // 的权限漏洞；wx-login 行为不变（首次登录仍由 ensureRole 兜底创建）。
  async switchRole(uid: string, roleKey: RoleKey) {
    const user = await this.prisma.user.findUnique({ where: { id: uid } });
    if (!user) throw new BizException(10001, '用户不存在', HttpStatus.UNAUTHORIZED);

    const role = ROLE_MAP[roleKey];
    if (!role) throw new BizException(10004, '角色不合法');

    // 必须已拥有该角色（不调 ensureRole，避免 upsert 重建）
    const owned = await this.prisma.userRole.findUnique({
      where: { userId_role: { userId: uid, role } },
    });
    if (!owned) {
      throw new BizException(10003, '未拥有该角色，无法切换', HttpStatus.FORBIDDEN);
    }

    if (role === Role.MERCHANT) {
      await this.assertMerchantRoleAllowed(uid);
    }

    // ADMIN 角色额外校验：openid 必须绑定 AdminUser（后台管理员表）
    // 修复 dev 模式 wx-login ensureRole 跳过 admin 校验 + 历史 AdminUser 删除未同步
    // UserRole 行残留导致的"非管理员可切到管理端"鉴权漏洞。与 ensureRole prod 路径对齐。
    if (role === Role.ADMIN) {
      const a = await this.prisma.adminUser.findFirst({
        where: {
          openid: user.openid,
          adminType: { active: true, deletedAt: null },
        },
      });
      if (!a) {
        throw new BizException(
          10003,
          '该账号未绑定管理员，无法切换到管理端',
          HttpStatus.FORBIDDEN,
        );
      }
    }

    return this.issueTokens(user, role);
  }

  async refresh(refreshToken: string) {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(refreshToken);
    } catch {
      throw new BizException(10002, 'refreshToken 无效', HttpStatus.UNAUTHORIZED);
    }
    if (payload.type !== 'refresh') {
      throw new BizException(10002, 'token 类型不正确', HttpStatus.UNAUTHORIZED);
    }
    const user = await this.prisma.user.findUnique({ where: { id: payload.uid } });
    if (!user) throw new BizException(10001, '用户不存在', HttpStatus.UNAUTHORIZED);
    if (payload.role === Role.ADMIN) {
      const admin = await this.prisma.adminUser.findFirst({
        where: {
          openid: user.openid,
          adminType: { active: true, deletedAt: null },
        },
      });
      if (!admin) {
        throw new BizException(10003, '管理员账号或管理员类型已停用', HttpStatus.FORBIDDEN);
      }
    }
    if (payload.role === Role.MERCHANT) {
      await this.assertMerchantRoleAllowed(user.id);
    }
    // 刷新时沿用原 role，但管理员资格必须以数据库当前状态为准。
    return this.issueTokens(user, payload.role as Role);
  }

  async getMe(uid: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      include: { userRoles: { select: { role: true } } },
    });
    if (!user) throw new BizException(10001, '用户不存在', HttpStatus.UNAUTHORIZED);
    return this.toUserVo(user);
  }

  // 账号资料：昵称 / 性别 / 生日 / 头像 + P0-26 介绍 / 相册 / 标签 + P12 资料卡
  async getAccount(uid: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: ACCOUNT_SELECT,
    });
    if (!user) throw new BizException(10001, '用户不存在', HttpStatus.UNAUTHORIZED);
    return this.toAccountVo(user);
  }

  // P12 usersetting：个人设置页数据（头像/昵称/学校/手机绑定/数字 ID/展示开关）
  async getUsersetting(uid: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: {
        avatarUrl: true,
        nickname: true,
        school: true,
        phone: true,
        numberId: true,
        showInfo: true,
        showVipBadge: true,
        numberIdDisplay: true,
        vipLevel: true,
        vipExpireAt: true,
        activeCommunity: { select: { name: true } },
      },
    });
    if (!user) throw new BizException(10001, '用户不存在', HttpStatus.UNAUTHORIZED);
    return {
      avatarUrl: user.avatarUrl,
      nickname: user.nickname,
      school: user.school?.trim() || user.activeCommunity?.name || '',
      phoneBound: !!user.phone,
      numberId: user.numberId,
      showInfo: user.showInfo,
      showVipBadge: user.showVipBadge,
      numberIdDisplay: user.numberIdDisplay,
      vipLevel: user.vipLevel,
      isVip: isVipActive(user),
    };
  }

  // P12 usersetting 展示开关（展示个人信息 / 展示会员标识 / 个人主页展示 ID）
  async updateUsersetting(uid: string, dto: UpdateUsersettingDto) {
    await this.prisma.user.update({
      where: { id: uid },
      data: {
        ...(dto.showInfo !== undefined ? { showInfo: dto.showInfo } : {}),
        ...(dto.showVipBadge !== undefined ? { showVipBadge: dto.showVipBadge } : {}),
        ...(dto.numberIdDisplay !== undefined ? { numberIdDisplay: dto.numberIdDisplay } : {}),
      },
      select: { id: true },
    });
    return this.getUsersetting(uid);
  }

  async updateAccount(uid: string, dto: UpdateAccountDto) {
    // P12 资料卡字段校验（DTO 已做范围/格式校验，这里兜底并归一化）
    if (dto.gender !== undefined && !isValidGender(dto.gender)) {
      throw new BizException(10004, '性别不合法', HttpStatus.BAD_REQUEST);
    }
    const birthday = dto.birthday !== undefined ? (dto.birthday ?? '').trim() : undefined;
    if (birthday && !isValidBirthday(birthday)) {
      throw new BizException(10004, '生日格式不正确', HttpStatus.BAD_REQUEST);
    }
    let mbti: string | null | undefined;
    if (dto.mbti !== undefined) {
      const normalized = (dto.mbti ?? '').trim().toUpperCase();
      if (normalized && !isValidMbti(normalized)) {
        throw new BizException(10004, 'MBTI 不合法', HttpStatus.BAD_REQUEST);
      }
      mbti = normalized || null;
    }
    // P0-26 介绍/标签 + P12 昵称/签名/学校/家乡/爱好是公开展示的 UGC，落库前走内容安全（msgSecCheck v2 必传真实 openid）
    const needTextCheck =
      dto.nickname !== undefined
      || dto.introduction !== undefined
      || dto.tags !== undefined
      || dto.signature !== undefined
      || dto.school !== undefined
      || dto.hometown !== undefined
      || dto.hobbies !== undefined;
    const photosToCheck = (dto.photos ?? []).map((p) => p.trim()).filter(Boolean);
    const avatarToCheck = (dto.avatarUrl ?? '').trim();
    const needImageCheck = photosToCheck.length > 0 || !!avatarToCheck;
    // P25-04：开关开启时资料图改走先发后审（资料更新后异步提交），关闭时保持同步 checkImage
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    let profileOpenid: string | undefined;
    if (needTextCheck || needImageCheck) {
      const me = await this.prisma.user.findUnique({ where: { id: uid }, select: { openid: true } });
      profileOpenid = me?.openid;
      const hobbyText = dto.hobbies
        ? dto.hobbies.flatMap((h) => (Array.isArray(h.value) ? h.value : []))
        : [];
      const text = [
        dto.nickname ?? '',
        dto.introduction ?? '',
        ...(dto.tags ?? []),
        dto.signature ?? '',
        dto.school ?? '',
        dto.hometown ?? '',
        ...hobbyText,
      ].filter(Boolean).join('\n');
      if (text) await this.moderation.checkText(text, me?.openid);
      // 相册逐张、头像有值时走图片内容安全（checkImage 维持 img_sec_check v1 二进制协议，无 openid 参数）
      if (!asyncImageCheck) {
        for (const photo of photosToCheck) {
          await this.moderation.checkImage(photo);
        }
        if (avatarToCheck) await this.moderation.checkImage(avatarToCheck);
      }
    }
    const data = await this.prisma.user.update({
      where: { id: uid },
      data: {
        ...(dto.nickname !== undefined ? { nickname: dto.nickname } : {}),
        ...(dto.gender !== undefined ? { gender: dto.gender.trim() } : {}),
        ...(dto.birthday !== undefined ? { birthday: birthday || null } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone.trim() || null } : {}),
        ...(dto.wechat !== undefined ? { wechat: dto.wechat.trim() || null } : {}),
        ...(dto.avatarUrl !== undefined ? { avatarUrl: dto.avatarUrl.trim() || null } : {}),
        ...(dto.introduction !== undefined ? { introduction: dto.introduction.trim() || null } : {}),
        ...(dto.photos !== undefined ? { photos: dto.photos } : {}),
        ...(dto.tags !== undefined ? { tags: dto.tags.map((t) => t.trim()).filter(Boolean) } : {}),
        ...(dto.school !== undefined ? { school: (dto.school ?? '').trim() || null } : {}),
        ...(dto.signature !== undefined ? { signature: (dto.signature ?? '').trim() || null } : {}),
        ...(mbti !== undefined ? { mbti } : {}),
        ...(dto.height !== undefined ? { height: dto.height } : {}),
        ...(dto.weight !== undefined ? { weight: dto.weight } : {}),
        ...(dto.hometown !== undefined ? { hometown: (dto.hometown ?? '').trim() || null } : {}),
        ...(dto.hobbies !== undefined
          ? { hobbies: normalizeHobbies(dto.hobbies as unknown as Prisma.JsonValue) as unknown as Prisma.InputJsonValue }
          : {}),
        ...(dto.showInfo !== undefined ? { showInfo: dto.showInfo } : {}),
        ...(dto.showVipBadge !== undefined ? { showVipBadge: dto.showVipBadge } : {}),
        ...(dto.numberIdDisplay !== undefined ? { numberIdDisplay: dto.numberIdDisplay } : {}),
      },
      select: ACCOUNT_SELECT,
    });
    if (asyncImageCheck && needImageCheck) {
      const profileImages = [...photosToCheck, ...(avatarToCheck ? [avatarToCheck] : [])];
      void Promise.resolve(
        this.moderation.submitMediaChecksForBiz?.({
          bizType: 'user_profile',
          bizId: uid,
          openid: profileOpenid,
          mediaUrls: profileImages,
          type: 'image',
        }),
      ).catch(() => undefined);
    }
    // 一次性任务「完善个人资料」：头像+性别+生日+介绍齐全发 +50（幂等，失败仅告警不阻断保存）
    if (this.points) {
      await this.points.maybeAwardProfileComplete(uid).catch((e) => this.logger.warn(`points profile award failed: ${e instanceof Error ? e.message : String(e)}`));
    }
    return this.toAccountVo(data);
  }

  // P12 账号资料 VO：归一化相册/爱好、计算诚意度、VIP 判定、学校名回落
  private toAccountVo(user: AccountRow) {
    const hobbies = normalizeHobbies(user.hobbies);
    return {
      id: user.id,
      nickname: user.nickname,
      avatarUrl: user.avatarUrl,
      gender: user.gender,
      birthday: user.birthday,
      phone: user.phone,
      phoneBound: !!user.phone,
      wechat: user.wechat,
      introduction: user.introduction,
      photos: this.toPhotoList(user.photos),
      tags: user.tags,
      school: user.school,
      schoolName: user.school?.trim() || user.activeCommunity?.name || '',
      signature: user.signature,
      mbti: user.mbti,
      height: user.height,
      weight: user.weight,
      hometown: user.hometown,
      hobbies,
      numberId: user.numberId,
      showInfo: user.showInfo,
      showVipBadge: user.showVipBadge,
      numberIdDisplay: user.numberIdDisplay,
      vipLevel: user.vipLevel,
      isVip: isVipActive(user),
      studentVerified: user.studentVerified,
      sincerity: computeSincerity({
        birthday: user.birthday,
        hometown: user.hometown,
        height: user.height,
        weight: user.weight,
        mbti: user.mbti,
        hobbies,
        signature: user.signature,
      }),
    };
  }

  // P0-26 Json 相册字段归一化：null/非数组 → []，过滤非字符串项（对外只吐 string[]）
  private toPhotoList(photos: Prisma.JsonValue | null | undefined): string[] {
    return Array.isArray(photos) ? photos.filter((p): p is string => typeof p === 'string') : [];
  }

  // 注销账号：soft delete（deletedAt），重新登录会被拒（10005）
  async deleteAccount(uid: string) {
    await this.prisma.user.update({ where: { id: uid }, data: { deletedAt: new Date() } });
  }

  // 校验并确保用户拥有目标角色：管理员需 openid 预设绑定；商家仅在无入驻记录时允许进入注册入口。
  private async ensureRole(
    uid: string,
    roleKey: RoleKey,
    openid: string,
  ): Promise<Role> {
    const role = ROLE_MAP[roleKey];
    if (!role) throw new BizException(10004, '角色不合法');

    // 管理员在所有环境都必须绑定有效 AdminUser/管理员类型。未入驻用户仍可进入商家注册页，
    // 但已有 PENDING/REJECTED 资质不得取得商家 token。
    if (role === Role.MERCHANT) {
      await this.assertMerchantRoleAllowed(uid);
    }

    if (role === Role.ADMIN) {
      const admin = await this.prisma.adminUser.findFirst({
        where: {
          openid,
          adminType: { active: true, deletedAt: null },
        },
      });
      if (!admin) {
        throw new BizException(
          10003,
          '该微信号未绑定管理员，无权以管理员身份登录',
          HttpStatus.FORBIDDEN,
        );
      }
    }

    // 确保 UserRole 存在该角色（幂等）
    await this.prisma.userRole.upsert({
      where: { userId_role: { userId: uid, role } },
      update: {},
      create: { userId: uid, role },
    });
    return role;
  }

  /** 商家资质未通过时，禁止取得商家 token；未入驻用户仍可进入注册页。 */
  private async assertMerchantRoleAllowed(uid: string) {
    const merchant = await this.prisma.merchant.findUnique({ where: { userId: uid } });
    if (merchant && merchant.status !== MerchantStatus.APPROVED) {
      throw new BizException(60003, '商家资质尚未审核通过', HttpStatus.FORBIDDEN);
    }
  }

  private async issueTokens(user: User, role: Role) {
    const base: JwtPayload = { uid: user.id, role, openid: user.openid };
    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync({ ...base, type: 'access' }, { expiresIn: ACCESS_EXPIRES }),
      this.jwt.signAsync({ ...base, type: 'refresh' }, { expiresIn: REFRESH_EXPIRES }),
    ]);
    return { accessToken, refreshToken, user: await this.toUserVo(user), role };
  }

  private async toUserVo(
    user: User & { userRoles?: { role: Role }[] },
  ) {
    let roles = user.userRoles?.map((r) => r.role) ?? [];
    if (roles.length === 0) {
      const found = await this.prisma.userRole.findMany({
        where: { userId: user.id },
        select: { role: true },
      });
      roles = found.map((r) => r.role);
    }
    // 拥有 ADMIN 角色时附带管理员类型名（平台管理员/圈子管理员/自定义类型），
    // 用户端徽章按具体类型展示；无绑定 AdminUser（历史脏数据）时回落 null → 前端显示「管理员」
    let adminTypeName: string | null = null;
    if (roles.includes(Role.ADMIN) && user.openid) {
      const admin = await this.prisma.adminUser.findFirst({
        where: { openid: user.openid },
        select: { adminType: { select: { name: true } } },
      });
      adminTypeName = admin?.adminType?.name ?? null;
    }
    return {
      id: user.id,
      openid: user.openid, // P14 分享来源参数 shareFrom=openid（仅返回登录者本人）
      nickname: user.nickname,
      avatarUrl: user.avatarUrl,
      introduction: user.introduction, // P0-26 我的 tab 介绍行直读 globalData.user
      roles,
      adminTypeName,
      // P12 usersetting / 主页 / 主题 VIP 判定字段（vipLevel + isVip 与 stores/theme.ts 兼容）
      numberId: user.numberId,
      school: user.school,
      gender: user.gender,
      birthday: user.birthday,
      signature: user.signature,
      vipLevel: user.vipLevel,
      isVip: isVipActive(user),
      studentVerified: user.studentVerified,
    };
  }

  // 微信 code2session：三端合一为单一个小程序，统一用 WX_USER_APPID/SECRET
  private async code2session(code: string): Promise<WxSessionResult> {
    const appid = this.config.get<string>('WX_USER_APPID');
    const secret = this.config.get<string>('WX_USER_SECRET');
    if (!appid || !secret) {
      if (process.env.NODE_ENV === 'production') {
        throw new BizException(10004, '微信凭证未配置');
      }
      this.logger.warn('WX credentials not set; using mock code2session for dev');
      return {
        // mock 模式：openid = mock_<code 前8位>；测试管理员用 code='admin' -> 'mock_admin'（匹配种子）
        openid: `mock_${code.slice(0, 8)}`,
        session_key: '',
        unionid: null,
        errcode: 0,
        errmsg: '',
      };
    }
    const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${appid}&secret=${secret}&js_code=${encodeURIComponent(code)}&grant_type=authorization_code`;
    let res: Response;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    } catch {
      throw new BizException(10004, '微信接口请求失败，请稍后重试');
    }
    if (!res.ok) {
      throw new BizException(10004, `微信接口请求失败: HTTP ${res.status}`);
    }
    return (await res.json()) as WxSessionResult;
  }
}
