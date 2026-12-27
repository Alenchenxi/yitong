import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CredentialService } from '../../src/modules/auth/credential.service';
import { SubmitCredentialDto } from '../../src/modules/auth/dto/submit-credential.dto';

const NOW = new Date('2026-12-27T10:00:00.000Z');

function buildService(options: {
  user?: Record<string, unknown> | null;
  pending?: Record<string, unknown> | null;
  rows?: Array<Record<string, unknown>>;
} = {}) {
  const prisma: Record<string, any> = {
    user: {
      findUnique: jest.fn().mockResolvedValue(
        options.user === undefined
          ? { id: 'u1', openid: 'openid_u1', deletedAt: null, studentVerified: false }
          : options.user,
      ),
    },
    studentCredential: {
      findFirst: jest.fn().mockResolvedValue(options.pending ?? null),
      findMany: jest.fn().mockResolvedValue(options.rows ?? []),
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
    checkText: jest.fn().mockResolvedValue(undefined),
    checkImage: jest.fn().mockResolvedValue(undefined),
  };
  const service = new CredentialService(prisma as never, moderation as never);
  return { service, prisma, moderation };
}

describe('P27 学生证件认证（用户侧）', () => {
  it('提交认证：先取 openid 再 checkText/checkImage，落库 PENDING', async () => {
    const { service, prisma, moderation } = buildService();
    const vo = await service.submit('u1', {
      realName: ' 张三 ',
      studentNo: ' 20240001 ',
      school: ' 温州大学 ',
      imageUrl: 'https://img/credential.png',
    });

    expect(moderation.checkText).toHaveBeenCalledWith('张三\n20240001\n温州大学', 'openid_u1');
    expect(moderation.checkImage).toHaveBeenCalledWith('https://img/credential.png');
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
    expect(vo).toMatchObject({
      id: 'cred_1',
      userId: 'u1',
      realName: '张三',
      studentNo: '20240001',
      status: 'PENDING',
    });
  });

  it('已有待审核申请拒绝重复提交（409），已认证拒绝提交', async () => {
    const pending = buildService({ pending: { id: 'cred_old' } });
    await expect(
      pending.service.submit('u1', {
        realName: '张三',
        studentNo: '20240001',
        imageUrl: 'https://img/a.png',
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(pending.moderation.checkText).not.toHaveBeenCalled();
    expect(pending.prisma.studentCredential.create).not.toHaveBeenCalled();

    const verified = buildService({
      user: { id: 'u1', openid: 'openid_u1', deletedAt: null, studentVerified: true },
    });
    await expect(
      verified.service.submit('u1', {
        realName: '张三',
        studentNo: '20240001',
        imageUrl: 'https://img/a.png',
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('驳回后可重新提交（存在 REJECTED 历史不拦截，仅拦截 PENDING）', async () => {
    const { service, prisma } = buildService({
      pending: null,
      rows: [
        {
          id: 'cred_old',
          userId: 'u1',
          realName: '张三',
          studentNo: '20240001',
          school: null,
          imageUrl: 'https://img/old.png',
          status: 'REJECTED',
          reason: '图片模糊',
          reviewedBy: 'admin_1',
          reviewedAt: NOW,
          createdAt: NOW,
        },
      ],
    });
    const vo = await service.submit('u1', {
      realName: '张三',
      studentNo: '20240002',
      imageUrl: 'https://img/new.png',
    });
    expect(vo.status).toBe('PENDING');
    expect(prisma.studentCredential.findFirst).toHaveBeenCalledWith({
      where: { userId: 'u1', status: 'PENDING' },
      select: { id: true },
    });
  });

  it('查看我的认证：返回 studentVerified + latest + 历史列表', async () => {
    const row = {
      id: 'cred_1',
      userId: 'u1',
      realName: '张三',
      studentNo: '20240001',
      school: '温州大学',
      imageUrl: 'https://img/a.png',
      status: 'APPROVED',
      reason: null,
      reviewedBy: 'admin_1',
      reviewedAt: NOW,
      createdAt: NOW,
    };
    const { service } = buildService({
      user: { id: 'u1', studentVerified: true },
      rows: [row],
    });
    const res = await service.getMine('u1');
    expect(res).toMatchObject({
      studentVerified: true,
      latest: { id: 'cred_1', status: 'APPROVED' },
    });
    expect(res.list).toHaveLength(1);

    const empty = buildService({ user: { id: 'u1', studentVerified: false }, rows: [] });
    await expect(empty.service.getMine('u1')).resolves.toEqual({
      studentVerified: false,
      latest: null,
      list: [],
    });
  });

  it('DTO 校验：姓名/学号/图片必填与长度限制', async () => {
    const bad = plainToInstance(SubmitCredentialDto, {
      realName: '张',
      studentNo: '12',
      imageUrl: '',
    });
    expect((await validate(bad)).length).toBeGreaterThan(0);
    const ok = plainToInstance(SubmitCredentialDto, {
      realName: '张三',
      studentNo: '20240001',
      school: '温州大学',
      imageUrl: 'https://img/a.png',
    });
    expect((await validate(ok)).length).toBe(0);
  });
});
