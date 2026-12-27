import { IsString, MaxLength, MinLength } from 'class-validator';

export class ClaimBottleTaskDto {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  taskCode!: string;
}
