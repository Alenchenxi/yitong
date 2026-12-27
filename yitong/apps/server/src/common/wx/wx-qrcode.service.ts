import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BizException } from '../exceptions/biz.exception';
import { WxAccessTokenService } from './wx-access-token.service';

export interface WxQrcodeParams {
  scene: string;
  page: string;
  width?: number;
  checkPath?: boolean;
}

export interface WxQrcodeImage {
  available: boolean;
  mock: boolean;
  imageBase64: string | null;
  mimeType: 'image/png' | null;
  hint: string;
}

interface WxQrcodeErrorResp {
  errcode?: number;
  errmsg?: string;
}

// 微信 getwxacodeunlimit scene 限制：最大 32 个可见字符，支持数字/大小写字母与部分特殊字符
const SCENE_MAX_LENGTH = 32;
const SCENE_PATTERN = /^[0-9A-Za-z!#$&'()*+,/:;=?@\-._~]+$/;
// 小程序码按「页面 + scene + 宽度」缓存，避免同一海报重复调用微信接口（微信侧有调用限额）
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;

// P24-04 微信小程序码（wxa/getwxacodeunlimit）生成：
// access_token 复用 WxAccessTokenService（缓存）；缺凭证时 dev 返回 mock 占位（available=false + hint），
// production 缺凭证/微信报错 fail-closed 抛 90003，不返回伪造二维码。
@Injectable()
export class WxQrcodeService {
  private readonly logger = new Logger(WxQrcodeService.name);
  private readonly cache = new Map<string, { expiresAt: number; imageBase64: string }>();

  constructor(
    private readonly config: ConfigService,
    private readonly wxToken: WxAccessTokenService,
  ) {}

  async getUnlimited(params: WxQrcodeParams): Promise<WxQrcodeImage> {
    const scene = params.scene ?? '';
    const page = params.page ?? '';
    if (!scene) throw new BizException(90003, '小程序码 scene 不能为空');
    if (scene.length > SCENE_MAX_LENGTH) {
      throw new BizException(90003, '小程序码 scene 超出 32 字符限制');
    }
    if (!SCENE_PATTERN.test(scene)) throw new BizException(90003, '小程序码 scene 含非法字符');
    if (!page || page.startsWith('/')) throw new BizException(90003, '小程序码页面路径不合法');

    if (this.wxToken.isMock()) {
      if (process.env.NODE_ENV === 'production') {
        // 生产缺 WX_USER_APPID / WX_USER_SECRET：fail-closed，不返回伪造小程序码
        throw new BizException(90003, '微信小程序码不可用：未配置 WX_USER_APPID/WX_USER_SECRET');
      }
      this.logger.warn('WX credentials not set; using mock qrcode placeholder for dev');
      return {
        available: false,
        mock: true,
        imageBase64: null,
        mimeType: null,
        hint: '开发环境未配置微信凭证，海报暂不展示小程序码',
      };
    }

    const width = params.width ?? 430;
    const cacheKey = `${page}|${scene}|${width}`;
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        available: true,
        mock: false,
        imageBase64: cached.imageBase64,
        mimeType: 'image/png',
        hint: '',
      };
    }

    const accessToken = await this.wxToken.getAccessToken();
    let response: Response;
    try {
      response = await fetch(
        `https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=${encodeURIComponent(accessToken)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            scene,
            page,
            check_path: params.checkPath ?? false,
            env_version: this.resolveEnvVersion(),
            width,
            auto_color: false,
          }),
          signal: AbortSignal.timeout(10_000),
        },
      );
    } catch {
      throw new BizException(90003, '微信小程序码生成失败，请稍后重试', HttpStatus.BAD_GATEWAY);
    }
    if (!response.ok) {
      throw new BizException(
        90003,
        `微信小程序码生成失败: HTTP ${response.status}`,
        HttpStatus.BAD_GATEWAY,
      );
    }

    const contentType = response.headers.get('content-type') ?? '';
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!contentType.includes('image/') || buffer.length < 100) {
      let message = '微信小程序码生成失败';
      try {
        const payload = JSON.parse(buffer.toString('utf8')) as WxQrcodeErrorResp;
        if (payload.errmsg) message += `: ${payload.errmsg}`;
      } catch {
        // 微信异常响应不是 JSON 时保留通用错误文案
      }
      throw new BizException(90003, message, HttpStatus.BAD_GATEWAY);
    }

    const imageBase64 = buffer.toString('base64');
    if (this.cache.size >= CACHE_MAX_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    this.cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, imageBase64 });
    return { available: true, mock: false, imageBase64, mimeType: 'image/png', hint: '' };
  }

  private resolveEnvVersion(): 'release' | 'trial' | 'develop' {
    const configured = this.config.get<string>('WX_QRCODE_ENV_VERSION');
    if (configured === 'release' || configured === 'trial' || configured === 'develop') {
      return configured;
    }
    return process.env.NODE_ENV === 'production' ? 'release' : 'develop';
  }
}
