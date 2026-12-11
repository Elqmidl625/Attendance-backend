import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { signPhotoUrl } from '../../common/utils/photo-signature.util';
import { ClassEntity } from '../entities/class.entity';
import { StudentEntity } from '../../students/entities/student.entity';
import { ImportHistoryEntity } from '../import/entities/import-history.entity';
import { ImportHistoryClassEntity } from '../import/entities/import-history-class.entity';

export interface StudentSearchResultItem {
  studentId: string;
  mssv: string;
  fullName: string;
  classCode: string;
  className?: string;
  dob?: string;
  photoUrl: string;
  classId: string;
  classExamCode?: string;
  courseCode: string;
  courseName: string;
  semester: string;
  examDate?: string;
  examRoom?: string;
  examTime?: string;
  examShift?: string;
  instructor: string;
  sourceName?: string;
}

export interface StudentSearchResponse {
  query: string;
  total: number;
  items: StudentSearchResultItem[];
  importHistoryId?: string;
  sourceName?: string;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Chuẩn hóa chuỗi tiếng Việt về dạng chữ thường, không dấu để tìm kiếm linh hoạt
 * mà không phụ thuộc extension `unaccent` của PostgreSQL.
 */
function normalizeVietnamese(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

@Injectable()
export class StudentSearchService {
  constructor(
    @InjectRepository(StudentEntity)
    private readonly studentsRepository: Repository<StudentEntity>,
    @InjectRepository(ClassEntity)
    private readonly classesRepository: Repository<ClassEntity>,
    @InjectRepository(ImportHistoryEntity)
    private readonly importHistoryRepository: Repository<ImportHistoryEntity>,
    @InjectRepository(ImportHistoryClassEntity)
    private readonly importHistoryClassesRepository: Repository<ImportHistoryClassEntity>,
  ) {}

  private buildStudentPhotoUrl(mssv: string, classId: string): string {
    const port = process.env.PORT ?? '3000';
    const configuredBaseUrl = process.env.BACKEND_BASE_URL?.trim();
    const baseUrl =
      configuredBaseUrl && configuredBaseUrl.length > 0
        ? configuredBaseUrl
        : `http://localhost:${port}`;
    const expiresAt = Date.now() + 1000 * 60 * 60 * 24 * 7;
    const signature = signPhotoUrl(mssv, classId, expiresAt);
    return `${baseUrl.replace(/\/$/, '')}/students/${encodeURIComponent(mssv)}/photo?classId=${encodeURIComponent(classId)}&exp=${expiresAt}&sig=${signature}`;
  }

  private formatDateIso(value: Date | string | null | undefined): string | undefined {
    if (!value) return undefined;
    if (typeof value === 'string') return value.slice(0, 10);
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      const y = value.getFullYear();
      const m = String(value.getMonth() + 1).padStart(2, '0');
      const d = String(value.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    return undefined;
  }

  /**
   * Tìm kiếm sinh viên xuyên suốt tất cả các lớp / file Excel đã upload của người dùng,
   * hoặc giới hạn trong 1 file import cụ thể (nếu truyền importHistoryId).
   */
  async searchStudents(
    userId: string,
    rawQuery: string,
    importHistoryId?: string,
    rawLimit = 50,
  ): Promise<StudentSearchResponse> {
    const query = (rawQuery ?? '').trim();
    if (query.length < 2) {
      throw new BadRequestException('Từ khóa tìm kiếm phải có ít nhất 2 ký tự');
    }

    const limit = Math.min(Math.max(Number(rawLimit) || 50, 1), 100);
    let scopedClassIds: string[] | null = null;
    let scopedSourceName: string | undefined;

    // 1. Nếu lọc theo một file Excel (importHistoryId) cụ thể
    if (importHistoryId && importHistoryId.trim() !== '') {
      const trimmedHistoryId = importHistoryId.trim();
      if (!UUID_REGEX.test(trimmedHistoryId)) {
        throw new BadRequestException('importHistoryId không đúng định dạng UUID');
      }

      const history = await this.importHistoryRepository.findOne({
        where: { id: trimmedHistoryId, userId },
      });

      if (!history) {
        return {
          query,
          total: 0,
          items: [],
          importHistoryId: trimmedHistoryId,
        };
      }

      scopedSourceName = history.sourceName;

      const junctionRows = await this.importHistoryClassesRepository.find({
        where: { importHistoryId: trimmedHistoryId },
        select: ['classId'],
      });

      const idSet = new Set<string>();
      for (const row of junctionRows) {
        if (row.classId) idSet.add(row.classId);
      }
      if (Array.isArray(history.classIds)) {
        for (const cid of history.classIds) {
          if (typeof cid === 'string' && UUID_REGEX.test(cid)) {
            idSet.add(cid);
          }
        }
      }

      scopedClassIds = Array.from(idSet);
      if (scopedClassIds.length === 0) {
        return {
          query,
          total: 0,
          items: [],
          importHistoryId: trimmedHistoryId,
          sourceName: scopedSourceName,
        };
      }
    }

    // 2. Truy vấn các trường nhẹ từ students + classes thuộc quyền sở hữu của userId
    //    (Không truy vấn s.instructor để tương thích an toàn 100% với DB server cũ)
    const qb = this.studentsRepository
      .createQueryBuilder('s')
      .innerJoin(ClassEntity, 'c', 'c.id = s.classId')
      .where('c.userId = :userId', { userId })
      .select('s.id', 'studentId')
      .addSelect('s.mssv', 'mssv')
      .addSelect('s.fullName', 'fullName')
      .addSelect('s.classCode', 'classCode')
      .addSelect('s.className', 'className')
      .addSelect('s.dob', 'dob')
      .addSelect('c.id', 'classId')
      .addSelect('c.classExamCode', 'classExamCode')
      .addSelect('c.courseCode', 'courseCode')
      .addSelect('c.courseName', 'courseName')
      .addSelect('c.semester', 'semester')
      .addSelect('c.examDate', 'examDate')
      .addSelect('c.examRoom', 'examRoom')
      .addSelect('c.examTime', 'examTime')
      .addSelect('c.examShift', 'examShift')
      .addSelect('c.instructor', 'instructor');

    if (scopedClassIds) {
      qb.andWhere('c.id IN (:...scopedClassIds)', { scopedClassIds });
    }

    const rows = await qb.getRawMany<{
      studentId: string;
      mssv: string;
      fullName: string;
      classCode: string;
      className: string | null;
      dob: Date | string | null;
      classId: string;
      classExamCode: string | null;
      courseCode: string;
      courseName: string;
      semester: string;
      examDate: Date | string | null;
      examRoom: string | null;
      examTime: string | null;
      examShift: string | null;
      instructor: string;
    }>();

    // 3. Lọc có hỗ trợ tiếng Việt có dấu & không dấu theo MSSV, Họ tên, Mã lớp, Lớp quản lý
    const normQuery = normalizeVietnamese(query);
    const matched = rows.filter((row) => {
      const mssvNorm = normalizeVietnamese(row.mssv || '');
      const nameNorm = normalizeVietnamese(row.fullName || '');
      const classCodeNorm = normalizeVietnamese(row.classCode || '');
      const classNameNorm = normalizeVietnamese(row.className || '');
      return (
        mssvNorm.includes(normQuery) ||
        nameNorm.includes(normQuery) ||
        classCodeNorm.includes(normQuery) ||
        classNameNorm.includes(normQuery)
      );
    });

    // 4. Sắp xếp ưu tiên: khớp chính xác MSSV -> MSSV bắt đầu bằng query -> ngày thi -> phòng thi -> MSSV
    matched.sort((a, b) => {
      const aMssv = (a.mssv || '').toLowerCase();
      const bMssv = (b.mssv || '').toLowerCase();
      const aExact = aMssv === normQuery ? 0 : aMssv.startsWith(normQuery) ? 1 : 2;
      const bExact = bMssv === normQuery ? 0 : bMssv.startsWith(normQuery) ? 1 : 2;
      if (aExact !== bExact) return aExact - bExact;

      const aDate = this.formatDateIso(a.examDate) ?? '9999-99-99';
      const bDate = this.formatDateIso(b.examDate) ?? '9999-99-99';
      if (aDate !== bDate) return aDate.localeCompare(bDate);

      const aRoom = a.examRoom ?? '';
      const bRoom = b.examRoom ?? '';
      if (aRoom !== bRoom) return aRoom.localeCompare(bRoom, 'vi');

      return aMssv.localeCompare(bMssv);
    });

    const total = matched.length;
    const sliced = matched.slice(0, limit);

    // 5. Gắn tên file Excel nguồn gần nhất (sourceName) cho các lớp nằm trong kết quả
    const sourceNameByClassId = new Map<string, string>();
    if (scopedSourceName) {
      for (const row of sliced) {
        sourceNameByClassId.set(row.classId, scopedSourceName);
      }
    } else if (sliced.length > 0) {
      const resultClassIds = Array.from(new Set(sliced.map((r) => r.classId)));
      try {
        const sourceRows = await this.importHistoryClassesRepository
          .createQueryBuilder('ihc')
          .innerJoin(ImportHistoryEntity, 'ih', 'ih.id = ihc.importHistoryId')
          .where('ih.userId = :userId', { userId })
          .andWhere('ihc.classId IN (:...resultClassIds)', { resultClassIds })
          .select('ihc.classId', 'classId')
          .addSelect('ih.sourceName', 'sourceName')
          .addSelect('ih.createdAt', 'createdAt')
          .orderBy('ih.createdAt', 'DESC')
          .getRawMany<{ classId: string; sourceName: string }>();

        for (const sr of sourceRows) {
          if (!sourceNameByClassId.has(sr.classId) && sr.sourceName) {
            sourceNameByClassId.set(sr.classId, sr.sourceName);
          }
        }
      } catch {
        // An toàn nếu bản ghi lịch sử chưa có liên kết
      }
    }

    const items: StudentSearchResultItem[] = sliced.map((row) => ({
      studentId: row.studentId,
      mssv: row.mssv,
      fullName: row.fullName,
      classCode: row.classCode,
      className: row.className ?? undefined,
      dob: this.formatDateIso(row.dob),
      photoUrl: this.buildStudentPhotoUrl(row.mssv, row.classId),
      classId: row.classId,
      classExamCode: row.classExamCode ?? undefined,
      courseCode: row.courseCode,
      courseName: row.courseName,
      semester: row.semester,
      examDate: this.formatDateIso(row.examDate),
      examRoom: row.examRoom ?? undefined,
      examTime: row.examTime ?? undefined,
      examShift: row.examShift ?? undefined,
      instructor: row.instructor,
      sourceName: sourceNameByClassId.get(row.classId),
    }));

    return {
      query,
      total,
      items,
      ...(importHistoryId ? { importHistoryId: importHistoryId.trim() } : {}),
      ...(scopedSourceName ? { sourceName: scopedSourceName } : {}),
    };
  }
}
