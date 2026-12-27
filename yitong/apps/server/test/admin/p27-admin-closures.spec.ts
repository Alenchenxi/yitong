import type { AdminAccessContext } from '../../src/modules/admin/admin-access.service';
import { AdminService } from '../../src/modules/admin/admin.service';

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

const NOW = new Date('2026-12-27T10:00:00.000Z');

function buildService(prismaOverrides: Record<string, any> = {}) {
  const tx = {
    studentCredential: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    user: { update: jest.fn().mockResolvedValue({}) },
    notification: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    moderationRecord: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma: Record<string, any> = {
    studentCredential: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    user: { update: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]) },
    notification: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn(), create: jest.fn() },
    moderationRecord: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: jest.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
    ...prismaOverrides,
  };
  const accessService = {
    assertPlatform: jest.fn(),
    audit: jest.fn().mockResolvedValue(undefined),
  };
  const notification = { create: jest.fn().mockResolvedValue({ id: 'n_new' }) };
  const service = new AdminService(
    prisma as never,
    {} as never,
    notification as never,
    {} as never,
    accessService as never,
  );
  return { service, prisma, tx, notification, accessService };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('P27 管理端学生证件认证审核', () => {
  const credRow = {
    id: 'cred_1',
    userId: 'u1',
    realName: '张三',
    studentNo: '20240001',
    school: '温州大学',
    imageUrl: 'https://img/a.png',
    status: 'PENDING',
    reason: null,
    reviewedBy: null,
    reviewedAt: null,
    createdAt: NOW,
    user: { nickname: '小张', avatarUrl: null, studentVerified: false },
  };

  it('列表：按状态筛选并返回用户昵称/头像/认证状态', async () => {
    const { service, prisma } = buildService();
    prisma.studentCredential.findMany.mockResolvedValueOnce([credRow]);
    prisma.studentCredential.count.mockResolvedValueOnce(1);
    const res = await service.listCredentials('PENDING', 1, 20, platformAccess);
    expect(prisma.studentCredential.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'PENDING' },
        skip: 0,
        take: 20,
        include: { user: { select: { nickname: true, avatarUrl: true, studentVerified: true } } },
      }),
    );
    expect(res.total).toBe(1);
    expect(res.list[0]).toMatchObject({
      id: 'cred_1',
      userNickname: '小张',
      realName: '张三',
      status: 'PENDING',
    });
  });

  it('审核通过：置 APPROVED、写 User.studentVerified=true、审计并通知用户', async () => {
    const { service, prisma, tx, notification, accessService } = buildService();
    prisma.studentCredential.findUnique.mockResolvedValueOnce(credRow);
    const res = await service.approveCredential('cred_1', 'admin_1', platformAccess);
    expect(tx.studentCredential.updateMany).toHaveBeenCalledWith({
      where: { id: 'cred_1', status: 'PENDING' },
      data: {
        status: 'APPROVED',
        reason: null,
        reviewedBy: 'admin_1',
        reviewedAt: expect.any(Date),
      },
    });
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { studentVerified: true },
    });
    expect(accessService.audit).toHaveBeenCalledWith(
      platformAccess,
      'credential.approve',
      'student_credential',
      'cred_1',
      { userId: 'u1' },
    );
    expect(res).toMatchObject({ id: 'cred_1', status: 'APPROVED', studentVerified: true });
    await flush();
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u1',
        type: 'credential_approved',
        targetType: 'credential',
        targetId: 'cred_1',
      }),
    );
  });

  it('驳回：置 REJECTED + 原因、审计并通知；非 PENDING 重复处理 40004', async () => {
    const { service, prisma, tx, notification, accessService } = buildService();
    prisma.studentCredential.findUnique.mockResolvedValueOnce(credRow);
    const res = await service.rejectCredential('cred_1', 'admin_1', ' 图片不清晰 ', platformAccess);
    expect(tx.studentCredential.updateMany).toHaveBeenCalledWith({
      where: { id: 'cred_1', status: 'PENDING' },
      data: {
        status: 'REJECTED',
        reason: '图片不清晰',
        reviewedBy: 'admin_1',
        reviewedAt: expect.any(Date),
      },
    });
    expect(accessService.audit).toHaveBeenCalledWith(
      platformAccess,
      'credential.reject',
      'student_credential',
      'cred_1',
      { userId: 'u1', reason: '图片不清晰' },
    );
    expect(res).toMatchObject({ status: 'REJECTED', reason: '图片不清晰' });
    await flush();
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u1',
        type: 'credential_rejected',
        content: expect.stringContaining('图片不清晰'),
      }),
    );

    const done = buildService();
    done.prisma.studentCredential.findUnique.mockResolvedValue({
      ...credRow,
      status: 'APPROVED',
    });
    await expect(done.service.approveCredential('cred_1', 'admin_1', platformAccess)).rejects.toMatchObject({
      bizCode: 40004,
    });
    await expect(done.service.rejectCredential('cred_1', 'admin_1', 'x', platformAccess)).rejects.toMatchObject({
      bizCode: 40004,
    });
  });
});

describe('P27 管理端通知举报识别（targetType=notification）', () => {
  const baseRecord = {
    id: 'report_n1',
    targetType: 'notification',
    targetId: 'n1',
    reporterId: 'u_reporter',
    status: 'PENDING',
    createdAt: NOW,
  };
  const notificationRow = {
    id: 'n1',
    title: '新报名',
    type: 'job_apply',
    targetType: 'job_post',
    targetId: 'job_1',
    createdAt: NOW,
  };

  it('举报详情：摘要显示通知标题/类型/目标，不泄露发送者等敏感信息', async () => {
    const { service, prisma } = buildService();
    prisma.moderationRecord.findUnique.mockResolvedValueOnce(baseRecord);
    prisma.notification.findUnique.mockResolvedValueOnce(notificationRow);
    prisma.user.findUnique = jest.fn().mockResolvedValue({ nickname: '举报人' });
    const detail = await service.getReportDetail('report_n1', platformAccess);
    expect(detail.targetType).toBe('notification');
    expect(detail.targetSummary).toContain('通知「新报名」');
    expect(detail.targetContent).toContain('job_apply');
    expect(detail.targetContent).toContain('job_post/job_1');
    expect(JSON.stringify(detail)).not.toContain('openid');
    expect(JSON.stringify(detail)).not.toContain('13800138000');
  });

  it('举报队列摘要：批量识别 notification 目标', async () => {
    const { service, prisma } = buildService();
    prisma.moderationRecord.findMany.mockResolvedValueOnce([baseRecord]);
    prisma.moderationRecord.count.mockResolvedValueOnce(1);
    prisma.user.findMany.mockResolvedValueOnce([{ id: 'u_reporter', nickname: '举报人' }]);
    prisma.notification.findMany.mockResolvedValueOnce([
      { id: 'n1', title: '新报名', type: 'job_apply' },
    ]);
    const res = await service.listReports('PENDING', 1, 20, platformAccess);
    expect(res.total).toBe(1);
    expect(res.list[0]).toMatchObject({
      targetType: 'notification',
      targetSummary: '通知「新报名」(job_apply)',
    });
  });

  it('举报成立 + takedown：软删通知（deletedAt）并通知举报人；驳回仅更新处理结果', async () => {
    const { service, prisma, tx, notification } = buildService();
    prisma.moderationRecord.findUnique.mockResolvedValueOnce(baseRecord);
    prisma.notification.findUnique.mockResolvedValueOnce({ id: 'n1', deletedAt: null });
    const res = await service.resolveReport('report_n1', 'admin_1', {
      action: 'approve',
      takedown: true,
      result: '骚扰通知',
    }, platformAccess);
    expect(res).toEqual({ id: 'report_n1', status: 'APPROVED' });
    expect(tx.notification.updateMany).toHaveBeenCalledWith({
      where: { id: 'n1', deletedAt: null },
      data: { deletedAt: expect.any(Date) },
    });
    expect(tx.moderationRecord.updateMany).toHaveBeenCalledWith({
      where: { id: 'report_n1', status: 'PENDING' },
      data: expect.objectContaining({ status: 'APPROVED', reviewerId: 'admin_1' }),
    });
    await flush();
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u_reporter',
        type: 'report_result',
        targetType: 'notification',
        targetId: 'n1',
      }),
    );

    const ignore = buildService();
    ignore.prisma.moderationRecord.findUnique.mockResolvedValueOnce(baseRecord);
    await ignore.service.resolveReport('report_n1', 'admin_1', {
      action: 'reject',
      result: '无问题',
    }, platformAccess);
    expect(ignore.tx.notification.updateMany).not.toHaveBeenCalled();
    expect(ignore.prisma.moderationRecord.updateMany).toHaveBeenCalledWith({
      where: { id: 'report_n1', status: 'PENDING' },
      data: expect.objectContaining({ status: 'REJECTED' }),
    });
  });

  it('非平台管理员处理通知举报被拒（仅平台管理员可处理）', async () => {
    const { service, prisma, accessService } = buildService();
    prisma.moderationRecord.findUnique.mockResolvedValueOnce(baseRecord);
    const circleAccess = { ...platformAccess, isPlatform: false, adminId: 'admin_circle' };
    accessService.assertPlatform.mockImplementation(() => {
      throw Object.assign(new Error('forbidden'), { bizCode: 10003 });
    });
    await expect(service.getReportDetail('report_n1', circleAccess)).rejects.toMatchObject({ bizCode: 10003 });
    expect(accessService.assertPlatform).toHaveBeenCalledWith(circleAccess);
  });
});
