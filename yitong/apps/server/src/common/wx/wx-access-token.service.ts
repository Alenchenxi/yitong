import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BizException } from '../exceptions/biz.exception';

interface WxTokenResp {
  access_token?: string;
  expires_in?: number;
  errcode?: number;
  errmsg?: string;
}

const STABLE_TOKEN_URL = 'https://api.weixin.qq.com/cgi-bin/stable_token';

// 微信平台级 access_token（用于 msgSecCheck / imgSecCheck 等内容安全接口）。
// 与 code2session 返回的 session_key 不同：access_token 是稳定凭证，需服务端缓存复用。
// 用 cgi-bin/stable_token（POST）而非 cgi-bin/token：普通 gettoken 每次获取都会作废旧 token，
// 同 AppID 的其他调用/进程一刷新就会让本进程缓存的 token 失效（msgSecCheck 40001）；
// stable_token 不刷新即返回同一有效 token，force_refresh 固定 false 避免互相作废。
@Injectable()
export class WxAccessTokenService {
  private readonly logger = new Logger(WxAccessTokenService.name);
  private token: string | null = null;
  private expiresAt = 0;
  // 并发冷启动去重：同一时刻只发一次请求，其余调用共享该 in-flight promise
  private inFlight: Promise<string> | null = null;

  constructor(private readonly config: ConfigService) {}

  // 是否缺少真实微信凭证（开发态走 mock）
  isMock(): boolean {
    return (
      !this.config.get<string>('WX_USER_APPID') ||
      !this.config.get<string>('WX_USER_SECRET')
    );
  }

  async getAccessToken(): Promise<string> {
    const now = Date.now();
    if (this.token && now < this.expiresAt) return this.token;
    if (this.inFlight) return this.inFlight;

    const req = this.fetchStableToken();
    this.inFlight = req;
    try {
      return await req;
    } finally {
      // 成功/失败都清掉 in-flight：失败不缓存，下一次调用可重取
      if (this.inFlight === req) this.inFlight = null;
    }
  }

  // 使缓存 token 失效（内容安全接口返回 40001/40014/42001 时由调用方触发后重试）。
  // 未传 token 或传入 token 与当前缓存一致时清空缓存；传入旧 token（已在别处刷新）不操作。
  // 不影响进行中的 in-flight 请求。
  invalidateAccessToken(token?: string): void {
    if (token !== undefined && token !== this.token) return;
    this.token = null;
    this.expiresAt = 0;
  }

  private async fetchStableToken(): Promise<string> {
    const appid = this.config.get<string>('WX_USER_APPID');
    const secret = this.config.get<string>('WX_USER_SECRET');
    if (!appid || !secret) {
      if (process.env.NODE_ENV === 'production') {
        throw new BizException(90003, '微信凭证未配置，内容安全不可用');
      }
      this.logger.warn('WX credentials not set; using mock access_token for dev');
      return 'mock-access-token';
    }

    let res: Response;
    try {
      res = await fetch(STABLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'client_credential',
          appid,
          secret,
          force_refresh: false,
        }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new BizException(90003, '微信 access_token 获取失败，请稍后重试');
    }
    if (!res.ok) {
      throw new BizException(90003, `微信 access_token 获取失败: HTTP ${res.status}`);
    }
    let data: WxTokenResp;
    try {
      data = (await res.json()) as WxTokenResp;
    } catch {
      throw new BizException(90003, '微信 access_token 获取失败: 响应解析失败');
    }
    if (!data.access_token) {
      throw new BizException(
        90003,
        `微信 access_token 获取失败: ${data.errmsg ?? data.errcode ?? '未知错误'}`,
      );
    }
    // 提前 60s 过期，避免边界处用过期 token（以响应到达时刻为基准）
    this.token = data.access_token;
    this.expiresAt = Date.now() + (data.expires_in ?? 7200) * 1000 - 60_000;
    return this.token;
  }
}
