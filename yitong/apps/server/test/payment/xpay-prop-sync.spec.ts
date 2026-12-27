import {
  JobDuration,
  type BoostPlan,
  type BottleRechargePackage,
  type PricingConfig,
  type VipPlan,
} from '@prisma/client';
import { BizException } from '../../src/common/exceptions/biz.exception';
import {
  XPAY_PRICE_SWITCHING_CODE,
  XpayPropSyncService,
  boostPropIdFor,
  bottlePropIdFor,
  vipPropIdFor,
  xpayPropIdFor,
  yuanToFen,
} from '../../src/modules/payment/xpay-prop-sync.service';

// Decimal 只被 yuanToFen 调 toString()，字符串即可
const price5 = '5.00' as never;
const price90 = '90.00' as never;

function makePlan(overrides: Partial<Record<string, unknown>> = {}): BoostPlan {
  return {
    id: 'bp_1',
    code: 'BOOST_1D',
    name: '1天推广',
    durationHours: 24,
    price: price5,
    enabled: true,
    xpayProductId: null,
    xpayPropStatus: null,
    xpaySyncStep: null,
    xpaySyncStartedAt: null,
    xpayPublishedAt: null,
    xpaySyncError: null,
    ...overrides,
  } as unknown as BoostPlan;
}

function makePricing(overrides: Partial<Record<string, unknown>> = {}): PricingConfig {
  return {
    id: 'pc_1',
    duration: JobDuration.D30,
    price: price90,
    xpayProductId: null,
    xpayPropStatus: null,
    xpaySyncStep: null,
    xpaySyncStartedAt: null,
    xpayPublishedAt: null,
    xpaySyncError: null,
    ...overrides,
  } as unknown as PricingConfig;
}

function makeBottlePkg(overrides: Partial<Record<string, unknown>> = {}): BottleRechargePackage {
  return {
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
    xpayProductId: null,
    xpayPropStatus: null,
    xpaySyncStep: null,
    xpaySyncStartedAt: null,
    xpayPublishedAt: null,
    xpaySyncError: null,
    sortOrder: 20,
    enabled: true,
    ...overrides,
  } as unknown as BottleRechargePackage;
}

function makeVipPlan(overrides: Partial<Record<string, unknown>> = {}): VipPlan {
  return {
    id: 'vip_plan_month',
    code: 'VIP_MONTH',
    name: '月卡会员',
    days: 30,
    price: { toString: () => '30.00' },
    bonusBeans: 300,
    tag: '热门',
    description: '30 天会员权益 + 300 校园豆',
    xpayProductId: null,
    xpayPropStatus: null,
    xpaySyncStep: null,
    xpaySyncStartedAt: null,
    xpayPublishedAt: null,
    xpaySyncError: null,
    autoRenew: true,
    sortOrder: 10,
    enabled: true,
    ...overrides,
  } as unknown as VipPlan;
}

function createDeps(overrides: { imageForBoost?: string; imageForVip?: string; imageForProp?: string } = {}) {
  const prisma = {
    pricingConfig: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn().mockResolvedValue({}) },
    boostPlan: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn().mockResolvedValue({}) },
    bottleRechargePackage: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn().mockResolvedValue({}) },
    vipPlan: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn().mockResolvedValue({}) },
  };
  const wxXPay = {
    isReady: jest.fn(() => true),
    startUploadGoods: jest.fn().mockResolvedValue(undefined),
    queryUploadGoods: jest.fn(),
    startPublishGoods: jest.fn().mockResolvedValue(undefined),
    queryPublishGoods: jest.fn(),
  };
  const config = {
    get: jest.fn((key: string) => {
      if (key === 'WX_XPAY_BOOST_PROP_IMAGE_URL') {
        return overrides.imageForBoost ?? 'https://cdn.example.com/boost.png';
      }
      if (key === 'WX_XPAY_VIP_PROP_IMAGE_URL') {
        return overrides.imageForVip ?? '';
      }
      if (key === 'WX_XPAY_PROP_IMAGE_URL') {
        return overrides.imageForProp ?? 'https://cdn.example.com/job.png';
      }
      return '';
    }),
  };
  const service = new XpayPropSyncService(prisma as never, config as never, wxXPay as never);
  return { prisma, wxXPay, config, service };
}

const minsAgo = (m: number) => new Date(Date.now() - m * 60 * 1000);

describe('XPAY 道具同步（双表泛化）', () => {
  describe('道具 ID 生成', () => {
    it('boostPropIdFor：BOOST_1D@5元 -> bt_1d_p500（≤20 字符）', () => {
      expect(boostPropIdFor('BOOST_1D', 500)).toBe('bt_1d_p500');
      expect(boostPropIdFor('BOOST_1D', 500).length).toBeLessThanOrEqual(20);
    });

    it('boostPropIdFor：剔非法字符，空段回退 x', () => {
      expect(boostPropIdFor('BOOST_3-DAY', 1200)).toBe('bt_3day_p1200');
      expect(boostPropIdFor('BOOST__', 100)).toBe('bt_x_p100');
    });

    it('xpayPropIdFor / yuanToFen 回归：D30@90元 -> jp_d30_p9000，5元 -> 500分', () => {
      expect(xpayPropIdFor(JobDuration.D30, 9000)).toBe('jp_d30_p9000');
      expect(yuanToFen(price5)).toBe(500);
    });
  });

  describe('50008 守卫（assertBoostPropReadyOrThrow）', () => {
    it('READY 已过生效缓冲（≥15min）：放行并返回道具 ID，不触库', () => {
      const d = createDeps();
      const plan = makePlan({
        xpayProductId: 'bt_1d_p500',
        xpayPropStatus: 'READY',
        xpayPublishedAt: minsAgo(16),
      });
      expect(d.service.assertBoostPropReadyOrThrow(plan)).toBe('bt_1d_p500');
      expect(d.prisma.boostPlan.update).not.toHaveBeenCalled();
    });

    it('READY 未过生效缓冲（<15min）：同步抛 50008，且不重复同步', () => {
      const d = createDeps();
      const plan = makePlan({
        xpayProductId: 'bt_1d_p500',
        xpayPropStatus: 'READY',
        xpayPublishedAt: minsAgo(5),
      });
      expect(() => d.service.assertBoostPropReadyOrThrow(plan)).toThrow(BizException);
      let err: BizException | undefined;
      try {
        d.service.assertBoostPropReadyOrThrow(plan);
      } catch (e) {
        err = e as BizException;
      }
      expect(err?.bizCode).toBe(XPAY_PRICE_SWITCHING_CODE);
      expect(d.prisma.boostPlan.update).not.toHaveBeenCalled();
      expect(d.wxXPay.startUploadGoods).not.toHaveBeenCalled();
    });

    it('从未同步（全 null）：同步抛 50008 且触发 begin 写 SYNCING/UPLOAD 并调上传 API', async () => {
      const d = createDeps();
      let err: BizException | undefined;
      try {
        d.service.assertBoostPropReadyOrThrow(makePlan());
      } catch (e) {
        err = e as BizException;
      }
      expect(err?.bizCode).toBe(XPAY_PRICE_SWITCHING_CODE);
      // beginRow 由 assert 内 void 触发（异步），冲刷微任务后再断言写库
      await Promise.resolve();
      expect(d.prisma.boostPlan.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'bp_1' },
          data: expect.objectContaining({
            xpayProductId: 'bt_1d_p500',
            xpayPropStatus: 'SYNCING',
            xpaySyncStep: 'UPLOAD',
          }),
        }),
      );
      expect(d.wxXPay.startUploadGoods).toHaveBeenCalledWith(expect.objectContaining({ id: 'bt_1d_p500' }));
    });
  });

  describe('同步状态机（boost 行）', () => {
    it('beginSyncBoostPlan：缺推广图直接 FAILED 并点名 env，不调上传 API', async () => {
      const d = createDeps({ imageForBoost: '' });
      await d.service.beginSyncBoostPlan(makePlan());
      expect(d.prisma.boostPlan.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            xpayPropStatus: 'FAILED',
            xpaySyncError: expect.stringContaining('WX_XPAY_BOOST_PROP_IMAGE_URL'),
          }),
        }),
      );
      expect(d.wxXPay.startUploadGoods).not.toHaveBeenCalled();
    });

    it('beginSyncBoostPlan：上传撞 268490012 单槽互斥 -> 留 SYNCING，不置 FAILED', async () => {
      const d = createDeps();
      d.wxXPay.startUploadGoods.mockRejectedValue(new Error('90003: 268490012 任务运行中，稍后重试'));
      await d.service.beginSyncBoostPlan(makePlan());
      const failedCall = d.prisma.boostPlan.update.mock.calls.find(
        (c: unknown[]) => (c[0] as { data: { xpayPropStatus?: string } }).data.xpayPropStatus === 'FAILED',
      );
      expect(failedCall).toBeUndefined();
      expect(d.prisma.boostPlan.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ xpayPropStatus: 'SYNCING' }) }),
      );
    });

    it('syncTick：UPLOAD 上传成功 -> 转 PUBLISH 并启动发布任务', async () => {
      const d = createDeps();
      d.prisma.boostPlan.findMany.mockResolvedValue([
        makePlan({
          xpayProductId: 'bt_1d_p500',
          xpayPropStatus: 'SYNCING',
          xpaySyncStep: 'UPLOAD',
          xpaySyncStartedAt: minsAgo(1),
        }),
      ]);
      d.wxXPay.queryUploadGoods.mockResolvedValue({ status: 2, items: [{ id: 'bt_1d_p500', uploadStatus: 2 }] });
      await d.service.syncTick();
      expect(d.wxXPay.startPublishGoods).toHaveBeenCalledWith('bt_1d_p500');
      expect(d.prisma.boostPlan.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ xpaySyncStep: 'PUBLISH' }) }),
      );
    });

    it('syncTick：PUBLISH 发布成功 -> READY + 记录发布时间', async () => {
      const d = createDeps();
      d.prisma.boostPlan.findMany.mockResolvedValue([
        makePlan({
          xpayProductId: 'bt_1d_p500',
          xpayPropStatus: 'SYNCING',
          xpaySyncStep: 'PUBLISH',
          xpaySyncStartedAt: minsAgo(1),
        }),
      ]);
      d.wxXPay.queryPublishGoods.mockResolvedValue({ status: 2, items: [{ id: 'bt_1d_p500', publishStatus: 2 }] });
      await d.service.syncTick();
      expect(d.prisma.boostPlan.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            xpayProductId: 'bt_1d_p500',
            xpayPropStatus: 'READY',
            xpaySyncStep: null,
            xpayPublishedAt: expect.any(Date),
          }),
        }),
      );
    });
  });

  describe('cron 四表轮询', () => {
    it('syncTick 同时按 SYNCING 查四张表', async () => {
      const d = createDeps();
      await d.service.syncTick();
      expect(d.prisma.pricingConfig.findMany).toHaveBeenCalledWith({ where: { xpayPropStatus: 'SYNCING' } });
      expect(d.prisma.boostPlan.findMany).toHaveBeenCalledWith({ where: { xpayPropStatus: 'SYNCING' } });
      expect(d.prisma.bottleRechargePackage.findMany).toHaveBeenCalledWith({ where: { xpayPropStatus: 'SYNCING' } });
      expect(d.prisma.vipPlan.findMany).toHaveBeenCalledWith({ where: { xpayPropStatus: 'SYNCING' } });
    });

    it('轮询撞 268490012 不置 FAILED（等下一轮）', async () => {
      const d = createDeps();
      d.prisma.boostPlan.findMany.mockResolvedValue([
        makePlan({
          xpayProductId: 'bt_1d_p500',
          xpayPropStatus: 'SYNCING',
          xpaySyncStep: 'UPLOAD',
          xpaySyncStartedAt: minsAgo(1),
        }),
      ]);
      d.wxXPay.queryUploadGoods.mockRejectedValue(new Error('90003: 268490012 任务运行中'));
      await d.service.syncTick();
      expect(d.prisma.boostPlan.update).not.toHaveBeenCalled();
    });
  });

  describe('旧路回归（pricing 行，证泛化未破坏岗位发布）', () => {
    it('assertPropReadyOrThrow：READY 已过缓冲放行 jp_d30_p9000', () => {
      const d = createDeps();
      const pricing = makePricing({
        xpayProductId: 'jp_d30_p9000',
        xpayPropStatus: 'READY',
        xpayPublishedAt: minsAgo(20),
      });
      expect(d.service.assertPropReadyOrThrow(pricing)).toBe('jp_d30_p9000');
    });

    it('beginSync：未同步的 pricing 行写 SYNCING/UPLOAD（表闭包落库到 pricing_config）', async () => {
      const d = createDeps();
      await d.service.beginSync(makePricing());
      expect(d.prisma.pricingConfig.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'pc_1' },
          data: expect.objectContaining({
            xpayProductId: 'jp_d30_p9000',
            xpayPropStatus: 'SYNCING',
            xpaySyncStep: 'UPLOAD',
          }),
        }),
      );
    });
  });

  describe('P28 漂流瓶套餐 / 会员档位道具 ID', () => {
    it('bottlePropIdFor：编码示例与 ≤20 字符', () => {
      expect(bottlePropIdFor('BEAN_1', 100)).toBe('bp_bean1_p100');
      expect(bottlePropIdFor('BEAN_TEMP_6', 600)).toBe('bp_beantemp6_p600');
      expect(bottlePropIdFor('FLY_CARD_1', 600)).toBe('bp_flycard1_p600');
      expect(bottlePropIdFor('VIP_YEAR', 36500)).toBe('bp_vipyear_p36500');
      for (const code of ['BEAN_1', 'BEAN_TEMP_6', 'FLY_CARD_1', 'VIP_MONTH', 'VIP_YEAR']) {
        const id = bottlePropIdFor(code, 36500);
        expect(id.length).toBeLessThanOrEqual(20);
        expect(id).toMatch(/^[a-z0-9_-]+$/);
      }
    });

    it('vipPropIdFor：VIP_MONTH/VIP_QUARTER/VIP_YEAR 编码与 ≤20 字符', () => {
      expect(vipPropIdFor('VIP_MONTH', 3000)).toBe('vp_vipmonth_p3000');
      expect(vipPropIdFor('VIP_QUARTER', 8800)).toBe('vp_vipquarter_p8800');
      expect(vipPropIdFor('VIP_YEAR', 36500)).toBe('vp_vipyear_p36500');
      expect(vipPropIdFor('VIP_YEAR', 36500).length).toBeLessThanOrEqual(20);
    });

    it('超长 code：截断后 ≤20 且不同 code 不撞 ID', () => {
      const a = bottlePropIdFor('VERY_LONG_PACKAGE_CODE_ALPHA', 129900);
      const b = bottlePropIdFor('VERY_LONG_PACKAGE_CODE_BETA', 129900);
      expect(a.length).toBeLessThanOrEqual(20);
      expect(b.length).toBeLessThanOrEqual(20);
      expect(a).not.toBe(b);
      expect(a).not.toBe(bottlePropIdFor('VERY_LONG_PACKAGE_CODE_ALPHA', 129901));
      expect(vipPropIdFor('VIP_SPECIAL_ANNIVERSARY_PLAN', 99900).length).toBeLessThanOrEqual(20);
    });
  });

  describe('P28 漂流瓶套餐行（bottleRow）', () => {
    it('beginSyncBottlePackage：未同步写 SYNCING/UPLOAD 并上传道具（名称/价格/图片 env）', async () => {
      const d = createDeps();
      await d.service.beginSyncBottlePackage(makeBottlePkg());
      expect(d.prisma.bottleRechargePackage.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'pkg_bean_6' },
          data: expect.objectContaining({
            xpayProductId: 'bp_bean6_p600',
            xpayPropStatus: 'SYNCING',
            xpaySyncStep: 'UPLOAD',
          }),
        }),
      );
      expect(d.wxXPay.startUploadGoods).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'bp_bean6_p600',
          name: '60 校园豆',
          priceFen: 600,
          itemUrl: 'https://cdn.example.com/job.png',
        }),
      );
    });

    it('beginSyncBottlePackage：缺 WX_XPAY_PROP_IMAGE_URL 直接 FAILED 并点名 env', async () => {
      const d = createDeps({ imageForProp: '' });
      await d.service.beginSyncBottlePackage(makeBottlePkg());
      expect(d.prisma.bottleRechargePackage.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            xpayPropStatus: 'FAILED',
            xpaySyncError: expect.stringContaining('WX_XPAY_PROP_IMAGE_URL'),
          }),
        }),
      );
      expect(d.wxXPay.startUploadGoods).not.toHaveBeenCalled();
    });

    it('assertBottlePropReadyOrThrow：READY 过缓冲放行；未就绪抛 50008 并触发同步', async () => {
      const d = createDeps();
      expect(
        d.service.assertBottlePropReadyOrThrow(
          makeBottlePkg({ xpayProductId: 'bp_bean6_p600', xpayPropStatus: 'READY', xpayPublishedAt: minsAgo(16) }),
        ),
      ).toBe('bp_bean6_p600');
      expect(() => d.service.assertBottlePropReadyOrThrow(makeBottlePkg())).toThrow(BizException);
      await Promise.resolve();
      expect(d.prisma.bottleRechargePackage.update).toHaveBeenCalled();
    });

    it('syncTick：bottle 行 PUBLISH 成功 -> READY；写回 bottle_recharge_packages', async () => {
      const d = createDeps();
      d.prisma.bottleRechargePackage.findMany.mockResolvedValue([
        makeBottlePkg({
          xpayProductId: 'bp_bean6_p600',
          xpayPropStatus: 'SYNCING',
          xpaySyncStep: 'PUBLISH',
          xpaySyncStartedAt: minsAgo(1),
        }),
      ]);
      d.wxXPay.queryPublishGoods.mockResolvedValue({ status: 2, items: [{ id: 'bp_bean6_p600', publishStatus: 2 }] });
      await d.service.syncTick();
      expect(d.prisma.bottleRechargePackage.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'pkg_bean_6' },
          data: expect.objectContaining({ xpayPropStatus: 'READY', xpaySyncStep: null }),
        }),
      );
    });
  });

  describe('P28 会员档位行（vipRow）', () => {
    it('beginSyncVipPlan：优先用 WX_XPAY_VIP_PROP_IMAGE_URL，ID 为 vp_vipmonth_p3000', async () => {
      const d = createDeps({ imageForVip: 'https://cdn.example.com/vip.png' });
      await d.service.beginSyncVipPlan(makeVipPlan());
      expect(d.prisma.vipPlan.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'vip_plan_month' },
          data: expect.objectContaining({
            xpayProductId: 'vp_vipmonth_p3000',
            xpayPropStatus: 'SYNCING',
            xpaySyncStep: 'UPLOAD',
          }),
        }),
      );
      expect(d.wxXPay.startUploadGoods).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'vp_vipmonth_p3000',
          name: '月卡会员',
          priceFen: 3000,
          itemUrl: 'https://cdn.example.com/vip.png',
        }),
      );
    });

    it('beginSyncVipPlan：VIP 图缺失回落 WX_XPAY_PROP_IMAGE_URL', async () => {
      const d = createDeps({ imageForVip: '', imageForProp: 'https://cdn.example.com/job.png' });
      await d.service.beginSyncVipPlan(makeVipPlan());
      expect(d.wxXPay.startUploadGoods).toHaveBeenCalledWith(
        expect.objectContaining({ itemUrl: 'https://cdn.example.com/job.png' }),
      );
    });

    it('beginSyncVipPlan：两张图都缺失 -> FAILED 且错误点名 env', async () => {
      const d = createDeps({ imageForVip: '', imageForProp: '' });
      await d.service.beginSyncVipPlan(makeVipPlan());
      expect(d.prisma.vipPlan.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            xpayPropStatus: 'FAILED',
            xpaySyncError: expect.stringContaining('WX_XPAY_VIP_PROP_IMAGE_URL'),
          }),
        }),
      );
      expect(d.wxXPay.startUploadGoods).not.toHaveBeenCalled();
    });

    it('assertVipPropReadyOrThrow：READY 过缓冲放行；未就绪抛 50008', () => {
      const d = createDeps();
      expect(
        d.service.assertVipPropReadyOrThrow(
          makeVipPlan({ xpayProductId: 'vp_vipmonth_p3000', xpayPropStatus: 'READY', xpayPublishedAt: minsAgo(20) }),
        ),
      ).toBe('vp_vipmonth_p3000');
      let err: BizException | undefined;
      try {
        d.service.assertVipPropReadyOrThrow(makeVipPlan());
      } catch (e) {
        err = e as BizException;
      }
      expect(err?.bizCode).toBe(XPAY_PRICE_SWITCHING_CODE);
    });

    it('syncTick：vip 行 UPLOAD 成功 -> 转 PUBLISH 并启动发布', async () => {
      const d = createDeps();
      d.prisma.vipPlan.findMany.mockResolvedValue([
        makeVipPlan({
          xpayProductId: 'vp_vipmonth_p3000',
          xpayPropStatus: 'SYNCING',
          xpaySyncStep: 'UPLOAD',
          xpaySyncStartedAt: minsAgo(1),
        }),
      ]);
      d.wxXPay.queryUploadGoods.mockResolvedValue({ status: 2, items: [{ id: 'vp_vipmonth_p3000', uploadStatus: 2 }] });
      await d.service.syncTick();
      expect(d.wxXPay.startPublishGoods).toHaveBeenCalledWith('vp_vipmonth_p3000');
      expect(d.prisma.vipPlan.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ xpaySyncStep: 'PUBLISH' }) }),
      );
    });

    it('syncTick：同步中价格又变（ID 漂移）-> 从头重跑新 ID', async () => {
      const d = createDeps();
      d.prisma.vipPlan.findMany.mockResolvedValue([
        makeVipPlan({
          price: { toString: () => '39.00' },
          xpayProductId: 'vp_vipmonth_p3000',
          xpayPropStatus: 'SYNCING',
          xpaySyncStep: 'PUBLISH',
          xpaySyncStartedAt: minsAgo(1),
        }),
      ]);
      await d.service.syncTick();
      expect(d.prisma.vipPlan.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            xpayProductId: 'vp_vipmonth_p3900',
            xpayPropStatus: 'SYNCING',
            xpaySyncStep: 'UPLOAD',
          }),
        }),
      );
    });
  });
});
