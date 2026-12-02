import { BadRequestException, Injectable } from '@nestjs/common';
import axios from 'axios';

@Injectable()
export class GoogleSheetParserService {
  async downloadGoogleSheetCsvBuffer(googleSheetUrl: string): Promise<Buffer> {
    const { spreadsheetId, gid } = this.parseGoogleSheetLink(googleSheetUrl);
    const csvExportUrl = this.buildGoogleSheetCsvExportUrl(spreadsheetId, gid);

    try {
      // Gửi HTTP GET đến Google để tải file
      const response = await axios.get<ArrayBuffer>(csvExportUrl, {
        responseType: 'arraybuffer',
        timeout: 15000,
      });

      // Nếu là sheet riêng tư (chưa chia sẻ) --> Google trả về trang HTML đăng nhập
      const contentType = String(response.headers['content-type'] ?? '').toLowerCase();
      if (contentType.includes('text/html')) {
        throw new BadRequestException(
          'Không thể truy cập Google Sheet dưới dạng CSV. Vui lòng chia sẻ sheet ở chế độ có thể xem bằng link.',
        );
      }

      return Buffer.from(response.data);
    } catch (error) {
      if (error instanceof BadRequestException) {
        // BadRequestException do mình throw --> giữ nguyên
        throw error;
      }
      // BadRequestException do axios throw (lỗi mạng, 404, 403,timeout,...) --> throw BadRequestException mới
      throw new BadRequestException('Không thể tải dữ liệu từ Google Sheet. Vui lòng kiểm tra link và quyền truy cập.');
    }
  }

  // Cấu trúc của URL google sheet: https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgVE2upms/edit#gid=123456789
  // spreadsheetId — ID của file Google Sheet
  // gid — ID của sheet tab cụ thể (mỗi tab có 1 gid riêng)
  private parseGoogleSheetLink(googleSheetUrl: string): { spreadsheetId: string; gid: string } {
    const normalizedUrl = googleSheetUrl.trim();
    if (!normalizedUrl) {
      throw new BadRequestException('URL Google Sheet không được để trống');
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(normalizedUrl);   // Phân tích URL thành các phần riêng biệt.
    } catch {
      throw new BadRequestException('URL Google Sheet không hợp lệ');
    }

    if (parsedUrl.hostname !== 'docs.google.com') {
      throw new BadRequestException('Chi ho tro URL thuoc domain docs.google.com');
    }

    // match[0] = "/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgVE2upms"  // toàn bộ phần khớp
    // match[1] = "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgVE2upms"                  // nhóm bắt (trong ngoặc)
    const match = parsedUrl.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    const spreadsheetId = match?.[1];
    if (!spreadsheetId) {
      throw new BadRequestException('Không tìm thấy spreadsheetId trong URL Google Sheet');
    }

    const gid = parsedUrl.searchParams.get('gid')?.trim() || '0';
    return { spreadsheetId, gid };
  }

  private buildGoogleSheetCsvExportUrl(spreadsheetId: string, gid: string): string {
    return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=csv&gid=${encodeURIComponent(gid)}`;
  }
}
