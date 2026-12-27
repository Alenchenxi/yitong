import { HttpStatus, Injectable } from '@nestjs/common';
import { CommunityStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import {
  BOTTLE_FLY_EXCHANGE_COST_BEANS,
  BOTTLE_FLY_EXCHANGE_MAX,
} from './drift-bottle.constants';
import type { ExchangeFlyCardDto } from './bottle-match.dto';
import { exchangeBeansToFlyCardsTx, loadWalletTx, walletToVo } from './bottle-wallet.util';

// P24-03 跨校 flyGroup：可飞学校列表 / 条件校验 / 飞行卡余额与豆兑换（匿名态，输出不含真实 uid）
@Injectable()
export class BottleFlyService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertProfile(anonId: string) {
    const profile = await this.prisma.anonymousProfile.findUnique({
      where: { anonId },
      select: { anonId: true, userId: true },
    });
    if (!profile) {
      throw new BizException(30001, '匿名身份已失效，请重新获取', HttpStatus.UNAUTHORIZED);
    }
    return profile;
  }

  private async loadUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, school: true, gender: true, mbti: true, deletedAt: true },
    });
    if (!user || user.deletedAt) {
      throw new BizException(10005, '账号不存在或已被封禁', HttpStatus.FORBIDDEN);
    }
    return user;
  }

  async flyableSchools(): Promise<string[]> {
    const [communities, userRows] = await Promise.all([
      this.prisma.community.findMany({
        where: { status: CommunityStatus.ACTIVE },
        select: { name: true },
        orderBy: { name: 'asc' },
        take: 100,
      }),
      this.prisma.user.findMany({
        where: { school: { not: null }, deletedAt: null },
        select: { school: true },
        distinct: ['school'],
        take: 100,
      }),
    ]);
    const names = new Set<string>();
    for (const c of communities) {
      const name = c.name?.trim();
      if (name) names.add(name);
    }
    for (const u of userRows) {
      const name = u.school?.trim();
      if (name) names.add(name);
    }
    return [...names];
  }

  private requirements(
    profileFound: boolean,
    user: { school: string | null; gender: string | null; mbti: string | null },
  ) {
    return [
      { key: 'ANON_PROFILE', label: '已生成匿名身份', met: profileFound },
      { key: 'SCHOOL', label: '已填写学校', met: !!user.school?.trim() },
      { key: 'GENDER', label: '已填写性别', met: !!user.gender?.trim() },
      { key: 'MBTI', label: '已填写 MBTI', met: !!user.mbti?.trim() },
    ];
  }

  async getStatus(anonId: string) {
    const profile = await this.assertProfile(anonId);
    const user = await this.loadUser(profile.userId);
    const wallet = await this.prisma.$transaction((tx) => loadWalletTx(tx, profile.userId));
    const schools = await this.flyableSchools();
    const requirements = this.requirements(true, user);
    return {
      mySchool: user.school?.trim() || null,
      canFly: requirements.every((r) => r.met),
      requirements,
      schools,
      wallet: walletToVo(wallet),
      exchangeCostBeans: BOTTLE_FLY_EXCHANGE_COST_BEANS,
    };
  }

  async getSchools(anonId: string) {
    const status = await this.getStatus(anonId);
    return {
      schools: status.schools,
      mySchool: status.mySchool,
      canFly: status.canFly,
      requirements: status.requirements,
    };
  }

  // 校园豆兑换飞行卡（1 张 = 100 豆；幂等键防连点）
  async exchangeFlyCard(anonId: string, dto?: ExchangeFlyCardDto) {
    const profile = await this.assertProfile(anonId);
    const user = await this.loadUser(profile.userId);
    const count = dto?.count ?? 1;
    if (!Number.isInteger(count) || count < 1 || count > BOTTLE_FLY_EXCHANGE_MAX) {
      throw new BizException(30004, `单次可兑换 1-${BOTTLE_FLY_EXCHANGE_MAX} 张飞行卡`, HttpStatus.BAD_REQUEST);
    }
    const costBeans = count * BOTTLE_FLY_EXCHANGE_COST_BEANS;
    const idempotencyKey = `fly_exchange:${anonId}:${dto?.requestId?.trim() || randomUUID()}`;
    const result = await this.prisma.$transaction((tx) =>
      exchangeBeansToFlyCardsTx(tx, {
        userId: user.id,
        count,
        costBeans,
        idempotencyKey,
      }),
    );
    return {
      exchanged: !result.idempotent,
      count,
      costBeans,
      flyCards: result.wallet.flyCard,
      wallet: walletToVo(result.wallet),
    };
  }
}
