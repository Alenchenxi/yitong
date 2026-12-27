import { AdminService } from '../../src/modules/admin/admin.service';

// P24-10 管理端秘密校园评论举报：详情展示（匿名标识，不泄露真实 uid）+ 成立下架软删占位 + 通知。

function buildService(record: Record<string, unknown>, commentOverrides: Record<string, unknown> = {}) {
  const comment = {
    id: 'ac_1',
    postId: 'post_1',
    anonId: 'anon_author',
    content: '违规评论内容',
    deletedAt: null as Date | null,
    postIdRef: undefined,
    post: { publisherScope: 'COMMUNITY', communityId: 'cm_default', content: '所属帖子内容' },
    ...commentOverrides,
  };
  const tx = {
    anonComment: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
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
    anonComment: {
      findUnique: jest.fn().mockResolvedValue(comment),
    },
    anonymousProfile: {
      findUnique: jest.fn(async ({ where }: { where: { anonId: string } }) => {
        if (where.anonId === 'anon_author') return { userId: 'author_user', nickname: '匿名甲' };
        if (where.anonId === 'anon_reporter') return { userId: 'reporter_user', nickname: '匿名乙' };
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

describe('P24-10 管理端秘密校园评论举报', () => {
  const baseRecord = {
    id: 'report_1',
    targetType: 'anon-comment',
    targetId: 'ac_1',
    reporterId: 'anon_reporter',
    status: 'PENDING',
    createdAt: new Date('2026-12-27T00:00:00.000Z'),
  };

  it('举报详情：返回评论内容与匿名作者标识/昵称，不返回真实 uid', async () => {
    const { service, prisma } = buildService(baseRecord);
    const detail = await service.getReportDetail('report_1');
    expect(detail.targetType).toBe('anon-comment');
    expect(detail.targetSummary).toContain('秘密校园评论');
    expect(detail.targetContent).toContain('违规评论内容');
    expect(detail.targetContent).toContain('匿名甲');
    expect(detail.reporterNickname).toBe('匿名·匿名乙');
    expect(prisma.anonComment.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'ac_1' } }),
    );
    expect(JSON.stringify(detail)).not.toContain('author_user');
    expect(JSON.stringify(detail)).not.toContain('reporter_user');
  });

  it('举报成立 + takedown：评论软删占位、留痕并通知匿名作者与匿名举报人', async () => {
    const { service, tx, notification } = buildService(baseRecord);
    const res = await service.resolveReport('report_1', 'admin_1', {
      action: 'approve',
      takedown: true,
      result: '违规内容',
    });
    expect(res).toEqual({ id: 'report_1', status: 'APPROVED' });
    expect(tx.anonComment.updateMany).toHaveBeenCalledWith({
      where: { id: 'ac_1', deletedAt: null },
      data: { deletedAt: expect.any(Date) },
    });
    expect(tx.moderationRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        targetType: 'anon-comment',
        targetId: 'ac_1',
        status: 'REJECTED',
        reviewerId: 'admin_1',
      }),
    });
    await flush();
    const calls = notification.create.mock.calls.map((c) => c[0] as Record<string, unknown>);
    expect(calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          userId: 'author_user',
          type: 'post_takedown',
          targetType: 'anon-post',
          targetId: 'post_1',
          extraId: 'ac_1',
        }),
        expect.objectContaining({ userId: 'reporter_user', type: 'report_result', targetType: 'anon-comment' }),
      ]),
    );
    for (const call of calls) {
      expect(call.userId).not.toBe('anon_author');
      expect(call.userId).not.toBe('anon_reporter');
    }
  });

  it('评论已软删：举报成立 takedown 抛冲突 40004', async () => {
    const { service, tx } = buildService(baseRecord, { deletedAt: new Date() });
    await expect(
      service.resolveReport('report_1', 'admin_1', { action: 'approve', takedown: true }),
    ).rejects.toMatchObject({ bizCode: 40004 });
    expect(tx.anonComment.updateMany).not.toHaveBeenCalled();
  });

  it('举报驳回：不改评论删除态，仅通知匿名举报人', async () => {
    const { service, tx, notification } = buildService({ ...baseRecord });
    const res = await service.resolveReport('report_1', 'admin_1', { action: 'reject', result: '不成立' });
    expect(res).toEqual({ id: 'report_1', status: 'REJECTED' });
    expect(tx.anonComment.updateMany).not.toHaveBeenCalled();
    await flush();
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'reporter_user', type: 'report_result' }),
    );
  });
});
