import { Module } from '@nestjs/common';
import { AppConfigModule } from '../app-config/app-config.module';
import { TreeholeModule } from '../treehole/treehole.module';
import { DriftBottleController } from './drift-bottle.controller';
import { DriftBottleService } from './drift-bottle.service';
import { BottleWalletController } from './bottle-wallet.controller';
import { BottleWalletService } from './bottle-wallet.service';
import { BottleMatchController } from './bottle-match.controller';
import { BottleMatchService } from './bottle-match.service';
import { BottleFlyService } from './bottle-fly.service';
import { QiuboController } from './qiubo.controller';
import { QiuboService } from './qiubo.service';
import { BottleUnlockController } from './bottle-unlock.controller';
import { BottleUnlockService } from './bottle-unlock.service';

// P23-04 校园漂流瓶 + 匹配池模块；P24-03 扩展钱包/充值/匹配状态机/飞行卡/秋波暗号/掉马解冻。
// ModerationModule / ChatModule / NotificationModule 为 @Global，直接注入；AnonGuard / TreeholeService 由 TreeholeModule 导出。
@Module({
  imports: [AppConfigModule, TreeholeModule],
  controllers: [
    DriftBottleController,
    BottleWalletController,
    BottleMatchController,
    QiuboController,
    BottleUnlockController,
  ],
  providers: [
    DriftBottleService,
    BottleWalletService,
    BottleMatchService,
    BottleFlyService,
    QiuboService,
    BottleUnlockService,
  ],
  exports: [DriftBottleService, BottleWalletService],
})
export class DriftBottleModule {}
