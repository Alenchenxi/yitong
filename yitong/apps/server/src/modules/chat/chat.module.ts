import { Global, Module } from '@nestjs/common';
import { ChatController } from './chat.controller';
import { ChatGateway, CHAT_SERVICE_TOKEN } from './chat.gateway';
import { ChatService } from './chat.service';
import { ImService } from './im.service';

// 全局聊天模块：ImService 供 treehole（匿名聊/派对房）/ job（站内沟通）/ 客服注入消费
@Global()
@Module({
  controllers: [ChatController],
  providers: [
    ChatService,
    ImService,
    ChatGateway,
    // 别名 token：供 ChatGateway 懒解析 ChatService（避免循环构造依赖，P10 攒局私聊 WS 统一发送）
    { provide: CHAT_SERVICE_TOKEN, useExisting: ChatService },
  ],
  exports: [ChatService, ImService, ChatGateway],
})
export class ChatModule {}
