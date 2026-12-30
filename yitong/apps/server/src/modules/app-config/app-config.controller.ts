import { Controller, Get } from '@nestjs/common';
import { ok } from '../../common/dto/api-response';
import { Public } from '../auth/public.decorator';
import { AppConfigService } from './app-config.service';

@Controller('app-config')
export class AppConfigController {
  constructor(private readonly appConfig: AppConfigService) {}

  @Get('anonymous-content')
  @Public()
  async getAnonymousContentVisibility() {
    return ok(await this.appConfig.getAnonymousContentVisibility());
  }

  @Get('job')
  @Public()
  async getJobModuleVisibility() {
    return ok(await this.appConfig.getJobModuleVisibility());
  }

  @Get('social')
  @Public()
  async getSocialModuleVisibility() {
    return ok(await this.appConfig.getSocialModuleVisibility());
  }

  // P2-79 小程序版本更新说明（用户端更新弹窗展示；@Public 无需登录）
  @Get('mp-release-notes')
  @Public()
  async getMpReleaseNotes() {
    return ok(await this.appConfig.getMpReleaseNotes());
  }

  // P13 举报原因配置（用户端举报弹层拉取；@Public 无需登录）
  @Get('report-reasons')
  @Public()
  async getReportReasons() {
    return ok(await this.appConfig.getReportReasons());
  }

  // 节日主题远程配置（用户端启动/回前台拉取；@Public 无需登录）
  @Get('festival-theme')
  @Public()
  async getFestivalThemeConfig() {
    return ok(await this.appConfig.getFestivalThemeConfig());
  }
}
