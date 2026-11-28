/**
 * Client-side image compressor for Firestore base64 storage optimized for iOS/Safari & Android.
 * Enforces:
 * - EXIF orientation correction using createImageBitmap({ imageOrientation: 'from-image' }) with fallback
 * - Max dimension <= 800px
 * - File size strictly under 150KB (145KB safety threshold for base64 storage)
 * - Clear error diagnostics for iPhone Safari camera permissions
 */

import { PHOTO_STORAGE, PhotoStorageMode } from '../config/photoStorage';

export interface CompressionResult {
  dataUrl: string;
  sizeInKb: number;
  width: number;
  height: number;
}

/**
 * Hướng dẫn cấp quyền Camera cụ thể cho iPhone và Android khi bị từ chối
 */
export function getCameraPermissionHelp(isIOS: boolean = true): string {
  if (isIOS) {
    return 'Không thể mở Camera trên iPhone. Vui lòng vào Cài đặt iPhone > Safari > Camera > Chọn "Hỏi" hoặc "Cho phép", sau đó tải lại trang và thử lại.';
  }
  return 'Không thể mở Camera. Vui lòng kiểm tra quyền truy cập Máy ảnh của trình duyệt trong Cài đặt thiết bị.';
}

/**
 * Nén ảnh từ File/Blob chụp từ Camera hoặc Thư viện ảnh, tự động xoay chuẩn theo EXIF
 */
export async function compressImage(file: File | Blob): Promise<CompressionResult> {
  // Pre-check file size: reject excessively huge files > 30MB
  if ('size' in file && file.size > 30 * 1024 * 1024) {
    throw new Error('Dung lượng tệp ảnh gốc quá lớn (>30MB). Vui lòng chọn ảnh nhỏ hơn để đảm bảo hiệu năng.');
  }

  // Bước 1: Thử giải mã ảnh bằng createImageBitmap với tùy chọn imageOrientation: 'from-image'
  // Tùy chọn này trên iOS Safari và Chrome tự động xoay ảnh theo đúng chiều EXIF của camera iPhone.
  let bitmapSource: ImageBitmap | HTMLImageElement | null = null;
  let naturalWidth = 0;
  let naturalHeight = 0;

  if (typeof window !== 'undefined' && 'createImageBitmap' in window) {
    try {
      bitmapSource = await createImageBitmap(file, { imageOrientation: 'from-image' });
      naturalWidth = bitmapSource.width;
      naturalHeight = bitmapSource.height;
    } catch (bitmapErr) {
      console.warn('createImageBitmap failed, falling back to FileReader + Image:', bitmapErr);
      bitmapSource = null;
    }
  }

  // Fallback sang HTMLImageElement nếu createImageBitmap không khả dụng
  if (!bitmapSource) {
    bitmapSource = await new Promise<HTMLImageElement>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh. Vui lòng kiểm tra lại quyền truy cập ảnh.'));
      reader.onload = (e) => {
        const img = new Image();
        img.onerror = () =>
          reject(
            new Error(
              'Định dạng ảnh không được trình duyệt hỗ trợ (ví dụ HEIC thô chưa giải mã). Vui lòng chụp trực tiếp bằng Camera hoặc chọn ảnh JPG/PNG.'
            )
          );
        img.onload = () => resolve(img);
        img.src = e.target?.result as string;
      };
      reader.readAsDataURL(file);
    });
    naturalWidth = (bitmapSource as HTMLImageElement).naturalWidth || (bitmapSource as HTMLImageElement).width;
    naturalHeight = (bitmapSource as HTMLImageElement).naturalHeight || (bitmapSource as HTMLImageElement).height;
  }

  if (naturalWidth <= 0 || naturalHeight <= 0) {
    throw new Error('Không xác định được kích thước ảnh.');
  }

  // Bước 2: Tính toán kích thước tối đa (maxDim = 800px)
  const maxDim = 800;
  let targetWidth = naturalWidth;
  let targetHeight = naturalHeight;

  if (targetWidth > maxDim || targetHeight > maxDim) {
    if (targetWidth >= targetHeight) {
      targetHeight = Math.round((targetHeight * maxDim) / targetWidth);
      targetWidth = maxDim;
    } else {
      targetWidth = Math.round((targetWidth * maxDim) / targetHeight);
      targetHeight = maxDim;
    }
  }

  // Bước 3: Vẽ lên Canvas
  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Không thể khởi tạo Canvas 2D để nén ảnh.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmapSource, 0, 0, targetWidth, targetHeight);

  // Dọn dẹp bitmapSource nếu là ImageBitmap
  if ('close' in bitmapSource && typeof (bitmapSource as ImageBitmap).close === 'function') {
    try {
      (bitmapSource as ImageBitmap).close();
    } catch {
      // Ignore
    }
  }

  // Bước 4: Thang chất lượng nén để đảm bảo kích thước <= 145KB (dưới ngưỡng 150KB)
  const MAX_BYTES = 145 * 1024;
  let quality = 0.72;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  let sizeInBytes = Math.round((dataUrl.length * 3) / 4);

  if (sizeInBytes > MAX_BYTES) {
    quality = 0.55;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
    sizeInBytes = Math.round((dataUrl.length * 3) / 4);
  }

  if (sizeInBytes > MAX_BYTES) {
    quality = 0.42;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
    sizeInBytes = Math.round((dataUrl.length * 3) / 4);
  }

  if (sizeInBytes > MAX_BYTES) {
    // Thu nhỏ thêm 20% kích thước nếu dung lượng ảnh vẫn còn cao
    const smallCanvas = document.createElement('canvas');
    smallCanvas.width = Math.round(targetWidth * 0.8);
    smallCanvas.height = Math.round(targetHeight * 0.8);
    const smallCtx = smallCanvas.getContext('2d');
    if (smallCtx) {
      smallCtx.imageSmoothingEnabled = true;
      smallCtx.drawImage(canvas, 0, 0, smallCanvas.width, smallCanvas.height);
      dataUrl = smallCanvas.toDataURL('image/jpeg', 0.4);
      sizeInBytes = Math.round((dataUrl.length * 3) / 4);
      targetWidth = smallCanvas.width;
      targetHeight = smallCanvas.height;
    }
  }

  return {
    dataUrl,
    sizeInKb: Math.round(sizeInBytes / 1024),
    width: targetWidth,
    height: targetHeight,
  };
}

export interface ChecklistImageProcessResult {
  mainBlob: Blob;
  mainSizeBytes: number;
  mainDataUrl: string;
  mainDataUrlBytes: number;
  width: number;
  height: number;
  thumbDataUrl: string;
  thumbSizeBytes: number;
}

/**
 * Đọc EXIF Orientation tag (1..8) từ 64KB đầu của file JPEG (fallback cho trình duyệt không tự xoay ảnh)
 */
async function readJpegExifOrientation(file: Blob): Promise<number> {
  try {
    const headerSlice = file.slice(0, 65536);
    const buffer = await headerSlice.arrayBuffer();
    const view = new DataView(buffer);
    if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
      return 1;
    }
    let offset = 2;
    const length = view.byteLength;
    while (offset + 4 < length) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        if (offset + 8 >= length) return 1;
        if (view.getUint32(offset + 2, false) !== 0x45786966) {
          return 1;
        }
        const tiffStart = offset + 8;
        if (tiffStart + 8 >= length) return 1;
        const little = view.getUint16(tiffStart, false) === 0x4949;
        const firstIfdOffset = view.getUint32(tiffStart + 4, little);
        const dirStart = tiffStart + firstIfdOffset;
        if (dirStart + 2 >= length) return 1;
        const entries = view.getUint16(dirStart, little);
        for (let i = 0; i < entries; i++) {
          const entryOffset = dirStart + 2 + i * 12;
          if (entryOffset + 12 > length) break;
          if (view.getUint16(entryOffset, little) === 0x0112) {
            return view.getUint16(entryOffset + 8, little) || 1;
          }
        }
        return 1;
      } else if ((marker & 0xff00) !== 0xff00) {
        break;
      } else {
        const segLen = view.getUint16(offset, false);
        if (segLen < 2) break;
        offset += segLen;
      }
    }
  } catch {
    // Ignore malformed EXIF headers
  }
  return 1;
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Không thể xuất ảnh JPEG từ trình duyệt.'));
      },
      'image/jpeg',
      quality
    );
  });
}

function dataUrlToJpegBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const base64 = parts[1] || '';
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'image/jpeg' });
}

function drawWithExifOrientation(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement,
  naturalWidth: number,
  naturalHeight: number,
  targetWidth: number,
  targetHeight: number,
  orientation: number
) {
  ctx.save();
  switch (orientation) {
    case 2:
      ctx.translate(targetWidth, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(source, 0, 0, naturalWidth, naturalHeight, 0, 0, targetWidth, targetHeight);
      break;
    case 3:
      ctx.translate(targetWidth, targetHeight);
      ctx.rotate(Math.PI);
      ctx.drawImage(source, 0, 0, naturalWidth, naturalHeight, 0, 0, targetWidth, targetHeight);
      break;
    case 4:
      ctx.translate(0, targetHeight);
      ctx.scale(1, -1);
      ctx.drawImage(source, 0, 0, naturalWidth, naturalHeight, 0, 0, targetWidth, targetHeight);
      break;
    case 5:
      ctx.rotate(0.5 * Math.PI);
      ctx.scale(1, -1);
      ctx.drawImage(source, 0, 0, naturalWidth, naturalHeight, 0, 0, targetHeight, targetWidth);
      break;
    case 6:
      ctx.rotate(0.5 * Math.PI);
      ctx.translate(0, -targetWidth);
      ctx.drawImage(source, 0, 0, naturalWidth, naturalHeight, 0, 0, targetHeight, targetWidth);
      break;
    case 7:
      ctx.rotate(0.5 * Math.PI);
      ctx.translate(targetHeight, -targetWidth);
      ctx.scale(-1, 1);
      ctx.drawImage(source, 0, 0, naturalWidth, naturalHeight, 0, 0, targetHeight, targetWidth);
      break;
    case 8:
      ctx.rotate(-0.5 * Math.PI);
      ctx.translate(-targetHeight, 0);
      ctx.drawImage(source, 0, 0, naturalWidth, naturalHeight, 0, 0, targetHeight, targetWidth);
      break;
    default:
      ctx.drawImage(source, 0, 0, naturalWidth, naturalHeight, 0, 0, targetWidth, targetHeight);
      break;
  }
  ctx.restore();
}

/**
 * Xử lý ảnh ngay trên trình duyệt (tự xoay chuẩn EXIF):
 * - Khi storageMode === 'firestore': cạnh dài <= 1280px, JPEG chất lượng khởi đầu 0.7 giảm dần cho tới khi data URL <= ~180KB; thumbnail cạnh dài 240px chất lượng 0.6.
 * - Khi storageMode === 'drive': cạnh dài <= 1600px, JPEG chất lượng 0.8 + thumbnail cạnh dài 240px chất lượng 0.6.
 */
export async function processChecklistImage(
  file: File | Blob,
  storageMode: PhotoStorageMode = PHOTO_STORAGE
): Promise<ChecklistImageProcessResult> {
  if ('size' in file && file.size > 30 * 1024 * 1024) {
    throw new Error('Dung lượng tệp ảnh gốc quá lớn (>30MB). Vui lòng chọn ảnh nhỏ hơn.');
  }

  let bitmap: ImageBitmap | null = null;
  let fallbackImg: HTMLImageElement | null = null;
  let naturalWidth = 0;
  let naturalHeight = 0;
  let manualExifOrientation = 1;

  if (typeof window !== 'undefined' && 'createImageBitmap' in window) {
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      naturalWidth = bitmap.width;
      naturalHeight = bitmap.height;
    } catch (bitmapErr) {
      console.warn('processChecklistImage createImageBitmap failed, using fallback:', bitmapErr);
      bitmap = null;
    }
  }

  if (!bitmap) {
    const rawOrientation = await readJpegExifOrientation(file);
    const browserAutoOrientsImg =
      typeof window !== 'undefined' &&
      typeof window.CSS !== 'undefined' &&
      typeof window.CSS.supports === 'function' &&
      window.CSS.supports('image-orientation', 'from-image');
    manualExifOrientation = browserAutoOrientsImg ? 1 : rawOrientation;

    fallbackImg = await new Promise<HTMLImageElement>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh. Vui lòng kiểm tra quyền truy cập ảnh.'));
      reader.onload = (e) => {
        const img = new Image();
        img.onerror = () =>
          reject(
            new Error(
              'Định dạng ảnh chưa được trình duyệt hỗ trợ (ví dụ HEIC chưa giải mã). Vui lòng chụp bằng Camera hoặc chọn ảnh JPG/PNG.'
            )
          );
        img.onload = () => resolve(img);
        img.src = e.target?.result as string;
      };
      reader.readAsDataURL(file);
    });

    const rawW = fallbackImg.naturalWidth || fallbackImg.width;
    const rawH = fallbackImg.naturalHeight || fallbackImg.height;
    const swapsAxes = manualExifOrientation >= 5 && manualExifOrientation <= 8;
    naturalWidth = swapsAxes ? rawH : rawW;
    naturalHeight = swapsAxes ? rawW : rawH;
  }

  if (naturalWidth <= 0 || naturalHeight <= 0) {
    if (bitmap) bitmap.close();
    throw new Error('Không xác định được kích thước ảnh.');
  }

  const isFirestoreMode = storageMode === 'firestore';
  const MAX_LONG_EDGE = isFirestoreMode ? 1280 : 1600;

  let targetWidth = naturalWidth;
  let targetHeight = naturalHeight;
  if (targetWidth > MAX_LONG_EDGE || targetHeight > MAX_LONG_EDGE) {
    if (targetWidth >= targetHeight) {
      targetHeight = Math.max(1, Math.round((targetHeight * MAX_LONG_EDGE) / targetWidth));
      targetWidth = MAX_LONG_EDGE;
    } else {
      targetWidth = Math.max(1, Math.round((targetWidth * MAX_LONG_EDGE) / targetHeight));
      targetHeight = MAX_LONG_EDGE;
    }
  }

  let mainCanvas = document.createElement('canvas');
  mainCanvas.width = targetWidth;
  mainCanvas.height = targetHeight;
  const mainCtx = mainCanvas.getContext('2d');
  if (!mainCtx) {
    if (bitmap) bitmap.close();
    throw new Error('Không thể khởi tạo Canvas 2D để xử lý ảnh.');
  }

  mainCtx.imageSmoothingEnabled = true;
  mainCtx.imageSmoothingQuality = 'high';

  if (bitmap) {
    mainCtx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
    try {
      bitmap.close();
    } catch {
      // Ignore
    }
  } else if (fallbackImg) {
    const rawW = fallbackImg.naturalWidth || fallbackImg.width;
    const rawH = fallbackImg.naturalHeight || fallbackImg.height;
    drawWithExifOrientation(mainCtx, fallbackImg, rawW, rawH, targetWidth, targetHeight, manualExifOrientation);
  }

  let mainBlob: Blob;
  let mainDataUrl = '';
  let mainDataUrlBytes = 0;

  if (isFirestoreMode) {
    // Khởi đầu chất lượng 0.7, hạ dần cho tới khi dung lượng data URL <= ~180KB
    const MAX_DATA_URL_BYTES = 180 * 1024;
    const qualitySteps = [0.7, 0.62, 0.54, 0.46, 0.38, 0.32];
    let currentDataUrl = '';

    for (const q of qualitySteps) {
      currentDataUrl = mainCanvas.toDataURL('image/jpeg', q);
      if (currentDataUrl.length <= MAX_DATA_URL_BYTES) {
        break;
      }
    }

    // Nếu ảnh quá nhiều chi tiết khiến q=0.32 vẫn vượt 180KB -> thu nhỏ nhẹ kích thước
    if (currentDataUrl.length > MAX_DATA_URL_BYTES) {
      for (const scale of [0.85, 0.7]) {
        const scaledW = Math.max(1, Math.round(targetWidth * scale));
        const scaledH = Math.max(1, Math.round(targetHeight * scale));
        const scaledCanvas = document.createElement('canvas');
        scaledCanvas.width = scaledW;
        scaledCanvas.height = scaledH;
        const scaledCtx = scaledCanvas.getContext('2d');
        if (!scaledCtx) break;
        scaledCtx.imageSmoothingEnabled = true;
        scaledCtx.imageSmoothingQuality = 'high';
        scaledCtx.drawImage(mainCanvas, 0, 0, scaledW, scaledH);

        for (const q of [0.5, 0.4, 0.32]) {
          currentDataUrl = scaledCanvas.toDataURL('image/jpeg', q);
          if (currentDataUrl.length <= MAX_DATA_URL_BYTES) {
            mainCanvas = scaledCanvas;
            targetWidth = scaledW;
            targetHeight = scaledH;
            break;
          }
        }
        if (currentDataUrl.length <= MAX_DATA_URL_BYTES) {
          break;
        }
        mainCanvas = scaledCanvas;
        targetWidth = scaledW;
        targetHeight = scaledH;
      }
    }

    mainDataUrl = currentDataUrl;
    mainDataUrlBytes = currentDataUrl.length;
    mainBlob = dataUrlToJpegBlob(currentDataUrl);
  } else {
    mainBlob = await canvasToJpegBlob(mainCanvas, 0.8);
    const SOFT_TARGET_BYTES = 350 * 1024;
    if (mainBlob.size > SOFT_TARGET_BYTES) {
      const step1 = await canvasToJpegBlob(mainCanvas, 0.72);
      if (step1.size < mainBlob.size) mainBlob = step1;
    }
    if (mainBlob.size > 480 * 1024) {
      const step2 = await canvasToJpegBlob(mainCanvas, 0.64);
      if (step2.size < mainBlob.size) mainBlob = step2;
    }
  }

  // Tạo thumbnail cạnh dài tối đa 240px, JPEG quality 0.6
  const MAX_THUMB_LONG_EDGE = 240;
  let thumbWidth = targetWidth;
  let thumbHeight = targetHeight;
  if (thumbWidth > MAX_THUMB_LONG_EDGE || thumbHeight > MAX_THUMB_LONG_EDGE) {
    if (thumbWidth >= thumbHeight) {
      thumbHeight = Math.max(1, Math.round((thumbHeight * MAX_THUMB_LONG_EDGE) / thumbWidth));
      thumbWidth = MAX_THUMB_LONG_EDGE;
    } else {
      thumbWidth = Math.max(1, Math.round((thumbWidth * MAX_THUMB_LONG_EDGE) / thumbHeight));
      thumbHeight = MAX_THUMB_LONG_EDGE;
    }
  }

  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = thumbWidth;
  thumbCanvas.height = thumbHeight;
  const thumbCtx = thumbCanvas.getContext('2d');
  if (!thumbCtx) {
    throw new Error('Không thể tạo ảnh thu nhỏ.');
  }
  thumbCtx.imageSmoothingEnabled = true;
  thumbCtx.imageSmoothingQuality = 'high';
  thumbCtx.drawImage(mainCanvas, 0, 0, thumbWidth, thumbHeight);

  const thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.6);
  const base64Part = thumbDataUrl.split(',')[1] || '';
  const thumbSizeBytes = Math.round((base64Part.length * 3) / 4);

  return {
    mainBlob,
    mainSizeBytes: mainBlob.size,
    mainDataUrl,
    mainDataUrlBytes,
    width: targetWidth,
    height: targetHeight,
    thumbDataUrl,
    thumbSizeBytes,
  };
}
