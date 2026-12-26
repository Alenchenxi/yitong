import { PaymentService } from '../../src/modules/payment/payment.service';
import { REWARD_DISCONTINUED_CODE, REWARD_DISCONTINUED_MESSAGE } from '../../src/modules/payment/payment.service';

function makeService(prisma: unknown = {}) {
  return new PaymentService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

describe('P7 人民币赞赏下线', () => {
  it('createRewardOrder 拒绝新单（50011）且不触碰任何表', async () => {
    const rewardPlan = { findUnique: jest.fn() };
    const paymentOrder = { findFirst: jest.fn(), create: jest.fn() };
    const service = makeService({ rewardPlan, paymentOrder });
    await expect(
      service.createRewardOrder('u1', 'post1', { planCode: 'REWARD_1' }),
    ).rejects.toMatchObject({ bizCode: REWARD_DISCONTINUED_CODE });
    expect(rewardPlan.findUnique).not.toHaveBeenCalled();
    expect(paymentOrder.create).not.toHaveBeenCalled();
    expect(REWARD_DISCONTINUED_MESSAGE).toContain('校园豆赞赏');
  });
});
