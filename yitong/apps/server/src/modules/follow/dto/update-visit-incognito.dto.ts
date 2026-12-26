import { IsBoolean } from 'class-validator';

// P21-06 隐身访问开关（访问他人主页时以「神秘访客」展示）
export class UpdateVisitIncognitoDto {
  @IsBoolean()
  enabled!: boolean;
}
