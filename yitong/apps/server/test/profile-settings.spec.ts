import { HttpStatus } from '@nestjs/common';
import { BizException } from '../src/common/exceptions/biz.exception';
import {
  computeAge,
  computeSincerity,
  isVipActive,
  isValidBirthday,
  isValidMbti,
  maskNumberId,
  normalizeHobbies,
} from '../src/common/profile/profile.util';
import { AuthService } from '../src/modules/auth/auth.service';
import { FollowService } from '../src/modules/follow/follow.service';

const baseUser = {
  id: 'user-1',
  nickname: '温大小桐',
  avatarUrl: 'https://example.test/a.png',
  gender: 'female',
  birthday: '2000-01-01',
  phone: '13800000000',
  wechat: null,
  introduction: '你好',
  photos: ['https://example.test/p1.png'],
  tags: ['摄影'],
  school: '温州大学',
  signature: '慢慢来',
  mbti: 'INFP',
  height: 165,
  weight: 50,
  hometown: '浙江省-温州市',
  hobbies: [{ type: 1, name: '电影/电影人', tagName: '电影', value: ['星际穿越'] }],
  numberId: 100001,
  showInfo: true,
  showVipBadge: true,
  numberIdDisplay: true,
  vipLevel: 0,
  vipExpireAt: null,
  activeCommunity: { name: '温州大学校园墙' },
};

describe('P12 资料主页领域工具', () => {
  it('诚意度按 duoduo 口径计算并封顶 100', () => {
    expect(computeSincerity({})).toBe(0);
    expect(
      computeSincerity({
        birthday: '2000-01-01',
        hometown: '浙江省-温州市',
        height: 170,
        weight: 60,
        mbti: 'INFP',
        hobbies: [{ type: 1, name: '电影/电影人', tagName: '电影', value: ['x'] }],
        signature: '你好',
      }),
    ).toBe(60);
    const full = computeSincerity({
      birthday: '2000-01-01',
      hometown: '浙江省-温州市',
      height: 170,
      weight: 60,
      mbti: 'INFP',
      hobbies: [1, 2, 3, 4, 5, 6, 7].map((type) => ({
        type,
        name: `n${type}`,
        tagName: `t${type}`,
        value: ['v'],
      })),
      signature: '你好',
    });
    expect(full).toBe(100);
  });

  it('校验生日 / MBTI / 年龄 / 数字 ID 脱敏 / VIP', () => {
    expect(isValidBirthday('2000-02-29')).toBe(true);
    expect(isValidBirthday('2001-02-29')).toBe(false);
    expect(isValidBirthday('2999-01-01')).toBe(false);
    expect(isValidMbti('infp')).toBe(true);
    expect(isValidMbti('XXXX')).toBe(false);
    expect(computeAge('2000-01-01', new Date('2026-12-24T00:00:00Z'))).toBe(26);
    expect(maskNumberId(100001)).toBe('100***01');
    expect(isVipActive({ vipLevel: 1 })).toBe(true);
    expect(isVipActive({ vipLevel: 0 })).toBe(false);
    expect(isVipActive({ vipLevel: 2, vipExpireAt: new Date('2000-01-01') })).toBe(false);
  });

  it('爱好 JSON 归一化保留合法分类并去重裁剪', () => {
    const got = normalizeHobbies([
      { type: 1, value: ['电影A', '电影A', '  电影B '] },
      { type: 9, value: ['非法分类'] },
      { type: 7, value: 'not-array' },
    ] as any);
    expect(got).toEqual([
      { type: 1, name: '电影/电影人', tagName: '电影', value: ['电影A', '电影B'] },
      { type: 7, name: '日常爱好', tagName: '爱好', value: [] },
    ]);
  });
});

describe('P12 usersetting 接口', () => {
  it('getUsersetting 返回学校回落、手机绑定、数字 ID 与展示开关', async () => {
    const service = Object.create(AuthService.prototype) as AuthService;
    const subject = service as any;
    subject.prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          avatarUrl: 'https://example.test/a.png',
          nickname: '小桐',
          school: '',
          phone: '13800000000',
          numberId: 100001,
          showInfo: true,
          showVipBadge: false,
          numberIdDisplay: true,
          vipLevel: 2,
          vipExpireAt: null,
          activeCommunity: { name: '温州大学校园墙' },
        }),
      },
    };
    const vo = await service.getUsersetting('user-1');
    expect(vo).toMatchObject({
      nickname: '小桐',
      school: '温州大学校园墙',
      phoneBound: true,
      numberId: 100001,
      showVipBadge: false,
      vipLevel: 2,
      isVip: true,
    });
  });

  it('updateUsersetting 仅更新传入的开关并回读', async () => {
    const service = Object.create(AuthService.prototype) as AuthService;
    const subject = service as any;
    const update = jest.fn().mockResolvedValue({ id: 'user-1' });
    subject.prisma = {
      user: {
        update,
        findUnique: jest.fn().mockResolvedValue({
          avatarUrl: null,
          nickname: '小桐',
          school: '温州大学',
          phone: null,
          numberId: 100001,
          showInfo: false,
          showVipBadge: true,
          numberIdDisplay: false,
          vipLevel: 0,
          vipExpireAt: null,
          activeCommunity: null,
        }),
      },
    };
    const vo = await service.updateUsersetting('user-1', { showInfo: false, numberIdDisplay: false });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { showInfo: false, numberIdDisplay: false },
      select: { id: true },
    });
    expect(vo).toMatchObject({ showInfo: false, numberIdDisplay: false });
  });

  it('updateAccount 归一化资料卡字段、爱好走内容安全并触发完善资料奖励', async () => {
    const service = Object.create(AuthService.prototype) as AuthService;
    const subject = service as any;
    const update = jest.fn().mockImplementation(({ data }: any) => ({
      ...baseUser,
      ...data,
      activeCommunity: { name: '温州大学校园墙' },
    }));
    const checkText = jest.fn().mockResolvedValue(undefined);
    const maybeAward = jest.fn().mockResolvedValue(null);
    subject.prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ openid: 'openid-1' }),
        update,
      },
    };
    subject.moderation = { checkText };
    subject.points = { maybeAwardProfileComplete: maybeAward };
    subject.logger = { warn: jest.fn() };

    const result = await service.updateAccount('user-1', {
      mbti: 'infp',
      height: 170,
      weight: 60,
      hometown: '浙江省-温州市',
      signature: '慢慢来',
      school: '温州大学',
      hobbies: [{ type: 1, value: ['星际穿越'] }],
    });

    expect(checkText).toHaveBeenCalledWith(expect.stringContaining('星际穿越'), 'openid-1');
    expect(checkText).toHaveBeenCalledWith(expect.stringContaining('浙江省-温州市'), 'openid-1');
    const data = update.mock.calls[0]?.[0]?.data;
    expect(data).toMatchObject({
      mbti: 'INFP',
      height: 170,
      weight: 60,
      hometown: '浙江省-温州市',
      signature: '慢慢来',
      school: '温州大学',
    });
    expect(data.hobbies).toEqual([{ type: 1, name: '电影/电影人', tagName: '电影', value: ['星际穿越'] }]);
    expect(maybeAward).toHaveBeenCalledWith('user-1');
    expect(result).toMatchObject({ mbti: 'INFP', sincerity: expect.any(Number) });
  });

  it('updateAccount 昵称/家乡违规词走内容安全（先取 openid）返回 90002 且不落库', async () => {
    const service = Object.create(AuthService.prototype) as AuthService;
    const subject = service as any;
    const update = jest.fn();
    const findUnique = jest.fn().mockResolvedValue({ openid: 'openid-1' });
    subject.prisma = { user: { findUnique, update } };
    subject.moderation = {
      checkText: jest.fn().mockImplementation(async (text: string, openid?: string) => {
        expect(openid).toBe('openid-1');
        if (text.includes('违规词')) throw new BizException(90002, '内容包含违规信息，请修改后重试');
      }),
      checkImage: jest.fn().mockResolvedValue(undefined),
    };
    subject.logger = { warn: jest.fn() };

    await expect(service.updateAccount('user-1', { nickname: '违规词昵称' })).rejects.toMatchObject({ bizCode: 90002 });
    await expect(service.updateAccount('user-1', { hometown: '违规词家乡' })).rejects.toMatchObject({ bizCode: 90002 });
    expect(findUnique).toHaveBeenCalledWith({ where: { id: 'user-1' }, select: { openid: true } });
    expect(update).not.toHaveBeenCalled();
  });

  it('updateAccount 相册逐张与头像走图片内容安全，违规图返回 90002 且不落库', async () => {
    const service = Object.create(AuthService.prototype) as AuthService;
    const subject = service as any;
    const update = jest.fn();
    subject.prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ openid: 'openid-1' }),
        update,
      },
    };
    const checkImage = jest.fn().mockImplementation(async (url: string) => {
      if (url.includes('bad')) throw new BizException(90002, '图片包含违规内容，请更换后重试');
    });
    subject.moderation = {
      checkText: jest.fn().mockResolvedValue(undefined),
      checkImage,
    };
    subject.logger = { warn: jest.fn() };

    await expect(
      service.updateAccount('user-1', {
        photos: ['https://example.test/ok.png', 'https://example.test/bad.png'],
      }),
    ).rejects.toMatchObject({ bizCode: 90002 });
    expect(checkImage).toHaveBeenNthCalledWith(1, 'https://example.test/ok.png');
    expect(checkImage).toHaveBeenNthCalledWith(2, 'https://example.test/bad.png');

    checkImage.mockClear();
    await expect(
      service.updateAccount('user-1', { avatarUrl: 'https://example.test/bad-avatar.png' }),
    ).rejects.toMatchObject({ bizCode: 90002 });
    expect(checkImage).toHaveBeenCalledWith('https://example.test/bad-avatar.png');
    expect(update).not.toHaveBeenCalled();
  });

  it('wxLogin 昵称违规走内容安全（传 openid）返回 90002 且不写库', async () => {
    const service = Object.create(AuthService.prototype) as AuthService;
    const subject = service as any;
    const upsert = jest.fn();
    const checkText = jest.fn().mockRejectedValue(new BizException(90002, '内容包含违规信息，请修改后重试'));
    subject.prisma = { user: { findUnique: jest.fn(), upsert } };
    subject.moderation = { checkText, checkImage: jest.fn() };
    subject.code2session = jest.fn().mockResolvedValue({
      openid: 'mock_p12user',
      session_key: '',
      unionid: null,
      errcode: 0,
      errmsg: '',
    });
    subject.logger = { warn: jest.fn() };

    await expect(
      service.wxLogin({ code: 'p12user-xx', role: 'user', nickname: '违规昵称' }),
    ).rejects.toMatchObject({ bizCode: 90002 });
    expect(checkText).toHaveBeenCalledWith('违规昵称', 'mock_p12user');
    expect(upsert).not.toHaveBeenCalled();
  });

  it('updateAccount 拒绝非法性别与生日', async () => {
    const service = Object.create(AuthService.prototype) as AuthService;
    const subject = service as any;
    subject.prisma = { user: { findUnique: jest.fn(), update: jest.fn() } };
    await expect(service.updateAccount('user-1', { gender: 'unknown' })).rejects.toMatchObject({ bizCode: 10004 });
    await expect(service.updateAccount('user-1', { birthday: '2001-02-29' })).rejects.toMatchObject({ bizCode: 10004 });
  });
});

function makeFollowService(overrides: Record<string, unknown> = {}) {
  const service = Object.create(FollowService.prototype) as FollowService;
  const subject = service as any;
  const prisma: any = {
    user: {
      findFirst: jest.fn().mockResolvedValue({ ...baseUser }),
    },
    userBlock: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      upsert: jest.fn().mockResolvedValue({ id: 'block-1' }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    userVisit: {
      upsert: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    follow: {
      findUnique: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValueOnce(3).mockResolvedValueOnce(4),
      create: jest.fn().mockResolvedValue({ id: 'follow-1' }),
      delete: jest.fn().mockResolvedValue({ id: 'follow-1' }),
      deleteMany: jest.fn().mockResolvedValue({ count: 2 }),
    },
    pointAccount: { findUnique: jest.fn().mockResolvedValue({ balance: 180 }) },
    ...overrides,
  };
  subject.prisma = prisma;
  subject.logger = { warn: jest.fn() };
  subject.notification = {
    createFromActor: jest.fn().mockResolvedValue({}),
  };
  subject.confession = {
    listPublicAuthorPosts: jest.fn().mockResolvedValue({
      list: [{ id: 'post-1' }],
      total: 1,
      page: 1,
      pageSize: 20,
    }),
  };
  return { service, subject, prisma };
}

describe('P12 个人主页 homepage', () => {
  it('他人主页返回资料卡/人气/VIP/最近访客，并记录一次访问（翻页不重复记录）', async () => {
    const { service, prisma } = makeFollowService();
    prisma.user.findFirst.mockResolvedValue({
      ...baseUser,
      numberIdDisplay: false,
      showInfo: false,
      vipLevel: 1,
    });
    prisma.userVisit.findMany.mockResolvedValue([
      {
        lastVisitAt: new Date('2026-12-24T02:00:00.000Z'),
        visitCount: 2,
        visitor: { id: 'visitor-1', nickname: '访客', avatarUrl: null },
      },
    ]);
    prisma.userVisit.count.mockResolvedValue(1);

    const result = await service.getProfile('viewer-1', 'user-1', 1, 20);

    expect(result).toMatchObject({
      userId: 'user-1',
      isSelf: false,
      blocked: false,
      popularity: 180,
      sincerity: expect.any(Number),
      recentVisitorCount: 1,
      recentVisitors: [{ avatarUrl: null }],
      numberIdVisible: false,
      numberId: '100***01',
      gender: null,
      age: null,
      mbti: null,
      hometown: null,
      isVip: true,
      vipBadgeVisible: true,
    });
    // 访客隐私：他人视角不泄露访客 userId / nickname
    expect(result.recentVisitors[0]).not.toHaveProperty('userId');
    expect(result.recentVisitors[0]).not.toHaveProperty('nickname');
    expect(prisma.userVisit.upsert).toHaveBeenCalledTimes(1);
    expect(prisma.userVisit.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { visitorId_targetId: { visitorId: 'viewer-1', targetId: 'user-1' } },
      }),
    );

    // 翻页不再记访问
    await service.getProfile('viewer-1', 'user-1', 2, 20);
    expect(prisma.userVisit.upsert).toHaveBeenCalledTimes(1);
  });

  it('本人主页展示完整资料与完整访客信息且不记录访客', async () => {
    const { service, prisma } = makeFollowService();
    prisma.user.findFirst.mockResolvedValue({
      ...baseUser,
      numberIdDisplay: false,
      showInfo: false,
      showVipBadge: false,
      vipLevel: 2,
    });
    prisma.userVisit.findMany.mockResolvedValue([
      {
        lastVisitAt: new Date('2026-12-24T02:00:00.000Z'),
        visitCount: 2,
        visitor: { id: 'visitor-1', nickname: '访客', avatarUrl: 'https://example.test/v.png' },
      },
    ]);
    prisma.userVisit.count.mockResolvedValue(1);
    const result = await service.getProfile('user-1', 'user-1', 1, 20);
    expect(result).toMatchObject({
      isSelf: true,
      numberId: '100001',
      numberIdVisible: true,
      gender: 'female',
      age: 26,
      mbti: 'INFP',
      hometown: '浙江省-温州市',
      recentVisitors: [{ userId: 'visitor-1', nickname: '访客', avatarUrl: 'https://example.test/v.png' }],
      recentVisitorCount: 1,
      // 本人视角保留真实 VIP 值，不受 showVipBadge 影响
      isVip: true,
      vipLevel: 2,
    });
    expect(prisma.userVisit.upsert).not.toHaveBeenCalled();
  });

  it('showVipBadge=false 时非本人视角不暴露 VIP（isVip=false / vipLevel=0）', async () => {
    const { service, prisma } = makeFollowService();
    prisma.user.findFirst.mockResolvedValue({ ...baseUser, showVipBadge: false, vipLevel: 2 });
    const result = await service.getProfile('viewer-1', 'user-1', 1, 20);
    expect(result).toMatchObject({
      isSelf: false,
      isVip: false,
      vipLevel: 0,
      vipBadgeVisible: false,
    });
  });

  it('showVipBadge=true 时非本人视角展示 VIP 等级', async () => {
    const { service, prisma } = makeFollowService();
    prisma.user.findFirst.mockResolvedValue({ ...baseUser, showVipBadge: true, vipLevel: 2 });
    const result = await service.getProfile('viewer-1', 'user-1', 1, 20);
    expect(result).toMatchObject({ isVip: true, vipLevel: 2, vipBadgeVisible: true });
  });

  it('拉黑后主页隐藏详情与动态且不记录访客', async () => {
    const { service, subject, prisma } = makeFollowService({
      userBlock: {
        findUnique: jest.fn()
          .mockResolvedValueOnce({ id: 'block-1' })
          .mockResolvedValueOnce(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
    });
    const result = await service.getProfile('viewer-1', 'user-1', 1, 20);
    expect(result).toMatchObject({
      blocked: true,
      blockedByMe: true,
      blockedMe: false,
      following: false,
      introduction: null,
      photos: [],
      tags: [],
      hobbies: [],
      popularity: 0,
      achievements: [],
      postCount: 0,
      recentVisitors: [],
    });
    expect(result.posts).toEqual({ list: [], total: 0, page: 1, pageSize: 20 });
    expect(prisma.userVisit.upsert).not.toHaveBeenCalled();
    expect(subject.confession.listPublicAuthorPosts).not.toHaveBeenCalled();
  });

  it('被拉黑方（blockedMe）同样隐藏详情', async () => {
    const { service } = makeFollowService({
      userBlock: {
        findUnique: jest.fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({ id: 'block-2' }),
        findMany: jest.fn().mockResolvedValue([]),
      },
    });
    const result = await service.getProfile('viewer-1', 'user-1', 1, 20);
    expect(result).toMatchObject({ blocked: true, blockedByMe: false, blockedMe: true });
  });

  it('我拉黑对方（blockedByMe）时标记 blockedByMe', async () => {
    const { service } = makeFollowService({
      userBlock: {
        findUnique: jest.fn()
          .mockResolvedValueOnce({ id: 'block-1' })
          .mockResolvedValueOnce(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
    });
    const result = await service.getProfile('viewer-1', 'user-1', 1, 20);
    expect(result).toMatchObject({ blocked: true, blockedByMe: true, blockedMe: false });
  });
});

describe('P12 拉黑与最近访客', () => {
  it('任一方拉黑时禁止关注（70011）', async () => {
    const { service, prisma } = makeFollowService();
    prisma.user.findUnique = jest.fn().mockResolvedValue({ id: 'user-2', deletedAt: null });
    prisma.userBlock.findFirst = jest.fn().mockResolvedValue({ id: 'block-1' });
    await expect(service.toggle('user-1', 'user-2')).rejects.toMatchObject({ bizCode: 70011 });
    expect(prisma.follow.create).not.toHaveBeenCalled();
  });

  it('拉黑不能针对自己、对象不存在返回 70013、成功时双向解除关注', async () => {
    const { service, prisma } = makeFollowService();
    await expect(service.block('user-1', 'user-1')).rejects.toMatchObject({ bizCode: 70010 });

    prisma.user.findFirst.mockResolvedValueOnce(null);
    let missingError: unknown;
    try {
      await service.block('user-1', 'missing');
    } catch (e) {
      missingError = e;
    }
    expect(missingError).toBeInstanceOf(BizException);
    expect((missingError as BizException).bizCode).toBe(70013);
    expect((missingError as BizException).getStatus()).toBe(HttpStatus.NOT_FOUND);

    prisma.user.findFirst.mockResolvedValueOnce({ id: 'user-2' });
    await expect(service.block('user-1', 'user-2')).resolves.toEqual({ blocked: true });
    expect(prisma.userBlock.upsert).toHaveBeenCalled();
    expect(prisma.follow.deleteMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { followerId: 'user-1', followeeId: 'user-2' },
          { followerId: 'user-2', followeeId: 'user-1' },
        ],
      },
    });
  });

  it('取消拉黑删除单向拉黑记录', async () => {
    const { service, prisma } = makeFollowService();
    await expect(service.unblock('user-1', 'user-2')).resolves.toEqual({ blocked: false });
    expect(prisma.userBlock.deleteMany).toHaveBeenCalledWith({
      where: { blockerId: 'user-1', blockedId: 'user-2' },
    });
  });

  it('最近访客列表过滤双向拉黑并返回访问次数', async () => {
    const { service, prisma } = makeFollowService();
    prisma.userBlock.findMany.mockResolvedValue([
      { blockerId: 'user-1', blockedId: 'blocked-by-me' },
      { blockerId: 'blocked-me', blockedId: 'user-1' },
    ]);
    prisma.userVisit.findMany.mockResolvedValue([
      {
        lastVisitAt: new Date('2026-12-24T02:00:00.000Z'),
        visitCount: 3,
        visitor: { id: 'visitor-1', nickname: '访客', avatarUrl: 'https://example.test/v.png' },
      },
    ]);
    prisma.userVisit.count.mockResolvedValue(1);

    const result = await service.listMyVisitors('user-1', 1, 20);
    expect(prisma.userVisit.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          targetId: 'user-1',
          visitorId: { notIn: ['blocked-by-me', 'blocked-me'] },
        }),
      }),
    );
    expect(result).toMatchObject({
      total: 1,
      list: [
        {
          userId: 'visitor-1',
          nickname: '访客',
          visitCount: 3,
          accessible: true,
          isIncognito: false,
          btnText: '查看主页',
        },
      ],
    });
  });
});