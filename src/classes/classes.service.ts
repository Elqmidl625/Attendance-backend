import {
  Injectable,
} from '@nestjs/common';
import { Class, Student, ClassWithStudents } from '../common/types';
import { SourceType } from './import/entities/import-history.entity';
import {
  ImportClassOptions,
  ImportClassResult,
  ImportHistoryListResult,
  ImportPreviewResult,
} from './import/import.types';
import { ImportHistoryService } from './import/services/import-history.service';
import { ClassQueryService } from './class-query.service';
import { ClassImportService } from './import/import.service';
import { ClassShareService, SharedClassView, ShareLinkView } from './share/share.service';
import { AttendanceStatus } from './attendance/entities/attendance.entity';
import { ClassAttendanceService, ClassAttendanceView, AttendanceMutationView, ShareTokenContext } from './attendance/attendance.service';
import { ClassDashboardService, ExamCommandCenterResponse, DashboardFilterOptions } from './dashboard/dashboard.service';

@Injectable()
export class ClassesService {
  constructor(
    private readonly classQueryService: ClassQueryService,
    private readonly classImportService: ClassImportService,
    private readonly importHistoryService: ImportHistoryService,
    private readonly classShareService: ClassShareService,
    private readonly classAttendanceService: ClassAttendanceService,
    private readonly classDashboardService: ClassDashboardService,
  ) {}

  async getImportHistoryByUser(
    userId: string,
    options?: {
      page?: number;
      limit?: number;
      sourceType?: SourceType;
    },
  ): Promise<ImportHistoryListResult> {
    return this.importHistoryService.getImportHistoryByUser(userId, options);
  }

  async deleteImportHistory(id: string, userId: string): Promise<void> {
    return this.importHistoryService.delete(id, userId);
  }

  async findAll(userId: string): Promise<Class[]> {
    return this.classQueryService.findAll(userId);
  }

  async findAllWithStudentCount(userId: string): Promise<Array<Class & { studentCount: number; instructors: Record<string, string> }>> {
    return this.classQueryService.findAllWithStudentCount(userId);
  }

  async findOne(id: string, userId: string): Promise<Class> {
    return this.classQueryService.findOne(id, userId);
  }

  async findOneWithStudents(id: string, userId: string): Promise<ClassWithStudents> {
    return this.classQueryService.findOneWithStudents(id, userId);
  }

  async getStudents(classId: string, userId: string): Promise<Student[]> {
    return this.classQueryService.getStudents(classId, userId);
  }

  async remove(id: string, userId: string): Promise<{ success: boolean; message: string }> {
    return this.classQueryService.remove(id, userId);
  }

  async setArchiveStatus(
    userId: string,
    classIds: string[],
    isArchived: boolean,
  ): Promise<{ updatedCount: number; isArchived: boolean }> {
    return this.classQueryService.setArchiveStatus(userId, classIds, isArchived);
  }

  async importClass(
    file: Express.Multer.File,
    userId: string,
    options?: ImportClassOptions,
  ): Promise<ImportClassResult> {
    return this.classImportService.importClass(file, userId, options);
  }

  async importFromGoogleSheet(
    googleSheetUrl: string,
    userId: string,
    options?: ImportClassOptions,
  ): Promise<ImportClassResult> {
    return this.classImportService.importFromGoogleSheet(googleSheetUrl, userId, options);
  }

  async previewImport(
    file: Express.Multer.File,
    userId: string,
    options?: ImportClassOptions,
  ): Promise<ImportPreviewResult> {
    return this.classImportService.previewImport(file, userId, options);
  }

  async previewImportFromGoogleSheet(
    googleSheetUrl: string,
    userId: string,
    options?: ImportClassOptions,
  ): Promise<ImportPreviewResult> {
    return this.classImportService.previewImportFromGoogleSheet(googleSheetUrl, userId, options);
  }

  /**
   * Tạo link chia sẻ cho lớp học.
   * @param classId ID lớp học cần chia sẻ.
   * @param userId ID người dùng thực hiện thao tác.
   * @param expiresInDays Số ngày hiệu lực của link (nếu có).
   * @param requireLogin Yêu cầu người xem đăng nhập hay không.
   * @returns Thông tin link chia sẻ đã được tạo.
   */
  async createShareLink(
    classId: string,
    userId: string,
    expiresInDays?: number,
    requireLogin?: boolean,
  ): Promise<ShareLinkView> {
    return this.classShareService.createShareLink(classId, userId, expiresInDays, requireLogin);
  }

  /**
   * Lấy link chia sẻ hiện tại của lớp.
   * @param classId ID lớp học.
   * @param userId ID người dùng sở hữu lớp.
   * @returns Link chia sẻ hiện tại hoặc null nếu chưa có.
   */
  async getShareLink(classId: string, userId: string): Promise<ShareLinkView | null> {
    return this.classShareService.getShareLink(classId, userId);
  }

  /**
   * Cập nhật trạng thái, hạn dùng hoặc chế độ truy cập của link chia sẻ.
   * @param classId ID lớp học.
   * @param userId ID người dùng sở hữu lớp.
   * @param payload Dữ liệu cập nhật link chia sẻ.
   * @returns Link chia sẻ sau khi cập nhật.
   */
  async updateShareLink(
    classId: string,
    userId: string,
    payload: { isActive?: boolean; expiresAt?: string; requireLogin?: boolean },
  ): Promise<ShareLinkView> {
    return this.classShareService.updateShareLink(classId, userId, payload);
  }

  /**
   * Xóa link chia sẻ hiện tại của lớp.
   * @param classId ID lớp học.
   * @param userId ID người dùng sở hữu lớp.
   * @returns Kết quả thao tác xóa link chia sẻ.
   */
  async revokeShareLink(classId: string, userId: string): Promise<{ success: boolean; message: string }> {
    return this.classShareService.revokeShareLink(classId, userId);
  }

  /**
   * Lấy dữ liệu sổ ảnh công khai thông qua link có chữ ký.
   * @param shareId ID của share link.
   * @param exp Unix timestamp milliseconds của thời điểm hết hạn.
   * @param sig Chữ ký HMAC đảm bảo tính toàn vẹn của link.
   * @param viewerUserId ID người xem nếu đã đăng nhập, undefined nếu ẩn danh.
   * @returns Thông tin lớp và danh sách sinh viên phục vụ trang chia sẻ.
   */
  async getSharedClassBySignedLink(
    shareId: string,
    exp: number,
    sig: string,
    viewerUserId?: string,
  ): Promise<SharedClassView> {
    return this.classShareService.getSharedClassBySignedLink(shareId, exp, sig, viewerUserId);
  }

  /**
   * Lấy dữ liệu điểm danh của toàn bộ sinh viên trong lớp.
   * @param classId ID lớp học.
   * @param userId ID người dùng hiện tại.
   * @param includeStats Cờ xác định có trả thống kê hay không.
   * @returns Dữ liệu điểm danh của lớp.
   */
  async getClassAttendance(classId: string, userId: string, includeStats = true, shareToken?: ShareTokenContext): Promise<ClassAttendanceView> {
    return this.classAttendanceService.getClassAttendance(classId, userId, includeStats, shareToken);
  }

  /**
   * Toggle trạng thái điểm danh của một sinh viên trong lớp.
   * @param classId ID lớp học.
   * @param studentId ID sinh viên.
   * @param userId ID người dùng hiện tại.
   * @returns Trạng thái điểm danh mới sau thao tác toggle.
   */
  async toggleAttendance(classId: string, studentId: string, userId: string, shareToken?: ShareTokenContext): Promise<AttendanceMutationView> {
    return this.classAttendanceService.toggleAttendance(classId, studentId, userId, shareToken);
  }

  /**
   * Cập nhật trạng thái điểm danh tường minh cho sinh viên.
   * @param classId ID lớp học.
   * @param studentId ID sinh viên.
   * @param userId ID người dùng hiện tại.
   * @param status Trạng thái điểm danh cần đặt.
   * @returns Trạng thái điểm danh sau khi cập nhật.
   */
  async setAttendance(
    classId: string,
    studentId: string,
    userId: string,
    status: AttendanceStatus,
    shareToken?: ShareTokenContext,
  ): Promise<AttendanceMutationView> {
    return this.classAttendanceService.setAttendance(classId, studentId, userId, status, shareToken);
  }

  /**
   * Reset điểm danh toàn bộ lớp về trạng thái mục tiêu.
   * @param classId ID lớp học.
   * @param userId ID người dùng hiện tại.
   * @param status Trạng thái reset mục tiêu.
   * @returns Kết quả reset điểm danh toàn lớp.
   */
  async resetAttendance(classId: string, userId: string, status: AttendanceStatus = AttendanceStatus.ABSENT) {
    return this.classAttendanceService.resetAttendance(classId, userId, status);
  }

  /**
   * Lấy dữ liệu Exam Command Center tổng hợp cho giảng viên.
   * @param userId ID người dùng hiện tại.
   * @param options Tùy chọn lọc dữ liệu dashboard.
   * @returns Snapshot dữ liệu dashboard Exam Command Center.
   */
  async getExamCommandCenter(
    userId: string,
    options?: DashboardFilterOptions,
  ): Promise<ExamCommandCenterResponse> {
    return this.classDashboardService.getExamCommandCenter(userId, options);
  }

  /**
   * Xác thực khuôn mặt AI để frontend cập nhật bản nháp điểm danh.
   * @param classId ID lớp học.
   * @param studentId UUID sinh viên cần xác thực.
   * @param userId ID người dùng thực hiện thao tác.
   * @param liveDescriptor Descriptor 128-d từ camera Frontend.
   * @param shareToken Context share link (tuỳ chọn, dành cho giám thị).
   * @returns verified=true và matchScore sau khi xác thực thành công.
   */
  async verifyFace(
    classId: string,
    studentId: string,
    userId: string,
    liveDescriptor: number[],
    distanceThreshold: number,
    shareToken?: ShareTokenContext,
  ): Promise<{ verified: true; matchScore: number; distance: number; threshold: number }> {
    return this.classAttendanceService.verifyFace(
      classId,
      studentId,
      userId,
      liveDescriptor,
      distanceThreshold,
      shareToken,
    );
  }
}
