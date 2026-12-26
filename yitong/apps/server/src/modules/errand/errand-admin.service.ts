import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ErrandState, ErrandType, Prisma, type ErrandOrder, type ErrandRunner } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { AdminAccessService, type AdminAccessContext } from '../admin/admin-access.service';
import { NotificationService, NotificationType } from '../notification/notification.service';
import { PaymentService } from '../payment/payment.service';
import {
  ERRAND_AGREEMENT_VERSION,
  ERRAND_ERR,
  ERRAND_STATE_CODE,
  ERRAND_STATE_TEXT,
  ERRAND_TYPE_TEXT,
} from './errand.constants';
import type {
  ListAdminErrandOrdersDto,
  ListAdminErrandRunnersDto,
  ReviewErrandCloseDto,
  ReviewErrandRunnerDto,
} from './errand.dto';
import { ErrandPricingService } from './errand-pricing.service';
import { formatMoney } from './errand-wallet.service';

// 跑腿管理端：订单下架 / 关单审核 / 跑者资格 / 计价规则（权限 errand.manage + 管理员审计）
@Injectable()
export class ErrandAdminService {
  private readonly logger = new Logger(ErrandAdminService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AdminAccessService,
    private readonly pricing: ErrandPricingService,
    private readonly payment: PaymentService,
    private readonly notification: NotificationService,
  ) {}

  // ===== 订单 =====

  async listOrders(query: ListAdminErrandOrdersDto) {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
    const where: Prisma.ErrandOrderWhereInput = {};
    if (query.state) where.state = query.state as ErrandState;
    if (query.type) where.type = query.type === 'HELP' ? ErrandType.HELP : ErrandType.ERRAND;
    if (query.keyword?.trim()) {
      const kw = query.keyword.trim();
      where.OR = [
        { orderNo: { contains: kw, mode: 'insensitive' } },
        { summary: { contains: kw, mode: 'insensitive' } },
        { remark: { contains: kw, mode: 'insensitive' } },
        { authorId: kw },
        { runnerId: kw },
      ];
    }
    const [total, rows] = await Promise.all([
      this.prisma.errandOrder.count({ where }),
      this.prisma.errandOrder.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    const profiles = await this.fetchProfiles(rows);
    return {
      list: rows.map((row) => this.toAdminOrderVo(row, profiles, false)),
      total,
      page,
      pageSize,
    };
  }

  async getOrder(id: string) {
    const order = await this.prisma.errandOrder.findUnique({ where: { id } });
    if (!order) throw new BizException(ERRAND_ERR.ORDER_NOT_FOUND, '订单不存在', HttpStatus.NOT_FOUND);
    const profiles = await this.fetchProfiles([order]);
    return this.toAdminOrderVo(order, profiles, true);
  }

  // 管理端下架：在途/待支付订单取消并退款；已完成订单不可下架；已取消仅补下架标记（隐藏）
  async takedownOrder(access: AdminAccessContext, id: string, reason: string) {
    const order = await this.prisma.errandOrder.findUnique({ where: { id } });
    if (!order) throw new BizException(ERRAND_ERR.ORDER_NOT_FOUND, '订单不存在', HttpStatus.NOT_FOUND);
    if (order.takenDownAt) {
      throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单已下架', HttpStatus.CONFLICT);
    }
    if (order.state === ErrandState.COMPLETED) {
      throw new BizException(ERRAND_ERR.STATE_CONFLICT, '已完成订单不可下架', HttpStatus.CONFLICT);
    }
    const trimmed = reason.trim();
    if (!trimmed) {
      throw new BizException(ERRAND_ERR.INVALID_INPUT, '请填写下架原因', HttpStatus.BAD_REQUEST);
    }
    const now = new Date();
    let refund: { status: string; refundStatus: string | null } | null = null;
    if (order.state === ErrandState.CANCELLED) {
      const updated = await this.prisma.errandOrder.updateMany({
        where: { id, takenDownAt: null, state: ErrandState.CANCELLED },
        data: { takenDownAt: now, takenDownBy: access.adminId, takenDownReason: trimmed },
      });
      if (updated.count !== 1) {
        throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单状态已变更，请刷新后重试', HttpStatus.CONFLICT);
      }
    } else {
      const prevState = order.state;
      const claimed = await this.prisma.errandOrder.updateMany({
        where: { id, state: prevState, takenDownAt: null },
        data: {
          state: ErrandState.CANCELLED,
          cancelTime: now,
          cancelReason: `平台下架：${trimmed}`,
          closedBy: access.adminId,
          takenDownAt: now,
          takenDownBy: access.adminId,
          takenDownReason: trimmed,
        },
      });
      if (claimed.count !== 1) {
        throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单状态已变更，请刷新后重试', HttpStatus.CONFLICT);
      }
      try {
        refund = await this.payment.refundErrandOrder(id, `平台下架：${trimmed}`);
      } catch (e) {
        this.logger.error(
          `errand admin takedown refund failed order=${id}: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      await this.safeNotify(
        order.authorId,
        NotificationType.ERRAND_CANCELLED,
        '跑腿 · 订单被平台下架',
        `你的跑腿单已被平台下架：${trimmed}${prevState !== ErrandState.PENDING_PAY ? (refund && (refund.refundStatus === 'SUCCESS' || refund.status === 'REFUNDED' || refund.status === 'CLOSED') ? '，支付金额原路退回' : '，退款处理中，请留意到账通知') : ''}`,
        id,
      );
      if (order.runnerId) {
        await this.safeNotify(
          order.runnerId,
          NotificationType.ERRAND_CANCELLED,
          '跑腿 · 订单被平台下架',
          `订单已被平台下架：${trimmed}`,
          id,
        );
      }
    }
    await this.access.audit(access, 'errand.order.takedown', 'errand_order', id, {
      reason: trimmed,
      prevState: order.state,
    });
    const fresh = await this.prisma.errandOrder.findUniqueOrThrow({ where: { id } });
    const profiles = await this.fetchProfiles([fresh]);
    return {
      ...this.toAdminOrderVo(fresh, profiles, true),
      refundStatus: refund?.status ?? null,
      refundDetailStatus: refund?.refundStatus ?? null,
    };
  }

  // 关单审核：通过 -> 取消并退款；驳回 -> 恢复申请前状态继续履约
  async reviewClose(access: AdminAccessContext, id: string, dto: ReviewErrandCloseDto) {
    const order = await this.prisma.errandOrder.findUnique({ where: { id } });
    if (!order) throw new BizException(ERRAND_ERR.ORDER_NOT_FOUND, '订单不存在', HttpStatus.NOT_FOUND);
    if (order.state !== ErrandState.CLOSE_AUDIT) {
      throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单不在关单审核中', HttpStatus.CONFLICT);
    }
    const note = dto.note?.trim() || null;
    let refund: { status: string; refundStatus: string | null } | null = null;
    if (dto.approve) {
      const claimed = await this.prisma.errandOrder.updateMany({
        where: { id, state: ErrandState.CLOSE_AUDIT },
        data: {
          state: ErrandState.CANCELLED,
          cancelTime: new Date(),
          cancelReason: `关单审核通过：${order.closeReason ?? '未填写原因'}`,
          closeReviewNote: note,
        },
      });
      if (claimed.count !== 1) {
        throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单状态已变更，请刷新后重试', HttpStatus.CONFLICT);
      }
      try {
        refund = await this.payment.refundErrandOrder(id, `关单审核通过：${order.closeReason ?? ''}`);
      } catch (e) {
        this.logger.error(
          `errand close-review refund failed order=${id}: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      await this.safeNotify(
        order.authorId,
        NotificationType.ERRAND_CLOSE,
        '跑腿 · 关单审核结果',
        `关闭订单申请已通过，订单已取消${refund && (refund.refundStatus === 'SUCCESS' || refund.status === 'REFUNDED' || refund.status === 'CLOSED') ? '，支付金额原路退回' : '，退款处理中，请留意到账通知'}`,
        id,
      );
      if (order.runnerId) {
        await this.safeNotify(
          order.runnerId,
          NotificationType.ERRAND_CLOSE,
          '跑腿 · 关单审核结果',
          '关闭订单申请已通过，订单已取消',
          id,
        );
      }
    } else {
      const restore = order.closePrevState ?? ErrandState.DELIVERING;
      const claimed = await this.prisma.errandOrder.updateMany({
        where: { id, state: ErrandState.CLOSE_AUDIT },
        data: { state: restore, closePrevState: null, closeReviewNote: note },
      });
      if (claimed.count !== 1) {
        throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单状态已变更，请刷新后重试', HttpStatus.CONFLICT);
      }
      const content = '关闭订单申请被驳回，订单恢复履约';
      await this.safeNotify(order.authorId, NotificationType.ERRAND_CLOSE, '跑腿 · 关单审核结果', content, id);
      if (order.runnerId) {
        await this.safeNotify(order.runnerId, NotificationType.ERRAND_CLOSE, '跑腿 · 关单审核结果', content, id);
      }
    }
    await this.access.audit(access, 'errand.order.close_review', 'errand_order', id, {
      approve: dto.approve,
      note,
      closeReason: order.closeReason,
    });
    const fresh = await this.prisma.errandOrder.findUniqueOrThrow({ where: { id } });
    const profiles = await this.fetchProfiles([fresh]);
    return {
      ...this.toAdminOrderVo(fresh, profiles, true),
      refundStatus: refund?.status ?? null,
      refundDetailStatus: refund?.refundStatus ?? null,
    };
  }

  // ===== 跑者 =====

  async listRunners(query: ListAdminErrandRunnersDto) {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
    const where: Prisma.ErrandRunnerWhereInput = {};
    if (query.status) where.status = query.status as Prisma.ErrandRunnerWhereInput['status'];
    if (query.keyword?.trim()) {
      const kw = query.keyword.trim();
      where.OR = [
        { realName: { contains: kw, mode: 'insensitive' } },
        { phone: { contains: kw } },
        { studentNo: { contains: kw, mode: 'insensitive' } },
        { userId: kw },
      ];
    }
    const [total, rows] = await Promise.all([
      this.prisma.errandRunner.count({ where }),
      this.prisma.errandRunner.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    const userIds = rows.map((row) => row.userId);
    const users = userIds.length > 0
      ? await this.prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, nickname: true, avatarUrl: true },
        })
      : [];
    const userMap = new Map(users.map((u) => [u.id, u]));
    return {
      list: rows.map((row) => ({
        ...this.toRunnerVo(row),
        user: userMap.get(row.userId) ?? { id: row.userId, nickname: '', avatarUrl: null },
      })),
      total,
      page,
      pageSize,
    };
  }

  async reviewRunner(access: AdminAccessContext, runnerId: string, dto: ReviewErrandRunnerDto) {
    const runner = await this.prisma.errandRunner.findUnique({ where: { id: runnerId } });
    if (!runner) throw new BizException(ERRAND_ERR.NOT_RUNNER, '跑者不存在', HttpStatus.NOT_FOUND);
    if ((dto.action === 'APPROVE' || dto.action === 'ENABLE')
      && runner.agreementVersion !== ERRAND_AGREEMENT_VERSION) {
      throw new BizException(
        ERRAND_ERR.AGREEMENT_OUTDATED,
        '该跑者同意的协议版本已过期，需重新提交申请',
        HttpStatus.CONFLICT,
      );
    }
    const note = dto.note?.trim() || null;
    let data: Prisma.ErrandRunnerUpdateInput;
    let title: string;
    let content: string;
    switch (dto.action) {
      case 'APPROVE':
      case 'ENABLE':
        data = { status: 'APPROVED', enabled: true, reviewNote: note };
        title = '跑腿 · 接单资格已通过';
        content = '你的跑腿接单资格已启用，可以开始接单啦';
        break;
      case 'REJECT':
        data = { status: 'REJECTED', enabled: false, reviewNote: note };
        title = '跑腿 · 接单资格未通过';
        content = note ? `你的跑腿接单申请未通过：${note}` : '你的跑腿接单申请未通过';
        break;
      default:
        data = { status: 'DISABLED', enabled: false, reviewNote: note };
        title = '跑腿 · 接单资格已停用';
        content = note ? `你的跑腿接单资格已被停用：${note}` : '你的跑腿接单资格已被停用';
        break;
    }
    const updated = await this.prisma.errandRunner.update({ where: { id: runnerId }, data });
    await this.access.audit(access, 'errand.runner.review', 'errand_runner', runnerId, {
      action: dto.action,
      note,
      userId: runner.userId,
    });
    await this.safeNotify(runner.userId, NotificationType.ERRAND_RUNNER_REVIEW, title, content, runnerId, 'errand_runner');
    return this.toRunnerVo(updated);
  }

  // ===== 计价规则 =====

  async getPricing() {
    return this.pricing.getRules();
  }

  async updatePricing(access: AdminAccessContext, input: unknown) {
    const rules = await this.pricing.saveRules(input, access.openid);
    await this.access.audit(access, 'errand.pricing.update', 'errand_pricing', 'errand.pricing', {
      rules: rules as unknown as Prisma.InputJsonValue,
    });
    return rules;
  }

  // ===== 私有辅助 =====

  private async safeNotify(
    userId: string,
    type: string,
    title: string,
    content: string,
    targetId: string,
    targetType = 'errand_order',
  ): Promise<void> {
    try {
      await this.notification.create({ userId, type, title, content, targetType, targetId });
    } catch (e) {
      this.logger.warn(`errand admin notify failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async fetchProfiles(rows: ErrandOrder[]) {
    const ids = new Set<string>();
    for (const row of rows) {
      ids.add(row.authorId);
      if (row.runnerId) ids.add(row.runnerId);
    }
    if (ids.size === 0) return new Map<string, { id: string; nickname: string; avatarUrl: string | null }>();
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, nickname: true, avatarUrl: true },
    });
    return new Map(users.map((u) => [u.id, u]));
  }

  private toAdminOrderVo(
    order: ErrandOrder,
    profiles: Map<string, { id: string; nickname: string; avatarUrl: string | null }>,
    full: boolean,
  ) {
    const base = {
      id: order.id,
      orderNo: order.orderNo,
      type: order.type,
      typeText: ERRAND_TYPE_TEXT[order.type],
      state: order.state,
      stateText: ERRAND_STATE_TEXT[order.state],
      stateCode: ERRAND_STATE_CODE[order.state],
      authorId: order.authorId,
      runnerId: order.runnerId,
      author: profiles.get(order.authorId) ?? null,
      runner: order.runnerId ? (profiles.get(order.runnerId) ?? null) : null,
      cargo: order.cargo ?? null,
      deliveryRequirement: order.deliveryRequirement ?? null,
      startPoint: order.startPoint ?? null,
      endPoint: order.endPoint ?? null,
      amount: formatMoney(order.amount),
      bounty: formatMoney(order.bounty),
      summary: order.summary,
      expireAt: order.expireAt?.toISOString() ?? null,
      takenAt: order.takenAt?.toISOString() ?? null,
      finishTime: order.finishTime?.toISOString() ?? null,
      cancelReason: order.cancelReason,
      closeReason: order.closeReason,
      takenDownAt: order.takenDownAt?.toISOString() ?? null,
      takenDownReason: order.takenDownReason,
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
    };
    if (!full) return base;
    return {
      ...base,
      runnerIncome: formatMoney(order.runnerIncome),
      pricing: order.pricing ?? null,
      remark: order.remark,
      privateInfo: order.privateInfo ?? null,
      expiredHour: order.expiredHour,
      paidAt: order.paidAt?.toISOString() ?? null,
      pickUpImage: order.pickUpImage,
      pickUpTime: order.pickUpTime?.toISOString() ?? null,
      deliveryImage: order.deliveryImage,
      deliveryTime: order.deliveryTime?.toISOString() ?? null,
      cancelTime: order.cancelTime?.toISOString() ?? null,
      closeImage: order.closeImage,
      closePrevState: order.closePrevState,
      closedBy: order.closedBy,
      closeReviewNote: order.closeReviewNote,
      paymentOrderId: order.paymentOrderId,
      settled: order.settled,
      settledAt: order.settledAt?.toISOString() ?? null,
      takenDownBy: order.takenDownBy,
    };
  }

  private toRunnerVo(row: ErrandRunner) {
    return {
      id: row.id,
      userId: row.userId,
      realName: row.realName,
      phone: row.phone,
      studentNo: row.studentNo,
      status: row.status,
      enabled: row.enabled,
      agreementVersion: row.agreementVersion,
      agreementOutdated: row.agreementVersion !== ERRAND_AGREEMENT_VERSION,
      agreedAt: row.agreedAt.toISOString(),
      reviewNote: row.reviewNote,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
