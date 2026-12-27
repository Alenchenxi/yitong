import {
  computeErrandPrice,
  haversineMeters,
  normalizePricingRules,
  parseFloorNumber,
  shanghaiHour,
} from '../../src/modules/errand/errand-pricing';
import { ERRAND_DEFAULT_PRICING } from '../../src/modules/errand/errand.constants';

const DAYTIME = new Date('2026-12-26T06:00:00.000Z'); // 北京时间 14:00
const NIGHT = new Date('2026-12-26T15:00:00.000Z'); // 北京时间 23:00

describe('P22-04 跑腿计价 calPrice（服务端算价）', () => {
  const rules = ERRAND_DEFAULT_PRICING;

  it('校内跑腿：基础服务费 + 物品 + 距离 + 重量 + 无电梯楼层 + 悬赏小费', () => {
    const result = computeErrandPrice(rules, {
      type: 'ERRAND',
      cargo: {
        type: 'express',
        express: { small: 2, medium: 0, large: 0 },
        takeout: 0,
        otherDesc: '',
        weight: 5,
      },
      requirement: { gender: 0, upstairs: 1, elevator: 0, floors: '3楼' },
      distanceMeters: 1700,
      bountyFen: 1000,
      now: DAYTIME,
    });
    // init 3 + cargo(express 1 + 2*0.3=0.6 =>1.6) + distance ceil(1200/1000)=2*1=2
    // + weight ceil(3)=3*1=3 + floor (3-1)*0.5=1 + time 0 + bounty 10 = 20.60
    expect(result.initPrice).toBe('3.00');
    expect(result.cargoPrice).toBe('1.60');
    expect(result.distancePrice).toBe('2.00');
    expect(result.weightPrice).toBe('3.00');
    expect(result.floorPrice).toBe('1.00');
    expect(result.timePrice).toBe('0.00');
    expect(result.bounty).toBe('10.00');
    expect(result.totalPrice).toBe('20.60');
    expect(result.totalFen).toBe(2060);
    expect(result.distanceKm).toBe('1.7');
    expect(result.priceList.find((p) => p.key === 'distancePrice')?.name).toContain('1.7公里');
    expect(result.platformFeeRate).toBe(rules.platformFeeRate);
  });

  it('电梯直达不收楼层费；外卖按份数计费', () => {
    const result = computeErrandPrice(rules, {
      type: 'ERRAND',
      cargo: {
        type: 'takeout',
        express: { small: 0, medium: 0, large: 0 },
        takeout: 2,
        otherDesc: '',
        weight: 0,
      },
      requirement: { gender: 2, upstairs: 1, elevator: 1, floors: '6楼' },
      distanceMeters: 300,
      bountyFen: 0,
      now: DAYTIME,
    });
    // init 3 + takeout type 0.5 + 2*0.3=0.6 => 1.1 ; 距离免费；无楼层/重量/时段
    expect(result.cargoPrice).toBe('1.10');
    expect(result.floorPrice).toBe('0.00');
    expect(result.distancePrice).toBe('0.00');
    expect(result.totalPrice).toBe('4.10');
  });

  it('特殊时段（22:00~06:00）加收时段费', () => {
    const day = computeErrandPrice(rules, {
      type: 'ERRAND',
      cargo: {
        type: 'other',
        express: { small: 0, medium: 0, large: 0 },
        takeout: 0,
        otherDesc: '帮带一份资料',
        weight: 0,
      },
      requirement: { gender: 0, upstairs: 0, elevator: 1, floors: '' },
      distanceMeters: 0,
      bountyFen: 0,
      now: DAYTIME,
    });
    const night = computeErrandPrice(rules, {
      type: 'ERRAND',
      cargo: {
        type: 'other',
        express: { small: 0, medium: 0, large: 0 },
        takeout: 0,
        otherDesc: '帮带一份资料',
        weight: 0,
      },
      requirement: { gender: 0, upstairs: 0, elevator: 1, floors: '' },
      distanceMeters: 0,
      bountyFen: 0,
      now: NIGHT,
    });
    expect(day.timePrice).toBe('0.00');
    expect(night.timePrice).toBe('2.00');
    expect(night.totalFen - day.totalFen).toBe(200);
  });

  it('代办小事按悬赏金明码标价，仅返回悬赏金明细', () => {
    const result = computeErrandPrice(rules, {
      type: 'HELP',
      distanceMeters: 5000,
      bountyFen: 1500,
      now: NIGHT,
    });
    expect(result.totalPrice).toBe('15.00');
    expect(result.initPrice).toBe('0.00');
    expect(result.timePrice).toBe('0.00');
    expect(result.bounty).toBe('15.00');
    expect(result.priceList).toHaveLength(1);
    expect(result.priceList[0]).toMatchObject({ key: 'bounty', name: '悬赏金', value: '￥15.00' });
  });

  it('平台抽成按 platformFeeRate 计算跑者收入', () => {
    const result = computeErrandPrice({ ...rules, platformFeeRate: 0.1 }, {
      type: 'HELP',
      distanceMeters: 0,
      bountyFen: 1000,
      now: DAYTIME,
    });
    expect(result.totalPrice).toBe('10.00');
    expect(result.runnerIncome).toBe('9.00');
    expect(result.platformFeeRate).toBe(0.1);
  });

  it('计价规则归一化：缺省/负数/超限回落或截断，忽略客户端金额字段', () => {
    const normalized = normalizePricingRules({
      initPrice: -99,
      perKmPrice: 999,
      cargoTypeFee: { express: 2 },
      platformFeeRate: 5,
      totalPrice: 0.01,
      amount: 0.01,
    });
    expect(normalized.initPrice).toBe(0);
    expect(normalized.perKmPrice).toBe(50);
    expect(normalized.cargoTypeFee.express).toBe(2);
    expect(normalized.cargoTypeFee.takeout).toBe(ERRAND_DEFAULT_PRICING.cargoTypeFee.takeout);
    expect(normalized.platformFeeRate).toBe(0.5);
    expect(normalizePricingRules(null)).toEqual(ERRAND_DEFAULT_PRICING);
  });

  it('楼层解析与距离计算辅助', () => {
    expect(parseFloorNumber('2~3楼')).toBe(3);
    expect(parseFloorNumber('301')).toBe(3);
    expect(parseFloorNumber('12栋301')).toBe(3);
    expect(parseFloorNumber('1203室')).toBe(12);
    expect(parseFloorNumber('999楼')).toBe(60);
    expect(parseFloorNumber('无')).toBe(0);
    expect(shanghaiHour(DAYTIME)).toBe(14);
    expect(shanghaiHour(NIGHT)).toBe(23);
    const d = haversineMeters(27.9, 120.7, 27.901, 120.7);
    expect(d).toBeGreaterThan(100);
    expect(d).toBeLessThan(120);
    expect(haversineMeters(null, null, 27.9, 120.7)).toBe(0);
  });
});
