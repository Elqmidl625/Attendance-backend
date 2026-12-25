import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  Req,
  Res,
  ParseUUIDPipe,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiQuery, ApiBearerAuth, ApiBody } from '@nestjs/swagger';
import { ClassesService } from './classes.service';
import { ClassQueryService } from './class-query.service';
import { ExamPdfExportService } from './services/exam-pdf-export.service';
import { StudentSearchService, type StudentSearchResponse } from './services/student-search.service';
import { ExportExamPdfDto } from './dto/export-exam-pdf.dto';
import { ArchiveClassesDto } from './dto/archive-classes.dto';
import type { Class, Student, ClassWithStudents } from '../common/types';
import { extractUserId } from '../common/utils/request-parser.util';

@ApiTags('classes')
@ApiBearerAuth('bearer')
@Controller('classes')
export class ClassesController {
  constructor(
    private readonly classesService: ClassesService,
    private readonly classQueryService: ClassQueryService,
    private readonly examPdfExportService: ExamPdfExportService,
    private readonly studentSearchService: StudentSearchService,
  ) {}

  @Get('students/search')
  @ApiOperation({ summary: 'Tìm kiếm sinh viên xuyên suốt các lớp / file Excel đã upload' })
  @ApiQuery({ name: 'q', required: true, description: 'Từ khóa tìm kiếm (MSSV hoặc Họ tên, tối thiểu 2 ký tự)' })
  @ApiQuery({ name: 'importHistoryId', required: false, description: 'UUID bản ghi import để lọc trong 1 file Excel cụ thể' })
  @ApiQuery({ name: 'limit', required: false, description: 'Số kết quả tối đa (mặc định 50, tối đa 100)' })
  @ApiResponse({ status: 200, description: 'Danh sách sinh viên khớp kèm thông tin phòng thi' })
  async searchStudents(
    @Query('q') q: string,
    @Query('importHistoryId') importHistoryId: string | undefined,
    @Query('limit') limit: string | undefined,
    @Req() req: any,
  ): Promise<StudentSearchResponse> {
    const userId = extractUserId(req);
    return this.studentSearchService.searchStudents(
      userId,
      q,
      importHistoryId,
      limit ? Number(limit) : 50,
    );
  }

  @Post('export-pdf')
  @ApiOperation({ summary: 'Xuất file PDF danh sách thí sinh dự thi chuẩn form Đại học Bách Khoa Hà Nội' })
  @ApiBody({ type: ExportExamPdfDto })
  @ApiResponse({ status: 200, description: 'File PDF nhị phân' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy lớp thi hợp lệ' })
  async exportPdf(
    @Body() body: ExportExamPdfDto,
    @Req() req: any,
    @Res() res: Response,
  ) {
    const userId = extractUserId(req);
    const { stream, fileName } = await this.examPdfExportService.exportPdf(body, userId);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(fileName)}"`,
    );

    stream.pipe(res);
    (stream as any).end();
  }

  @Patch('archive')
  @ApiOperation({ summary: 'Lưu trữ (ẩn) hoặc khôi phục một/nhiều lớp thi' })
  @ApiBody({ type: ArchiveClassesDto })
  @ApiResponse({ status: 200, description: 'Cập nhật trạng thái lưu trữ thành công' })
  async setArchiveStatus(
    @Body() body: ArchiveClassesDto,
    @Req() req: any,
  ): Promise<{ updatedCount: number; isArchived: boolean }> {
    const userId = extractUserId(req);
    return this.classQueryService.setArchiveStatus(userId, body.classIds, body.isArchived);
  }

  @Get()
  @ApiOperation({ summary: 'Lấy danh sách tất cả các lớp' })
  @ApiResponse({ status: 200, description: 'Trả về danh sách các lớp' })
  async findAll(@Req() req: any): Promise<Array<Class & { studentCount: number; instructors: Record<string, string> }>> {
    const userId = extractUserId(req);
    return this.classesService.findAllWithStudentCount(userId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Lấy thông tin chi tiết một lớp (bao gồm danh sách sinh viên)' })
  @ApiParam({ name: 'id', description: 'ID của lớp' })
  @ApiResponse({ status: 200, description: 'Trả về thông tin lớp kèm danh sách sinh viên' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy lớp' })
  async findOne(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: any): Promise<ClassWithStudents> {
    const userId = extractUserId(req);
    return this.classesService.findOneWithStudents(id, userId);
  }

  @Get(':id/students')
  @ApiOperation({ summary: 'Lấy danh sách sinh viên của một lớp' })
  @ApiParam({ name: 'id', description: 'ID của lớp' })
  @ApiResponse({ status: 200, description: 'Trả về danh sách sinh viên' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy lớp' })
  async getStudents(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: any): Promise<Student[]> {
    const userId = extractUserId(req);
    return this.classesService.getStudents(id, userId);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Xóa một lớp' })
  @ApiParam({ name: 'id', description: 'ID của lớp cần xóa' })
  @ApiResponse({ status: 200, description: 'Xóa thành công' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy lớp' })
  remove(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: any) {
    const userId = extractUserId(req);
    return this.classesService.remove(id, userId);
  }
}
