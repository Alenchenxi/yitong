import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';

async function bootstrap() {
  // rawBody=true：微信支付/退款回调验签需要原始请求体（req.rawBody）
  // bodyParser=false + 自定义 2mb 上限：岗位描述/任职要求放宽到 20000 字后，默认 100kb 会 413；
  // useBodyParser 会保留 rawBody 解析，支付/退款回调验签不受影响。
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    bodyParser: false,
  });
  app.useBodyParser('json', { limit: '2mb' });
  app.useBodyParser('urlencoded', { extended: true, limit: '2mb' });
  const config = app.get(ConfigService);
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableCors();
  const port = Number(config.get<string>('PORT')) || 3000;
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`🚀 server on http://localhost:${port}/api/v1`);
}

bootstrap();
