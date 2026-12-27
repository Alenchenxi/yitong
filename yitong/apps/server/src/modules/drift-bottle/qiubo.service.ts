import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { BottleWalletSource, Prisma, PublicationScope } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ModerationService } from '../moderation/moderation.service';
import { NotificationService, NotificationType } from '../notification/notification.service';
import { TreeholeService } from '../treehole/treehole.service';
import {
  buildAnonCard,
  buildAnonCards,
  ensureUserAnonIdentity,
  type BottleCardVo,
} from './bottle-card.util';
import {
  BOTTLE_FULL_ERROR_CODES,
  QIU_BO_APPLAUD_DAILY_LIMIT,
  QIU_BO_CODE_RE,
  QIU_BO_EXTRA_SEND_COST_BEANS,
  QIU_BO_FREE_GUESS_DAILY,
  QIU_BO_GUESS_COST_BEANS,
  QIU_BO_INITIALS_RE,
  QIU_BO_LEADERBOARD_TYPES,
  QIU_BO_MAX_CONTENT_LENGTH,
  QIU_BO_MONTHLY_FREE_SEND,
  startOfShanghaiDay,
  startOfShanghaiMonth,
  type QiuBoLeaderboardType,
} from './drift-bottle.constants';
import type {
  ApplaudQiuBoDto,
  GuessQiuBoDto,
  ReportQiuBoMessageDto,
  SearchQiuBoDto,
  SendQiuBoDto,
  SetQiuBoCodeDto,
} from './qiubo.dto';
import { spendBeansTx } from './bottle-wallet.util';

interface QiuBoCodeRow {
  id: string;
  userId: string;
  code: string;
  enrollYear: number;
  initials: string;
  genderTag: string;
  guessCount: number;
  applaudCount: number;
  sendCount: number;
  createdAt: Date;
  updatedAt: Date;
}

// P24-03 秋波暗号（真实登录态：扣豆/月免费/日免费按真实 uid 计；所有输出仅匿名卡 + 暗号，不返回真实 uid/openid）
@Injectable()
export class QiuboService {
  private readonly logger = new Logger(QiuboService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly moderation: ModerationService,
    private readonly notification: NotificationService,
    private readonly treehole: TreeholeService,
  ) {}

  private async getCaller(uid: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { id: true, openid: true, gender: true, nickname: true, deletedAt: true },
    });
    if (!user || user.deletedAt) {
      throw new BizException(10005, '账号不存在或已被封禁', HttpStatus.FORBIDDEN);
    }
    return user;
  }

  private normalizeCode(raw: string): string {
    return raw.trim().toUpperCase();
  }

  private async cardsForUsers(userIds: string[]): Promise<Map<string, BottleCardVo | null>> {
    const unique = Array.from(new Set(userIds.filter(Boolean)));
    const result = new Map<string, BottleCardVo | null>();
    if (unique.length === 0) return result;
    const profiles = await this.prisma.anonymousProfile.findMany({
      where: { userId: { in: unique } },
      select: { userId: true, anonId: true },
    });
    const anonByUser = new Map(profiles.map((p) => [p.userId, p.anonId]));
    const cards = await buildAnonCards(this.prisma, [...anonByUser.values()]);
    for (const uid of unique) {
      const anonId = anonByUser.get(uid);
      let card: BottleCardVo | null = anonId ? cards.get(anonId) ?? null : null;
      if (!card) {
        const ident = await ensureUserAnonIdentity(this.prisma, this.treehole, uid);
        card = await buildAnonCard(this.prisma, ident.anonId);
      }
      result.set(uid, card);
    }
    return result;
  }

  private async codeVo(row: QiuBoCodeRow, card: BottleCardVo | null) {
    return {
      code: row.code,
      enrollYear: row.enrollYear,
      initials: row.initials,
      genderTag: row.genderTag,
      guessCount: row.guessCount,
      applaudCount: row.applaudCount,
      sendCount: row.sendCount,
      card,
      poster: {
        title: '秋波暗号',
        code: row.code,
        lines: [
          card?.school ? `${card.school} · ${row.enrollYear} 级` : `${row.enrollYear} 级`,
          '猜猜我是谁，来给我发一条秋波吧',
        ],
      },
    };
  }

  async getConfig() {
    return {
      codeFormat: '入学年-姓名首字母-性别（XJJ 女生 / XGG 男生）',
      monthlyFreeSend: QIU_BO_MONTHLY_FREE_SEND,
      extraSendCostBeans: QIU_BO_EXTRA_SEND_COST_BEANS,
      freeGuessDaily: QIU_BO_FREE_GUESS_DAILY,
      guessCostBeans: QIU_BO_GUESS_COST_BEANS,
      applaudDailyLimit: QIU_BO_APPLAUD_DAILY_LIMIT,
      maxContentLength: QIU_BO_MAX_CONTENT_LENGTH,
      leaderboardTypes: QIU_BO_LEADERBOARD_TYPES,
    };
  }

  // setMyQiuboCode：入学年-姓名首字母-性别（XJJ/XGG），唯一且设置后不可修改
  async setMyQiuboCode(uid: string, dto: SetQiuBoCodeDto) {
    const user = await this.getCaller(uid);
    const existing = await this.prisma.qiuBoCode.findUnique({ where: { userId: uid } });
    if (existing) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.QIU_BO_CODE_IMMUTABLE, '秋波暗号已设置，不可修改', HttpStatus.CONFLICT);
    }
    const genderTag = user.gender === 'female' ? 'XJJ' : user.gender === 'male' ? 'XGG' : null;
    if (!genderTag) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.QIU_BO_CODE_INVALID, '请先完善性别资料', HttpStatus.BAD_REQUEST);
    }
    const initials = dto.initials.trim().toUpperCase();
    if (!QIU_BO_INITIALS_RE.test(initials)) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.QIU_BO_CODE_INVALID, '姓名首字母需为 1-4 位字母', HttpStatus.BAD_REQUEST);
    }
    if (!Number.isInteger(dto.enrollYear) || dto.enrollYear < 2000 || dto.enrollYear > 2100) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.QIU_BO_CODE_INVALID, '入学年份无效', HttpStatus.BAD_REQUEST);
    }
    const code = `${dto.enrollYear}-${initials}-${genderTag}`;
    const clash = await this.prisma.qiuBoCode.findUnique({ where: { code } });
    if (clash) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.QIU_BO_CODE_TAKEN, '该暗号已被占用，请调整首字母', HttpStatus.CONFLICT);
    }
    let created: QiuBoCodeRow;
    try {
      created = await this.prisma.qiuBoCode.create({
        data: {
          userId: uid,
          code,
          enrollYear: dto.enrollYear,
          initials,
          genderTag,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BizException(BOTTLE_FULL_ERROR_CODES.QIU_BO_CODE_TAKEN, '该暗号已被占用，请调整首字母', HttpStatus.CONFLICT);
      }
      throw e;
    }
    const cards = await this.cardsForUsers([uid]);
    return { hasCode: true, ...(await this.codeVo(created, cards.get(uid) ?? null)) };
  }

  // signMyCode：我的暗号 + 匿名卡 + 海报文案数据 + 未读数
  async getMyCode(uid: string) {
    await this.getCaller(uid);
    const me = await ensureUserAnonIdentity(this.prisma, this.treehole, uid);
    const card = await buildAnonCard(this.prisma, me.anonId);
    const unreadCount = await this.prisma.qiuBoMessage.count({
      where: { toAnonId: me.anonId, status: 'ACTIVE' },
    });
    const row = await this.prisma.qiuBoCode.findUnique({ where: { userId: uid } });
    if (!row) {
      return { hasCode: false, code: null, card, unreadCount };
    }
    return { hasCode: true, ...(await this.codeVo(row, card)), unreadCount };
  }

  // sendQiuBo：P26 逆向双向暗号（TO 对方暗号 + FROM 我的暗号，无正文）；每月免费 1 次，超出扣豆；
  // 支持反向兼容旧 code/content 字段；若对方此前已给自己发过秋波则 matched=true（互送匹配成功）
  async sendQiuBo(uid: string, dto: SendQiuBoDto) {
    const user = await this.getCaller(uid);
    const toCode = this.normalizeCode((dto.toCode ?? dto.code ?? '').trim());
    if (!QIU_BO_CODE_RE.test(toCode)) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.QIU_BO_CODE_INVALID, '对方秋波暗号格式错误', HttpStatus.BAD_REQUEST);
    }
    const content = (dto.content ?? '').trim();
    if (content.length > QIU_BO_MAX_CONTENT_LENGTH) {
      throw new BizException(30004, `秋波内容最多 ${QIU_BO_MAX_CONTENT_LENGTH} 字`, HttpStatus.BAD_REQUEST);
    }
    const targetCode = await this.prisma.qiuBoCode.findUnique({ where: { code: toCode } });
    if (!targetCode) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.QIU_BO_CODE_NOT_FOUND, '秋波暗号不存在', HttpStatus.NOT_FOUND);
    }
    if (targetCode.userId === uid) {
      throw new BizException(30004, '不能给自己发送秋波', HttpStatus.BAD_REQUEST);
    }
    const myCode = await this.prisma.qiuBoCode.findUnique({ where: { userId: uid } });
    if (!myCode) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.QIU_BO_CODE_NOT_FOUND, '请先设置我的秋波暗号', HttpStatus.BAD_REQUEST);
    }
    const fromCode = myCode.code;
    if (dto.fromCode !== undefined && this.normalizeCode(dto.fromCode) !== fromCode) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.QIU_BO_CODE_INVALID, '我的秋波暗号填写有误', HttpStatus.BAD_REQUEST);
    }
    if (content) {
      await this.moderation.checkText(content, user.openid ?? undefined);
    }
    const me = await ensureUserAnonIdentity(this.prisma, this.treehole, uid);
    const target = await ensureUserAnonIdentity(this.prisma, this.treehole, targetCode.userId);
    // 互送判定：对方此前已有一条未撤回的秋波发给我
    const priorFromTarget = await this.prisma.qiuBoMessage.findFirst({
      where: { fromAnonId: target.anonId, toAnonId: me.anonId, status: { not: 'WITHDRAWN' } },
      select: { id: true },
    });
    const matched = !!priorFromTarget;
    const requestId = dto.requestId?.trim() || null;
    if (requestId) {
      const existing = await this.prisma.qiuBoMessage.findUnique({
        where: { fromAnonId_requestId: { fromAnonId: me.anonId, requestId } },
      });
      if (existing) {
        return {
          id: existing.id,
          code: toCode,
          toCode,
          fromCode,
          matched,
          content: existing.content,
          status: existing.status,
          usedFree: false,
          costBeans: 0,
          duplicate: true,
          createdAt: existing.createdAt.toISOString(),
        };
      }
    }
    const monthStart = startOfShanghaiMonth();
    const sentThisMonth = await this.prisma.qiuBoMessage.count({
      // 撤回不返还当月免费次数（防发送→撤回无限刷量）
      where: { fromAnonId: me.anonId, createdAt: { gte: monthStart } },
    });
    const usedFree = sentThisMonth < QIU_BO_MONTHLY_FREE_SEND;
    const costBeans = usedFree ? 0 : QIU_BO_EXTRA_SEND_COST_BEANS;
    const key = `qiubo_send:${uid}:${requestId ?? randomUUID()}`;
    const message = await this.prisma.$transaction(async (tx) => {
      if (!usedFree) {
        await spendBeansTx(tx, uid, costBeans, {
          source: BottleWalletSource.QIU_BO_SEND,
          idempotencyKey: key,
          refType: 'qiubo_message',
          remark: '秋波暗号发送',
        });
      }
      const created = await tx.qiuBoMessage.create({
        data: {
          fromAnonId: me.anonId,
          toAnonId: target.anonId,
          content,
          status: 'ACTIVE',
          requestId,
        },
      });
      await tx.qiuBoCode.update({
        where: { code: toCode },
        data: { sendCount: { increment: 1 } },
      });
      return created;
    });
    try {
      await this.notification.create({
        userId: targetCode.userId,
        type: NotificationType.QIU_BO_RECEIVED,
        title: '秋波暗号 · 收到一条秋波',
        // P31 隐私：正文仅展示对方暗号，不出现任何昵称（真实/匿名）；
        // actorNickname 取匿名身份昵称快照（AnonymousProfile.nickname），绝非 User.nickname
        content: matched
          ? `你与秋波暗号 ${fromCode} 互送了秋波，匹配成功，快去看看吧`
          : `有同学用秋波暗号 ${fromCode} 给你发来一条秋波，快去看看吧`,
        targetType: 'qiubo',
        targetId: message.id,
        actorNickname: me.nickname,
        actorAnonymous: true,
      });
    } catch (e) {
      this.logger.warn(`qiubo notify failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    return {
      id: message.id,
      code: toCode,
      toCode,
      fromCode,
      matched,
      content: message.content,
      status: message.status,
      usedFree,
      costBeans,
      duplicate: false,
      createdAt: message.createdAt.toISOString(),
    };
  }

  async withdrawQiubo(uid: string, messageId: string) {
    await this.getCaller(uid);
    const me = await ensureUserAnonIdentity(this.prisma, this.treehole, uid);
    const msg = await this.prisma.qiuBoMessage.findUnique({ where: { id: messageId } });
    if (!msg) {
      throw new BizException(30004, '秋波消息不存在', HttpStatus.NOT_FOUND);
    }
    if (msg.fromAnonId !== me.anonId) {
      throw new BizException(10003, '无权撤回他人秋波', HttpStatus.FORBIDDEN);
    }
    if (msg.status === 'WITHDRAWN') {
      return { id: msg.id, status: msg.status };
    }
    const updated = await this.prisma.qiuBoMessage.update({
      where: { id: msg.id },
      data: { status: 'WITHDRAWN' },
    });
    return { id: updated.id, status: updated.status };
  }

  // 按匿名身份反查其秋波暗号（仅服务端内部映射，不返回真实 uid）
  private async codesByAnonIds(anonIds: string[]): Promise<Map<string, string>> {
    const unique = Array.from(new Set(anonIds.filter(Boolean)));
    const result = new Map<string, string>();
    if (unique.length === 0) return result;
    const profiles = await this.prisma.anonymousProfile.findMany({
      where: { anonId: { in: unique } },
      select: { anonId: true, userId: true },
    });
    const userIds = Array.from(new Set(profiles.map((p) => p.userId).filter(Boolean)));
    if (userIds.length === 0) return result;
    const codes = await this.prisma.qiuBoCode.findMany({
      where: { userId: { in: userIds } },
      select: { userId: true, code: true },
    });
    const codeByUser = new Map(codes.map((c) => [c.userId, c.code]));
    for (const p of profiles) {
      const code = codeByUser.get(p.userId);
      if (code) result.set(p.anonId, code);
    }
    return result;
  }

  async receivedQiuBoList(uid: string) {
    await this.getCaller(uid);
    const me = await ensureUserAnonIdentity(this.prisma, this.treehole, uid);
    const rows = await this.prisma.qiuBoMessage.findMany({
      where: { toAnonId: me.anonId, status: { not: 'WITHDRAWN' } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const [fromCodes, myCodeRow, mySent] = await Promise.all([
      this.codesByAnonIds(rows.map((r) => r.fromAnonId)),
      this.prisma.qiuBoCode.findUnique({ where: { userId: uid }, select: { code: true } }),
      this.prisma.qiuBoMessage.findMany({
        where: { fromAnonId: me.anonId, status: { not: 'WITHDRAWN' } },
        select: { toAnonId: true },
      }),
    ]);
    const sentTo = new Set(mySent.map((m) => m.toAnonId));
    const myCode = myCodeRow?.code ?? null;
    const unreadCount = rows.filter((r) => r.status === 'ACTIVE').length;
    return {
      list: rows.map((r) => ({
        id: r.id,
        content: r.content,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
        fromCode: fromCodes.get(r.fromAnonId) ?? null,
        toCode: myCode,
        matched: sentTo.has(r.fromAnonId),
      })),
      unreadCount,
    };
  }

  async unreadCount(uid: string) {
    await this.getCaller(uid);
    const me = await ensureUserAnonIdentity(this.prisma, this.treehole, uid);
    const unreadCount = await this.prisma.qiuBoMessage.count({
      where: { toAnonId: me.anonId, status: 'ACTIVE' },
    });
    return { unreadCount };
  }

  async markAllRead(uid: string) {
    await this.getCaller(uid);
    const me = await ensureUserAnonIdentity(this.prisma, this.treehole, uid);
    const updated = await this.prisma.qiuBoMessage.updateMany({
      where: { toAnonId: me.anonId, status: 'ACTIVE' },
      data: { status: 'READ' },
    });
    return { updated: updated.count };
  }

  // guessCode：每日免费 1 次，超出扣豆；猜中返回对方匿名卡（不含真实 uid）
  async guessCode(uid: string, dto: GuessQiuBoDto) {
    await this.getCaller(uid);
    const code = this.normalizeCode(dto.code);
    if (!QIU_BO_CODE_RE.test(code)) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.QIU_BO_CODE_INVALID, '秋波暗号格式错误', HttpStatus.BAD_REQUEST);
    }
    const dayStart = startOfShanghaiDay();
    const guessedToday = await this.prisma.qiuBoGuessLog.count({
      where: { userId: uid, createdAt: { gte: dayStart } },
    });
    const usedFree = guessedToday < QIU_BO_FREE_GUESS_DAILY;
    const costBeans = usedFree ? 0 : QIU_BO_GUESS_COST_BEANS;
    const target = await this.prisma.qiuBoCode.findUnique({ where: { code } });
    const key = `qiubo_guess:${uid}:${randomUUID()}`;
    const log = await this.prisma.$transaction(async (tx) => {
      if (!usedFree) {
        await spendBeansTx(tx, uid, costBeans, {
          source: BottleWalletSource.QIU_BO_GUESS,
          idempotencyKey: key,
          refType: 'qiubo_guess',
          remark: '猜秋波暗号',
        });
      }
      const created = await tx.qiuBoGuessLog.create({
        data: { userId: uid, code, matched: !!target },
      });
      if (target) {
        await tx.qiuBoCode.update({
          where: { code },
          data: { guessCount: { increment: 1 } },
        });
      }
      return created;
    });
    if (!target) {
      return { matched: false, code, usedFree, costBeans, guessLogId: log.id };
    }
    const cards = await this.cardsForUsers([target.userId]);
    return {
      matched: true,
      code,
      card: cards.get(target.userId) ?? null,
      guessCount: target.guessCount + 1,
      usedFree,
      costBeans,
      guessLogId: log.id,
    };
  }

  // searchQiuBoCode：P26 秋波搜索隐私脱敏——只返回暗号 + 秋波收获数 + 点赞/猜码必要操作数据 + 海报文案；
  // 不返回任何匿名卡/昵称/头像/学校/MBTI（身份信息）
  async searchQiuBoCode(uid: string, dto: SearchQiuBoDto) {
    await this.getCaller(uid);
    const keyword = this.normalizeCode(dto.keyword);
    if (!keyword) return { list: [], total: 0 };
    const rows = await this.prisma.qiuBoCode.findMany({
      where: { code: keyword },
      orderBy: [{ applaudCount: 'desc' }, { createdAt: 'asc' }],
      take: 20,
    });
    const userIds = rows.map((r) => r.userId).filter(Boolean);
    const applauds = userIds.length > 0
      ? await this.prisma.qiuBoApplaud.findMany({
          where: { fromUserId: uid, toUserId: { in: userIds } },
          select: { toUserId: true },
        })
      : [];
    const applaudedSet = new Set(applauds.map((a) => a.toUserId));
    return {
      list: rows.map((r) => ({
        code: r.code,
        enrollYear: r.enrollYear,
        genderTag: r.genderTag,
        count: r.sendCount,
        sendCount: r.sendCount,
        guessCount: r.guessCount,
        applaudCount: r.applaudCount,
        applauded: applaudedSet.has(r.userId),
        poster: {
          title: '秋波暗号',
          code: r.code,
          lines: [
            r.sendCount > 0 ? `共收获 ${r.sendCount} 次秋波` : '还未收获秋波，别急，秋波正在传来的路上',
            '是谁在偷偷暗恋着 TA 呢？',
          ],
        },
      })),
      total: rows.length,
    };
  }

  // applaud：防刷（同一对象仅可鼓掌一次 + 每日上限）
  async applaud(uid: string, dto: ApplaudQiuBoDto) {
    await this.getCaller(uid);
    const code = this.normalizeCode(dto.code);
    const target = await this.prisma.qiuBoCode.findUnique({ where: { code } });
    if (!target) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.QIU_BO_CODE_NOT_FOUND, '秋波暗号不存在', HttpStatus.NOT_FOUND);
    }
    if (target.userId === uid) {
      throw new BizException(30004, '不能给自己鼓掌', HttpStatus.BAD_REQUEST);
    }
    const existing = await this.prisma.qiuBoApplaud.findUnique({
      where: { fromUserId_toUserId: { fromUserId: uid, toUserId: target.userId } },
    });
    if (existing) {
      return { applauded: true, already: true, applaudCount: target.applaudCount };
    }
    const dayStart = startOfShanghaiDay();
    const todayCount = await this.prisma.qiuBoApplaud.count({
      where: { fromUserId: uid, createdAt: { gte: dayStart } },
    });
    if (todayCount >= QIU_BO_APPLAUD_DAILY_LIMIT) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.QIU_BO_APPLAUD_LIMIT, '今日鼓掌次数已用完', HttpStatus.BAD_REQUEST);
    }
    try {
      await this.prisma.qiuBoApplaud.create({
        data: { fromUserId: uid, toUserId: target.userId },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return { applauded: true, already: true, applaudCount: target.applaudCount };
      }
      throw e;
    }
    const updated = await this.prisma.qiuBoCode.update({
      where: { code },
      data: { applaudCount: { increment: 1 } },
    });
    return { applauded: true, already: false, applaudCount: updated.applaudCount };
  }

  leaderboardTypes() {
    return { types: QIU_BO_LEADERBOARD_TYPES };
  }

  async leaderboard(uid: string, type?: string, limit?: string) {
    await this.getCaller(uid);
    const rawType = (type ?? 'applaud').trim() as QiuBoLeaderboardType;
    if (!QIU_BO_LEADERBOARD_TYPES.some((t) => t.key === rawType)) {
      throw new BizException(30004, '排行榜类型无效', HttpStatus.BAD_REQUEST);
    }
    const take = Math.min(50, Math.max(1, Number(limit) || 20));
    const orderBy: Prisma.QiuBoCodeOrderByWithRelationInput[] =
      rawType === 'applaud'
        ? [{ applaudCount: 'desc' }, { createdAt: 'asc' }]
        : rawType === 'guess'
          ? [{ guessCount: 'desc' }, { createdAt: 'asc' }]
          : [{ sendCount: 'desc' }, { createdAt: 'asc' }];
    const rows = await this.prisma.qiuBoCode.findMany({ orderBy, take });
    const cards = await this.cardsForUsers(rows.map((r) => r.userId));
    return {
      type: rawType,
      list: rows.map((r, index) => ({
        rank: index + 1,
        code: r.code,
        enrollYear: r.enrollYear,
        genderTag: r.genderTag,
        applaudCount: r.applaudCount,
        guessCount: r.guessCount,
        sendCount: r.sendCount,
        card: cards.get(r.userId) ?? null,
      })),
    };
  }

  async statistics() {
    const [allCount, matchCount, guessCount, sendCount, applaudCount] = await Promise.all([
      this.prisma.qiuBoCode.count(),
      this.prisma.qiuBoGuessLog.count({ where: { matched: true } }),
      this.prisma.qiuBoGuessLog.count(),
      this.prisma.qiuBoMessage.count({ where: { status: { not: 'WITHDRAWN' } } }),
      this.prisma.qiuBoApplaud.count(),
    ]);
    return { allCount, matchCount, guessCount, sendCount, applaudCount };
  }

  // record：我的猜码记录 + 发出的秋波（均只输出匿名信息/暗号，不含真实 uid）
  async records(uid: string) {
    await this.getCaller(uid);
    const me = await ensureUserAnonIdentity(this.prisma, this.treehole, uid);
    const [guesses, sent, myCodeRow, incoming] = await Promise.all([
      this.prisma.qiuBoGuessLog.findMany({
        where: { userId: uid },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      this.prisma.qiuBoMessage.findMany({
        where: { fromAnonId: me.anonId },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      this.prisma.qiuBoCode.findUnique({ where: { userId: uid }, select: { code: true } }),
      this.prisma.qiuBoMessage.findMany({
        where: { toAnonId: me.anonId, status: { not: 'WITHDRAWN' } },
        select: { fromAnonId: true },
      }),
    ]);
    const toCodes = await this.codesByAnonIds(sent.map((m) => m.toAnonId));
    const incomingFrom = new Set(incoming.map((m) => m.fromAnonId));
    const myCode = myCodeRow?.code ?? null;
    return {
      guesses: guesses.map((g) => ({
        id: g.id,
        code: g.code,
        matched: g.matched,
        createdAt: g.createdAt.toISOString(),
      })),
      sent: sent.map((m) => ({
        id: m.id,
        content: m.content,
        status: m.status,
        fromCode: myCode,
        toCode: toCodes.get(m.toAnonId) ?? null,
        matched: incomingFrom.has(m.toAnonId),
        createdAt: m.createdAt.toISOString(),
      })),
    };
  }

  // 举报秋波消息（内部审核表记录举报人真实 uid，仅管理端可追溯；被举报消息不对外暴露举报人）
  async reportMessage(uid: string, dto: ReportQiuBoMessageDto) {
    const user = await this.getCaller(uid);
    const me = await ensureUserAnonIdentity(this.prisma, this.treehole, uid);
    const msg = await this.prisma.qiuBoMessage.findUnique({ where: { id: dto.messageId } });
    if (!msg) {
      throw new BizException(30004, '秋波消息不存在', HttpStatus.NOT_FOUND);
    }
    if (msg.toAnonId !== me.anonId) {
      throw new BizException(10003, '仅秋波接收方可举报', HttpStatus.FORBIDDEN);
    }
    const reason = dto.reason?.trim();
    if (reason) {
      await this.moderation.checkText(reason, user.openid ?? undefined);
    }
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'qiubo-message',
        targetId: msg.id,
        reason: reason || '用户举报秋波消息',
        reporterId: uid,
        targetPublisherScope: PublicationScope.PLATFORM,
      },
    });
    return { reported: true };
  }
}
