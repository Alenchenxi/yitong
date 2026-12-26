import { AdminService } from '../../src/modules/admin/admin.service';

// P23-04 管理端举报处理接入（drift-bottle）：
// 举报成立下架 → 漂流瓶 status=TAKEDOWN + 留痕 ModerationRecord；匿名作者/匿名举报人经
// AnonymousProfile.userId 映射后投递站内通知（服务端解析，不落瓶表/响应）。

function buildService(record: Record<string, unknown>) {
  const tx = {
    driftBottle: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    moderationRecord: {
      create: jest.fn().mockResolvedValue({ id: 'mod_2' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    moderationRecord: {
      findUnique: jest.fn().mockResolvedValue(record),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    driftBottle: {
      findUnique: jest.fn().mockResolvedValue({ id: 'bottle_1', anonId: 'anon_author', status: 'ACTIVE' }),
    },
    anonymousProfile: {
      findUnique: jest.fn(async ({ where }: { where: { anonId: string } }) => {
        if (where.anonId === 'anon_author') return { userId: 'author_user' };
        if (where.anonId === 'anon_reporter') return { userId: 'reporter_user' };
        return null;
      }),
    },
    $transaction: jest.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  const notification = { create: jest.fn().mockResolvedValue({ id: 'n1' }) };
  const service = new AdminService(
    prisma as never,
    {} as never,
    notification as never,
    {} as never,
    {} as never,
  );
  return { service, prisma, tx, notification };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('P23-04 管理端漂流瓶举报处理', () => {
  const baseRecord = {
    id: 'report_1',
    targetType: 'drift-bottle',
    targetId: 'bottle_1',
    reporterId: 'anon_reporter',
    status: 'PENDING',
  };

  it('举报成立 + takedown：漂流瓶置 TAKEDOWN、留痕并通知匿名作者与匿名举报人', async () => {
    const { service, tx, notification } = buildService(baseRecord);

    const res = await service.resolveReport('report_1', 'admin_1', {
      action: 'approve',
      takedown: true,
      result: '违规内容',
    });
    expect(res).toEqual({ id: 'report_1', status: 'APPROVED' });
    expect(tx.driftBottle.updateMany).toHaveBeenCalledWith({
      where: { id: 'bottle_1', status: 'ACTIVE' },
      data: { status: 'TAKEDOWN' },
    });
    expect(tx.moderationRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        targetType: 'drift-bottle',
        targetId: 'bottle_1',
        status: 'REJECTED',
        reviewerId: 'admin_1',
      }),
    });
    await flush();
    const calls = notification.create.mock.calls.map((c) => c[0] as Record<string, unknown>);
    expect(calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ userId: 'author_user', type: 'post_takedown', targetType: 'drift-bottle' }),
        expect.objectContaining({ userId: 'reporter_user', type: 'report_result', targetType: 'drift-bottle' }),
      ]),
    );
    for (const call of calls) {
      expect(call.userId).not.toBe('anon_author');
      expect(call.userId).not.toBe('anon_reporter');
    }
  });

  it('举报驳回：不改漂流瓶状态，仅通知匿名举报人', async () => {
    const { service, tx, notification } = buildService({ ...baseRecord });
    const res = await service.resolveReport('report_1', 'admin_1', { action: 'reject', result: '不成立' });
    expect(res).toEqual({ id: 'report_1', status: 'REJECTED' });
    expect(tx.driftBottle.updateMany).not.toHaveBeenCalled();
    await flush();
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'reporter_user', type: 'report_result' }),
    );
  });
});
