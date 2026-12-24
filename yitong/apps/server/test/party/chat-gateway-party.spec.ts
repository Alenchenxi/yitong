import type { WebSocket } from 'ws';
import { ChatGateway, CHAT_SERVICE_TOKEN } from '../../src/modules/chat/chat.gateway';

function fakeWs() {
  return { readyState: 1, send: jest.fn() } as unknown as WebSocket & { send: jest.Mock };
}

function sentTypes(ws: WebSocket & { send: jest.Mock }): string[] {
  return ws.send.mock.calls.map((call) => {
    try {
      return (JSON.parse(String(call[0])) as { type?: string }).type ?? '';
    } catch {
      return '';
    }
  });
}

function buildGateway() {
  const prisma = {
    partyMember: { findUnique: jest.fn() },
    party: { findUnique: jest.fn() },
    user: { findUnique: jest.fn().mockResolvedValue({ openid: 'openid_u1' }) },
  };
  const sendGroupMessage = jest.fn().mockResolvedValue({ id: 'msg_1' });
  const chatService = { sendGroupMessage };
  const moduleRef = { get: jest.fn().mockReturnValue(chatService) };
  const config = { get: jest.fn() };
  const jwt = { verifyAsync: jest.fn() };
  const gateway = new ChatGateway(config as never, jwt as never, prisma as never, moduleRef as never);
  return { gateway, prisma, moduleRef, sendGroupMessage };
}

describe('ChatGateway party room (P10)', () => {
  it('解散后 / 非在册成员 join group:party- 被拒（join_failed，不入房间）', async () => {
    const { gateway, prisma } = buildGateway();
    const g = gateway as any;
    const ws = fakeWs();
    g.meta.set(ws, { identifier: 'u1', alive: true });
    prisma.partyMember.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    prisma.party.findUnique.mockResolvedValue({ state: 'DISBANDED' });

    await g.handleJoin(ws, { type: 'join', roomId: 'group:party-p1' });

    expect(sentTypes(ws)).toContain('join_failed');
    expect(g.rooms.has('group:party-p1')).toBe(false);

    // 非 ACTIVE 成员同样被拒
    prisma.partyMember.findUnique.mockResolvedValue({ status: 'LEFT' });
    prisma.party.findUnique.mockResolvedValue({ state: 'OPEN' });
    const ws2 = fakeWs();
    g.meta.set(ws2, { identifier: 'u2', alive: true });
    await g.handleJoin(ws2, { type: 'join', roomId: 'group:party-p1' });
    expect(sentTypes(ws2)).toContain('join_failed');
    expect(g.rooms.has('group:party-p1')).toBe(false);
  });

  it('OPEN/START 且在册成员可加入 group:party- 房间', async () => {
    const { gateway, prisma } = buildGateway();
    const g = gateway as any;
    prisma.partyMember.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    for (const state of ['OPEN', 'START']) {
      prisma.party.findUnique.mockResolvedValue({ state });
      const ws = fakeWs();
      g.meta.set(ws, { identifier: `u_${state}`, alive: true });
      await g.handleJoin(ws, { type: 'join', roomId: 'group:party-p1' });
      expect(sentTypes(ws)).toContain('joined');
    }
    expect(g.rooms.get('group:party-p1')?.has('u_OPEN')).toBe(true);
    expect(g.rooms.get('group:party-p1')?.has('u_START')).toBe(true);
  });

  it('party 房间 room-msg 走 ChatService 统一发送（审核+落库+广播），不直发 WS 广播', async () => {
    const { gateway, prisma, moduleRef, sendGroupMessage } = buildGateway();
    const g = gateway as any;
    const ws = fakeWs();
    const room = 'group:party-p1';
    g.meta.set(ws, { identifier: 'u1', alive: true });
    g.rooms.set(room, new Set(['u1']));
    prisma.partyMember.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    prisma.party.findUnique.mockResolvedValue({ state: 'OPEN' });
    prisma.user.findUnique.mockResolvedValue({ openid: 'openid_u1' });

    await g.handleRoomMsg(ws, {
      type: 'room-msg',
      roomId: room,
      content: '大家好',
      msgType: 'text',
    });

    expect(moduleRef.get).toHaveBeenCalledWith(CHAT_SERVICE_TOKEN, { strict: false });
    expect(sendGroupMessage).toHaveBeenCalledWith('u1', 'party-p1', '大家好', 'text', 'openid_u1');
    expect(sentTypes(ws)).not.toContain('room-msg');
  });

  it('party 房间解散后 room-msg 被拒（不落库、不广播）', async () => {
    const { gateway, prisma, sendGroupMessage } = buildGateway();
    const g = gateway as any;
    const ws = fakeWs();
    const room = 'group:party-p1';
    g.meta.set(ws, { identifier: 'u1', alive: true });
    g.rooms.set(room, new Set(['u1']));
    prisma.partyMember.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    prisma.party.findUnique.mockResolvedValue({ state: 'DISBANDED' });

    await g.handleRoomMsg(ws, { type: 'room-msg', roomId: room, content: 'hi', msgType: 'text' });

    expect(sendGroupMessage).not.toHaveBeenCalled();
    expect(sentTypes(ws)).not.toContain('room-msg');
  });

  it('非 party 房间保持原直发广播行为（不影响树洞派对房/匿名群）', async () => {
    const { gateway, sendGroupMessage } = buildGateway();
    const g = gateway as any;
    const wsA = fakeWs();
    const wsB = fakeWs();
    const room = 'treehole-party-main';
    g.meta.set(wsA, { identifier: 'u1', alive: true });
    g.conns.set('u1', new Set([wsA]));
    g.conns.set('u2', new Set([wsB]));
    g.rooms.set(room, new Set(['u1', 'u2']));

    await g.handleRoomMsg(wsA, { type: 'room-msg', roomId: room, content: 'hi', msgType: 'text' });

    expect(sendGroupMessage).not.toHaveBeenCalled();
    expect(sentTypes(wsB)).toContain('room-msg');
    expect(sentTypes(wsA)).not.toContain('room-msg');
  });
});
