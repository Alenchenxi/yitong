import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { ok } from '../../common/dto/api-response';
import type { AuthenticatedRequest } from './types';
import { CredentialService } from './credential.service';
import { SubmitCredentialDto } from './dto/submit-credential.dto';

// P27 学生证件认证（用户侧接口；图片复用 POST /uploads）
@Controller('credentials')
export class CredentialController {
  constructor(private readonly credential: CredentialService) {}

  @Post()
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  async submit(@Body() dto: SubmitCredentialDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.credential.submit(uid, dto));
  }

  @Get('me')
  async me(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.credential.getMine(uid));
  }
}
