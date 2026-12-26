import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ErrandService } from './errand.service';

// P22-04 跑腿超时未接单自动取消退款：每分钟扫一批（另有大厅/详情/我的列表惰性触发兜底）
@Injectable()
export class ErrandScheduler {
  private readonly logger = new Logger(ErrandScheduler.name);

  constructor(private readonly errand: ErrandService) {}

  @Cron('15 * * * * *')
  async expireOverdueOrders(): Promise<void> {
    try {
      const handled = await this.errand.expireOverdueOrders(20);
      if (handled > 0) this.logger.log(`errand overdue orders auto-cancelled: ${handled}`);
    } catch (e) {
      this.logger.error(`errand overdue scan failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
