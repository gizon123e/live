import { IsMongoId, IsNotEmpty, IsString } from 'class-validator';

export class StartLiveStreamingDto {
  @IsNotEmpty()
  @IsString()
  title: string;

  @IsNotEmpty()
  @IsString()
  ustadz: string;

  @IsNotEmpty()
  @IsMongoId()
  themeId: string;

  @IsNotEmpty()
  durasi: number;
}
