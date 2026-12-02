import { IsArray, IsNotEmpty, IsOptional, IsObject, IsUUID } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ExportExamPdfDto {
  @ApiProperty({
    description: 'Danh sách ID các lớp thi cần xuất file PDF',
    example: ['d3b07384-d113-4632-a27b-a0dc5c889a71'],
    type: [String],
  })
  @IsArray({ message: 'classIds phải là một mảng' })
  @IsNotEmpty({ message: 'Danh sách classIds không được để trống' })
  @IsUUID('all', { each: true, message: 'Mỗi phần tử trong classIds phải là UUID hợp lệ' })
  classIds: string[];

  @ApiPropertyOptional({
    description: 'Bản đồ tên giám thị theo từng lớp thi (classId -> tên giám thị)',
    example: { 'd3b07384-d113-4632-a27b-a0dc5c889a71': 'TS. Nguyễn Văn A' },
    type: Object,
  })
  @IsOptional()
  @IsObject({ message: 'invigilators phải là một object (key-value)' })
  invigilators?: Record<string, string>;
}
