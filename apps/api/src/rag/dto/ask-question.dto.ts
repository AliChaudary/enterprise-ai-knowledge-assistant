import {
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class AskQuestionDto {
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  question: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  topK?: number;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  documentIds?: string[];
}
