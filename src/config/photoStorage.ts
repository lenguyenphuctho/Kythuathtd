export type PhotoStorageMode = 'firestore' | 'drive';

/**
 * Công tắc chọn nơi lưu ảnh dùng chung cho:
 * 1. Ảnh Mượn/Trả máy móc (toolPhotos)
 * 2. Ảnh Bộ đồ nghề cá nhân / kiểm kê (toolPhotos)
 * 3. Ảnh Trước/Sau theo hạng mục của phiếu checklist bảo dưỡng & an toàn (workOrderPhotos)
 *
 * - 'firestore': nén ảnh phía trình duyệt và lưu trực tiếp trong Firestore (imageData + thumb)
 * - 'drive': dùng luồng tải lên Google Drive hiện có
 */
export const PHOTO_STORAGE: PhotoStorageMode = 'firestore';
