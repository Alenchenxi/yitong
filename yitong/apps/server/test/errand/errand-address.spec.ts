import { BizException } from '../../src/common/exceptions/biz.exception';
import { ERRAND_ERR } from '../../src/modules/errand/errand.constants';
import { ErrandAddressService } from '../../src/modules/errand/errand-address.service';

const NOW = new Date('2026-12-26T06:00:00.000Z');

function addressRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'addr_1',
    userId: 'user_1',
    username: '张三',
    gender: 1,
    phone: '13800000001',
    addressName: '菜鸟驿站',
    address: '温州大学茶山校区',
    detail: '1号楼101',
    latitude: 27.9,
    longitude: 120.7,
    isDefault: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeService(rowOverrides: Record<string, unknown> = {}) {
  const tx = {
    errandAddress: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn(async ({ data }: any) => addressRow(data)),
    },
  };
  const prisma = {
    errandAddress: {
      findFirst: jest.fn().mockResolvedValue(addressRow(rowOverrides)),
      updateMany: tx.errandAddress.updateMany,
      update: jest.fn(async ({ data }: any) => addressRow(data)),
    },
    $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
  };
  const service = new ErrandAddressService(prisma as never);
  return { service, prisma, tx };
}

describe('P22 跑腿地址簿：默认地址约束', () => {
  it('取消当前默认地址的默认状态应拒绝（保持地址簿至少一个默认地址）', async () => {
    const { service, prisma, tx } = makeService({ isDefault: true });

    let caught: unknown;
    try {
      await service.update('user_1', 'addr_1', { isDefault: false, username: '李四' });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BizException);
    expect((caught as BizException).bizCode).toBe(ERRAND_ERR.INVALID_INPUT);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.errandAddress.update).not.toHaveBeenCalled();
  });

  it('编辑默认地址但不取消默认状态应正常保存', async () => {
    const { service, tx } = makeService({ isDefault: true });

    const res = await service.update('user_1', 'addr_1', { username: '李四' });

    expect(tx.errandAddress.update).toHaveBeenCalledWith({
      where: { id: 'addr_1' },
      data: { username: '李四' },
    });
    expect(res.username).toBe('李四');
  });

  it('非默认地址可取消默认标记（无操作）或设为默认（互斥切换）', async () => {
    const { service, tx } = makeService({ isDefault: false });

    await service.update('user_1', 'addr_1', { isDefault: false });
    expect(tx.errandAddress.updateMany).not.toHaveBeenCalled();
    expect(tx.errandAddress.update).toHaveBeenCalledWith({
      where: { id: 'addr_1' },
      data: {},
    });

    tx.errandAddress.update.mockClear();
    await service.update('user_1', 'addr_1', { isDefault: true });
    expect(tx.errandAddress.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user_1', isDefault: true, id: { not: 'addr_1' } },
      data: { isDefault: false },
    });
    expect(tx.errandAddress.update).toHaveBeenCalledWith({
      where: { id: 'addr_1' },
      data: { isDefault: true },
    });
  });
});
