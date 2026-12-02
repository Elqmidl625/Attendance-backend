import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as path from 'path';
import { ClassEntity } from '../entities/class.entity';
import { StudentEntity } from '../../students/entities/student.entity';
import { ExportExamPdfDto } from '../dto/export-exam-pdf.dto';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const PdfPrinter = require('pdfmake');

interface ExamCandidateStudent {
  order: number;
  mssv: string;
  fullName: string;
  dob?: string;
  classCode: string;
  className?: string;
  instructor?: string;
}

interface ExamSessionData {
  classId: string;
  courseCode: string;
  courseName: string;
  semester: string;
  department: string;
  instructor: string;
  instructors?: Record<string, string>;
  invigilator?: string;
  classExamCode?: string | null;
  classCodes: string[];
  examDateFormatted?: string;
  examRoom?: string;
  examTimeFormatted?: string;
  examShift?: string;
  students: ExamCandidateStudent[];
}

const DAY_OF_WEEK_VI: Record<number, string> = {
  0: 'Chủ nhật',
  1: 'Thứ hai',
  2: 'Thứ ba',
  3: 'Thứ tư',
  4: 'Thứ năm',
  5: 'Thứ sáu',
  6: 'Thứ bảy',
};

@Injectable()
export class ExamPdfExportService {
  private readonly printer: any;

  constructor(
    @InjectRepository(ClassEntity)
    private readonly classesRepository: Repository<ClassEntity>,
    @InjectRepository(StudentEntity)
    private readonly studentsRepository: Repository<StudentEntity>,
  ) {
    const fontDir = path.resolve(process.cwd(), 'fonts');
    const fonts = {
      Roboto: {
        normal: path.join(fontDir, 'Roboto-Regular.ttf'),
        bold: path.join(fontDir, 'Roboto-Medium.ttf'),
        italics: path.join(fontDir, 'Roboto-Italic.ttf'),
        bolditalics: path.join(fontDir, 'Roboto-MediumItalic.ttf'),
      },
    };
    this.printer = new PdfPrinter(fonts);
  }

  /**
   * Tạo stream PDF danh sách thí sinh dự thi chuẩn form Đại học Bách Khoa Hà Nội.
   */
  async exportPdf(
    dto: ExportExamPdfDto,
    userId: string,
  ): Promise<{ stream: NodeJS.ReadableStream; fileName: string }> {
    const { classIds, invigilators = {} } = dto;

    // 1. Truy vấn các lớp thi thuộc quyền sở hữu của userId (Bảo mật tuyệt đối)
    const classEntities = await this.classesRepository
      .createQueryBuilder('c')
      .leftJoinAndSelect('c.students', 's')
      .where('c.id IN (:...classIds)', { classIds })
      .andWhere('c.userId = :userId', { userId })
      .orderBy('s.importOrder', 'ASC')
      .getMany();

    if (!classEntities || classEntities.length === 0) {
      throw new NotFoundException('Không tìm thấy lớp thi nào hợp lệ hoặc bạn không có quyền truy cập');
    }

    // 2. Lấy thông tin instructor theo từng mã lớp con (nếu có hỗ trợ)
    const instructorMap = new Map<string, Record<string, string>>();
    try {
      const instructorRows = await this.studentsRepository
        .createQueryBuilder('s')
        .select('s.classId', 'classId')
        .addSelect('s.classCode', 'classCode')
        .addSelect('s.instructor', 'instructor')
        .where('s.classId IN (:...classIds)', { classIds })
        .andWhere('s.instructor IS NOT NULL')
        .andWhere("s.instructor != ''")
        .distinct(true)
        .getRawMany();

      for (const { classId, classCode, instructor } of instructorRows) {
        if (!instructorMap.has(classId)) {
          instructorMap.set(classId, {});
        }
        instructorMap.get(classId)![classCode] = instructor;
      }
    } catch {
      // An toàn: Nếu server chưa có cột s.instructor, tự động dùng classEntity.instructor
    }

    // 3. Chuẩn hóa dữ liệu sang ExamSessionData
    const rawSessions: ExamSessionData[] = classEntities.map((classEntity) => {
      const sortedStudents = [...(classEntity.students || [])].sort(
        (a, b) => (a.importOrder ?? 0) - (b.importOrder ?? 0),
      );
      const classCodesSet = new Set<string>();

      const examStudents: ExamCandidateStudent[] = sortedStudents.map((s, idx) => {
        const code = s.classCode ?? '';
        if (code) classCodesSet.add(code);
        return {
          order: idx + 1,
          mssv: s.mssv,
          fullName: s.fullName ?? '',
          dob: this.formatDob(s.dob),
          classCode: code,
          className: s.className ?? undefined,
          instructor: s.instructor ?? undefined,
        };
      });

      const invigilator = invigilators[classEntity.id] ?? undefined;

      return {
        classId: classEntity.id,
        courseCode: classEntity.courseCode ?? '',
        courseName: classEntity.courseName ?? '',
        semester: classEntity.semester ?? '',
        department: classEntity.department ?? '',
        instructor: classEntity.instructor ?? '',
        instructors: instructorMap.get(classEntity.id),
        invigilator,
        classExamCode: classEntity.classExamCode,
        classCodes: Array.from(classCodesSet).sort(),
        examDateFormatted: this.formatExamDateVi(classEntity.examDate),
        examRoom: classEntity.examRoom ?? undefined,
        examTimeFormatted: this.formatExamTime(classEntity.examTime),
        examShift: classEntity.examShift ?? undefined,
        students: examStudents,
      };
    });

    // 4. Tách sub-session theo mã lớp học (chuẩn nghiệp vụ thi HUST: mỗi classCode = 1 trang riêng để xé/bó nộp)
    const splitSessions = this.splitSessionsByClassCode(rawSessions);

    // 5. Sắp xếp theo chuẩn của phòng đào tạo: MaHP -> MaLopHoc -> MaKip -> PhongThi
    const sortedSessions = this.sortSessionsForPDF(splitSessions);

    // 6. Xây dựng document definition và render file PDF vector
    const docDefinition = this.buildPdfDocumentDefinition(sortedSessions);
    const pdfDoc = this.printer.createPdfKitDocument(docDefinition);

    // 7. Sinh tên file
    const first = sortedSessions[0];
    const safeCode = (first?.courseCode || 'HOC_PHAN').replace(/[^a-zA-Z0-9\-_.]/g, '_');
    const fileName = `${safeCode}_DanhSachDuThi.pdf`;

    return {
      stream: pdfDoc,
      fileName,
    };
  }

  // ─── Nghiệp vụ tách và sắp xếp phòng thi (HUST Business Rules) ──────────────

  /**
   * Tách session có nhiều mã lớp học thành các sub-session riêng biệt.
   * Mỗi sub-session tương ứng 1 mã lớp và in ra 1 trang riêng.
   */
  private splitSessionsByClassCode(sessions: ExamSessionData[]): ExamSessionData[] {
    const result: ExamSessionData[] = [];

    for (const session of sessions) {
      const groupedByCode = new Map<string, ExamCandidateStudent[]>();
      const noCodeStudents: ExamCandidateStudent[] = [];

      for (const student of session.students) {
        const code = student.classCode?.trim() || '';
        if (!code) {
          noCodeStudents.push(student);
        } else {
          if (!groupedByCode.has(code)) groupedByCode.set(code, []);
          groupedByCode.get(code)!.push(student);
        }
      }

      const hasMultipleCodes =
        groupedByCode.size > 1 || (groupedByCode.size === 1 && noCodeStudents.length > 0);

      if (!hasMultipleCodes) {
        result.push(session);
        continue;
      }

      const sortedCodes = Array.from(groupedByCode.keys()).sort((a, b) =>
        a.localeCompare(b, 'vi', { sensitivity: 'base' }),
      );

      for (const code of sortedCodes) {
        const students = groupedByCode.get(code)!;
        const renumbered = students.map((s, idx) => ({ ...s, order: idx + 1 }));
        const subInstructor =
          session.instructors?.[code] ??
          renumbered[0]?.instructor ??
          session.instructor;

        result.push({
          ...session,
          instructor: subInstructor,
          classCodes: [code],
          students: renumbered,
        });
      }

      if (noCodeStudents.length > 0) {
        const renumbered = noCodeStudents.map((s, idx) => ({ ...s, order: idx + 1 }));
        result.push({
          ...session,
          classCodes: [],
          students: renumbered,
        });
      }
    }

    return result;
  }

  /**
   * Sắp xếp danh sách session theo thứ tự:
   * 1. Mã học phần
   * 2. Mã lớp học
   * 3. Kíp thi (theo số)
   * 4. Phòng thi
   */
  private sortSessionsForPDF(sessions: ExamSessionData[]): ExamSessionData[] {
    return [...sessions].sort((a, b) => {
      const cmp1 = (a.courseCode ?? '').localeCompare(b.courseCode ?? '', 'vi', { sensitivity: 'base' });
      if (cmp1 !== 0) return cmp1;

      const aCode = a.classCodes[0] ?? '';
      const bCode = b.classCodes[0] ?? '';
      const cmp2 = aCode.localeCompare(bCode, 'vi', { sensitivity: 'base' });
      if (cmp2 !== 0) return cmp2;

      const shiftDiff = this.extractShiftNumber(a.examShift) - this.extractShiftNumber(b.examShift);
      if (shiftDiff !== 0) return shiftDiff;

      return (a.examRoom ?? '').localeCompare(b.examRoom ?? '', 'vi', { sensitivity: 'base' });
    });
  }

  private extractShiftNumber(shift: string | undefined): number {
    if (!shift) return Infinity;
    const match = shift.match(/\d+/);
    return match ? parseInt(match[0], 10) : Infinity;
  }

  // ─── Tạo Document Definition cho pdfmake ─────────────────────────────────────

  private buildPdfDocumentDefinition(sessions: ExamSessionData[]): any {
    const content: any[] = [];

    sessions.forEach((session, sessionIdx) => {
      const isLastSession = sessionIdx === sessions.length - 1;

      // 1. Header (2 cột)
      content.push({
        columns: [
          {
            width: '46%',
            stack: [
              { text: 'ĐẠI HỌC BÁCH KHOA HÀ NỘI', bold: true, fontSize: 11.5, margin: [0, 0, 0, 3] },
              { text: (session.department || '').toUpperCase(), bold: true, fontSize: 10.5 },
            ],
          },
          {
            width: '54%',
            stack: [
              {
                text: 'DANH SÁCH THÍ SINH DỰ THI',
                bold: true,
                fontSize: 14.5,
                alignment: 'center',
                margin: [0, 0, 0, 3],
              },
              {
                text: [
                  { text: 'Học phần: ', bold: true, fontSize: 10.5 },
                  { text: (session.courseName || '').toUpperCase(), bold: true, fontSize: 10.5 },
                  { text: session.courseCode ? ` (${session.courseCode})` : '', bold: true, fontSize: 10.5 },
                ],
                alignment: 'center',
              },
            ],
          },
        ],
        margin: [0, 0, 0, 8],
      });

      // 2. Meta Information Table (Khung thông tin phòng thi)
      content.push({
        table: {
          widths: ['27%', '37%', '16%', '20%'],
          body: [
            [
              { text: `Ngày Thi:   ${session.examDateFormatted || ''}`, fontSize: 9.5, border: [false, false, false, false] },
              {
                text: [
                  { text: 'GV: ', fontSize: 9.5 },
                  { text: session.instructor || '', italics: true, fontSize: 9.5 },
                ],
                border: [false, false, false, false],
              },
              {
                text: `Sĩ số:  ${session.students.length}`,
                bold: true,
                fontSize: 9.5,
                border: [false, false, false, false],
                alignment: 'right',
              },
              {
                table: {
                  widths: ['*', 'auto'],
                  body: [
                    [
                      { text: 'Phòng thi: ', fontSize: 9.5, border: [false, false, false, false], alignment: 'right' },
                      {
                        text: ` ${session.examRoom || ''} `,
                        bold: true,
                        fontSize: 9.5,
                        fillColor: '#000000',
                        color: '#ffffff',
                        border: [false, false, false, false],
                        alignment: 'center',
                      },
                    ],
                  ],
                },
                layout: 'noBorders',
                border: [false, false, false, false],
              },
            ],
            [
              {
                text: [
                  { text: 'Mã lớp học: ', fontSize: 9.5 },
                  { text: session.classCodes.join(', ') || '', bold: true, fontSize: 9.5 },
                ],
                border: [false, false, false, false],
              },
              {
                text: [
                  { text: 'Giám thị: ', fontSize: 9.5 },
                  {
                    text: session.invigilator || '....................................',
                    bold: Boolean(session.invigilator),
                    fontSize: 9.5,
                  },
                ],
                border: [false, false, false, false],
              },
              {
                text: `Kíp thi:  ${session.examShift || ''}`,
                bold: true,
                fontSize: 9.5,
                border: [false, false, false, false],
                alignment: 'right',
              },
              {
                table: {
                  widths: ['*', 'auto'],
                  body: [
                    [
                      { text: 'Giờ thi: ', fontSize: 9.5, border: [false, false, false, false], alignment: 'right' },
                      {
                        text: ` ${session.examTimeFormatted || ''} `,
                        bold: true,
                        fontSize: 9.5,
                        fillColor: '#000000',
                        color: '#ffffff',
                        border: [false, false, false, false],
                        alignment: 'center',
                      },
                    ],
                  ],
                },
                layout: 'noBorders',
                border: [false, false, false, false],
              },
            ],
          ],
        },
        layout: 'noBorders',
        margin: [0, 0, 0, 6],
      });

      // 3. Bảng danh sách sinh viên
      const tableBody: any[] = [
        [
          { text: 'STT', bold: true, alignment: 'center', fontSize: 9, fillColor: '#ffffff' },
          { text: 'MSSV', bold: true, alignment: 'center', fontSize: 9, fillColor: '#ffffff' },
          { text: 'Họ và tên', bold: true, fontSize: 9, fillColor: '#ffffff' },
          { text: 'Ngày sinh', bold: true, alignment: 'center', fontSize: 9, fillColor: '#ffffff' },
          { text: 'Lớp', bold: true, fontSize: 9, fillColor: '#ffffff' },
          { text: 'Ký tên', bold: true, alignment: 'center', fontSize: 9, fillColor: '#ffffff' },
        ],
      ];

      session.students.forEach((s, idx) => {
        const isOdd = idx % 2 === 1;
        const bg = isOdd ? '#f0f0f0' : '#ffffff';
        tableBody.push([
          { text: String(s.order), alignment: 'center', fontSize: 8.5, fillColor: bg },
          { text: s.mssv, alignment: 'center', fontSize: 8.5, fillColor: bg },
          { text: s.fullName, fontSize: 8.5, fillColor: bg },
          { text: s.dob || '', alignment: 'center', fontSize: 8.5, fillColor: bg },
          { text: s.className || '', fontSize: 8.5, fillColor: bg },
          { text: '', fontSize: 8.5, fillColor: bg },
        ]);
      });

      content.push({
        table: {
          headerRows: 1,
          dontBreakRows: true,
          widths: ['5%', '13%', '30%', '13%', '25%', '14%'],
          body: tableBody,
        },
        layout: {
          hLineWidth: () => 0.5,
          vLineWidth: () => 0.5,
          hLineColor: () => '#000000',
          vLineColor: () => '#000000',
          paddingLeft: () => 3,
          paddingRight: () => 3,
          paddingTop: () => 2.5,
          paddingBottom: () => 2.5,
        },
        pageBreak: isLastSession ? undefined : 'after',
      });
    });

    return {
      pageSize: 'A4',
      pageOrientation: 'portrait',
      // Chừa lề dưới 155pt để cố định khối "Giám thị coi thi" cao, cân đối chuẩn văn bản hành chính
      pageMargins: [28, 24, 28, 155],
      content,
      footer: () => ({
        margin: [28, 8, 28, 0],
        columns: [
          { width: '*', text: '' },
          {
            width: 190,
            stack: [
              {
                text: 'Giám thị coi thi',
                bold: true,
                fontSize: 10,
                alignment: 'center',
              },
              {
                text: '........................................',
                fontSize: 10,
                alignment: 'center',
                margin: [0, 28, 0, 0],
              },
            ],
          },
        ],
      }),
      defaultStyle: {
        font: 'Roboto',
      },
    };
  }

  // ─── Formatters ─────────────────────────────────────────────────────────────

  private formatExamDateVi(dateValue: string | Date | undefined | null): string {
    if (!dateValue) return '';
    const d = typeof dateValue === 'string' ? new Date(dateValue) : dateValue;
    if (isNaN(d.getTime())) return String(dateValue);

    const dayName = DAY_OF_WEEK_VI[d.getDay()] ?? '';
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${dayName}, ${day}/${month}/${year}`;
  }

  private formatDob(dateValue: string | Date | undefined | null): string {
    if (!dateValue) return '';
    const d = typeof dateValue === 'string' ? new Date(dateValue) : dateValue;
    if (isNaN(d.getTime())) return String(dateValue);

    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
  }

  private formatExamTime(timeStr: string | undefined | null): string {
    if (!timeStr) return '';
    return timeStr
      .split('-')
      .map((part) => {
        const trimmed = part.trim();
        const timeParts = trimmed.split(':');
        if (timeParts.length < 2) return trimmed;
        const h = timeParts[0].padStart(2, '0');
        const m = timeParts[1].padStart(2, '0');
        return `${h}h${m}`;
      })
      .join('-');
  }
}
