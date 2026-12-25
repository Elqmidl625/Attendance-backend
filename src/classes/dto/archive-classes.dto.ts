import { ArrayNotEmpty, IsArray, IsBoolean, IsUUID } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ArchiveClassesDto {
  @ApiProperty({
    description: 'Danh sách UUID các lớp thi cần lưu trữ hoặc khôi phục',
    example: ['d3b07384-d113-4632-a27b-a0dc5c889a71'],
    type: [String],
  })
  @IsArray({ message: 'classIds phải là một mảng' })
  @ArrayNotEmpty({ message: 'Danh sách classIds không được để trống' })
  @IsUUID('all', { each: true, message: 'Mỗi phần tử trong classIds phải là UUID hợp lệ' })
  classIds!: string[];

  @ApiProperty({
    description: 'true = Lưu trữ (ẩn lớp), false = Khôi phục về danh sách đang hoạt động',
    example: true,
  })
  @IsBoolean({ message: 'isArchived phải là giá trị boolean (true/false)' })
  isArchived!: boolean;
}
