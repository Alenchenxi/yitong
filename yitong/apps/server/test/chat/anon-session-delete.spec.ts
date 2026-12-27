import { ChatService } from '../../src/modules/chat/chat.service';

describe('P24-06 私聊列表单个会话删除', () => {
  it('只删 ownerId + peerId 对应的会话行，返回 deleted=true', async () => {
    const prisma = {
      chatSession: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const service = new ChatService(prisma as never, {} as never, {} as never);
    const res = await service.deleteAnonSession('anon_me', 'anon_peer');
    expect(res).toEqual({ deleted: true });
    expect(prisma.chatSession.deleteMany).toHaveBeenCalledWith({
      where: { ownerId: 'anon_me', peerId: 'anon_peer' },
    });
  });

  it('会话不存在时返回 deleted=false（幂等）', async () => {
    const prisma = {
      chatSession: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    const service = new ChatService(prisma as never, {} as never, {} as never);
    await expect(service.deleteAnonSession('anon_me', 'anon_peer')).resolves.toEqual({ deleted: false });
  });

  it('空 peerId 抛 30004', async () => {
    const prisma = {
      chatSession: { deleteMany: jest.fn() },
    };
    const service = new ChatService(prisma as never, {} as never, {} as never);
    await expect(service.deleteAnonSession('anon_me', '  ')).rejects.toMatchObject({ bizCode: 30004 });
    expect(prisma.chatSession.deleteMany).not.toHaveBeenCalled();
  });
});
