import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AdminService } from '../../src/modules/admin/admin.service';
import type { AdminAccessContext } from '../../src/modules/admin/admin-access.service';
import { UpdateBottlePackageDto } from '../../src/modules/admin/dto/update-bottle-package.dto';
import { UpdateVipPlanDto } from '../../src/modules/admin/dto/update-vip-plan.dto';
import { BizException } from '../../src/common/exceptions/biz.exception';

const platformAccess: AdminAccessContext = {
  adminId: 'admin_platform',
  openid: 'openid_platform',
  adminTypeId: 'type_platform',
  adminTypeName: '平台管理员',
  isPlatform: true,
  allCommunities: true,
  communityIds: [],
  permissions: [],
};

const pkgRow = {
  id: 'pkg_bean_6',
  code: 'BEAN_6',
  name: '60 校园豆',
  kind: 'BEAN',
  price: { toString: () => '6.00' },
  beans: 60,
  tempBeans: 0,
  flyCards: 0,
  vipDays: 0,
  bonusBeans: 0,
  sortOrder: 20,
  enabled: true,
  xpayProductId: 'bp_bean6_p600',
  xpayPropStatus: 'READY',
  xpaySyncStep: null,
  xpaySyncStartedAt: null,
  xpayPublishedAt: new Date('2026-12-27T00:00:00.000Z'),
  xpaySyncError: null,
  createdAt: new Date('2026-12-27T00:00:00.000Z'),
  updatedAt: new Date('2026-12-27T00:00:00.000Z'),
};

const vipRowBase = {
  id: 'vip_plan_month',
  code: 'VIP_MONTH',
  name: '月卡会员',
  days: 30,
  price: { toString: () => '30.00' },
  bonusBeans: 300,
  tag: '热门',
  description: '30 天会员权益 + 300 校园豆',
  autoRenew: true,
  sortOrder: 10,
  enabled: true,
  xpayProductId: 'vp_vipmonth_p3000',
  xpayPropStatus: 'READY',
  xpaySyncStep: null,
  xpaySyncStartedAt: null,
  xpayPublishedAt: new Date('2026-12-27T00:00:00.000Z'),
  xpaySyncError: null,
  createdAt: new Date('2026-12-27T00:00:00.000Z'),
  updatedAt: new Date('2026-12-27T00:00:00.000Z'),
};

function buildAdmin(overrides: {
  bottleRow?: Record<string, unknown> | null;
  vipRow?: Record<string, unknown> | null;
} = {}) {
  const bottleRow = overrides.bottleRow === undefined ? pkgRow : overrides.bottleRow;
  const vipRow = overrides.vipRow === undefined ? vipRowBase : overrides.vipRow;
  const prisma: any = {
    bottleRechargePackage: {
      findMany: jest.fn().mockResolvedValue([pkgRow]),
      findUnique: jest.fn().mockResolvedValue(bottleRow),
      update: jest.fn().mockImplementation(async (args: any) => ({
        ...(bottleRow ?? pkgRow),
        ...args.data,
      })),
    },
    vipPlan: {
      findMany: jest.fn().mockResolvedValue([vipRowBase]),
      findUnique: jest.fn().mockResolvedValue(vipRow),
      update: jest.fn().mockImplementation(async (args: any) => ({
        ...(vipRow ?? vipRowBase),
        ...args.data,
      })),
    },
  };
  const audit = jest.fn().mockResolvedValue(undefined);
  const accessService = { audit };
  const xpayPropSync = {
    beginSyncBottlePackage: jest.fn().mockResolvedValue(undefined),
    beginSyncVipPlan: jest.fn().mockResolvedValue(undefined),
  };
  const service = new AdminService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    accessService as never,
    xpayPropSync as never,
  );
  return { service, prisma, audit, xpayPropSync };
}

describe('P28 管理端虚拟支付档位配置', () => {
  it('getBottlePackages：返回全字段 + xpay 同步状态', async () => {
    const { service } = buildAdmin();
    const list = await service.getBottlePackages();
    expect(list).toEqual([
      expect.objectContaining({
        code: 'BEAN_6',
        name: '60 校园豆',
        kind: 'BEAN',
        price: '6.00',
        beans: 60,
        tempBeans: 0,
        flyCards: 0,
        vipDays: 0,
        bonusBeans: 0,
        sortOrder: 20,
        enabled: true,
        xpayProductId: 'bp_bean6_p600',
        xpayPropStatus: 'READY',
        xpaySyncStep: null,
        xpaySyncError: null,
        xpayPublishedAt: '2026-12-27T00:00:00.000Z',
      }),
    ]);
  });

  it('updateBottlePackage：改价写库 + 触发 beginSyncBottlePackage + 审计 bottle_package.update', async () => {
    const { service, prisma, audit, xpayPropSync } = buildAdmin();
    const res = await service.updateBottlePackage(
      'BEAN_6',
      { price: 8, name: ' 60 豆 ' , beans: 80, enabled: false },
      platformAccess,
    );
    expect(prisma.bottleRechargePackage.update).toHaveBeenCalledWith({
      where: { code: 'BEAN_6' },
      data: { price: 8, name: '60 豆', enabled: false, beans: 80 },
    });
    expect(xpayPropSync.beginSyncBottlePackage).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(audit).toHaveBeenCalledWith(
      platformAccess,
      'bottle_package.update',
      'bottle_package',
      'BEAN_6',
      expect.objectContaining({ price: 8, name: '60 豆', enabled: false, beans: 80 }),
    );
    expect(res).toMatchObject({ code: 'BEAN_6', price: '8', name: '60 豆' });
  });

  it('updateBottlePackage：价格未变且已 READY 同步完成 -> 不重复触发同步', async () => {
    const { service, xpayPropSync } = buildAdmin();
    await service.updateBottlePackage('BEAN_6', { price: 6, enabled: false });
    expect(xpayPropSync.beginSyncBottlePackage).not.toHaveBeenCalled();
  });

  it('updateBottlePackage：FAILED / 未同步即使价格未变也触发同步', async () => {
    const failed = buildAdmin({ bottleRow: { ...pkgRow, xpayPropStatus: 'FAILED', xpayProductId: null } });
    await failed.service.updateBottlePackage('BEAN_6', { price: 6 });
    expect(failed.xpayPropSync.beginSyncBottlePackage).toHaveBeenCalledTimes(1);

    const unsynced = buildAdmin({ bottleRow: { ...pkgRow, xpayPropStatus: null, xpayProductId: null } });
    unsynced.prisma.bottleRechargePackage.update.mockResolvedValue({
      ...pkgRow,
      xpayPropStatus: null,
      xpayProductId: null,
    });
    await unsynced.service.updateBottlePackage('BEAN_6', { price: 6 });
    expect(unsynced.xpayPropSync.beginSyncBottlePackage).toHaveBeenCalledTimes(1);
  });

  it('updateBottlePackage：不存在抛 50014；非正价/0.001 步进/空名称抛 60004', async () => {
    const missing = buildAdmin({ bottleRow: null });
    await expect(missing.service.updateBottlePackage('NOPE', { price: 6 })).rejects.toMatchObject({ bizCode: 50014 });

    const { service, prisma } = buildAdmin();
    await expect(service.updateBottlePackage('BEAN_6', { price: 0 })).rejects.toMatchObject({ bizCode: 60004 });
    await expect(service.updateBottlePackage('BEAN_6', { price: 6.001 })).rejects.toMatchObject({ bizCode: 60004 });
    await expect(service.updateBottlePackage('BEAN_6', { price: 6, name: '   ' })).rejects.toMatchObject({ bizCode: 60004 });
    expect(prisma.bottleRechargePackage.update).not.toHaveBeenCalled();
    for (const err of await Promise.all([
      service.updateBottlePackage('BEAN_6', { price: -1 }).catch((e) => e),
      service.updateBottlePackage('BEAN_6', { price: 6.001 }).catch((e) => e),
    ])) {
      expect(err).toBeInstanceOf(BizException);
    }
  });

  it('getVipPlans / updateVipPlan：写库 + 触发 beginSyncVipPlan + 审计 vip_plan.update', async () => {
    const { service, prisma, audit, xpayPropSync } = buildAdmin();
    const list = await service.getVipPlans();
    expect(list[0]).toMatchObject({
      code: 'VIP_MONTH',
      days: 30,
      price: '30.00',
      bonusBeans: 300,
      tag: '热门',
      autoRenew: true,
      xpayProductId: 'vp_vipmonth_p3000',
      xpayPropStatus: 'READY',
      xpayPublishedAt: '2026-12-27T00:00:00.000Z',
    });

    await service.updateVipPlan(
      'VIP_MONTH',
      { price: 35, days: 31, bonusBeans: 350, tag: ' ', description: '新说明', autoRenew: false, sortOrder: 5 },
      platformAccess,
    );
    expect(prisma.vipPlan.update).toHaveBeenCalledWith({
      where: { code: 'VIP_MONTH' },
      data: {
        price: 35,
        days: 31,
        bonusBeans: 350,
        tag: null,
        description: '新说明',
        autoRenew: false,
        sortOrder: 5,
      },
    });
    expect(xpayPropSync.beginSyncVipPlan).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(audit).toHaveBeenCalledWith(
      platformAccess,
      'vip_plan.update',
      'vip_plan',
      'VIP_MONTH',
      expect.objectContaining({ price: 35, days: 31, tag: null, autoRenew: false }),
    );
  });

  it('updateVipPlan：不存在抛 56001；非法价格抛 60004', async () => {
    const missing = buildAdmin({ vipRow: null });
    await expect(missing.service.updateVipPlan('NOPE', { price: 30 })).rejects.toMatchObject({ bizCode: 56001 });
    const { service } = buildAdmin();
    await expect(service.updateVipPlan('VIP_MONTH', { price: 30.123 })).rejects.toMatchObject({ bizCode: 60004 });
  });

  it('DTO 校验：price 必填>0，非负整数/布尔字段类型校验', async () => {
    const badBottle = plainToInstance(UpdateBottlePackageDto, {
      price: -1,
      beans: -2,
      enabled: 'yes',
    });
    const bottleErrors = await validate(badBottle);
    expect(bottleErrors.map((e) => e.property)).toEqual(
      expect.arrayContaining(['price', 'beans', 'enabled']),
    );
    const goodBottle = plainToInstance(UpdateBottlePackageDto, { price: 6, sortOrder: 0, beans: 60 });
    expect(await validate(goodBottle)).toHaveLength(0);

    const badVip = plainToInstance(UpdateVipPlanDto, { price: 0, days: 0, bonusBeans: -1 });
    const vipErrors = await validate(badVip);
    expect(vipErrors.map((e) => e.property)).toEqual(
      expect.arrayContaining(['price', 'days', 'bonusBeans']),
    );
    const goodVip = plainToInstance(UpdateVipPlanDto, { price: 30, days: 30, autoRenew: true });
    expect(await validate(goodVip)).toHaveLength(0);
  });
});
