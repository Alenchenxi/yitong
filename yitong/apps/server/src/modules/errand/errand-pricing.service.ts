import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ERRAND_PRICING_KEY, type ErrandPricingRules } from './errand.constants';
import { normalizePricingRules } from './errand-pricing';

// 计价规则读取/保存：AppConfig key=errand.pricing（缺省/脏值回落内置默认，管理端改价即时生效）
@Injectable()
export class ErrandPricingService {
  private readonly logger = new Logger(ErrandPricingService.name);

  constructor(private readonly prisma: PrismaService) {}

  async getRules(): Promise<ErrandPricingRules> {
    try {
      const row = await this.prisma.appConfig.findUnique({
        where: { key: ERRAND_PRICING_KEY },
        select: { value: true },
      });
      return normalizePricingRules(row?.value);
    } catch (e) {
      this.logger.warn(
        `load errand pricing failed, fallback to defaults: ${e instanceof Error ? e.message : String(e)}`,
      );
      return normalizePricingRules(undefined);
    }
  }

  async saveRules(input: unknown, updatedBy: string): Promise<ErrandPricingRules> {
    const rules = normalizePricingRules(input);
    await this.prisma.appConfig.upsert({
      where: { key: ERRAND_PRICING_KEY },
      create: {
        key: ERRAND_PRICING_KEY,
        value: rules as unknown as Prisma.InputJsonValue,
        updatedBy,
      },
      update: {
        value: rules as unknown as Prisma.InputJsonValue,
        updatedBy,
      },
    });
    return rules;
  }
}
