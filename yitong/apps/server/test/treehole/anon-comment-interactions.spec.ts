import { JwtService } from '@nestjs/jwt';
import { BizException } from '../../src/common/exceptions/biz.exception';
import { TreeholeService } from '../../src/modules/treehole/treehole.service';
import { ModerationService } from '../../src/modules/moderation/moderation.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ImService } from '../../src/modules/chat/im.service';
import { ChatService } from '../../src/modules/chat/chat.service';
import { LocationService } from '../../src/modules/job/location.service';
import { CommunityService } from '../../src/modules/community/community.service';
import { PublicationPolicyService } from '../../src/modules/publication/publication-policy.service';

// P24-10 树洞评论互动单测（自包含 fake，不连 DB / docker）：
// 二级回复层级 / 图片内容安全 / 排序与聚合 / 软删占位 / 举报链路 / 越权 / 匿名红线。

interface CommentRow {
  id: string;
  postId: string;
  anonId: string;
  content: string;
  images: string[];
  parentId: string | null;
  replyToAnonId: string | null;
  likeCount: number;
  deletedAt: Date | null;
  createdAt: Date;
}

interface ModRecordInput {
  [k: string]: unknown;
}

function buildFake() {
  const comments: CommentRow[] = [];
  const profiles: Record<string, string> = {
    anon_author: '楼主星',
    anon_me: '我月光',
    anon_other: '路人风',
    anon_replier: '回复人海',
  };
  const moderationRecords: ModRecordInput[] = [];
  let seq = 0;
  const nextId = () => `c_${++seq}`;
  let t = 1000;
  const nextDate = () => new Date(++t);

  const matchComment = (c: CommentRow, where: Record<string, unknown>): boolean => {
    if (where.id && c.id !== where.id) return false;
    if (where.postId && c.postId !== where.postId) return false;
    if (where.deletedAt === null && c.deletedAt !== null) return false;
    if ('parentId' in where) {
      const p = where.parentId as unknown;
      if (p === null && c.parentId !== null) return false;
      if (typeof p === 'string' && c.parentId !== p) return false;
      if (p && typeof p === 'object' && 'in' in (p as Record<string, unknown>)) {
        const list = (p as { in: string[] }).in;
        if (!c.parentId || !list.includes(c.parentId)) return false;
      }
    }
    if (where.OR && Array.isArray(where.OR)) {
      const ok = (where.OR as Array<Record<string, unknown>>).some((o) => matchComment(c, o));
      if (!ok) return false;
    }
    return true;
  };

  const findManyDefault = async (args: {
    where?: Record<string, unknown>;
    orderBy?: unknown;
    skip?: number;
    take?: number;
  }) => {
    let rows = comments.filter((c) => matchComment(c, args.where ?? {}));
    if (Array.isArray(args.orderBy)) {
      rows = [...rows].sort((a, b) => {
        for (const o of args.orderBy as Array<Record<string, unknown>>) {
          if ('likeCount' in o) {
            if (a.likeCount !== b.likeCount) return o.likeCount === 'desc' ? b.likeCount - a.likeCount : a.likeCount - b.likeCount;
          }
          if ('createdAt' in o) {
            const diff = a.createdAt.getTime() - b.createdAt.getTime();
            if (diff !== 0) return o.createdAt === 'desc' ? -diff : diff;
          }
          if ('id' in o) {
            if (a.id !== b.id) return o.id === 'desc' ? b.id.localeCompare(a.id) : a.id.localeCompare(b.id);
          }
        }
        return 0;
      });
    }
    const skip = args.skip ?? 0;
    const take = args.take ?? rows.length;
    rows = rows.slice(skip, skip + take);
    return rows.map((r) => ({ ...r, likes: [] as Array<{ id: string }> }));
  };

  const anonComment = {
    create: jest.fn(async (args: { data: Partial<CommentRow> }) => {
      const row: CommentRow = {
        id: nextId(),
        postId: args.data.postId ?? '',
        anonId: args.data.anonId ?? '',
        content: args.data.content ?? '',
        images: args.data.images ?? [],
        parentId: args.data.parentId ?? null,
        replyToAnonId: args.data.replyToAnonId ?? null,
        likeCount: 0,
        deletedAt: null,
        createdAt: nextDate(),
      };
      comments.push(row);
      return { ...row };
    }),
    findFirst: jest.fn(async (args: { where?: Record<string, unknown> }) => {
      const row = comments.find((c) => matchComment(c, args.where ?? {}));
      return row ? { ...row, post: { publisherScope: 'COMMUNITY', communityId: 'cm_default' } } : null;
    }),
    findUnique: jest.fn(async (args: { where: { id?: string } }) => {
      if (args.where.id) {
        const row = comments.find((c) => c.id === args.where.id);
        return row ? { ...row } : null;
      }
      return null;
    }),
    findMany: jest.fn(async (args: { where?: Record<string, unknown>; orderBy?: unknown; skip?: number; take?: number }) =>
      findManyDefault(args),
    ),
    count: jest.fn(async (args: { where?: Record<string, unknown> }) =>
      comments.filter((c) => matchComment(c, args.where ?? {})).length,
    ),
    update: jest.fn(async (args: { where: { id: string }; data: Partial<CommentRow> }) => {
      const row = comments.find((c) => c.id === args.where.id);
      if (!row) throw new Error('not found');
      Object.assign(row, args.data);
      return { ...row };
    }),
  };

  const prisma = {
    anonymousProfile: {
      findUnique: jest.fn(async (args: { where: { anonId?: string; userId?: string } }) => {
        if (args.where.anonId) return args.where.anonId in profiles ? { userId: `u_${args.where.anonId}` } : null;
        return { userId: 'u_user' };
      }),
      findMany: jest.fn(async (args: { where: { anonId: { in: string[] } } }) =>
        args.where.anonId.in
          .filter((id) => id in profiles)
          .map((anonId) => ({ anonId, nickname: profiles[anonId] })),
      ),
    },
    user: {
      findUnique: jest.fn(async () => ({ openid: 'openid_x' })),
    },
    anonymousPost: {
      findFirst: jest.fn(async () => ({ id: 'post_1', anonId: 'anon_author' })),
    },
    anonBlock: { findFirst: jest.fn(async () => null) },
    anonComment,
    anonCommentLike: {
      findUnique: jest.fn(async () => null),
      findFirst: jest.fn(async () => null),
    },
    anonCommentReward: {
      findMany: jest.fn(async () => []),
    },
    moderationRecord: {
      findFirst: jest.fn(async (args: { where: Record<string, unknown> }) =>
        moderationRecords.find((r) => {
          if (r.targetType !== args.where.targetType) return false;
          if (r.targetId !== args.where.targetId) return false;
          if (r.reporterId !== args.where.reporterId) return false;
          if (r.status !== args.where.status) return false;
          return true;
        }) ?? null,
      ),
      create: jest.fn(async (args: { data: ModRecordInput }) => {
        const record = { status: 'PENDING', ...args.data };
        moderationRecords.push(record);
        return { id: `mr_${moderationRecords.length}`, ...record };
      }),
    },
  };

  const moderation = {
    checkText: jest.fn(async () => undefined),
    checkImage: jest.fn(async () => undefined),
  };

  const service = new TreeholeService(
    prisma as unknown as PrismaService,
    {} as JwtService,
    moderation as unknown as ModerationService,
    {} as unknown as ImService,
    {} as unknown as ChatService,
    {
      getActiveCommunityId: async () => 'cm_default',
      resolveFeedCommunityId: async () => 'cm_default',
    } as unknown as CommunityService,
    {
      anonymousPostVisibilityFilter: () => ({}),
      assertAnonCommunityInteractionAllowed: async () => undefined,
    } as unknown as PublicationPolicyService,
    new LocationService(),
    {} as never,
  );

  return { service, privacy: { comments, moderationRecords, profiles }, prisma, moderation };
}

async function expectBiz(fn: () => Promise<unknown>, code: number): Promise<BizException> {
  try {
    await fn();
  } catch (e) {
    expect(e).toBeInstanceOf(BizException);
    expect((e as BizException).bizCode).toBe(code);
    return e as BizException;
  }
  throw new Error(`expected BizException ${code}, but resolved`);
}

describe('P24-10 树洞评论互动', () => {
  it('顶级评论 + 二级回复：聚合返回预览/回复数/回复对象匿名昵称，匿名红线不泄露真实身份', async () => {
    const { service, privacy } = buildFake();
    const top = await service.createComment('anon_author', 'post_1', { content: '顶楼' });
    const r1 = await service.createComment('anon_me', 'post_1', { content: '回复顶楼', parentId: top.id });
    const r2 = await service.createComment('anon_other', 'post_1', {
      content: '回复 r1',
      parentId: top.id,
      replyToId: r1.id,
    });
    expect(r1.parentId).toBe(top.id);
    expect(r1.replyToAnonId).toBe('anon_author');
    expect(r1.replyToNickname).toBe('楼主星');
    expect(r2.parentId).toBe(top.id);
    expect(r2.replyToAnonId).toBe('anon_me');
    expect(r2.replyToNickname).toBe('我月光');

    const list = await service.listComments('anon_author', 'post_1', 1, 20);
    expect(list.total).toBe(1);
    expect(list.list).toHaveLength(1);
    expect(list.list[0]?.id).toBe(top.id);
    expect(list.list[0]?.replyCount).toBe(2);
    expect(list.list[0]?.replies.map((r) => r.id)).toEqual([r1.id, r2.id]);
    // 红线：VO 不含真实 uid/openid 字段；DB 行仅 anonId
    for (const vo of [list.list[0], ...(list.list[0]?.replies ?? [])]) {
      expect(vo).toBeDefined();
      expect(vo && 'authorId' in vo).toBe(false);
      expect(vo && 'uid' in vo).toBe(false);
      expect(vo && 'userId' in vo).toBe(false);
      expect(vo && 'openid' in vo).toBe(false);
    }
    expect(privacy.comments.every((c) => !('userId' in c) && !('openid' in c))).toBe(true);
  });

  it('回复层级校验：回复不存在/回复非顶层/缺 parentId 均拒绝', async () => {
    const { service } = buildFake();
    const top = await service.createComment('anon_author', 'post_1', { content: '顶楼' });
    const r1 = await service.createComment('anon_me', 'post_1', { content: '回复', parentId: top.id });
    await expectBiz(
      () => service.createComment('anon_other', 'post_1', { content: 'x', parentId: r1.id }),
      30010,
    );
    await expectBiz(
      () => service.createComment('anon_other', 'post_1', { content: 'x', parentId: top.id, replyToId: 'missing' }),
      30010,
    );
    await expectBiz(
      () => service.createComment('anon_other', 'post_1', { content: 'x', replyToId: r1.id }),
      30004,
    );
  });

  it('图片评论：纯图片允许且逐张 checkImage；内容与图片均空拒绝；文本 checkText 带 openid', async () => {
    const { service, moderation } = buildFake();
    const c = await service.createComment('anon_me', 'post_1', {
      content: '',
      images: ['https://cdn/a.jpg', 'https://cdn/b.jpg'],
    });
    expect(c.images).toEqual(['https://cdn/a.jpg', 'https://cdn/b.jpg']);
    expect(moderation.checkImage).toHaveBeenCalledTimes(2);
    expect(moderation.checkText).not.toHaveBeenCalled();

    await expectBiz(() => service.createComment('anon_me', 'post_1', { content: '   ', images: [] }), 30004);

    await service.createComment('anon_me', 'post_1', { content: 'hello' });
    expect(moderation.checkText).toHaveBeenCalledWith('hello', 'openid_x');
  });

  it('排序：默认 latest 时间倒序；hot 按点赞数倒序', async () => {
    const { service, privacy } = buildFake();
    const c1 = await service.createComment('anon_author', 'post_1', { content: '旧' });
    const c2 = await service.createComment('anon_me', 'post_1', { content: '新' });
    const row1 = privacy.comments.find((c) => c.id === c1.id);
    if (row1) row1.likeCount = 5;

    const latest = await service.listComments('anon_author', 'post_1', 1, 20);
    expect(latest.list.map((c) => c.id)).toEqual([c2.id, c1.id]);

    const hot = await service.listComments('anon_author', 'post_1', 1, 20, 'hot');
    expect(hot.list.map((c) => c.id)).toEqual([c1.id, c2.id]);
  });

  it('回复分页列表：按时间正序返回分页', async () => {
    const { service } = buildFake();
    const top = await service.createComment('anon_author', 'post_1', { content: '顶楼' });
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const r = await service.createComment('anon_me', 'post_1', { content: `r${i}`, parentId: top.id });
      ids.push(r.id);
    }
    const p1 = await service.listCommentReplies('anon_author', 'post_1', top.id, 1, 2);
    expect(p1.total).toBe(5);
    expect(p1.list.map((r) => r.id)).toEqual(ids.slice(0, 2));
    expect(p1.list[0]?.replyCount).toBe(0);
    expect(p1.list[0]?.replies).toEqual([]);
    const p3 = await service.listCommentReplies('anon_author', 'post_1', top.id, 3, 2);
    expect(p3.list.map((r) => r.id)).toEqual(ids.slice(4));
  });

  it('软删：仅作者可按 anonId 删除；顶层软删保留占位并保留回复；已删不可点赞', async () => {
    const { service } = buildFake();
    const top = await service.createComment('anon_author', 'post_1', { content: '待删顶楼' });
    const r1 = await service.createComment('anon_me', 'post_1', { content: '回复', parentId: top.id });

    await expectBiz(() => service.deleteComment('anon_other', top.id), 10003);
    const del = await service.deleteComment('anon_author', top.id);
    expect(del.deleted).toBe(true);
    const list = await service.listComments('anon_author', 'post_1', 1, 20);
    expect(list.list[0]?.deleted).toBe(true);
    expect(list.list[0]?.content).toBe('该评论已删除');
    expect(list.list[0]?.images).toEqual([]);
    expect(list.list[0]?.replies.map((r) => r.id)).toEqual([r1.id]);
    expect(list.list[0]?.replyCount).toBe(1);
    // 重复删除幂等
    expect((await service.deleteComment('anon_author', top.id)).deleted).toBe(true);
    // 已删评论不可点赞
    await expectBiz(() => service.toggleCommentLike('anon_me', top.id), 30010);
  });

  it('举报评论：拒绝举报自己/重复举报；写入 anon-comment 记录且举报人为 anonId、带所属帖 scope/community', async () => {
    const { service, privacy, prisma, moderation } = buildFake();
    const c = await service.createComment('anon_author', 'post_1', { content: '被举报评论' });

    await expectBiz(() => service.reportComment('anon_author', c.id, '原因'), 30004);

    await service.reportComment('anon_me', c.id, '违规原因');
    expect(privacy.moderationRecords).toHaveLength(1);
    const rec = privacy.moderationRecords[0];
    expect(rec).toMatchObject({
      targetType: 'anon-comment',
      targetId: c.id,
      reason: '违规原因',
      reporterId: 'anon_me',
    });
    expect(rec && rec.targetPublisherScope).toBeDefined();
    expect(rec && !('uid' in rec) && !('userId' in rec)).toBe(true);
    expect(moderation.checkText).toHaveBeenCalledWith('违规原因', 'openid_x');

    const dup = await expectBiz(() => service.reportComment('anon_me', c.id, '再次'), 30004);
    expect(dup.getStatus()).toBe(409);
    // moderationRecord.findFirst 返回已有 PENDING，不应再创建
    expect(prisma.moderationRecord.create).toHaveBeenCalledTimes(1);
    expect(privacy.moderationRecords).toHaveLength(1);
  });
});
