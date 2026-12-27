import { CredentialStatus, MediaCheckStatus } from '@prisma/client';
import { CredentialService } from '../../src/modules/auth/credential.service';
import { MediaCheckService } from '../../src/modules/moderation/media-check.service';
import { MEDIA_CHECK_BIZ_TYPE_LABELS, MEDIA_CHECK_BIZ_TYPES } from '../../src/modules/moderation/media-check.constants';

const NOW = new Date('2026-12-27T10:00:00.000Z');

function buildCredentialService(asyncEnabled: boolean, submitMediaChecksForBiz?: jest.Mock) {
  const prisma: Record<string, any> = {
    user: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'u1',
        openid: 'openid_u1',
        deletedAt: null,
        studentVerified: false,
      }),
    },
    studentCredential: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(async ({ data }: any) => ({
        id: 'cred_1',
        createdAt: NOW,
        reviewedBy: null,
        reviewedAt: null,
        reason: null,
        ...data,
      })),
    },
  };
  const moderation = {
    isImageAsyncEnabled: jest.fn().mockReturnValue(asyncEnabled),
    isMock: jest.fn().mockReturnValue(false),
    submitMediaChecksForBiz: submitMediaChecksForBiz ?? jest.fn().mockResolvedValue({ submitted: 1, failed: 0 }),
    checkText: jest.fn().mockResolvedValue(undefined),
    checkImage: jest.fn().mockResolvedValue(undefined),
  };
  const service = new CredentialService(prisma as never, moderation as never);
  return { service, prisma, moderation };
}

function makeCredentialTask(overrides: Record<string, unknown> = {}) {
  return {
    id: 'task_cred_1',
    traceId: 'trace_cred_1',
    type: 'image' as const,
    openid: 'openid_u1',
    url: 'https://cdn.example/credential.jpg',
    mediaUrl: 'https://cdn.example/credential.jpg',
    status: MediaCheckStatus.PENDING,
    suggest: null,
    errno: null,
    result: null,
    bizType: 'credential',
    bizId: 'cred_1',
    ownerOpenid: 'openid_u1',
    createdAt: NOW,
    updatedAt: NOW,
    retryCount: 0,
    expireAt: new Date(NOW.getTime() + 300_000),
    ...overrides,
  };
}

function buildMediaCheckService() {
  const task = makeCredentialTask();
  const credentialFindUnique = jest.fn().mockResolvedValue({
    userId: 'u1',
    status: CredentialStatus.PENDING,
  });
  const credentialUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
  const userUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
  const auditCreate = jest.fn().mockResolvedValue({});
  const prisma: Record<string, any> = {
    mediaCheckTask: {
      findUnique: jest.fn().mockResolvedValue(task),
      findMany: jest.fn().mockResolvedValue([{ status: MediaCheckStatus.RISKY }]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    studentCredential: {
      findUnique: credentialFindUnique,
      updateMany: credentialUpdateMany,
    },
    user: { updateMany: userUpdateMany },
    adminAuditLog: { create: auditCreate },
  };
  const notification = { create: jest.fn().mockResolvedValue({}) };
  const moderation = {
    mediaCheckMaxRetry: () => 0,
    mediaCheckTimeoutMs: () => 300_000,
    submitMediaCheck: jest.fn().mockResolvedValue({ traceId: null }),
  };
  const service = new MediaCheckService(prisma as never, moderation as never, undefined, undefined, notification as never);
  return {
    service,
    prisma,
    notification,
    credentialFindUnique,
    credentialUpdateMany,
    userUpdateMany,
    auditCreate,
  };
}

describe('P30 证件认证图片异步审核', () => {
  it('MEDIA_CHECK_BIZ_TYPES/标签包含 credential', () => {
    expect(MEDIA_CHECK_BIZ_TYPES).toContain('credential');
    expect(MEDIA_CHECK_BIZ_TYPE_LABELS.credential).toBe('学生证件认证');
  });

  it('开关开启：提交图片走 submitMediaChecksForBiz（bizType=credential/bizId=credential.id），不同步 checkImage', async () => {
    const submit = jest.fn().mockResolvedValue({ submitted: 1, failed: 0 });
    const { service, moderation, prisma } = buildCredentialService(true, submit);
    const vo = await service.submit('u1', {
      realName: ' 张三 ',
      studentNo: ' 20240001 ',
      school: ' 温州大学 ',
      imageUrl: 'https://img/credential.png',
    });
    expect(vo.id).toBe('cred_1');
    expect(moderation.checkText).toHaveBeenCalledWith('张三\n20240001\n温州大学', 'openid_u1');
    expect(moderation.checkImage).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledWith({
      bizType: 'credential',
      bizId: 'cred_1',
      openid: 'openid_u1',
      mediaUrls: ['https://img/credential.png'],
      type: 'image',
    });
    expect(prisma.studentCredential.create).toHaveBeenCalledWith({
      data: {
        userId: 'u1',
        realName: '张三',
        studentNo: '20240001',
        school: '温州大学',
        imageUrl: 'https://img/credential.png',
        status: 'PENDING',
      },
    });
  });

  it('开关关闭：保持同步 checkImage，不调用异步提交', async () => {
    const submit = jest.fn();
    const { service, moderation, prisma } = buildCredentialService(false, submit);
    await service.submit('u1', {
      realName: '张三',
      studentNo: '20240001',
      imageUrl: 'https://img/credential.png',
    });
    expect(moderation.checkImage).toHaveBeenCalledWith('https://img/credential.png');
    expect(submit).not.toHaveBeenCalled();
    expect(prisma.studentCredential.create).toHaveBeenCalledTimes(1);
  });

  it('RISKY 回调：认证置 REJECTED + 原因「证件图片未通过内容审核」+ 通知本人 + 审计', async () => {
    const {
      service,
      notification,
      credentialUpdateMany,
      auditCreate,
      userUpdateMany,
    } = buildMediaCheckService();
    await expect(
      service.handleMediaCheckEvent({
        trace_id: 'trace_cred_1',
        result: { suggest: 'risky' },
        errcode: 0,
      }),
    ).resolves.toBe('handled');
    expect(credentialUpdateMany).toHaveBeenCalledWith({
      where: {
        id: 'cred_1',
        status: { in: [CredentialStatus.PENDING, CredentialStatus.APPROVED] },
      },
      data: {
        status: CredentialStatus.REJECTED,
        reason: '证件图片未通过内容审核',
        reviewedAt: expect.any(Date),
      },
    });
    expect(userUpdateMany).not.toHaveBeenCalled();
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u1',
        type: 'media_takedown',
        targetType: 'credential',
        targetId: 'cred_1',
      }),
    );
    expect(auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'media_check.auto_takedown',
          targetType: 'credential',
          targetId: 'cred_1',
        }),
      }),
    );
  });

  it('已通过认证后续 RISKY：同步撤销 User.studentVerified 并通知', async () => {
    const { service, credentialFindUnique, userUpdateMany, notification } = buildMediaCheckService();
    credentialFindUnique.mockResolvedValueOnce({ userId: 'u1', status: CredentialStatus.APPROVED });
    await service.handleMediaCheckEvent({
      trace_id: 'trace_cred_1',
      result: { suggest: 'risky' },
      errcode: 0,
    });
    expect(userUpdateMany).toHaveBeenCalledWith({
      where: { id: 'u1', studentVerified: true },
      data: { studentVerified: false },
    });
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', targetType: 'credential' }),
    );
  });

  it('认证已撤销/不存在：更新行数为 0 时不重复通知', async () => {
    const { service, credentialUpdateMany, notification } = buildMediaCheckService();
    credentialUpdateMany.mockResolvedValueOnce({ count: 0 });
    await service.handleMediaCheckEvent({
      trace_id: 'trace_cred_1',
      result: { suggest: 'risky' },
      errcode: 0,
    });
    expect(notification.create).not.toHaveBeenCalled();
  });
});
