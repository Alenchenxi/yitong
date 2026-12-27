import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import {
  ErrandState,
  JobDuration,
  MerchantStatus,
  JobPostStatus,
  PayChannel,
  PayScene,
  PayStatus,
  PostStatus,
  PostVisibility,
  type PaymentOrder,
  type PublicationScope,
} from '@prisma/client';
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { WxPayService, type WxPayNotifyData, type WxPayParams, type WxRefundNotifyData } from '../../common/wx/wx-pay.service';
import { WxXPayService } from '../../common/wx/wx-xpay.service';
import { XpayPropSyncService, xpayPropIdFor } from './xpay-prop-sync.service';
import { NotificationService, NotificationType } from '../notification/notification.service';
import { BoostService, type BoostTargetType } from '../boost/boost.service';
import { ConfessionService } from '../confession/confession.service';
import { PublicationPolicyService } from '../publication/publication-policy.service';
import type { CreateBoostOrderDto } from './dto/boost.dto';
import type { CreateRewardOrderDto } from './dto/reward.dto';
import type { CreateBottleRechargeDto } from './dto/bottle.dto';
import type { PublishJobDto } from './dto/payment.dto';
import { creditRechargePackageTx, reverseRechargeTx } from '../drift-bottle/bottle-wallet.util';
import { MEMBER_ERROR_CODES } from '../member/member.constants';
import type { CreateMemberVipOrderDto } from '../member/member.dto';
import { applyMemberVipTx, reverseMemberRenewTx, reverseMemberVipTx } from '../member/member.util';

// 错误码 5xxxx 支付段（API §3）：50001 订单不存在 / 50002 订单已完成或无效 / 50003 金额不匹配 / 50004 单价未配置 / 50005 退款不可用 / 50006 推广档位不存在或已下架 / 50007 内容不可推广 / 50008 新道具未生效（对用户提示「当前支付人数过多，请稍后重试」）/ 50009 赞赏档位不存在或已下架（P0-32）/ 50010 赞赏不可自助退款（P0-32 返工：产品拍板「赞赏不可退」）/ 50011 人民币赞赏已下线（P7：改用人品赞赏）
export const REWARD_DISCONTINUED_CODE = 50011;
export const REWARD_DISCONTINUED_MESSAGE = '人民币赞赏已下线，请使用校园豆赞赏';

// 岗位付费发布道具 ID 不再静态映射，由 XpayPropSyncService 按价格动态生成（jp_d30_p9000，价格编码进 ID）。
// 管理端改价后自动上传+发布新道具；微信侧约 10~15 分钟生效，期间下单抛 50008（提示「当前支付人数过多，请稍后重试」）。
// 详见 xpay-prop-sync.service.ts。

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly wxPay: WxPayService,
    private readonly wxXPay: WxXPayService,
    private readonly xpayPropSync: XpayPropSyncService,
    private readonly notification: NotificationService,
    private readonly boost: BoostService,
    private readonly confession: ConfessionService,
    @Optional() private readonly publication?: PublicationPolicyService,
  ) {}

  private get publicationPolicy(): PublicationPolicyService {
    return this.publication ?? new PublicationPolicyService(this.prisma);
  }

  // ===== 兼职付费发布（JOB_PUBLISH）=====

  // 免支付发岗公共流程：建 waived 订单 → 直接履约（PAID + 岗位直发），响应结构同付费下单。
  // P2-75 后仅适用一类身份：平台管理员（AdminUser + adminType.isPlatform，任意圈子全免）；
  // 圈子管理员/圈主（原 P2-64/70/71 的圈内角色与管理端授权免付）改为与普通商家一致走正常付费流程。
  // 前端发布页凭本响应 jobPostStatus=PUBLISHED 直接提示发布成功，否则进支付页。
  private async fulfillWaivedJobPublishOrder(
    merchantId: string,
    jobPostId: string,
    duration: JobDuration,
    price: Prisma.Decimal,
    waivedBy: string,
  ) {
    const order = await this.prisma.paymentOrder.create({
      data: {
        scene: PayScene.JOB_PUBLISH,
        channel: PayChannel.XPAY,
        merchantId,
        jobPostId,
        duration,
        amount: price,
        status: PayStatus.PENDING,
        waived: true,
      },
    });
    await this.fulfillOrder(order.id);
    const done = await this.prisma.paymentOrder.findUniqueOrThrow({ where: { id: order.id } });
    this.logger.log(`${waivedBy}免支付发岗: order=${order.id} job=${jobPostId}`);
    return {
      orderId: order.id,
      amount: done.amount.toString(),
      status: done.status,
      jobPostId,
      jobPostStatus: JobPostStatus.PUBLISHED,
      virtualPayParams: null,
      wxPayParams: null,
      waived: true,
    };
  }

  // 付费发布：按 PricingConfig 计价下单。金额服务端算，不信前端。
  // - 凭证齐全（isReady）：虚拟支付道具直购下单，返回 virtualPayParams 供前端 wx.requestVirtualPayment；
  //   订单留 PENDING，等消息推送发货回调（xpay_goods_deliver_notify）或前端支付成功后的 sync 兜底对账置 PAID。
  // - 凭证缺失 + dev：mock 支付自动完成（置 PAID）。
  // - 凭证缺失 + prod：抛 90003。
  async createJobPublishOrder(merchantUid: string, dto: PublishJobDto) {
    const merchant = await this.prisma.merchant.findUnique({ where: { userId: merchantUid } });
    if (!merchant) throw new BizException(60002, '未入驻商家', HttpStatus.NOT_FOUND);
    if (merchant.status !== MerchantStatus.APPROVED) throw new BizException(60003, '商家资质未审核通过', HttpStatus.FORBIDDEN);

    const post = await this.prisma.jobPost.findUnique({ where: { id: dto.jobPostId } });
    if (!post) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    if (post.merchantId !== merchant.id) {
      throw new BizException(10003, '无权操作该岗位', HttpStatus.FORBIDDEN);
    }
    await this.publicationPolicy.assertOwnerCanManage(merchantUid, post.publisherScope);
    await this.publicationPolicy.assertCommunityInteractionAllowed(merchantUid, post.communityId);
    if (post.status !== JobPostStatus.PENDING) {
      throw new BizException(50002, '岗位已发布或已下架，无需再次付费', HttpStatus.CONFLICT);
    }

    // P2-74 有效期内已发布过的岗位（编辑回退）：重新发布免付费，不得再生成付费订单
    //（防旧入口/脏状态重复收费）；免费重发走 POST /job-posts/:id/publish。
    if (post.publishedAt && (post.expireAt === null || post.expireAt.getTime() > Date.now())) {
      throw new BizException(
        40004,
        '该岗位在有效期内重新发布免付费，请直接点击发布',
        HttpStatus.CONFLICT,
      );
    }

    const pricing = await this.prisma.pricingConfig.findUnique({ where: { duration: dto.duration } });
    if (!pricing) throw new BizException(50004, '该档位单价未配置', HttpStatus.CONFLICT);

    // 免支付发岗（P2-75 收敛为一类身份）：平台管理员任意圈子全免，校验流程照走，
    // 不进支付页，订单直接 PAID + 岗位直发。判定必须用 AdminUser + adminType.isPlatform
    //（与 publication-policy.isPlatformUser 同口径）——不能用 user_roles.role=ADMIN：
    // createAdmin 给圈子管理员建档时同样写该角色，误判会导致圈子管理员全圈子免支付。
    if (await this.publicationPolicy.isPlatformUser(merchantUid)) {
      return this.fulfillWaivedJobPublishOrder(merchant.id, post.id, dto.duration, pricing.price, '平台管理员');
    }

    // 道具守卫：改价后新道具未在微信支付网关生效（约10~15分钟）时抛 50008（提示「当前支付人数过多，请稍后重试」），顺带触发同步重试
    const propId = this.wxXPay.isReady() ? this.xpayPropSync.assertPropReadyOrThrow(pricing) : '';

    const pendingWhere = {
      scene: PayScene.JOB_PUBLISH,
      merchantId: merchant.id,
      jobPostId: post.id,
      duration: dto.duration,
      status: PayStatus.PENDING,
    } as const;
    let order = await this.prisma.paymentOrder.findFirst({
      where: pendingWhere,
      orderBy: { createdAt: 'desc' },
    });
    if (!order) {
      try {
        order = await this.prisma.paymentOrder.create({
          data: {
            scene: PayScene.JOB_PUBLISH,
            channel: PayChannel.XPAY,
            merchantId: merchant.id,
            jobPostId: post.id,
            duration: dto.duration,
            amount: pricing.price,
            status: PayStatus.PENDING,
          },
        });
      } catch (error) {
        if (!this.isUniqueConstraintError(error)) throw error;
        order = await this.prisma.paymentOrder.findFirst({
          where: pendingWhere,
          orderBy: { createdAt: 'desc' },
        });
        if (!order) throw error;
      }
    }
    // dev mock：直接完成（是否 mock 只看虚拟支付凭证，与 V3 凭证无关）
    if (!this.wxXPay.isReady()) {
      if (process.env.NODE_ENV === 'production') {
        throw new BizException(90003, '微信虚拟支付凭证未配置，无法发起支付', HttpStatus.SERVICE_UNAVAILABLE);
      }
      this.logger.warn('dev mode: mock pay & publish (xpay)');
      await this.fulfillOrder(order.id);
      const refreshed = await this.prisma.paymentOrder.findUnique({ where: { id: order.id } });
      return {
        orderId: order.id,
        amount: refreshed!.amount.toString(),
        status: refreshed!.status,
        jobPostId: post.id,
        jobPostStatus: JobPostStatus.PUBLISHED,
        virtualPayParams: null,
        wxPayParams: null,
      };
    }

    // 真实虚拟支付（道具直购）：三要素由后端算好，前端原样透传 wx.requestVirtualPayment（禁止重新序列化 signData）
    const user = await this.prisma.user.findUnique({
      where: { id: merchantUid },
      select: { openid: true, sessionKey: true },
    });
    if (!user?.openid) {
      throw new BizException(90003, '商家 openid 缺失，无法发起微信支付', HttpStatus.SERVICE_UNAVAILABLE);
    }
    if (!user.sessionKey) {
      // session_key 过期/缺失：用户态签名会验签失败，引导用户重新进入小程序刷新登录态
      throw new BizException(90003, '微信登录态已过期，请退出小程序重新进入后再支付', HttpStatus.SERVICE_UNAVAILABLE);
    }
    const amountInFen = Math.round(Number(order.amount.toString()) * 100);
    const virtualPayParams = this.wxXPay.buildGoodsPayParams({
      outTradeNo: order.id,
      goodsPriceFen: amountInFen,
      productId: propId,
      sessionKey: user.sessionKey,
    });
    return {
      orderId: order.id,
      amount: order.amount.toString(),
      status: PayStatus.PENDING,
      jobPostId: post.id,
      jobPostStatus: JobPostStatus.PENDING,
      virtualPayParams,
      wxPayParams: null,
    };
  }

  // 发布岗位单价预览（D30/D90）：商家支付页展示用，金额服务端按 PricingConfig 算，不下单
  async getJobPublishPricing() {
    const list = await this.prisma.pricingConfig.findMany();
    return list.map((p) => ({ duration: p.duration, price: p.price.toString() }));
  }

  // ===== P22-04 跑腿悬赏（ERRAND）：发单即付款托管 / 取消退款 / 确认后由 errand 模块结算给跑者钱包 =====

  // 跑腿支付可用性预检：生产缺凭证 fail-closed（在创建跑腿单前调用，避免留下无法支付的脏单）
  assertErrandPaymentAvailable(): void {
    if (!this.wxPay.isReady() && process.env.NODE_ENV === 'production') {
      throw new BizException(90003, '微信支付凭证未配置，无法发起支付', HttpStatus.SERVICE_UNAVAILABLE);
    }
  }

  // 发单支付：创建 ERRAND 场景 PaymentOrder（V3 JSAPI）；dev 缺凭证 mock 直接置 PAID 并履约（待接单）
  async createErrandPaymentOrder(params: {
    userId: string;
    errandOrderId: string;
    amount: Prisma.Decimal | string | number;
  }): Promise<{ paymentOrderId: string; mockPaid: boolean; wxPayParams: WxPayParams | null }> {
    this.assertErrandPaymentAvailable();
    const amount = new Prisma.Decimal(params.amount);
    let payment = await this.prisma.paymentOrder.findFirst({
      where: {
        scene: PayScene.ERRAND,
        errandOrderId: params.errandOrderId,
        status: PayStatus.PENDING,
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!payment) {
      payment = await this.prisma.paymentOrder.create({
        data: {
          scene: PayScene.ERRAND,
          channel: PayChannel.WXPAY_V3,
          userId: params.userId,
          errandOrderId: params.errandOrderId,
          amount,
          status: PayStatus.PENDING,
        },
      });
    }
    if (!this.wxPay.isReady()) {
      this.logger.warn('dev mode: mock pay & errand');
      await this.fulfillOrder(payment.id);
      return { paymentOrderId: payment.id, mockPaid: true, wxPayParams: null };
    }
    const wxPayParams = await this.createErrandJsapiParams(payment, params.userId);
    return { paymentOrderId: payment.id, mockPaid: false, wxPayParams };
  }

  // 待支付跑腿单再次拉起支付（逆向 getPayId）：dev mock 直接支付成功；真实走 V3 JSAPI 预下单
  async payErrandOrder(
    userId: string,
    errandOrderId: string,
  ): Promise<{ paymentOrderId: string; mockPaid: boolean; wxPayParams: WxPayParams | null }> {
    const payment = await this.prisma.paymentOrder.findFirst({
      where: { scene: PayScene.ERRAND, errandOrderId, userId },
      orderBy: { createdAt: 'desc' },
    });
    if (!payment) throw new BizException(50001, '订单不存在', HttpStatus.NOT_FOUND);
    if (payment.status === PayStatus.PAID) {
      return { paymentOrderId: payment.id, mockPaid: false, wxPayParams: null };
    }
    if (payment.status !== PayStatus.PENDING) {
      throw new BizException(50002, '订单已关闭或已退款，请重新下单', HttpStatus.CONFLICT);
    }
    if (!this.wxPay.isReady()) {
      if (process.env.NODE_ENV === 'production') {
        throw new BizException(90003, '微信支付凭证未配置，无法发起支付', HttpStatus.SERVICE_UNAVAILABLE);
      }
      this.logger.warn('dev mode: mock pay & errand');
      await this.fulfillOrder(payment.id);
      return { paymentOrderId: payment.id, mockPaid: true, wxPayParams: null };
    }
    const wxPayParams = await this.createErrandJsapiParams(payment, userId);
    return { paymentOrderId: payment.id, mockPaid: false, wxPayParams };
  }

  // 跑腿订单退款（取消 / 超时未接单 / 管理端下架 / 关单审核通过）：
  // - 未支付（PENDING）：关闭支付单；已支付（PAID）：dev mock 直接 REFUNDED / 真实走 V3 退款（PROCESSING 等回调）
  // - 幂等：已 REFUNDED/REFUNDING/CLOSED 直接返回当前状态
  async refundErrandOrder(
    errandOrderId: string,
    reason: string,
  ): Promise<{ status: PayStatus | 'NONE'; refundStatus: string | null }> {
    const order = await this.prisma.paymentOrder.findFirst({
      where: { scene: PayScene.ERRAND, errandOrderId },
      orderBy: { createdAt: 'desc' },
    });
    if (!order) return { status: 'NONE', refundStatus: null };
    if (order.status === PayStatus.CLOSED) {
      return { status: PayStatus.CLOSED, refundStatus: order.refundStatus };
    }
    if (order.status === PayStatus.PENDING) {
      return this.closePendingErrandPayment(order, reason);
    }
    if (order.status === PayStatus.REFUNDED || order.status === PayStatus.REFUNDING) {
      return { status: order.status, refundStatus: order.refundStatus };
    }
    if (!this.isChannelReady(order)) {
      if (process.env.NODE_ENV === 'production') {
        throw new BizException(90003, '微信支付凭证未配置', HttpStatus.SERVICE_UNAVAILABLE);
      }
      const refundedAt = new Date();
      const updated = await this.prisma.$transaction(async (tx) => {
        await this.lockJobPostBeforeOrderMutation(tx, order);
        const claimed = await tx.paymentOrder.updateMany({
          where: { id: order.id, status: PayStatus.PAID },
          data: { status: PayStatus.REFUNDED, refundedAt, refundReason: reason, refundStatus: 'SUCCESS' },
        });
        if (claimed.count !== 1) {
          const current = await tx.paymentOrder.findUnique({ where: { id: order.id } });
          return current ?? { ...order, status: PayStatus.REFUNDED, refundStatus: 'SUCCESS' };
        }
        if (order.fulfillmentApplied) await this.applyRefundSideEffects(order, tx);
        return { ...order, status: PayStatus.REFUNDED, refundStatus: 'SUCCESS' };
      });
      this.logger.warn(`dev mode: mock refund errand order ${errandOrderId}`);
      return { status: updated.status, refundStatus: updated.refundStatus ?? 'SUCCESS' };
    }
    let channelRefund: { refundId: string; status: string };
    try {
      channelRefund = await this.startChannelRefund(order, `${order.id}_R1`, reason);
    } catch (e) {
      // 通道退款异常：保留 PAID 并进入 REQUIRED 重试队列，避免无重试/静默丢失
      await this.prisma.paymentOrder.updateMany({
        where: { id: order.id, status: PayStatus.PAID },
        data: {
          refundStatus: 'REQUIRED',
          refundReason: reason,
          refundRetryAt: new Date(),
          refundAttempt: { increment: 1 },
        },
      });
      this.logger.error(`errand refund channel failed order=${order.id}: ${e instanceof Error ? e.message : String(e)}`);
      return { status: PayStatus.PAID, refundStatus: 'REQUIRED' };
    }
    const { refundId, status } = channelRefund;
    if (status === 'SUCCESS') {
      await this.prisma.$transaction(async (tx) => {
        await this.lockJobPostBeforeOrderMutation(tx, order);
        const claimed = await tx.paymentOrder.updateMany({
          where: { id: order.id, status: PayStatus.PAID },
          data: {
            status: PayStatus.REFUNDED,
            refundedAt: new Date(),
            refundReason: reason,
            refundStatus: 'SUCCESS',
            wxRefundId: refundId,
          },
        });
        if (claimed.count === 1 && order.fulfillmentApplied) {
          await this.applyRefundSideEffects(order, tx);
        }
      });
      return { status: PayStatus.REFUNDED, refundStatus: 'SUCCESS' };
    }
    if (status === 'PROCESSING') {
      await this.prisma.paymentOrder.updateMany({
        where: { id: order.id, status: PayStatus.PAID },
        data: {
          status: PayStatus.REFUNDING,
          refundReason: reason,
          refundStatus: status,
          wxRefundId: refundId,
        },
      });
      return { status: PayStatus.REFUNDING, refundStatus: status };
    }
    // 通道返回非成功/处理中状态（如 ABNORMAL）：进入 REQUIRED 重试队列而非静默结束
    await this.prisma.paymentOrder.updateMany({
      where: { id: order.id, status: PayStatus.PAID },
      data: {
        refundReason: reason,
        refundStatus: 'REQUIRED',
        refundRetryAt: new Date(),
        refundAttempt: { increment: 1 },
        ...(refundId ? { wxRefundId: refundId } : {}),
      },
    });
    return { status: PayStatus.PAID, refundStatus: 'REQUIRED' };
  }

  // PENDING 支付单关闭（跑腿取消/超时/下架/关单审核）：
  // 真实 V3 通道先调微信关单成功再本地置 CLOSED；关单失败不本地关闭，标记 refundStatus=CLOSE_REQUIRED
  // + refundRetryAt 交给定时任务重试，避免「本地已关闭但微信侧仍可支付」造成丢钱/对账不一致。
  private async closePendingErrandPayment(
    order: PaymentOrder,
    reason: string,
  ): Promise<{ status: PayStatus; refundStatus: string | null }> {
    if (!(this.wxPay.isReady() && order.channel === PayChannel.WXPAY_V3)) {
      // dev mock（或非 V3 通道）：保持原本地关闭行为
      await this.prisma.paymentOrder.updateMany({
        where: { id: order.id, status: PayStatus.PENDING },
        data: { status: PayStatus.CLOSED, refundReason: reason },
      });
      return { status: PayStatus.CLOSED, refundStatus: order.refundStatus };
    }
    try {
      await this.wxPay.closeOrder(order.id);
    } catch (e) {
      await this.prisma.paymentOrder.updateMany({
        where: { id: order.id, status: PayStatus.PENDING },
        data: {
          refundStatus: 'CLOSE_REQUIRED',
          refundReason: reason,
          refundRetryAt: new Date(),
        },
      });
      this.logger.error(
        `errand close payment failed order=${order.id}: ${e instanceof Error ? e.message : String(e)}`,
      );
      return { status: PayStatus.PENDING, refundStatus: 'CLOSE_REQUIRED' };
    }
    const closed = await this.prisma.paymentOrder.updateMany({
      where: { id: order.id, status: PayStatus.PENDING },
      data: { status: PayStatus.CLOSED, refundReason: reason },
    });
    if (closed.count === 1) {
      return { status: PayStatus.CLOSED, refundStatus: order.refundStatus };
    }
    const current = await this.prisma.paymentOrder.findUnique({
      where: { id: order.id },
      select: { status: true, refundStatus: true },
    });
    return {
      status: current?.status ?? PayStatus.CLOSED,
      refundStatus: current?.refundStatus ?? null,
    };
  }

  // 关单失败重试队列（PENDING + CLOSE_REQUIRED）：成功则本地置 CLOSED；遇到 ORDERPAID 竞态则查单补处理
  @Cron('20 */5 * * * *')
  async retryPendingCloseOrders(): Promise<void> {
    if (!this.wxPay.isReady()) return;
    const orders = await this.prisma.paymentOrder.findMany({
      where: {
        status: PayStatus.PENDING,
        refundStatus: 'CLOSE_REQUIRED',
        refundRetryAt: { lte: new Date() },
      },
      orderBy: [{ refundRetryAt: 'asc' }, { createdAt: 'asc' }],
      take: 20,
      select: { id: true },
    });
    for (const row of orders) {
      try {
        await this.retryPendingCloseOrder(row.id);
      } catch (e) {
        this.logger.error(
          `pending close retry failed for ${row.id}: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
  }

  private async retryPendingCloseOrder(orderId: string): Promise<PayStatus | null> {
    const order = await this.prisma.paymentOrder.findUnique({ where: { id: orderId } });
    if (!order || order.status !== PayStatus.PENDING || order.refundStatus !== 'CLOSE_REQUIRED') {
      return null;
    }
    try {
      await this.wxPay.closeOrder(order.id);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (message.includes('ORDERPAID')) {
        // 关单前用户已付款（关单竞态）：查单确认后按正常支付/履约失败自动退款链路收敛
        const lateStatus = await this.resolveLatePaidOnPendingOrder(order);
        if (lateStatus) return lateStatus;
      }
      await this.prisma.paymentOrder.updateMany({
        where: { id: order.id, status: PayStatus.PENDING, refundStatus: 'CLOSE_REQUIRED' },
        data: { refundRetryAt: new Date(Date.now() + 5 * 60_000) },
      });
      throw e;
    }
    const closed = await this.prisma.paymentOrder.updateMany({
      where: { id: order.id, status: PayStatus.PENDING },
      data: { status: PayStatus.CLOSED, refundStatus: null },
    });
    if (closed.count !== 1) {
      const current = await this.prisma.paymentOrder.findUnique({
        where: { id: order.id },
        select: { status: true },
      });
      return current?.status ?? null;
    }
    return PayStatus.CLOSED;
  }

  private async resolveLatePaidOnPendingOrder(order: PaymentOrder): Promise<PayStatus | null> {
    try {
      const { transactionId, tradeState } = await this.wxPay.queryOrder(order.id);
      if (tradeState !== 'SUCCESS') return null;
      try {
        await this.fulfillOrder(order.id, transactionId);
        return PayStatus.PAID;
      } catch (e) {
        if (!(e instanceof BizException)) throw e;
        return this.recordPaidFulfillmentFailure(order.id, transactionId, e);
      }
    } catch (e) {
      this.logger.warn(
        `resolve late paid order failed order=${order.id}: ${e instanceof Error ? e.message : String(e)}`,
      );
      return null;
    }
  }

  private async createErrandJsapiParams(order: PaymentOrder, userId: string): Promise<WxPayParams> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { openid: true },
    });
    if (!user?.openid) {
      throw new BizException(90003, '用户 openid 缺失，无法发起微信支付', HttpStatus.SERVICE_UNAVAILABLE);
    }
    const notifyUrl = this.config.get<string>('WX_PAY_NOTIFY_URL') ?? '';
    if (!notifyUrl) {
      throw new BizException(90003, '微信支付回调地址未配置', HttpStatus.SERVICE_UNAVAILABLE);
    }
    const amountInFen = Math.round(Number(order.amount.toString()) * 100);
    const { prepayId, wxPayParams } = await this.wxPay.createJsapiOrder({
      outTradeNo: order.id,
      amountInFen,
      description: '跑腿悬赏订单支付',
      openid: user.openid,
      notifyUrl,
    });
    await this.prisma.paymentOrder.update({
      where: { id: order.id },
      data: { wxPrepayId: prepayId },
    });
    return wxPayParams;
  }

  // ===== 内容推广（POST_BOOST / ANON_POST_BOOST）=====

  // 付费提升曝光：按 BoostPlan 档位计价下单。金额服务端按 plan.price 算，不信前端。
  // 树洞匿名红线：真实用户用 access token 付费（微信支付需 openid），订单记真实 userId（后台可追溯），
  // AnonymousPost 表保持 0 真实 uid，仅校验 AnonymousProfile.userId ↔ anonId 归属。
  async createBoostOrder(uid: string, dto: CreateBoostOrderDto) {
    const plan = await this.boost.getPlan(dto.planCode); // 50006 缺失/下架

    // 归属 + 可推广校验
    let postId: string | null = null;
    let anonPostId: string | null = null;
    if (dto.targetType === 'post') {
      const post = await this.prisma.post.findUnique({ where: { id: dto.targetId } });
      if (!post || post.authorId !== uid) {
        throw new BizException(10003, '无权推广该内容', HttpStatus.FORBIDDEN);
      }
      await this.publicationPolicy.assertOwnerCanManage(uid, post.publisherScope);
      await this.publicationPolicy.assertCommunityInteractionAllowed(uid, post.communityId);
      if (post.status !== PostStatus.APPROVED || post.visibility !== PostVisibility.PUBLIC || post.deletedAt) {
        throw new BizException(50007, '该内容当前不可推广', HttpStatus.CONFLICT);
      }
      postId = post.id;
    } else {
      const profile = await this.prisma.anonymousProfile.findFirst({ where: { userId: uid } });
      const anonPost = await this.prisma.anonymousPost.findUnique({ where: { id: dto.targetId } });
      if (!anonPost || !profile || anonPost.anonId !== profile.anonId) {
        throw new BizException(10003, '无权推广该内容', HttpStatus.FORBIDDEN);
      }
      await this.publicationPolicy.assertOwnerCanManage(uid, anonPost.publisherScope);
      await this.publicationPolicy.assertCommunityInteractionAllowed(uid, anonPost.communityId);
      if (anonPost.status !== PostStatus.APPROVED) {
        throw new BizException(50007, '该内容当前不可推广', HttpStatus.CONFLICT);
      }
      anonPostId = anonPost.id;
    }

    // 道具守卫：改价后新道具未在微信支付网关生效（约10~15分钟）时抛 50008（提示「当前支付人数过多，请稍后重试」），顺带触发同步重试
    const propId = this.wxXPay.isReady() ? this.xpayPropSync.assertBoostPropReadyOrThrow(plan) : '';

    const pendingWhere = {
      scene: dto.targetType === 'post' ? PayScene.POST_BOOST : PayScene.ANON_POST_BOOST,
      userId: uid,
      postId,
      anonPostId,
      boostPlanId: plan.id,
      status: PayStatus.PENDING,
    } as const;
    let order = await this.prisma.paymentOrder.findFirst({
      where: pendingWhere,
      orderBy: { createdAt: 'desc' },
    });
    if (!order) {
      try {
        order = await this.prisma.paymentOrder.create({
          data: {
            scene: dto.targetType === 'post' ? PayScene.POST_BOOST : PayScene.ANON_POST_BOOST,
            channel: PayChannel.XPAY,
            userId: uid,
            postId,
            anonPostId,
            boostPlanId: plan.id,
            amount: plan.price,
            status: PayStatus.PENDING,
          },
        });
      } catch (error) {
        if (!this.isUniqueConstraintError(error)) throw error;
        order = await this.prisma.paymentOrder.findFirst({
          where: pendingWhere,
          orderBy: { createdAt: 'desc' },
        });
        if (!order) throw error;
      }
    }
    // dev mock：直接完成（是否 mock 只看虚拟支付凭证，与 V3 凭证无关）
    if (!this.wxXPay.isReady()) {
      if (process.env.NODE_ENV === 'production') {
        throw new BizException(90003, '微信虚拟支付凭证未配置，无法发起支付', HttpStatus.SERVICE_UNAVAILABLE);
      }
      this.logger.warn('dev mode: mock pay & boost');
      await this.fulfillOrder(order.id);
      const refreshed = await this.prisma.paymentOrder.findUnique({ where: { id: order.id } });
      const target = await this.getBoostTarget(dto.targetType, dto.targetId);
      return {
        orderId: order.id,
        amount: refreshed!.amount.toString(),
        status: refreshed!.status,
        targetType: dto.targetType,
        targetId: dto.targetId,
        boostUntil: target?.boostUntil?.toISOString() ?? null,
        virtualPayParams: null,
      };
    }

    // 真实虚拟支付（道具直购）：三要素由后端算好，前端原样透传 wx.requestVirtualPayment（禁止重新序列化 signData）
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { openid: true, sessionKey: true },
    });
    if (!user?.openid) {
      throw new BizException(90003, '用户 openid 缺失，无法发起微信支付', HttpStatus.SERVICE_UNAVAILABLE);
    }
    if (!user.sessionKey) {
      // session_key 过期/缺失：用户态签名会验签失败，引导用户重新进入小程序刷新登录态
      throw new BizException(90003, '微信登录态已过期，请退出小程序重新进入后再支付', HttpStatus.SERVICE_UNAVAILABLE);
    }
    const amountInFen = Math.round(Number(order.amount.toString()) * 100);
    const virtualPayParams = this.wxXPay.buildGoodsPayParams({
      outTradeNo: order.id,
      goodsPriceFen: amountInFen,
      productId: propId,
      sessionKey: user.sessionKey,
    });
    return {
      orderId: order.id,
      amount: order.amount.toString(),
      status: PayStatus.PENDING,
      targetType: dto.targetType,
      targetId: dto.targetId,
      boostUntil: null,
      virtualPayParams,
    };
  }

  // ===== P24-03 漂流瓶充值（BOTTLE_RECHARGE）：豆 / 飞行卡 / 会员套餐 =====
  // 虚拟道具直购走 XPAY 虚拟支付（wx.requestVirtualPayment，与内容推广一致）；
  // 凭证缺失 dev 走 mock 直接履约，prod fail-closed 抛 90003；金额按服务端套餐表，不信前端。
  async createBottleRechargeOrder(uid: string, dto: CreateBottleRechargeDto) {
    const pkg = await this.prisma.bottleRechargePackage.findUnique({ where: { code: dto.packageCode } });
    if (!pkg || !pkg.enabled) {
      throw new BizException(50014, '充值套餐不存在或已下架', HttpStatus.NOT_FOUND);
    }
    // P28 道具守卫：真实 XPAY 下单前要求当前档位道具已生效（未 READY 抛 50008 并顺带触发同步重试）
    const propId = this.wxXPay.isReady() ? this.xpayPropSync.assertBottlePropReadyOrThrow(pkg) : '';
    // 改价后旧价 PENDING 单不再复用（置 CLOSED，避免用旧价/旧道具 ID 下单；历史订单保留）
    await this.prisma.paymentOrder.updateMany({
      where: {
        scene: PayScene.BOTTLE_RECHARGE,
        userId: uid,
        bottlePackageCode: pkg.code,
        status: PayStatus.PENDING,
        amount: { not: pkg.price },
      },
      data: { status: PayStatus.CLOSED },
    });
    const pendingWhere = {
      scene: PayScene.BOTTLE_RECHARGE,
      userId: uid,
      bottlePackageCode: pkg.code,
      amount: pkg.price,
      status: PayStatus.PENDING,
    } as const;
    let order = await this.prisma.paymentOrder.findFirst({
      where: pendingWhere,
      orderBy: { createdAt: 'desc' },
    });
    if (!order) {
      try {
        order = await this.prisma.paymentOrder.create({
          data: {
            scene: PayScene.BOTTLE_RECHARGE,
            channel: PayChannel.XPAY,
            userId: uid,
            bottlePackageCode: pkg.code,
            amount: pkg.price,
            status: PayStatus.PENDING,
          },
        });
      } catch (error) {
        if (!this.isUniqueConstraintError(error)) throw error;
        order = await this.prisma.paymentOrder.findFirst({
          where: pendingWhere,
          orderBy: { createdAt: 'desc' },
        });
        if (!order) throw error;
      }
    }
    const base = {
      orderId: order.id,
      amount: order.amount.toString(),
      packageCode: pkg.code,
      packageName: pkg.name,
    };
    // dev mock：直接完成（是否 mock 只看虚拟支付凭证）
    if (!this.wxXPay.isReady()) {
      if (process.env.NODE_ENV === 'production') {
        throw new BizException(90003, '微信虚拟支付凭证未配置，无法发起支付', HttpStatus.SERVICE_UNAVAILABLE);
      }
      this.logger.warn('dev mode: mock pay & bottle recharge');
      await this.fulfillOrder(order.id);
      const refreshed = await this.prisma.paymentOrder.findUnique({ where: { id: order.id } });
      return {
        ...base,
        status: refreshed?.status ?? PayStatus.PAID,
        virtualPayParams: null,
        mock: true,
      };
    }
    // 真实虚拟支付（道具直购）：openid + sessionKey 必须有效
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { openid: true, sessionKey: true },
    });
    if (!user?.openid) {
      throw new BizException(90003, '用户 openid 缺失，无法发起微信支付', HttpStatus.SERVICE_UNAVAILABLE);
    }
    if (!user.sessionKey) {
      throw new BizException(90003, '微信登录态已过期，请退出小程序重新进入后再支付', HttpStatus.SERVICE_UNAVAILABLE);
    }
    const amountInFen = Math.round(Number(order.amount.toString()) * 100);
    const virtualPayParams = this.wxXPay.buildGoodsPayParams({
      outTradeNo: order.id,
      goodsPriceFen: amountInFen,
      productId: propId,
      sessionKey: user.sessionKey,
    });
    return {
      ...base,
      status: PayStatus.PENDING,
      virtualPayParams,
      mock: false,
    };
  }

  // ===== P24-06 会员开通/续费（MEMBER_VIP）：VipPlan 档位 =====
  // 虚拟服务走 XPAY 虚拟支付（与漂流瓶充值同构）；凭证缺失 dev mock 直接履约，prod fail-closed 抛 90003；
  // 金额/天数/赠豆全部按服务端 VipPlan 表，不信前端。
  async createMemberVipOrder(uid: string, dto: CreateMemberVipOrderDto) {
    const plan = await this.prisma.vipPlan.findUnique({ where: { code: dto.planCode } });
    if (!plan || !plan.enabled) {
      throw new BizException(MEMBER_ERROR_CODES.PLAN_NOT_FOUND, '会员档位不存在或已下架', HttpStatus.NOT_FOUND);
    }
    // P28 道具守卫：真实 XPAY 下单前要求当前档位道具已生效（未 READY 抛 50008 并顺带触发同步重试）
    const propId = this.wxXPay.isReady() ? this.xpayPropSync.assertVipPropReadyOrThrow(plan) : '';
    // 改价后旧价 PENDING 单不再复用（置 CLOSED，避免用旧价/旧道具 ID 下单；历史订单保留）
    await this.prisma.paymentOrder.updateMany({
      where: {
        scene: PayScene.MEMBER_VIP,
        userId: uid,
        vipPlanCode: plan.code,
        status: PayStatus.PENDING,
        amount: { not: plan.price },
      },
      data: { status: PayStatus.CLOSED },
    });
    const pendingWhere = {
      scene: PayScene.MEMBER_VIP,
      userId: uid,
      vipPlanCode: plan.code,
      amount: plan.price,
      status: PayStatus.PENDING,
    } as const;
    let order = await this.prisma.paymentOrder.findFirst({
      where: pendingWhere,
      orderBy: { createdAt: 'desc' },
    });
    if (!order) {
      order = await this.prisma.paymentOrder.create({
        data: {
          scene: PayScene.MEMBER_VIP,
          channel: PayChannel.XPAY,
          userId: uid,
          vipPlanCode: plan.code,
          amount: plan.price,
          status: PayStatus.PENDING,
        },
      });
    }
    const base = {
      orderId: order.id,
      amount: order.amount.toString(),
      planCode: plan.code,
      planName: plan.name,
      days: plan.days,
      bonusBeans: plan.bonusBeans,
    };
    // dev mock：直接完成（是否 mock 只看虚拟支付凭证）
    if (!this.wxXPay.isReady()) {
      if (process.env.NODE_ENV === 'production') {
        throw new BizException(90003, '微信虚拟支付凭证未配置，无法发起支付', HttpStatus.SERVICE_UNAVAILABLE);
      }
      this.logger.warn('dev mode: mock pay & member vip');
      await this.fulfillOrder(order.id);
      const refreshed = await this.prisma.paymentOrder.findUnique({ where: { id: order.id } });
      return {
        ...base,
        status: refreshed?.status ?? PayStatus.PAID,
        virtualPayParams: null,
        mock: true,
      };
    }
    // 真实虚拟支付（道具直购）：openid + sessionKey 必须有效
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { openid: true, sessionKey: true },
    });
    if (!user?.openid) {
      throw new BizException(90003, '用户 openid 缺失，无法发起微信支付', HttpStatus.SERVICE_UNAVAILABLE);
    }
    if (!user.sessionKey) {
      throw new BizException(90003, '微信登录态已过期，请退出小程序重新进入后再支付', HttpStatus.SERVICE_UNAVAILABLE);
    }
    const amountInFen = Math.round(Number(order.amount.toString()) * 100);
    const virtualPayParams = this.wxXPay.buildGoodsPayParams({
      outTradeNo: order.id,
      goodsPriceFen: amountInFen,
      productId: propId,
      sessionKey: user.sessionKey,
    });
    return {
      ...base,
      status: PayStatus.PENDING,
      virtualPayParams,
      mock: false,
    };
  }

  // ===== 帖子赞赏（POST_REWARD，P0-32；P7 起人民币赞赏下线，仅保留历史数据与后台档位接口）=====

  // P7：人民币赞赏下线，拒绝所有新单（50011）；历史 PostReward / PaymentOrder 保留不删。
  async createRewardOrder(_uid: string, _postId: string, _dto: CreateRewardOrderDto): Promise<never> {
    throw new BizException(REWARD_DISCONTINUED_CODE, REWARD_DISCONTINUED_MESSAGE, HttpStatus.GONE);
  }

  // P0-32 历史下单实现（P7 下线后不再对外提供新单，保留供追溯/历史单核对）
  private async createRewardOrderLegacy(uid: string, postId: string, dto: CreateRewardOrderDto) {
    // 档位校验（缺失/停用 50009）
    const plan = await this.prisma.rewardPlan.findUnique({ where: { code: dto.planCode } });
    if (!plan || !plan.enabled) {
      throw new BizException(50009, '该赞赏档位不存在或已下架', HttpStatus.NOT_FOUND);
    }

    // 归属 + 可赞赏校验（口径与 createBoostOrder 一致：公开已审核未删帖 + 圈内互动许可；20003 不存在/不可赞赏）
    const post = await this.prisma.post.findUnique({ where: { id: postId } });
    if (!post || post.status !== PostStatus.APPROVED || post.visibility !== PostVisibility.PUBLIC || post.deletedAt) {
      throw new BizException(20003, '帖子不存在', HttpStatus.NOT_FOUND);
    }
    if (post.authorId === uid) {
      throw new BizException(20014, '不能赞赏自己的帖子', HttpStatus.BAD_REQUEST);
    }
    await this.publicationPolicy.assertCommunityInteractionAllowed(uid, post.communityId);

    // 复用同场景同人同帖同金额的 PENDING 订单（防连点重复建单；amount 参与匹配防跨档位错配）
    const pendingWhere = {
      scene: PayScene.POST_REWARD,
      userId: uid,
      postId,
      amount: plan.price,
      status: PayStatus.PENDING,
    } as const;
    let order = await this.prisma.paymentOrder.findFirst({
      where: pendingWhere,
      orderBy: { createdAt: 'desc' },
    });
    if (!order) {
      order = await this.prisma.paymentOrder.create({
        data: {
          scene: PayScene.POST_REWARD,
          channel: PayChannel.WXPAY_V3,
          userId: uid,
          postId,
          amount: plan.price,
          status: PayStatus.PENDING,
        },
      });
    }
    // dev mock：直接完成（是否 mock 只看 V3 通道凭证）
    if (!this.wxPay.isReady()) {
      if (process.env.NODE_ENV === 'production') {
        throw new BizException(90003, '微信支付凭证未配置，无法发起支付', HttpStatus.SERVICE_UNAVAILABLE);
      }
      this.logger.warn('dev mode: mock pay & reward');
      await this.fulfillOrder(order.id);
      const refreshed = await this.prisma.paymentOrder.findUnique({ where: { id: order.id } });
      return {
        orderId: order.id,
        amount: refreshed!.amount.toString(),
        status: refreshed!.status,
        postId,
        wxPayParams: null,
      };
    }

    // 真实 V3 支付（JSAPI）：openid 必须真实（微信支付 payer 校验）；无 sessionKey 依赖（不同于 XPAY 用户态签名）
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { openid: true },
    });
    if (!user?.openid) {
      throw new BizException(90003, '用户 openid 缺失，无法发起微信支付', HttpStatus.SERVICE_UNAVAILABLE);
    }
    const notifyUrl = this.config.get<string>('WX_PAY_NOTIFY_URL') ?? '';
    if (!notifyUrl) {
      throw new BizException(90003, '微信支付回调地址未配置', HttpStatus.SERVICE_UNAVAILABLE);
    }
    const amountInFen = Math.round(Number(order.amount.toString()) * 100);
    const { prepayId, wxPayParams } = await this.wxPay.createJsapiOrder({
      outTradeNo: order.id,
      amountInFen,
      description: `帖子赞赏（${plan.name}）`,
      openid: user.openid,
      notifyUrl,
    });
    await this.prisma.paymentOrder.update({
      where: { id: order.id },
      data: { wxPrepayId: prepayId },
    });
    return {
      orderId: order.id,
      amount: order.amount.toString(),
      status: PayStatus.PENDING,
      postId,
      wxPayParams,
    };
  }

  // 启用中的赞赏档位列表（价格转 string，避免前端精度问题；V3 实付无道具同步延迟，改价即时生效）
  async listRewardPlans() {
    const list = await this.prisma.rewardPlan.findMany({
      where: { enabled: true },
      orderBy: { price: 'asc' },
    });
    return list.map((p) => ({ code: p.code, name: p.name, price: p.price.toString() }));
  }

  // ===== 完成 / 退款（按 scene 分支）=====

  // 完成订单（幂等）：置 PAID + 按场景生效——JOB 岗位 PUBLISHED + expireAt；boost applyBoost（置顶到期时间）。
  async fulfillOrder(orderId: string, wxTransactionId?: string) {
    const order = await this.prisma.paymentOrder.findUnique({ where: { id: orderId } });
    if (!order) throw new BizException(50001, '订单不存在', HttpStatus.NOT_FOUND);
    if (order.status !== PayStatus.PENDING) return; // 已完成，幂等

    if (order.scene === PayScene.JOB_PUBLISH) {
      const merchantId = order.merchantId;
      const jobPostId = order.jobPostId;
      if (!merchantId) {
        throw new BizException(60002, '未入驻商家', HttpStatus.NOT_FOUND);
      }
      if (!jobPostId) {
        throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
      }
      const governedPost = await this.prisma.jobPost.findUnique({
        where: { id: jobPostId },
        select: { publisherScope: true },
      });
      if (!governedPost) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
      const days = order.duration === JobDuration.D90 ? 90 : 30;
      const expireAt = new Date(Date.now() + days * 86_400_000);
      const merchant = await this.prisma.merchant.findUnique({
        where: { id: merchantId },
        select: { userId: true, contactPhone: true, contactWechat: true },
      });
      if (!merchant) {
        throw new BizException(60002, '未入驻商家', HttpStatus.NOT_FOUND);
      }
      const fulfilled = await this.prisma.$transaction(async (tx) => {
        const [lockedPost] = await tx.$queryRawUnsafe<Array<{
          id: string;
          publisherScope: PublicationScope;
          communityId: string;
          publishedAt: Date | null;
        }>>(
          `SELECT "id",
                  "publisher_scope" AS "publisherScope",
                  "community_id" AS "communityId",
                  "published_at" AS "publishedAt"
           FROM "job_posts"
           WHERE "id" = $1
           FOR UPDATE`,
          jobPostId,
        );
        if (!lockedPost) {
          throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
        }
        const claimed = await tx.paymentOrder.updateMany({
          where: { id: orderId, status: PayStatus.PENDING },
          data: {
            status: PayStatus.PAID,
            paidAt: new Date(),
            wxTransactionId: wxTransactionId ?? order.wxTransactionId,
            fulfillmentApplied: true,
          },
        });
        if (claimed.count !== 1) return false;
        await this.publicationPolicy.assertOwnerCanManageInTransaction(
          tx,
          merchant.userId,
          lockedPost.publisherScope,
        );
        await this.publicationPolicy.assertCommunityInteractionAllowedInTransaction(
          tx,
          merchant.userId,
          lockedPost.communityId,
        );
        const published = await tx.jobPost.updateMany({
          where: {
            id: jobPostId,
            status: JobPostStatus.PENDING,
            moderationAuthority: null,
          },
          data: {
            status: JobPostStatus.PUBLISHED,
            expireAt,
            // P2-74 首次发布时间只记第一次（过期后重新付费开新窗口不覆盖）
            publishedAt: lockedPost.publishedAt ?? new Date(),
            contactPhoneSnapshot: merchant.contactPhone,
            contactWechatSnapshot: merchant.contactWechat,
          },
        });
        if (published.count !== 1) {
          throw new BizException(40004, '岗位状态已变更，请刷新后重试', HttpStatus.CONFLICT);
        }
        return true;
      });
      if (!fulfilled) return;
      // 主动通知商家发布成功（PaymentOrder 无 relation，经 jobPost 取 merchant.userId）
      const post = await this.prisma.jobPost.findUnique({
        where: { id: jobPostId },
        include: { merchant: { select: { userId: true } } },
      });
      if (post?.merchant) {
        void this.notification
          .create({
            userId: post.merchant.userId,
            type: NotificationType.PAYMENT_PAID,
            title: '兼职 · 岗位已发布',
            content: `你的岗位「${post.title}」已支付成功并发布`,
            targetType: 'job_post',
            targetId: post.id,
          })
          .catch((e: unknown) =>
            this.logger.warn(`notify payment paid failed: ${e instanceof Error ? e.message : String(e)}`),
          );
      }
      return;
    }

    if (order.scene === PayScene.ERRAND) {
      const errandOrderId = order.errandOrderId;
      const authorId = order.userId;
      if (!errandOrderId) {
        throw new BizException(73001, '跑腿订单不存在', HttpStatus.NOT_FOUND);
      }
      const fulfilled = await this.prisma.$transaction(async (tx) => {
        const [locked] = await tx.$queryRawUnsafe<Array<{ id: string; expiredHour: number }>>(
          `SELECT "id", "expired_hour" AS "expiredHour"
           FROM "errand_orders"
           WHERE "id" = $1
           FOR UPDATE`,
          errandOrderId,
        );
        if (!locked) {
          throw new BizException(73001, '跑腿订单不存在', HttpStatus.NOT_FOUND);
        }
        const claimed = await tx.paymentOrder.updateMany({
          where: { id: orderId, status: PayStatus.PENDING },
          data: {
            status: PayStatus.PAID,
            paidAt: new Date(),
            wxTransactionId: wxTransactionId ?? order.wxTransactionId,
            fulfillmentApplied: true,
          },
        });
        if (claimed.count !== 1) return false;
        const expireAt = new Date(
          Date.now() + Math.max(1, locked.expiredHour || 1) * 3_600_000,
        );
        const updated = await tx.errandOrder.updateMany({
          where: { id: errandOrderId, state: ErrandState.PENDING_PAY },
          data: {
            state: ErrandState.WAITING_TAKE,
            paidAt: new Date(),
            expireAt,
          },
        });
        if (updated.count !== 1) {
          throw new BizException(73003, '跑腿订单状态已变更，无法支付', HttpStatus.CONFLICT);
        }
        return true;
      });
      if (!fulfilled) return;
      if (authorId) {
        void this.notification
          .create({
            userId: authorId,
            type: NotificationType.ERRAND_PAID,
            title: '跑腿 · 支付成功',
            content: '你的跑腿单已支付成功，正在等待接单员接单',
            targetType: 'errand_order',
            targetId: errandOrderId,
          })
          .catch((e: unknown) =>
            this.logger.warn(`notify errand paid failed: ${e instanceof Error ? e.message : String(e)}`),
          );
      }
      return;
    }

    // P24-06 会员开通/续费：事务内置 PAID + 延长会员有效期 + 赠豆；幂等由订单状态声明式领取 + 赠豆流水幂等键双保险
    if (order.scene === PayScene.MEMBER_VIP) {
      const userId = order.userId;
      const planCode = order.vipPlanCode;
      if (!userId || !planCode) {
        throw new BizException(MEMBER_ERROR_CODES.PLAN_NOT_FOUND, '会员订单信息不完整', HttpStatus.NOT_FOUND);
      }
      const applied = await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.paymentOrder.updateMany({
          where: { id: orderId, status: PayStatus.PENDING },
          data: {
            status: PayStatus.PAID,
            paidAt: new Date(),
            wxTransactionId: wxTransactionId ?? order.wxTransactionId,
            fulfillmentApplied: true,
          },
        });
        if (claimed.count !== 1) return null;
        return applyMemberVipTx(tx, { orderId, userId, planCode });
      });
      if (!applied || applied.idempotent) return;
      const expireDate = new Date(applied.expiresAt.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
      void this.notification
        .create({
          userId,
          type: NotificationType.MEMBER_PURCHASED,
          title: '会员 · 开通成功',
          content: `已开通${applied.planName}，有效期至 ${expireDate}${applied.bonusBeans > 0 ? `，赠送 ${applied.bonusBeans} 校园豆` : ''}`,
          targetType: 'member_vip',
          targetId: orderId,
        })
        .catch((e: unknown) =>
          this.logger.warn(`notify member vip paid failed: ${e instanceof Error ? e.message : String(e)}`),
        );
      return;
    }

    // P24-03 漂流瓶充值：事务内置 PAID + 钱包入账（豆/临时豆/飞行卡/会员天数）；幂等由订单状态声明式领取 + 充值流水幂等键双保险
    if (order.scene === PayScene.BOTTLE_RECHARGE) {
      const userId = order.userId;
      const packageCode = order.bottlePackageCode;
      if (!userId || !packageCode) {
        throw new BizException(50014, '充值订单信息不完整', HttpStatus.NOT_FOUND);
      }
      const fulfilled = await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.paymentOrder.updateMany({
          where: { id: orderId, status: PayStatus.PENDING },
          data: {
            status: PayStatus.PAID,
            paidAt: new Date(),
            wxTransactionId: wxTransactionId ?? order.wxTransactionId,
            fulfillmentApplied: true,
          },
        });
        if (claimed.count !== 1) return false;
        await creditRechargePackageTx(tx, { orderId, userId, packageCode });
        return true;
      });
      if (!fulfilled) return;
      void this.notification
        .create({
          userId,
          type: NotificationType.PAYMENT_PAID,
          title: '漂流瓶 · 充值成功',
          content: '你购买的校园豆/道具已到账，可在漂流瓶钱包查看',
          targetType: 'bottle_wallet',
          targetId: orderId,
        })
        .catch((e: unknown) =>
          this.logger.warn(`notify bottle recharge failed: ${e instanceof Error ? e.message : String(e)}`),
        );
      return;
    }

    // P0-32 赞赏场景：事务内置 PAID + 写 PostReward 流水 + Post 冗余计数自增。
    // 幂等（回调重放不重复计数）：fulfillmentApplied 声明式领取（updateMany where status=PENDING，
    // 重放第二次 count=0 直接跳过）；PostReward.paymentOrderId 唯一约束兜底（一单一流水）。
    // 档位 code 履约时按订单金额回查 RewardPlan 落流水（PaymentOrder 无档位列，下单金额即档位快照；
    // 查不到〔改价/停用后〕落 PRICE_<amount> 兜底 code，金额不受影响）。
    if (order.scene === PayScene.POST_REWARD) {
      const postId = order.postId;
      const userId = order.userId;
      if (!postId || !userId) {
        throw new BizException(50007, '赞赏内容不存在', HttpStatus.NOT_FOUND);
      }
      const plan = await this.prisma.rewardPlan.findFirst({ where: { price: order.amount } });
      const rewardPlanCode = plan?.code ?? `PRICE_${order.amount.toString()}`;
      const fulfilled = await this.prisma.$transaction(async (tx) => {
        const [lockedPost] = await tx.$queryRawUnsafe<Array<{ id: string }>>(
          `SELECT "id" FROM "posts" WHERE "id" = $1 FOR UPDATE`,
          postId,
        );
        if (!lockedPost) {
          throw new BizException(50007, '表白墙内容不存在', HttpStatus.NOT_FOUND);
        }
        const claimed = await tx.paymentOrder.updateMany({
          where: { id: orderId, status: PayStatus.PENDING },
          data: {
            status: PayStatus.PAID,
            paidAt: new Date(),
            wxTransactionId: wxTransactionId ?? order.wxTransactionId,
            fulfillmentApplied: true,
          },
        });
        if (claimed.count !== 1) return false;
        await tx.postReward.create({
          data: {
            postId,
            userId,
            rewardPlanCode,
            amount: order.amount,
            paymentOrderId: order.id,
          },
        });
        await tx.post.update({
          where: { id: postId },
          data: { rewardCount: { increment: 1 }, rewardAmount: { increment: order.amount } },
        });
        return true;
      });
      if (!fulfilled) return;
      // 通知作者（实名/匿名帖都通知；自己帖在下单口已拒，createFromActor 再兜底跳过自通知）
      const post = await this.prisma.post.findUnique({
        where: { id: postId },
        select: { authorId: true },
      });
      if (post) {
        void this.notification
          .createFromActor({
            actorUid: userId,
            targetUid: post.authorId,
            type: NotificationType.POST_REWARD,
            title: '表白墙 · 新赞赏',
            content: (a) => `${a} 赞赏了你的帖子（¥${order.amount.toString()}）`,
            targetType: 'post',
            targetId: postId,
          })
          .catch((e: unknown) =>
            this.logger.warn(`notify reward failed: ${e instanceof Error ? e.message : String(e)}`),
          );
      }
      return;
    }

    // boost 场景：事务内置 PAID + 应用推广；金额在 create 时已按档位算，此处只消费计划时长
    const plan = order.boostPlanId
      ? await this.prisma.boostPlan.findUnique({ where: { id: order.boostPlanId } })
      : null;
    if (!plan) throw new BizException(50006, '推广档位不存在', HttpStatus.NOT_FOUND);
    const targetType: BoostTargetType = order.scene === PayScene.POST_BOOST ? 'post' : 'anon_post';
    const targetId = targetType === 'post' ? order.postId! : order.anonPostId!;
    if (!order.userId) throw new BizException(50007, '推广内容不存在', HttpStatus.NOT_FOUND);
    const fulfilled = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.paymentOrder.updateMany({
        where: { id: orderId, status: PayStatus.PENDING },
        data: {
            status: PayStatus.PAID,
            paidAt: new Date(),
            wxTransactionId: wxTransactionId ?? order.wxTransactionId,
            fulfillmentApplied: true,
          },
      });
      if (claimed.count !== 1) return false;
      const lockedTarget = await this.lockBoostTargetForFulfillment(
        tx,
        targetType,
        targetId,
      );
      await this.publicationPolicy.assertOwnerCanManageInTransaction(
        tx,
        order.userId!,
        lockedTarget.publisherScope,
      );
      await this.publicationPolicy.assertCommunityInteractionAllowedInTransaction(
        tx,
        order.userId!,
        lockedTarget.communityId,
      );
      await this.boost.applyBoost(targetType, targetId, plan.durationHours, tx);
      return true;
    });
    if (!fulfilled) return;
    // 推广影响各 feed 首屏排序，失效列表缓存
    this.confession.invalidateFeedCache();
  }

  // 微信支付回调（V3 JSON 加密报文，prod）：验签 + 解密 + 商户/appid/金额校验 + trade_state=SUCCESS -> fulfillOrder。
  // 返回 {code,message}，由 controller 转 HTTP 200/500（V3 失败非 2xx 让微信重试）。
  // 已关闭（CLOSED）订单收到迟到支付成功回调：落账 PAID 后走 REQUIRED 自动退款队列，防止钱货两失。
  async notify(
    rawBody: string,
    headers: { timestamp?: string; nonce?: string; signature?: string; serial?: string },
  ): Promise<{ code: string; message: string }> {
    if (!this.wxPay.isReady()) {
      if (process.env.NODE_ENV === 'production') {
        return { code: 'FAIL', message: '微信支付回调未接入' };
      }
      // dev 直达：body 内带 orderId（mock-pay / 手动测试用）
      let orderId = '';
      try {
        const data = JSON.parse(rawBody) as { out_trade_no?: string; orderId?: string };
        orderId = data.out_trade_no ?? data.orderId ?? '';
      } catch {
        /* ignore */
      }
      if (!orderId) return { code: 'FAIL', message: 'no orderId' };
      await this.fulfillOrder(orderId);
      return { code: 'SUCCESS', message: 'OK' };
    }
    try {
      const dec = this.wxPay.verifyAndParseCallback(headers, rawBody);
      const mismatch = this.callbackMerchantMismatch(dec);
      if (mismatch) {
        this.logger.warn(`payment notify rejected (${mismatch})`);
        return { code: 'FAIL', message: mismatch };
      }
      const orderId = typeof dec.out_trade_no === 'string' ? dec.out_trade_no : '';
      if (!orderId) return { code: 'FAIL', message: 'no out_trade_no' };
      const amount = this.readCallbackAmount(dec.amount);
      if (amount.provided && amount.total === null) {
        this.logger.warn(`payment notify rejected (malformed amount) order=${orderId}`);
        return { code: 'FAIL', message: '微信支付回调金额格式异常' };
      }
      const transactionId = typeof dec.transaction_id === 'string' ? dec.transaction_id : undefined;
      if (amount.total !== null) {
        const order = await this.prisma.paymentOrder.findUnique({ where: { id: orderId } });
        if (!order) {
          this.logger.warn(`payment notify rejected (order not found) order=${orderId}`);
          return { code: 'FAIL', message: '订单不存在' };
        }
        const expectedFen = Math.round(Number(order.amount.toString()) * 100);
        if (expectedFen !== amount.total) {
          this.logger.warn(
            `payment notify rejected (amount mismatch) order=${orderId} expected=${expectedFen} actual=${amount.total}`,
          );
          return { code: 'FAIL', message: '微信支付回调金额与订单不一致' };
        }
        if (dec.trade_state !== 'SUCCESS') {
          return { code: 'SUCCESS', message: 'ignored: trade_state not SUCCESS' };
        }
        if (order.status === PayStatus.CLOSED) {
          const refundStatus = await this.recordPaidFulfillmentFailure(
            orderId,
            transactionId,
            new BizException(50002, '订单已关闭后收到支付成功回调，自动退款', HttpStatus.CONFLICT),
            PayStatus.CLOSED,
          );
          return { code: 'SUCCESS', message: `payment refund ${refundStatus.toLowerCase()}` };
        }
        return this.handleSuccessfulPayment(orderId, transactionId);
      }
      if (dec.trade_state !== 'SUCCESS') {
        return { code: 'SUCCESS', message: 'ignored: trade_state not SUCCESS' };
      }
      return this.handleSuccessfulPayment(orderId, transactionId);
    } catch (e) {
      return { code: 'FAIL', message: (e as Error).message };
    }
  }

  private async handleSuccessfulPayment(
    orderId: string,
    transactionId: string | undefined,
  ): Promise<{ code: string; message: string }> {
    const retriedRefund = await this.retryRequiredFulfillmentRefund(orderId);
    if (retriedRefund) {
      return { code: 'SUCCESS', message: `payment refund ${retriedRefund.toLowerCase()}` };
    }
    try {
      await this.fulfillOrder(orderId, transactionId);
    } catch (e) {
      if (!(e instanceof BizException)) throw e;
      const refundStatus = await this.recordPaidFulfillmentFailure(orderId, transactionId, e);
      return { code: 'SUCCESS', message: `payment refund ${refundStatus.toLowerCase()}` };
    }
    return { code: 'SUCCESS', message: 'OK' };
  }

  // 解密后商户信息防御性校验（wx-pay 已校验；此处兜底并兼容 config 缺失的测试注入）
  private callbackMerchantMismatch(dec: WxPayNotifyData | WxRefundNotifyData): string | null {
    const expectedMchid = this.configString('WX_PAY_MCH_ID');
    const expectedAppid = this.configString('WX_USER_APPID');
    if (typeof dec.mchid === 'string' && expectedMchid && dec.mchid !== expectedMchid) {
      return '微信回调商户号与配置不一致';
    }
    if (typeof dec.appid === 'string' && expectedAppid && dec.appid !== expectedAppid) {
      return '微信回调 appid 与配置不一致';
    }
    return null;
  }

  private configString(key: string): string {
    const cfg = this.config as { get?: (name: string) => unknown } | undefined;
    const value = cfg?.get?.(key);
    return typeof value === 'string' ? value : '';
  }

  // 回调 amount 解析：消费金额为整数分；provided=false 仅出现在历史 mock/测试（真实回调由 wx-pay 保证存在）
  private readCallbackAmount(raw: unknown): { provided: boolean; total: number | null } {
    if (raw === undefined || raw === null) return { provided: false, total: null };
    if (typeof raw !== 'object') return { provided: true, total: null };
    const rawTotal = (raw as { total?: unknown }).total;
    if (typeof rawTotal !== 'number' || !Number.isFinite(rawTotal)) {
      return { provided: true, total: null };
    }
    return { provided: true, total: Math.round(rawTotal) };
  }

  private async recordPaidFulfillmentFailure(
    orderId: string,
    wxTransactionId: string | undefined,
    error: BizException,
    fromStatus: PayStatus = PayStatus.PENDING,
  ): Promise<PayStatus> {
    const refundReason = `支付成功但履约失败：${error.message}`.slice(0, 500);
    const claimed = await this.prisma.paymentOrder.updateMany({
      where: { id: orderId, status: fromStatus },
      data: {
        status: PayStatus.PAID,
        paidAt: new Date(),
        ...(wxTransactionId ? { wxTransactionId } : {}),
        refundStatus: 'REQUIRED',
        refundReason,
        fulfillmentApplied: false,
        refundAttempt: 1,
        refundRetryAt: new Date(),
      },
    });
    if (claimed.count !== 1) {
      const current = await this.prisma.paymentOrder.findUnique({
        where: { id: orderId },
        select: { status: true, refundStatus: true },
      });
      if (!current || current.status === fromStatus) throw error;
      if (current.status !== PayStatus.PAID || current.refundStatus !== 'REQUIRED') {
        return current.status;
      }
    } else {
      this.logger.error(`payment ${orderId} paid but fulfillment failed; starting refund: ${error.message}`);
    }
    return (await this.retryRequiredFulfillmentRefund(orderId)) ?? PayStatus.PAID;
  }

  private async retryRequiredFulfillmentRefund(orderId: string): Promise<PayStatus | null> {
    const order = await this.prisma.paymentOrder.findUnique({ where: { id: orderId } });
    if (!order || order.status !== PayStatus.PAID || order.refundStatus !== 'REQUIRED') return null;

    let refundResult: { refundId: string; status: string };
    try {
      refundResult = await this.startChannelRefund(
        order,
        `${order.id}_R${Math.max(1, order.refundAttempt)}`,
        order.refundReason ?? '支付成功但内容未生效，自动退款',
      );
    } catch (error) {
      await this.prisma.paymentOrder.updateMany({
        where: {
          id: orderId,
          status: PayStatus.PAID,
          refundStatus: 'REQUIRED',
          refundAttempt: order.refundAttempt,
        },
        data: { refundRetryAt: new Date(Date.now() + 5 * 60_000) },
      });
      throw error;
    }
    const { refundId, status } = refundResult;
    if (status === 'SUCCESS') {
      if (order.fulfillmentApplied) {
        // 人工退款重试成功（履约已生效的订单）：需与退款回调一致地回滚副作用（下架岗位/撤销推广等）
        const updatedCount = await this.prisma.$transaction(async (tx) => {
          await this.lockJobPostBeforeOrderMutation(tx, order);
          const claimed = await tx.paymentOrder.updateMany({
            where: { id: orderId, status: PayStatus.PAID, refundStatus: 'REQUIRED' },
            data: {
              status: PayStatus.REFUNDED,
              refundedAt: new Date(),
              refundStatus: status,
              ...(refundId ? { wxRefundId: refundId } : {}),
            },
          });
          if (claimed.count === 1) await this.applyRefundSideEffects(order, tx);
          return claimed.count;
        });
        if (updatedCount === 1) return PayStatus.REFUNDED;
      } else {
        const updated = await this.prisma.paymentOrder.updateMany({
          where: { id: orderId, status: PayStatus.PAID, refundStatus: 'REQUIRED' },
          data: {
            status: PayStatus.REFUNDED,
            refundedAt: new Date(),
            refundStatus: status,
            ...(refundId ? { wxRefundId: refundId } : {}),
          },
        });
        if (updated.count === 1) return PayStatus.REFUNDED;
      }
    } else if (status === 'PROCESSING') {
      const updated = await this.prisma.paymentOrder.updateMany({
        where: {
          id: orderId,
          status: PayStatus.PAID,
          refundStatus: 'REQUIRED',
          refundAttempt: order.refundAttempt,
        },
        data: {
          status: PayStatus.REFUNDING,
          refundStatus: status,
          ...(refundId ? { wxRefundId: refundId } : {}),
        },
      });
      if (updated.count === 1) return PayStatus.REFUNDING;
    } else {
      await this.prisma.paymentOrder.updateMany({
        where: {
          id: orderId,
          status: PayStatus.PAID,
          refundStatus: 'REQUIRED',
          refundAttempt: order.refundAttempt,
        },
        data: {
          refundReason: `${order.refundReason ?? '自动退款'}；退款状态 ${status}`.slice(0, 500),
          refundRetryAt: new Date(Date.now() + 5 * 60_000),
          ...(status === 'CLOSED' ? { refundAttempt: { increment: 1 } } : {}),
          ...(refundId ? { wxRefundId: refundId } : {}),
        },
      });
      throw new Error(`automatic refund ${status.toLowerCase()}`);
    }

    const current = await this.prisma.paymentOrder.findUnique({
      where: { id: orderId },
      select: { status: true },
    });
    if (!current) throw new BizException(50001, '订单不存在', HttpStatus.NOT_FOUND);
    return current.status;
  }

  @Cron('0 */5 * * * *')
  async retryRequiredFulfillmentRefunds(): Promise<void> {
    if (!this.wxPay.isReady() && !this.wxXPay.isReady()) return;
    const orders = await this.prisma.paymentOrder.findMany({
      where: {
        status: PayStatus.PAID,
        refundStatus: 'REQUIRED',
        refundRetryAt: { lte: new Date() },
      },
      orderBy: [{ refundRetryAt: 'asc' }, { createdAt: 'asc' }],
      take: 20,
      select: { id: true },
    });
    for (const order of orders) {
      try {
        await this.retryRequiredFulfillmentRefund(order.id);
      } catch (e) {
        this.logger.error(
          `automatic refund retry failed for ${order.id}: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
  }

  // 微信退款回调（V3 JSON 加密报文，prod）：验签 + 解密 + 商户/金额校验 + refund_status=SUCCESS -> REFUNDED + 按场景回滚。
  // 人工退款 ABNORMAL/CLOSED 同样回到 PAID + REQUIRED 重试队列（新退款单号），不留在 REFUNDING 悬空。
  async refundNotify(
    rawBody: string,
    headers: { timestamp?: string; nonce?: string; signature?: string; serial?: string },
  ): Promise<{ code: string; message: string }> {
    if (!this.wxPay.isReady()) {
      if (process.env.NODE_ENV === 'production') {
        return { code: 'FAIL', message: '微信退款回调未接入' };
      }
      return { code: 'SUCCESS', message: 'OK' };
    }
    try {
      const dec = this.wxPay.verifyAndParseRefundCallback(headers, rawBody);
      const mismatch = this.callbackMerchantMismatch(dec);
      if (mismatch) {
        this.logger.warn(`refund notify rejected (${mismatch})`);
        return { code: 'FAIL', message: mismatch };
      }
      const outTradeNo = typeof dec.out_trade_no === 'string' ? dec.out_trade_no : '';
      if (!outTradeNo) return { code: 'FAIL', message: 'no out_trade_no' };
      const refundId = typeof dec.refund_id === 'string' ? dec.refund_id : undefined;
      const outRefundNo = typeof dec.out_refund_no === 'string' ? dec.out_refund_no : '';
      const order = await this.prisma.paymentOrder.findUnique({ where: { id: outTradeNo } });
      if (!order) return { code: 'SUCCESS', message: 'order not found' };
      const amountIssue = this.refundCallbackAmountIssue(dec, order);
      if (amountIssue) {
        this.logger.warn(`refund notify rejected (${amountIssue}) order=${outTradeNo}`);
        return { code: 'FAIL', message: amountIssue };
      }
      if (dec.refund_status === 'SUCCESS') {
        await this.prisma.$transaction(async (tx) => {
          await this.lockJobPostBeforeOrderMutation(tx, order);
          const claimed = await tx.paymentOrder.updateMany({
            where: { id: outTradeNo, status: { in: [PayStatus.PAID, PayStatus.REFUNDING] } },
            data: {
              status: PayStatus.REFUNDED,
              refundedAt: new Date(),
              refundStatus: 'SUCCESS',
              ...(refundId ? { wxRefundId: refundId } : {}),
            },
          });
          if (claimed.count !== 1) return;
          if (order.fulfillmentApplied) await this.applyRefundSideEffects(order, tx);
        });
        return { code: 'SUCCESS', message: 'OK' };
      }
      const callbackStatus = dec.refund_status ?? 'ABNORMAL';
      const isAutomaticRefund = !order.fulfillmentApplied && order.refundAttempt > 0;
      if (isAutomaticRefund) {
        const expectedOutRefundNo = `${order.id}_R${Math.max(1, order.refundAttempt)}`;
        if (outRefundNo !== expectedOutRefundNo) {
          return { code: 'SUCCESS', message: 'ignored: stale refund attempt' };
        }
        await this.prisma.paymentOrder.updateMany({
          where: {
            id: outTradeNo,
            status: PayStatus.REFUNDING,
            fulfillmentApplied: false,
            refundAttempt: order.refundAttempt,
          },
          data: {
            status: PayStatus.PAID,
            refundStatus: 'REQUIRED',
            refundReason: `${order.refundReason ?? '自动退款'}；退款回调状态 ${callbackStatus}`.slice(0, 500),
            refundRetryAt: new Date(),
            ...(callbackStatus === 'CLOSED' ? { refundAttempt: { increment: 1 } } : {}),
            ...(refundId ? { wxRefundId: refundId } : {}),
          },
        });
        return { code: 'SUCCESS', message: 'OK' };
      }

      if (callbackStatus === 'ABNORMAL' || callbackStatus === 'CLOSED') {
        const expectedOutRefundNo = `${order.id}_R${Math.max(1, order.refundAttempt)}`;
        if (outRefundNo && outRefundNo !== expectedOutRefundNo) {
          return { code: 'SUCCESS', message: 'ignored: stale refund attempt' };
        }
        // 人工退款 ABNORMAL/CLOSED：回到 PAID + REQUIRED 重试队列，下一次用新退款单号（R{attempt}）
        const nextAttempt = Math.max(2, (order.refundAttempt ?? 0) + 1);
        const updated = await this.prisma.paymentOrder.updateMany({
          where: { id: outTradeNo, status: PayStatus.REFUNDING, refundAttempt: order.refundAttempt },
          data: {
            status: PayStatus.PAID,
            refundStatus: 'REQUIRED',
            refundReason: `${order.refundReason ?? '申请退款'}；退款回调状态 ${callbackStatus}`.slice(0, 500),
            refundRetryAt: new Date(),
            refundAttempt: nextAttempt,
            ...(refundId ? { wxRefundId: refundId } : {}),
          },
        });
        if (updated.count !== 1) {
          return { code: 'SUCCESS', message: 'ignored: refund state changed' };
        }
        return { code: 'SUCCESS', message: 'OK' };
      }

      // 其它非成功状态仅记录退款子状态，保留 REFUNDING 等待人工处理。
      await this.prisma.paymentOrder.updateMany({
        where: { id: outTradeNo, status: PayStatus.REFUNDING },
        data: { refundStatus: callbackStatus, ...(refundId ? { wxRefundId: refundId } : {}) },
      });
      return { code: 'SUCCESS', message: 'OK' };
    } catch (e) {
      return { code: 'FAIL', message: (e as Error).message };
    }
  }

  // 退款回调金额校验（全额退款：amount.total / amount.refund 均应与订单金额一致；缺省时跳过以兼容历史 mock）
  private refundCallbackAmountIssue(dec: WxRefundNotifyData, order: PaymentOrder): string | null {
    if (dec.amount === undefined) return null;
    const total = this.readCallbackAmount(dec.amount);
    if (total.total === null) return '微信退款回调金额格式异常';
    const rawRefund = typeof dec.amount === 'object' && dec.amount !== null
      ? (dec.amount as { refund?: unknown }).refund
      : undefined;
    const expectedFen = Math.round(Number(order.amount?.toString?.() ?? NaN) * 100);
    if (!Number.isFinite(expectedFen) || total.total !== expectedFen) {
      return '微信退款回调金额与订单不一致';
    }
    if (rawRefund !== undefined) {
      if (typeof rawRefund !== 'number' || !Number.isFinite(rawRefund) || Math.round(rawRefund) !== expectedFen) {
        return '微信退款回调退款金额与订单不一致';
      }
    }
    return null;
  }

  // dev 专用：手动模拟支付完成（测试用）
  async mockPay(orderId: string) {
    if (process.env.NODE_ENV === 'production') {
      throw new BizException(10003, 'prod 禁止 mock 支付', HttpStatus.FORBIDDEN);
    }
    await this.fulfillOrder(orderId);
    return { orderId, status: PayStatus.PAID };
  }

  // 申请退款：V3 退款用同一套 RSA 签名，无需 V2 的 apiclient_cert.p12。
  // - 凭证缺失 + dev：mock 直接 REFUNDED + 按场景回滚（保留测试能力）。
  // - 凭证齐全：调 wxPay.refund；SUCCESS 立即 REFUNDED + 回滚；PROCESSING 置 REFUNDING 等回调；
  //   CLOSED/ABNORMAL 退款失败，订单保持 PAID（仅记 refundStatus，订单仍有效）。
  async refundOrder(callerUid: string, orderId: string, reason?: string) {
    const order = await this.prisma.paymentOrder.findUnique({ where: { id: orderId } });
    if (!order) throw new BizException(50001, '订单不存在', HttpStatus.NOT_FOUND);
    await this.assertOrderOwner(callerUid, order);
    // P0-32 返工（产品决策：用户 2026-12-21 拍板「赞赏不可退，赞赏前需说明」）：
    // 赞赏为自愿赠予、支付成功即履约，用户自助退款入口（POST /payments/:orderId/refund）对
    // POST_REWARD 订单一律拒绝。此处只拦「退款请求入口」——履约失败的自动退款
    // （recordPaidFulfillmentFailure / retryRequiredFulfillmentRefund，平台侧）不受影响：
    // 用户付了钱但履约失败时平台退钱仍是正确路径。退款回滚逻辑（applyRefundSideEffects
    // 删流水 + 回减计数）保留，供平台侧自动退款落地时复用。
    if (order.scene === PayScene.POST_REWARD) {
      throw new BizException(50010, '赞赏为自愿赠予，付款后不可退款', HttpStatus.CONFLICT);
    }
    // P22-04 跑腿订单走订单内取消/关单审核退款，不允许通用退款入口绕过状态机
    if (order.scene === PayScene.ERRAND) {
      throw new BizException(50012, '跑腿订单请在订单内取消，由系统自动退款', HttpStatus.CONFLICT);
    }
    // P24-03 漂流瓶虚拟充值道具到账后不支持用户自助退款（平台侧履约失败自动退款仍走 applyRefundSideEffects 回滚）
    if (order.scene === PayScene.BOTTLE_RECHARGE) {
      throw new BizException(50013, '虚拟充值道具到账后不支持自助退款', HttpStatus.CONFLICT);
    }
    // P24-06 会员为虚拟服务，开通后不支持用户自助退款（平台侧履约失败自动退款仍走 applyRefundSideEffects 回滚）
    if (order.scene === PayScene.MEMBER_VIP) {
      throw new BizException(50013, '会员为虚拟服务，开通后不支持自助退款', HttpStatus.CONFLICT);
    }
    // 免支付订单（平台管理员发岗）微信侧无真实支付单，退款会失败，直接拦截
    if (order.waived) {
      throw new BizException(50005, '免支付订单无需退款', HttpStatus.CONFLICT);
    }
    if (order.status === PayStatus.REFUNDED || order.status === PayStatus.REFUNDING) {
      return this.toOrderVo(order);
    }
    if (order.status !== PayStatus.PAID) {
      throw new BizException(50005, '只有已支付订单可以退款', HttpStatus.CONFLICT);
    }
    if (order.refundStatus === 'REQUIRED') {
      await this.retryRequiredFulfillmentRefund(order.id);
      const refreshed = await this.prisma.paymentOrder.findUnique({ where: { id: order.id } });
      if (!refreshed) throw new BizException(50001, '订单不存在', HttpStatus.NOT_FOUND);
      return this.toOrderVo(refreshed);
    }

    // dev mock（是否 mock 只看所属通道凭证）
    if (!this.isChannelReady(order)) {
      if (process.env.NODE_ENV === 'production') {
        throw new BizException(
          90003,
          order.channel === PayChannel.XPAY ? '微信虚拟支付凭证未配置' : '微信支付凭证未配置',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      const refundedAt = new Date();
      const refundReason = reason ?? '申请退款';
      const updated = await this.prisma.$transaction(async (tx) => {
        await this.lockJobPostBeforeOrderMutation(tx, order);
        const claimed = await tx.paymentOrder.updateMany({
          where: { id: orderId, status: PayStatus.PAID },
          data: { status: PayStatus.REFUNDED, refundedAt, refundReason, refundStatus: 'SUCCESS' },
        });
        if (claimed.count !== 1) {
          throw new BizException(50005, '订单状态已变更，请刷新后重试', HttpStatus.CONFLICT);
        }
        if (order.fulfillmentApplied) await this.applyRefundSideEffects(order, tx);
        return { ...order, status: PayStatus.REFUNDED, refundedAt, refundReason, refundStatus: 'SUCCESS' };
      });
      this.logger.warn(`dev mode: mock refund order ${orderId}`);
      return this.toOrderVo(updated);
    }

    // 真实退款：按通道发起（V3 同步返回最终态；XPAY 启动退款任务固定 PROCESSING，等推送/轮询收敛）
    const { refundId, status } = await this.startChannelRefund(order, `${order.id}_R1`, reason ?? '申请退款');
    if (status === 'SUCCESS') {
      const refundedAt = new Date();
      const refundReason = reason ?? '申请退款';
      const updated = await this.prisma.$transaction(async (tx) => {
        await this.lockJobPostBeforeOrderMutation(tx, order);
        const claimed = await tx.paymentOrder.updateMany({
          where: { id: orderId, status: PayStatus.PAID },
          data: {
            status: PayStatus.REFUNDED,
            refundedAt,
            refundReason,
            refundStatus: 'SUCCESS',
            wxRefundId: refundId,
          },
        });
        if (claimed.count !== 1) {
          const current = await tx.paymentOrder.findUnique({ where: { id: orderId } });
          if (current?.status === PayStatus.REFUNDED) return current;
          throw new BizException(50005, '订单状态已变更，请刷新后重试', HttpStatus.CONFLICT);
        }
        if (order.fulfillmentApplied) await this.applyRefundSideEffects(order, tx);
        return {
          ...order,
          status: PayStatus.REFUNDED,
          refundedAt,
          refundReason,
          refundStatus: 'SUCCESS',
          wxRefundId: refundId,
        };
      });
      return this.toOrderVo(updated);
    }
    if (status === 'PROCESSING') {
      // 退款处理中：置 REFUNDING，等退款回调（refundNotify）置 REFUNDED
      const claimed = await this.prisma.paymentOrder.updateMany({
        where: { id: orderId, status: PayStatus.PAID },
        data: { status: PayStatus.REFUNDING, refundReason: reason ?? '申请退款', refundStatus: status, wxRefundId: refundId },
      });
      if (claimed.count !== 1) {
        const current = await this.prisma.paymentOrder.findUnique({ where: { id: orderId } });
        if (!current) throw new BizException(50001, '订单不存在', HttpStatus.NOT_FOUND);
        return this.toOrderVo(current);
      }
      return this.toOrderVo({
        ...order,
        status: PayStatus.REFUNDING,
        refundReason: reason ?? '申请退款',
        refundStatus: status,
        wxRefundId: refundId,
      });
    }
    // CLOSED / ABNORMAL：退款失败，订单保持 PAID（仅记 refundStatus，订单仍有效可重试）
    const claimed = await this.prisma.paymentOrder.updateMany({
      where: { id: orderId, status: PayStatus.PAID },
      data: { refundReason: reason ?? '申请退款', refundStatus: status, wxRefundId: refundId },
    });
    if (claimed.count !== 1) {
      const current = await this.prisma.paymentOrder.findUnique({ where: { id: orderId } });
      if (!current) throw new BizException(50001, '订单不存在', HttpStatus.NOT_FOUND);
      return this.toOrderVo(current);
    }
    return this.toOrderVo({
      ...order,
      refundReason: reason ?? '申请退款',
      refundStatus: status,
      wxRefundId: refundId,
    });
  }

  // 查订单状态
  async getOrder(callerUid: string, orderId: string) {
    const order = await this.prisma.paymentOrder.findUnique({ where: { id: orderId } });
    if (!order) throw new BizException(50001, '订单不存在', HttpStatus.NOT_FOUND);
    await this.assertOrderOwner(callerUid, order);
    return this.toOrderVo(order);
  }

  // 订单状态兜底查询：用户可主动刷新，按微信真实状态对账本地（按通道分发）。
  // - V3：PENDING + SUCCESS -> 补完成；CLOSED/REVOKED/PAYERROR -> 置 CLOSED。
  // - XPAY：PENDING + 查单 status 2/3/4 -> 补完成 + 补发货；6 -> 置 CLOSED（沙箱无发货回调，全靠此兜底）。
  // - 凭证缺失：仅返回本地状态。
  async syncOrderStatus(callerUid: string, orderId: string) {
    const order = await this.prisma.paymentOrder.findUnique({ where: { id: orderId } });
    if (!order) throw new BizException(50001, '订单不存在', HttpStatus.NOT_FOUND);
    await this.assertOrderOwner(callerUid, order);

    const message =
      order.channel === PayChannel.XPAY ? await this.syncXpayOrder(order) : await this.syncV3Order(order);

    const refreshed = await this.prisma.paymentOrder.findUnique({ where: { id: orderId } });
    return { ...this.toOrderVo(refreshed!), message };
  }

  // V3 通道对账（boost 及存量订单）
  private async syncV3Order(order: PaymentOrder): Promise<string> {
    if (this.wxPay.isReady() && order.status === PayStatus.PAID && order.refundStatus === 'REQUIRED') {
      const refundStatus = await this.retryRequiredFulfillmentRefund(order.id);
      return refundStatus ? `自动退款状态：${refundStatus}` : '订单状态已由其他流程更新';
    }
    if (this.wxPay.isReady() && order.status === PayStatus.PENDING) {
      const { transactionId, tradeState } = await this.wxPay.queryOrder(order.id);
      if (tradeState === 'SUCCESS') {
        try {
          await this.fulfillOrder(order.id, transactionId);
          return '微信已确认支付，订单已补完成';
        } catch (e) {
          if (!(e instanceof BizException)) throw e;
          await this.recordPaidFulfillmentFailure(order.id, transactionId, e);
          return '微信已确认支付，但履约失败，订单待退款';
        }
      }
      if (['CLOSED', 'REVOKED', 'PAYERROR'].includes(tradeState)) {
        const closed = await this.prisma.paymentOrder.updateMany({
          where: { id: order.id, status: PayStatus.PENDING },
          data: { status: PayStatus.CLOSED },
        });
        if (closed.count !== 1) return '订单状态已由其他流程更新';
        if (order.scene === PayScene.ERRAND) {
          await this.cancelErrandOrderForClosedPayment(
            order,
            `微信支付单已关闭（${tradeState}），订单自动取消`,
          );
        }
        return `微信订单状态 ${tradeState}，本地已置关闭`;
      }
      return `微信订单状态：${tradeState}，待支付`;
    }
    return 'dev 模式仅返回本地状态';
  }

  // 对账发现微信支付单已关闭：安全回写跑腿单（仅 PENDING_PAY 状态置 CANCELLED，不覆盖其他状态机终态）
  private async cancelErrandOrderForClosedPayment(order: PaymentOrder, reason: string): Promise<void> {
    if (!order.errandOrderId) return;
    try {
      const updated = await this.prisma.errandOrder.updateMany({
        where: { id: order.errandOrderId, state: ErrandState.PENDING_PAY },
        data: {
          state: ErrandState.CANCELLED,
          cancelTime: new Date(),
          cancelReason: reason,
          closedBy: 'system',
        },
      });
      if (updated.count !== 1 || !order.userId) return;
      void this.notification
        .create({
          userId: order.userId,
          type: NotificationType.ERRAND_CANCELLED,
          title: '跑腿 · 订单已取消',
          content: '微信支付订单已关闭，跑腿订单已自动取消，如需下单请重新发布',
          targetType: 'errand_order',
          targetId: order.errandOrderId,
        })
        .catch((e: unknown) =>
          this.logger.warn(`notify errand closed failed: ${e instanceof Error ? e.message : String(e)}`),
        );
    } catch (e) {
      this.logger.warn(
        `errand writeback after payment closed failed order=${order.id}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  // XPAY 通道对账（岗位发布）：query_order status 2=已支付待发货 / 3=发货中 / 4=已发货 -> 补完成；6=已关闭。
  // 停在 2/3 时顺带 notify_provide_goods 把微信侧推到已发货（失败不阻断，仅日志）。
  private async syncXpayOrder(order: PaymentOrder): Promise<string> {
    if (!this.wxXPay.isReady()) return 'dev 模式仅返回本地状态';
    if (order.status === PayStatus.PAID && order.refundStatus === 'REQUIRED') {
      const refundStatus = await this.retryRequiredFulfillmentRefund(order.id);
      return refundStatus ? `自动退款状态：${refundStatus}` : '订单状态已由其他流程更新';
    }
    if (order.status !== PayStatus.PENDING) return '订单状态已由其他流程更新';
    const openid = await this.getXpayUserOpenid(order);
    const info = await this.wxXPay.queryOrder({ outTradeNo: order.id, openid });
    const status = typeof info.status === 'number' ? info.status : 0;
    if (status >= 2 && status <= 4) {
      const transactionId = this.str(info.wx_order_id);
      try {
        await this.fulfillOrder(order.id, transactionId);
        if (status === 2 || status === 3) {
          await this.wxXPay.notifyProvideGoods({ outTradeNo: order.id, openid }).catch(() => undefined);
        }
        return '微信已确认支付，订单已补完成';
      } catch (e) {
        if (!(e instanceof BizException)) throw e;
        await this.recordPaidFulfillmentFailure(order.id, transactionId, e);
        return '微信已确认支付，但履约失败，订单待退款';
      }
    }
    if (status === 6) {
      const closed = await this.prisma.paymentOrder.updateMany({
        where: { id: order.id, status: PayStatus.PENDING },
        data: { status: PayStatus.CLOSED },
      });
      return closed.count === 1 ? '微信订单已关闭，本地已同步' : '订单状态已由其他流程更新';
    }
    return `微信订单状态 ${status}，待支付`;
  }

  // ===== XPAY 虚拟支付通道（岗位发布 + 内容推广）=====

  // 该订单所属通道的凭证是否齐备（mock 分支判定用）
  private isChannelReady(order: PaymentOrder): boolean {
    return order.channel === PayChannel.XPAY ? this.wxXPay.isReady() : this.wxPay.isReady();
  }

  private str(v: unknown): string | undefined {
    return typeof v === 'string' && v.length > 0 ? v : undefined;
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
  }

  // XPAY 订单反查用户 openid（JOB_PUBLISH：order.merchantId -> merchant.userId；boost/reward：order.userId）
  private async getXpayUserOpenid(order: PaymentOrder): Promise<string> {
    if (
      order.scene === PayScene.POST_BOOST
      || order.scene === PayScene.ANON_POST_BOOST
      || order.scene === PayScene.POST_REWARD
      || order.scene === PayScene.BOTTLE_RECHARGE
      || order.scene === PayScene.MEMBER_VIP
    ) {
      if (!order.userId) throw new BizException(90003, '订单缺少用户信息，无法操作微信虚拟支付');
      const user = await this.prisma.user.findUnique({
        where: { id: order.userId },
        select: { openid: true },
      });
      const openid = user?.openid;
      if (!openid) throw new BizException(90003, '用户 openid 缺失，无法操作微信虚拟支付');
      return openid;
    }
    if (!order.merchantId) throw new BizException(90003, '订单缺少商家信息，无法操作微信虚拟支付');
    const merchant = await this.prisma.merchant.findUnique({
      where: { id: order.merchantId },
      select: { userId: true },
    });
    if (!merchant) throw new BizException(60002, '未入驻商家', HttpStatus.NOT_FOUND);
    const user = await this.prisma.user.findUnique({
      where: { id: merchant.userId },
      select: { openid: true },
    });
    const openid = user?.openid;
    if (!openid) throw new BizException(90003, '用户 openid 缺失，无法操作微信虚拟支付');
    return openid;
  }

  // 按通道发起退款。V3：同步返回最终态（SUCCESS/PROCESSING/CLOSED/ABNORMAL）。
  // XPAY：仅启动退款任务（left_fee 必须查单取得，不一致报 268490016），固定返回 PROCESSING，
  // 最终态靠 xpay_refund_notify 推送或 syncXpayRefundingOrders 轮询收敛。
  private async startChannelRefund(
    order: PaymentOrder,
    outRefundNo: string,
    reason: string,
  ): Promise<{ refundId: string; status: string }> {
    if (order.channel === PayChannel.XPAY) {
      const openid = await this.getXpayUserOpenid(order);
      const amountInFen = Math.round(Number(order.amount.toString()) * 100);
      const info = await this.wxXPay.queryOrder({ outTradeNo: order.id, openid });
      const leftFeeFen = typeof info.left_fee === 'number' ? info.left_fee : amountInFen;
      const { refundOrderId } = await this.wxXPay.refundOrder({
        outTradeNo: order.id,
        openid,
        leftFeeFen,
        refundFeeFen: amountInFen,
        refundOrderNo: outRefundNo.slice(0, 32),
        reasonCode: '3', // 意愿问题（用户主动退款）
        reqFrom: '3', // 其它（含自动退款）
      });
      return { refundId: refundOrderId, status: 'PROCESSING' };
    }
    const amountInFen = Math.round(Number(order.amount.toString()) * 100);
    const refundNotifyUrl = this.config.get<string>('WX_PAY_REFUND_NOTIFY_URL') ?? undefined;
    return this.wxPay.refund({
      outTradeNo: order.id,
      outRefundNo,
      reason,
      amountInFen,
      notifyUrl: refundNotifyUrl,
    });
  }

  // 退款成功落库（幂等）：PAID/REFUNDING -> REFUNDED + 按场景回滚；推送与轮询共用。
  // 幂等靠 status 声明式领取（in [PAID, REFUNDING]），重复推送第二次 count=0 直接跳过。
  private async settleRefundSuccess(order: PaymentOrder, wxRefundId?: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockJobPostBeforeOrderMutation(tx, order);
      const claimed = await tx.paymentOrder.updateMany({
        where: { id: order.id, status: { in: [PayStatus.PAID, PayStatus.REFUNDING] } },
        data: {
          status: PayStatus.REFUNDED,
          refundedAt: new Date(),
          refundStatus: 'SUCCESS',
          ...(wxRefundId ? { wxRefundId } : {}),
        },
      });
      if (claimed.count !== 1) return false;
      if (order.fulfillmentApplied) await this.applyRefundSideEffects(order, tx);
      return true;
    });
  }

  // 消息推送：虚拟支付发货通知（xpay_goods_deliver_notify）。支付成功 -> fulfillOrder。
  // 订单不存在属永久失败，仍应答 ErrCode=0 阻止微信 15 次无意义重试。
  async xpayDeliverNotify(payload: Record<string, unknown>): Promise<{ ErrCode: number; ErrMsg?: string }> {
    const orderId = this.str(payload.OutTradeNo);
    if (!orderId) return { ErrCode: 0, ErrMsg: 'no OutTradeNo, ignored' };
    const order = await this.prisma.paymentOrder.findUnique({ where: { id: orderId } });
    if (!order) {
      this.logger.warn(`xpay deliver notify: order ${orderId} not found, ack to stop retries`);
      return { ErrCode: 0, ErrMsg: 'order not found' };
    }
    const transactionId = this.str((payload.WeChatPayInfo as Record<string, unknown> | undefined)?.TransactionId);
    try {
      await this.fulfillOrder(orderId, transactionId);
    } catch (e) {
      if (!(e instanceof BizException)) throw e;
      // 支付成功但履约失败：走自动退款机制；应答成功避免微信重试重复触发
      await this.recordPaidFulfillmentFailure(orderId, transactionId, e);
    }
    return { ErrCode: 0, ErrMsg: 'OK' };
  }

  // 消息推送：虚拟支付退款结果（xpay_refund_notify）。RetCode=0 -> REFUNDED + 回滚；非 0 保留 REFUNDING 等轮询。
  async xpayRefundNotify(payload: Record<string, unknown>): Promise<{ ErrCode: number; ErrMsg?: string }> {
    const orderId = this.str(payload.MchOrderId);
    if (!orderId) return { ErrCode: 0, ErrMsg: 'no MchOrderId, ignored' };
    const order = await this.prisma.paymentOrder.findUnique({ where: { id: orderId } });
    if (!order) return { ErrCode: 0, ErrMsg: 'order not found' };
    const retCode = typeof payload.RetCode === 'number' ? payload.RetCode : -1;
    if (retCode !== 0) {
      this.logger.error(`xpay refund notify failed for ${orderId}: ${String(payload.RetMsg ?? retCode)}`);
      return { ErrCode: 0, ErrMsg: 'refund not successful, kept REFUNDING' };
    }
    await this.settleRefundSuccess(order, this.str(payload.WxRefundId));
    return { ErrCode: 0, ErrMsg: 'OK' };
  }

  // XPAY 退款最终态兜底轮询：沙箱不发退款回调，REFUNDING 订单定时查单收敛（5=已退款 / 8=用户退款完成）。
  // 7=退款任务失败：回退 PAID + ABNORMAL，订单仍有效可重试/人工处理。
  @Cron('30 */5 * * * *')
  async syncXpayRefundingOrders(): Promise<void> {
    if (!this.wxXPay.isReady()) return;
    const orders = await this.prisma.paymentOrder.findMany({
      where: { channel: PayChannel.XPAY, status: PayStatus.REFUNDING },
      orderBy: { createdAt: 'asc' },
      take: 20,
    });
    for (const order of orders) {
      try {
        const openid = await this.getXpayUserOpenid(order);
        const info = await this.wxXPay.queryOrder({ outTradeNo: order.id, openid });
        const status = typeof info.status === 'number' ? info.status : 0;
        if (status === 5 || status === 8) {
          await this.settleRefundSuccess(order, this.str(info.wx_order_id));
        } else if (status === 7) {
          await this.prisma.paymentOrder.updateMany({
            where: { id: order.id, status: PayStatus.REFUNDING },
            data: { status: PayStatus.PAID, refundStatus: 'ABNORMAL', refundRetryAt: new Date() },
          });
        }
      } catch (e) {
        this.logger.error(
          `xpay refund sync failed for ${order.id}: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
  }

  // ===== 私有辅助 =====

  // 归属校验按 scene 分支：JOB 查 merchant；boost 校验 order.userId === callerUid
  private async assertOrderOwner(callerUid: string, order: PaymentOrder): Promise<void> {
    if (order.scene === PayScene.JOB_PUBLISH) {
      const merchant = await this.prisma.merchant.findUnique({ where: { userId: callerUid } });
      if (!merchant || merchant.status !== MerchantStatus.APPROVED || order.merchantId !== merchant.id) {
        throw new BizException(10003, '无权操作该订单', HttpStatus.FORBIDDEN);
      }
      return;
    }
    if (order.userId !== callerUid) {
      throw new BizException(10003, '无权操作该订单', HttpStatus.FORBIDDEN);
    }
  }

  private async lockJobPostBeforeOrderMutation(
    tx: Prisma.TransactionClient,
    order: PaymentOrder,
  ): Promise<void> {
    if (order.scene === PayScene.ERRAND) {
      if (!order.errandOrderId) return;
      await tx.$queryRawUnsafe<Array<{ id: string }>>(
        `SELECT "id"
         FROM "errand_orders"
         WHERE "id" = $1
         FOR UPDATE`,
        order.errandOrderId,
      );
      return;
    }
    if (order.scene !== PayScene.JOB_PUBLISH || !order.jobPostId) return;
    await tx.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT "id"
       FROM "job_posts"
       WHERE "id" = $1
       FOR UPDATE`,
      order.jobPostId,
    );
  }

  // 退款回滚按 scene 分支：JOB 下架岗位；boost 裁剪推广（applyBoostRefund，不再置顶）；
  // P0-32 赞赏：删 PostReward 流水 + 回减 Post 冗余计数（rewardCount gte 1 守卫防负数）
  private async applyRefundSideEffects(order: PaymentOrder, tx: Prisma.TransactionClient): Promise<void> {
    // P22-04 跑腿：订单状态（已取消/下架）由 errand 模块在发起退款前完成流转，支付侧无需额外回滚
    if (order.scene === PayScene.ERRAND) return;
    if (order.scene === PayScene.BOTTLE_RECHARGE) {
      if (order.userId) {
        await reverseRechargeTx(tx, {
          orderId: order.id,
          userId: order.userId,
          packageCode: order.bottlePackageCode,
        });
      }
      return;
    }
    if (order.scene === PayScene.MEMBER_VIP) {
      if (order.userId) {
        await reverseMemberVipTx(tx, {
          orderId: order.id,
          userId: order.userId,
          planCode: order.vipPlanCode,
        });
        // P25 自动续费订单退款：续费记录置 REFUNDED + 合同重算下次扣款日/无剩余会员期则关闭
        if (order.autoRenew || order.renewRecordId || order.renewContractId) {
          await reverseMemberRenewTx(tx, {
            orderId: order.id,
            renewRecordId: order.renewRecordId,
          });
        }
      }
      return;
    }
    if (order.scene === PayScene.JOB_PUBLISH) {
      await tx.jobPost.updateMany({
        where: { id: order.jobPostId!, status: JobPostStatus.PUBLISHED },
        data: { status: JobPostStatus.TAKEN_DOWN },
      });
      return;
    }
    if (order.scene === PayScene.POST_REWARD) {
      const reward = await tx.postReward.findUnique({ where: { paymentOrderId: order.id } });
      if (!reward) return; // 未履约（自动退款）无流水，无需回滚
      await tx.postReward.delete({ where: { id: reward.id } });
      await tx.post.updateMany({
        where: { id: reward.postId, rewardCount: { gte: 1 } },
        data: { rewardCount: { decrement: 1 }, rewardAmount: { decrement: reward.amount } },
      });
      return;
    }
    const targetType: BoostTargetType = order.scene === PayScene.POST_BOOST ? 'post' : 'anon_post';
    const targetId = targetType === 'post' ? order.postId! : order.anonPostId!;
    await this.boost.applyBoostRefund(targetType, targetId, tx);
    this.confession.invalidateFeedCache();
  }

  private async lockBoostTargetForFulfillment(
    tx: Prisma.TransactionClient,
    targetType: BoostTargetType,
    targetId: string,
  ): Promise<{ publisherScope: PublicationScope; communityId: string }> {
    if (targetType === 'post') {
      const [post] = await tx.$queryRawUnsafe<Array<{
        publisherScope: PublicationScope;
        communityId: string;
        status: PostStatus;
        visibility: PostVisibility;
        deletedAt: Date | null;
      }>>(
        `SELECT "publisher_scope" AS "publisherScope",
                "community_id" AS "communityId",
                "status",
                "visibility",
                "deleted_at" AS "deletedAt"
         FROM "posts"
         WHERE "id" = $1
         FOR UPDATE`,
        targetId,
      );
      if (!post) {
        throw new BizException(50007, '表白墙内容不存在', HttpStatus.NOT_FOUND);
      }
      if (
        post.status !== PostStatus.APPROVED
        || post.visibility !== PostVisibility.PUBLIC
        || post.deletedAt
      ) {
        throw new BizException(50007, '该内容当前不可推广', HttpStatus.CONFLICT);
      }
      return {
        publisherScope: post.publisherScope,
        communityId: post.communityId,
      };
    }

    const [anonPost] = await tx.$queryRawUnsafe<Array<{
      publisherScope: PublicationScope;
      communityId: string;
      status: PostStatus;
    }>>(
      `SELECT "publisher_scope" AS "publisherScope",
              "community_id" AS "communityId",
              "status"
       FROM "anonymous_posts"
       WHERE "id" = $1
       FOR UPDATE`,
      targetId,
    );
    if (!anonPost) {
      throw new BizException(50007, '秘密校园内容不存在', HttpStatus.NOT_FOUND);
    }
    if (anonPost.status !== PostStatus.APPROVED) {
      throw new BizException(50007, '该内容当前不可推广', HttpStatus.CONFLICT);
    }
    return {
      publisherScope: anonPost.publisherScope,
      communityId: anonPost.communityId,
    };
  }

  private getBoostTarget(targetType: BoostTargetType, targetId: string) {
    return targetType === 'post'
      ? this.prisma.post.findUnique({ where: { id: targetId }, select: { boostUntil: true, publisherScope: true } })
      : this.prisma.anonymousPost.findUnique({ where: { id: targetId }, select: { boostUntil: true, publisherScope: true } });
  }

  private toOrderVo(order: PaymentOrder) {
    return {
      orderId: order.id,
      scene: order.scene,
      channel: order.channel,
      jobPostId: order.jobPostId,
      duration: order.duration,
      userId: order.userId,
      postId: order.postId,
      anonPostId: order.anonPostId,
      boostPlanId: order.boostPlanId,
      bottlePackageCode: order.bottlePackageCode,
      vipPlanCode: order.vipPlanCode,
      autoRenew: order.autoRenew,
      renewContractId: order.renewContractId,
      renewRecordId: order.renewRecordId,
      amount: order.amount.toString(),
      status: order.status,
      paidAt: order.paidAt?.toISOString() ?? null,
      refundedAt: order.refundedAt?.toISOString() ?? null,
      refundReason: order.refundReason,
      wxTransactionId: order.wxTransactionId,
      wxRefundId: order.wxRefundId,
      refundStatus: order.refundStatus,
      createdAt: order.createdAt.toISOString(),
    };
  }
}
