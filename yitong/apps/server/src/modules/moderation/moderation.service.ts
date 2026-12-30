import { Injectable, Logger, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { WxAccessTokenService } from '../../common/wx/wx-access-token.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AppConfigService } from '../app-config/app-config.service';
import type { ModerationWordLists } from '../app-config/moderation-words';
import Jimp from 'jimp';

// mediaCheckAsync v2 提交响应（成功返回 trace_id，审核结果异步回调 wxa_media_check）
interface MediaCheckSubmitResp {
  errcode?: number;
  errmsg?: string;
  trace_id?: string;
}

interface SecCheckResp {
  errcode?: number;
  errmsg?: string;
  result?: { suggest?: string; label?: number };
  detail?: Array<{ strategy?: string; errcode?: number; suggest?: string; label?: number }>;
}

// img_sec_check 为 v1 接口：仅 errcode/errmsg，无 v2 的 result.suggest 结构
interface ImgSecCheckResp {
  errcode?: number;
  errmsg?: string;
}

// img_sec_check 官方限制：图片 ≤1MB、像素 ≤750x1334，仅 png/jpeg
const IMG_MAX_WIDTH = 750;
const IMG_MAX_HEIGHT = 1334;
const IMG_MAX_BYTES = 1_000_000;
const IMG_JPEG_QUALITY = 80;
const IMG_JPEG_QUALITY_FALLBACK = 60;

// 文本内容安全分片：微信 msgSecCheck 单次内容上限 2000 字，超长文本按码点切分并保留重叠，
// 避免整段超长描述一次送检被拒或漏检。
const TEXT_CHUNK_SIZE = 2000;
const TEXT_CHUNK_OVERLAP = 100;

// 内容安全：封装微信 msgSecCheck（文本）/ imgSecCheck（图片）。
// 命中违规抛 BizException(90002)，由全局 AllExceptionsFilter 统一返回。
// 设计：文本 v2 仅 'risky' 判违规并拦截；'review'（需人工复审）只记录不拦截，留给后续 moderation 队列。
// 图片 v1：errcode 0=通过、87014=违规；其余视为不可用。
// 不可用口径（请求失败 / 非 200 / 响应非 JSON / errcode 业务错误 / 缺审核结论）：
// 生产 fail-closed 抛 90003，非生产 fail-open 仅告警——未拿到明确审核结论不默认放行。
@Injectable()
export class ModerationService {
  private readonly logger = new Logger(ModerationService.name);
  private static readonly WORD_CACHE_TTL_MS = 30_000;
  private wordCache: { lists: ModerationWordLists; loadedAt: number } | null = null;

  constructor(
    private readonly wxToken: WxAccessTokenService,
    @Optional() private readonly appConfig?: AppConfigService,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  // P23-06：mediaCheckAsync v2 异步图片审核开关（默认关闭，保持同步 img_sec_check v1 行为）。
  // 无真实微信凭证时（dev mock）不进入异步链路：回退同步 checkImage（dev 跳过；prod fail-closed 90003）。
  isImageAsyncEnabled(): boolean {
    return process.env.WX_MEDIA_CHECK_ASYNC === 'true' && !this.wxToken.isMock();
  }

  // 异步任务超时毫秒（WX_MEDIA_CHECK_TIMEOUT_SECONDS，默认 300s）
  mediaCheckTimeoutMs(): number {
    const raw = Number(process.env.WX_MEDIA_CHECK_TIMEOUT_SECONDS);
    const seconds = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 300;
    return seconds * 1000;
  }

  // 超时后自动重提次数（WX_MEDIA_CHECK_MAX_RETRY，默认 0 = 不重提，直接 EXPIRED 转人工）
  mediaCheckMaxRetry(): number {
    const raw = Number(process.env.WX_MEDIA_CHECK_MAX_RETRY);
    return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0;
  }

  // P23-06 异步提交单张图片审核（微信 wxa/media_check_async v2，media_type=2 图片 / 1 音频）。
  // 返回 trace_id；非 prod 接口不可用时 fail-open 返回 null（与同步 checkImage 非 prod 口径一致），
  // prod 缺凭证/接口失败/缺 trace_id 一律 fail-closed 抛 90003。
  async submitMediaCheck(input: {
    mediaUrl: string;
    openid?: string;
    mediaType?: 'image' | 'voice';
  }): Promise<{ traceId: string | null }> {
    const { mediaUrl, openid, mediaType = 'image' } = input;
    if (!mediaUrl) return { traceId: null };
    if (this.wxToken.isMock()) {
      if (process.env.NODE_ENV === 'production') {
        throw new BizException(90003, '微信凭证未配置，内容安全不可用');
      }
      this.logger.warn('moderation: WX credentials not set; skip async media check (dev mock)');
      return { traceId: null };
    }
    if (!openid) {
      this.handleCheckUnavailable('mediaCheckAsync missing openid');
      return { traceId: null };
    }
    const token = await this.wxToken.getAccessToken();
    const url = `https://api.weixin.qq.com/wxa/media_check_async?access_token=${token}`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          media_url: mediaUrl,
          media_type: mediaType === 'voice' ? 1 : 2,
          version: 2,
          scene: 4,
          openid,
        }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      this.handleCheckUnavailable('mediaCheckAsync request failed');
      return { traceId: null };
    }
    if (!res.ok) {
      this.handleCheckUnavailable(`mediaCheckAsync HTTP ${res.status}`);
      return { traceId: null };
    }
    let data: MediaCheckSubmitResp;
    try {
      data = (await res.json()) as MediaCheckSubmitResp;
    } catch {
      this.handleCheckUnavailable('mediaCheckAsync invalid JSON response');
      return { traceId: null };
    }
    if (data.errcode !== undefined && data.errcode !== 0) {
      this.handleCheckUnavailable(
        `mediaCheckAsync errcode ${data.errcode} (${data.errmsg ?? 'no errmsg'})`,
      );
      return { traceId: null };
    }
    if (!data.trace_id) {
      this.handleCheckUnavailable('mediaCheckAsync response missing trace_id');
      return { traceId: null };
    }
    return { traceId: data.trace_id };
  }

  // P23-06 记录异步审核任务（回调按 traceId 幂等更新）。
  // 审核表内部保存 openid/ownerOpenid 用于回调与重提；匿名红线：不写入任何匿名业务表。
  async trackMediaCheckTask(
    input: {
      traceId: string;
      mediaUrl: string;
      url?: string;
      openid: string;
      bizType: string;
      bizId: string;
      type?: 'image' | 'voice';
    },
    client?: Prisma.TransactionClient,
  ): Promise<void> {
    if (!input.traceId || !input.mediaUrl) return;
    const data: Prisma.MediaCheckTaskUncheckedCreateInput = {
      traceId: input.traceId,
      type: input.type === 'voice' ? 'voice' : 'image',
      openid: input.openid,
      ownerOpenid: input.openid,
      url: input.url ?? input.mediaUrl,
      mediaUrl: input.mediaUrl,
      status: 'PENDING',
      bizType: input.bizType,
      bizId: input.bizId,
      expireAt: new Date(Date.now() + this.mediaCheckTimeoutMs()),
    };
    if (client) {
      await client.mediaCheckTask.create({ data });
      return;
    }
    if (!this.prisma?.mediaCheckTask) return;
    await this.prisma.mediaCheckTask.create({ data });
  }

  // P25-04 通用异步提交（先发后审业务用）：内容创建成功后提交 mediaCheckAsync 并登记任务。
  // - 支持 image / voice（voice 走 media_type=1，由同一开关 WX_MEDIA_CHECK_ASYNC 控制）
  // - 不抛错、不回滚已发布内容；提交失败（含 prod 90003）记 FAILED 人工任务 + error 告警，
  //   管理员可在 /admin/media-checks 人工通过/驳回（驳回走同一自动下架链路）
  // - 匿名红线：openid 只写入内部 media_check_tasks，不进入业务表
  async submitMediaChecksForBiz(input: {
    bizType: string;
    bizId: string;
    openid?: string;
    mediaUrls: string[];
    type?: 'image' | 'voice';
  }): Promise<{ submitted: number; failed: number }> {
    const type = input.type === 'voice' ? 'voice' : 'image';
    const urls = (input.mediaUrls ?? []).map((url) => (url ?? '').trim()).filter(Boolean);
    let submitted = 0;
    let failed = 0;
    for (const mediaUrl of urls) {
      let traceId: string | null = null;
      if (!input.openid) {
        this.logger.error(`async media submit missing openid biz=${input.bizType}:${input.bizId}`);
      } else {
        try {
          const res = await this.submitMediaCheck({
            mediaUrl,
            openid: input.openid,
            mediaType: type,
          });
          traceId = res?.traceId ?? null;
        } catch (e) {
          this.logger.error(
            `async media submit failed biz=${input.bizType}:${input.bizId}: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
      }
      if (traceId && input.openid) {
        try {
          await this.trackMediaCheckTask({
            traceId,
            mediaUrl,
            openid: input.openid,
            bizType: input.bizType,
            bizId: input.bizId,
            type,
          });
          submitted += 1;
          continue;
        } catch (e) {
          this.logger.error(
            `async media track failed biz=${input.bizType}:${input.bizId}: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
      }
      // 提交/登记失败：告警 + 记 FAILED 人工处置任务（合成 traceId 避免与微信 trace 冲突）
      await this.recordFailedMediaCheckTask({
        mediaUrl,
        openid: input.openid,
        bizType: input.bizType,
        bizId: input.bizId,
        type,
      }).catch((e: unknown) =>
        this.logger.error(
          `record failed media task error: ${e instanceof Error ? e.message : String(e)}`,
        ),
      );
      failed += 1;
    }
    return { submitted, failed };
  }

  private async recordFailedMediaCheckTask(input: {
    mediaUrl: string;
    openid?: string;
    bizType: string;
    bizId: string;
    type: 'image' | 'voice';
  }): Promise<void> {
    if (!this.prisma?.mediaCheckTask) return;
    const openid = input.openid ?? 'unknown';
    await this.prisma.mediaCheckTask.create({
      data: {
        traceId: `local-failed-${randomUUID()}`,
        type: input.type,
        openid,
        ownerOpenid: openid,
        url: input.mediaUrl,
        mediaUrl: input.mediaUrl,
        status: 'FAILED',
        suggest: 'submit-failed',
        bizType: input.bizType,
        bizId: input.bizId,
        expireAt: new Date(Date.now() + this.mediaCheckTimeoutMs()),
      },
    });
  }

  // 文本检测；openid 用于 v2 接口的用户维度（可为空，mock 模式忽略）
  // P21-05：先查本地词库（屏蔽词拦截 90002，白名单词优先豁免），mock 模式同样生效；
  // 白名单仅豁免本地词库，微信内容安全检测仍按原文执行。
  async checkText(content: string, openid?: string): Promise<void> {
    if (!content) return;
    await this.checkLocalWords(content);
    if (this.wxToken.isMock()) {
      if (process.env.NODE_ENV === 'production') {
        throw new BizException(90003, '微信凭证未配置，内容安全不可用');
      }
      this.logger.warn('moderation: WX credentials not set; skip text check (dev mock)');
      return;
    }
    const token = await this.wxToken.getAccessToken();
    // 超长文本按 2000 字/片（相邻片重叠 100 字、按 Unicode 码点切分不拆 emoji 代理对）串行送检；
    // ≤2000 字保持单次请求不变。
    for (const chunk of this.splitTextChunks(content)) {
      await this.checkTextChunk(chunk, openid, token);
    }
  }

  // 按 Unicode 码点切分超长文本：每片 ≤2000 码点，相邻片重叠 100 码点；
  // Array.from 以码点为切分单位，不会把 emoji 等代理对拆成半个字符。
  private splitTextChunks(content: string): string[] {
    const codePoints = Array.from(content);
    if (codePoints.length <= TEXT_CHUNK_SIZE) return [content];
    const chunks: string[] = [];
    let start = 0;
    while (start < codePoints.length) {
      const end = Math.min(start + TEXT_CHUNK_SIZE, codePoints.length);
      chunks.push(codePoints.slice(start, end).join(''));
      if (end >= codePoints.length) break;
      start = end - TEXT_CHUNK_OVERLAP;
    }
    return chunks;
  }

  // 单次微信 msgSecCheck 请求（单片文本）。
  private async checkTextChunk(
    content: string,
    openid: string | undefined,
    token: string,
  ): Promise<void> {
    const url = `https://api.weixin.qq.com/wxa/msg_sec_check?access_token=${token}`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // scene=4 社交日志（论坛/动态），符合表白墙/树洞场景
        body: JSON.stringify({ version: 2, scene: 4, openid: openid ?? '', content }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      // 接口故障/响应异常时：生产 fail-closed（90003 稍后重试），非生产 fail-open + 告警。
      this.handleCheckUnavailable('msgSecCheck request failed');
      return;
    }
    if (!res.ok) {
      this.handleCheckUnavailable(`msgSecCheck HTTP ${res.status}`);
      return;
    }
    let data: SecCheckResp;
    try {
      data = (await res.json()) as SecCheckResp;
    } catch {
      this.handleCheckUnavailable('msgSecCheck invalid JSON response');
      return;
    }
    if (data.errcode !== undefined && data.errcode !== 0) {
      // HTTP 200 但微信返回业务错误（如 40001 token 失效），不得当作审核通过
      this.handleCheckUnavailable(
        `msgSecCheck errcode ${data.errcode} (${data.errmsg ?? 'no errmsg'})`,
      );
      return;
    }
    // 拿不到明确审核结论（缺 result/detail.suggest）不得默认放行（原 `?? 'pass'` fail-open 弱点已加固）
    const suggest = data.result?.suggest ?? data.detail?.[0]?.suggest;
    if (!suggest) {
      this.handleCheckUnavailable('msgSecCheck response missing suggest');
      return;
    }
    if (suggest === 'risky') {
      throw new BizException(90002, '内容包含违规信息，请修改后重试');
    }
    if (suggest === 'review') {
      this.logger.warn(`msgSecCheck review (label=${data.result?.label}); 需人工复审`);
    }
  }

  // 本地词库检测：白名单词先从文本剥离（以空格占位，避免拼接出新词），再匹配屏蔽词（忽略大小写）。
  // 错误文案与微信内容安全一致，不向用户暴露具体命中的词或词库内容。
  private async checkLocalWords(content: string): Promise<void> {
    const lists = await this.getWordLists();
    if (lists.blockedWords.length === 0) return;
    const text = this.stripAllowedWords(
      content.toLowerCase(),
      lists.allowedWords.map((word) => word.toLowerCase()),
    );
    for (const word of lists.blockedWords) {
      const needle = word.toLowerCase();
      if (needle && text.includes(needle)) {
        throw new BizException(90002, '内容包含违规信息，请修改后重试');
      }
    }
  }

  private stripAllowedWords(content: string, allowedWords: string[]): string {
    let text = content;
    const sorted = [...allowedWords].sort((a, b) => b.length - a.length);
    for (const word of sorted) {
      if (word && text.includes(word)) {
        text = text.split(word).join(' ');
      }
    }
    return text;
  }

  // 短缓存（30s）避免每次发帖/评论都查 AppConfig；读取失败按空词库降级并告警，不阻断业务。
  private async getWordLists(): Promise<ModerationWordLists> {
    const now = Date.now();
    if (this.wordCache && now - this.wordCache.loadedAt < ModerationService.WORD_CACHE_TTL_MS) {
      return this.wordCache.lists;
    }
    if (!this.appConfig) {
      return { blockedWords: [], allowedWords: [] };
    }
    try {
      const lists = await this.appConfig.getModerationWordLists();
      this.wordCache = { lists, loadedAt: now };
      return lists;
    } catch (e) {
      this.logger.warn(
        `moderation local words load failed: ${e instanceof Error ? e.message : String(e)}`,
      );
      return this.wordCache?.lists ?? { blockedWords: [], allowedWords: [] };
    }
  }

  // 图片检测；传入可公网访问的图片 URL（即 COS 上传后返回的 url）。
  // wxa/img_sec_check 只收二进制（≤1MB、像素 ≤750x1334，收 URL 的是异步 mediaCheckAsync），
  // 故先下载图片并规范化到限制内再以二进制提交；v1 无 suggest 字段，违规以 errcode 87014 表达。
  async checkImage(imageUrl: string): Promise<void> {
    if (!imageUrl) return;
    if (this.wxToken.isMock()) {
      if (process.env.NODE_ENV === 'production') {
        throw new BizException(90003, '微信凭证未配置，内容安全不可用');
      }
      this.logger.warn('moderation: WX credentials not set; skip image check (dev mock)');
      return;
    }
    const token = await this.wxToken.getAccessToken();
    const url = `https://api.weixin.qq.com/wxa/img_sec_check?access_token=${token}`;
    let bytes: Buffer;
    try {
      bytes = await this.fetchNormalizedImage(imageUrl);
    } catch (e) {
      // 确定性拒绝（超限/不可解码）直接透传具体文案（不区分环境，同 90002 口径）；瞬态失败走不可用
      if (e instanceof BizException) throw e;
      this.handleCheckUnavailable(
        `imgSecCheck image fetch/normalize failed: ${e instanceof Error ? e.message : 'unknown'}`,
      );
      return;
    }
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: bytes,
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      this.handleCheckUnavailable('imgSecCheck request failed');
      return;
    }
    if (!res.ok) {
      this.handleCheckUnavailable(`imgSecCheck HTTP ${res.status}`);
      return;
    }
    let data: ImgSecCheckResp;
    try {
      data = (await res.json()) as ImgSecCheckResp;
    } catch {
      this.handleCheckUnavailable('imgSecCheck invalid JSON response');
      return;
    }
    if (data.errcode === 87014) {
      throw new BizException(90002, '图片包含违规内容，请更换后重试');
    }
    if (data.errcode !== 0) {
      // 同 checkText：HTTP 200 业务错误/缺 errcode 不当作审核通过
      this.handleCheckUnavailable(
        `imgSecCheck errcode ${data.errcode ?? 'missing'} (${data.errmsg ?? 'no errmsg'})`,
      );
      return;
    }
  }

  // 下载图片并规范化到 img_sec_check 限制内：像素超限先 scaleToFit；格式/体积不满足时 JPEG 重编码。
  // 两类确定性失败直抛 90003 细分文案（用户可自助换图解决）；下载失败仍抛普通 Error 走瞬态不可用。
  private async fetchNormalizedImage(imageUrl: string): Promise<Buffer> {
    const res = await fetch(imageUrl, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      throw new Error(`image HTTP ${res.status}`);
    }
    const raw = Buffer.from(await res.arrayBuffer());
    let image: Jimp;
    try {
      image = await Jimp.read(raw);
    } catch {
      // webp 等不可解码格式：用户换图即可解决，报具体原因
      throw new BizException(90003, '图片格式不支持安全审核，请更换图片后重试');
    }
    const oversizePixels = image.getWidth() > IMG_MAX_WIDTH || image.getHeight() > IMG_MAX_HEIGHT;
    if (!oversizePixels && raw.length <= IMG_MAX_BYTES && this.isJpegOrPng(raw)) {
      return raw;
    }
    if (oversizePixels) {
      image.scaleToFit(IMG_MAX_WIDTH, IMG_MAX_HEIGHT);
    }
    let out = await image.quality(IMG_JPEG_QUALITY).getBufferAsync(Jimp.MIME_JPEG);
    if (out.length > IMG_MAX_BYTES) {
      out = await image.quality(IMG_JPEG_QUALITY_FALLBACK).getBufferAsync(Jimp.MIME_JPEG);
    }
    if (out.length > IMG_MAX_BYTES) {
      throw new BizException(90003, '图片过大，无法完成安全审核，请更换图片后重试');
    }
    return out;
  }

  // JPEG: FF D8 FF；PNG: 89 50 4E 47
  private isJpegOrPng(raw: Buffer): boolean {
    if (raw.length < 4) return false;
    if (raw[0] === 0xff && raw[1] === 0xd8 && raw[2] === 0xff) return true;
    return raw[0] === 0x89 && raw[1] === 0x50 && raw[2] === 0x4e && raw[3] === 0x47;
  }

  // 视频审核 stub：微信侧 mediaCheckAsync 为异步回调链路，P0 暂走 fail-open（仅告警不拦截）。
  // 视频封面已由 checkImage 覆盖；完整视频帧审核留 P3-06 内容安全覆盖矩阵补全。
  checkVideoStub(videoUrl: string): void {
    this.logger.warn(`video moderation stub (fail-open): ${videoUrl}; 完整视频审核待 P3-06 接入`);
  }

  private handleCheckUnavailable(reason: string): void {
    if (process.env.NODE_ENV === 'production') {
      this.logger.error(`${reason}; fail-closed`);
      throw new BizException(90003, '内容安全服务不可用，请稍后重试');
    }
    this.logger.error(`${reason}; fail-open in non-production`);
  }
}
