import React, { useRef, useState } from 'react';
import {
  Video,
  Upload,
  Play,
  ExternalLink,
  Trash2,
  X,
  RotateCcw,
  AlertCircle,
  Loader2,
  User,
  Clock,
  HardDrive,
  Film,
  CheckCircle2,
  ArrowRight,
  Info,
} from 'lucide-react';
import { addDoc, collection, deleteDoc, doc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../services/firebase';
import { useAuth } from '../../context/AuthContext';
import { WorkOrderVideo, WorkOrderVideoPhase } from '../../types';
import { formatDateTime } from '../../utils/formatters';
import {
  MAX_VIDEOS_PER_PHASE,
  MAX_VIDEO_SIZE_BYTES,
  VideoUploadProgress,
  formatVideoSize,
  resolveVideoMimeType,
  uploadWorkOrderVideo,
} from '../../services/videoUploadService';
import { ConfirmDialog } from '../common/ConfirmDialog';

interface VideoSectionProps {
  workOrderId: string;
  workOrderCode: string;
  videos: WorkOrderVideo[];
  canUpload: boolean;
  isFinishedOrder: boolean;
  onVideoAdded?: (phase: WorkOrderVideoPhase) => void;
  onVideoDeleted?: () => void;
  onVideoCategorized?: (phase: WorkOrderVideoPhase) => void;
  onError: (msg: string) => void;
}

function getPhaseLabel(phase: WorkOrderVideoPhase): string {
  return phase === 'before' ? 'Trước khi làm' : 'Sau khi làm';
}

export const VideoSection: React.FC<VideoSectionProps> = ({
  workOrderId,
  workOrderCode,
  videos,
  canUpload,
  isFinishedOrder,
  onVideoAdded,
  onVideoDeleted,
  onVideoCategorized,
  onError,
}) => {
  const { userProfile, isAdmin } = useAuth();

  const beforeLibraryInputRef = useRef<HTMLInputElement>(null);
  const beforeCameraInputRef = useRef<HTMLInputElement>(null);
  const afterLibraryInputRef = useRef<HTMLInputElement>(null);
  const afterCameraInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const [isUploading, setIsUploading] = useState(false);
  const [uploadPhase, setUploadPhase] = useState<WorkOrderVideoPhase>('before');
  const [uploadProgress, setUploadProgress] = useState<VideoUploadProgress | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [movingVideoId, setMovingVideoId] = useState<string | null>(null);
  const [previewVideo, setPreviewVideo] = useState<WorkOrderVideo | null>(null);
  const [videoToDelete, setVideoToDelete] = useState<WorkOrderVideo | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const beforeVideos = videos.filter((v) => v.phase === 'before');
  const afterVideos = videos.filter((v) => v.phase === 'after');
  const uncategorizedVideos = videos.filter((v) => v.phase !== 'before' && v.phase !== 'after');

  const startUpload = async (file: File, phase: WorkOrderVideoPhase) => {
    if (!userProfile) {
      onError('Vui lòng đăng nhập để tải video lên.');
      return;
    }

    const currentGroupCount = phase === 'before' ? beforeVideos.length : afterVideos.length;
    if (currentGroupCount >= MAX_VIDEOS_PER_PHASE) {
      onError(`Nhóm "${getPhaseLabel(phase)}" đã đủ tối đa ${MAX_VIDEOS_PER_PHASE} video.`);
      return;
    }

    const mimeType = resolveVideoMimeType(file);
    if (!mimeType) {
      onError('Chỉ chấp nhận tệp định dạng video (MP4, MOV, WebM...).');
      return;
    }

    if (file.size > MAX_VIDEO_SIZE_BYTES) {
      onError(`Dung lượng video (${formatVideoSize(file.size)}) vượt quá giới hạn 300MB.`);
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setUploadPhase(phase);
    setSelectedFile(file);
    setUploadError(null);
    setIsUploading(true);
    setUploadProgress({
      phase: 'session',
      uploadedBytes: 0,
      totalBytes: file.size,
      percent: 0,
      statusText: `Đang khởi tạo phiên tải (${getPhaseLabel(phase)})...`,
    });

    try {
      const saved = await uploadWorkOrderVideo({
        workOrderId,
        phase,
        file,
        signal: controller.signal,
        onProgress: (p) => setUploadProgress(p),
      });

      // Best-effort history audit log
      try {
        await addDoc(collection(db, 'workOrderHistory'), {
          workOrderId,
          actorId: userProfile.uid,
          actorName: userProfile.displayName,
          action: `Tải lên video (${getPhaseLabel(phase)})`,
          details: `Đã tải video "${saved.fileName}" (${formatVideoSize(saved.size)}) vào nhóm ${getPhaseLabel(phase)}`,
          timestamp: new Date().toISOString(),
        });
      } catch {
        // Non-fatal audit write failure
      }

      setSelectedFile(null);
      setUploadProgress(null);
      setUploadError(null);
      onVideoAdded?.(phase);
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setUploadError('Đã hủy quá trình tải video. Bấm "Thử lại" để tiếp tục từ điểm đã lưu.');
      } else {
        const msg = err?.message || 'Tải video lên thất bại.';
        setUploadError(msg);
        onError(msg);
      }
    } finally {
      setIsUploading(false);
      abortControllerRef.current = null;
    }
  };

  const handleFileChange = (phase: WorkOrderVideoPhase) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void startUpload(file, phase);
  };

  const handleCancelUpload = () => {
    abortControllerRef.current?.abort();
  };

  const handleMoveUncategorizedVideo = async (video: WorkOrderVideo, targetPhase: WorkOrderVideoPhase) => {
    if (!isAdmin || !userProfile || movingVideoId) return;

    const targetCount = targetPhase === 'before' ? beforeVideos.length : afterVideos.length;
    if (targetCount >= MAX_VIDEOS_PER_PHASE) {
      onError(`Nhóm "${getPhaseLabel(targetPhase)}" đã đủ tối đa ${MAX_VIDEOS_PER_PHASE} video. Không thể chuyển thêm.`);
      return;
    }

    try {
      setMovingVideoId(video.id);
      await updateDoc(doc(db, 'workOrderVideos', video.id), {
        phase: targetPhase,
      });

      try {
        await addDoc(collection(db, 'workOrderHistory'), {
          workOrderId,
          actorId: userProfile.uid,
          actorName: userProfile.displayName,
          action: 'Phân loại video công việc',
          details: `Admin đã chuyển video "${video.fileName}" sang nhóm "${getPhaseLabel(targetPhase)}"`,
          timestamp: new Date().toISOString(),
        });
      } catch {
        // Non-fatal audit log failure
      }

      onVideoCategorized?.(targetPhase);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `workOrderVideos/${video.id}`);
      onError('Không thể phân loại video này.');
    } finally {
      setMovingVideoId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!videoToDelete || !isAdmin || !userProfile) return;
    try {
      setIsDeleting(true);
      await deleteDoc(doc(db, 'workOrderVideos', videoToDelete.id));
      try {
        await addDoc(collection(db, 'workOrderHistory'), {
          workOrderId,
          actorId: userProfile.uid,
          actorName: userProfile.displayName,
          action: 'Xóa video công việc',
          details: `Admin đã gỡ video "${videoToDelete.fileName}" khỏi công việc ${workOrderCode}`,
          timestamp: new Date().toISOString(),
        });
      } catch {
        // Non-fatal
      }
      setVideoToDelete(null);
      onVideoDeleted?.();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `workOrderVideos/${videoToDelete.id}`);
      onError('Không thể xóa video.');
    } finally {
      setIsDeleting(false);
    }
  };

  const renderVideoItem = (v: WorkOrderVideo, isLegacyUncategorized = false) => {
    const externalHref =
      v.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(v.driveFileId)}/view`;
    const isMovingThis = movingVideoId === v.id;

    return (
      <div
        key={v.id}
        className="p-3 sm:p-3.5 rounded-2xl border border-slate-200 bg-white shadow-2xs space-y-2.5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setPreviewVideo(v)}
              title="Phát video"
              className="w-11 h-11 rounded-xl bg-slate-900 hover:bg-blue-700 text-white flex items-center justify-center shrink-0 transition-colors shadow-xs"
            >
              <Play className="w-5 h-5 fill-white ml-0.5" />
            </button>
            <div className="min-w-0 space-y-1">
              <div className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                {v.fileName}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <User className="w-3 h-3 text-slate-400" />
                  {v.uploadedByName || 'Thành viên'}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3 text-slate-400" />
                  {formatDateTime(v.uploadedAt)}
                </span>
                <span className="inline-flex items-center gap-1 font-mono">
                  <HardDrive className="w-3 h-3 text-slate-400" />
                  {formatVideoSize(v.size)}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
            <button
              type="button"
              onClick={() => setPreviewVideo(v)}
              className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-bold flex items-center gap-1.5 transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Phát trực tiếp</span>
            </button>

            <a
              href={externalHref}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-colors"
            >
              <span>Mở Drive</span>
              <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
            </a>

            {isAdmin && (
              <button
                type="button"
                onClick={() => setVideoToDelete(v)}
                title="Xóa video khỏi công việc"
                className="p-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 transition-colors"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Admin classification controls for legacy videos without phase */}
        {isLegacyUncategorized && isAdmin && (
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-500">
              Admin phân loại video cũ:
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isMovingThis || beforeVideos.length >= MAX_VIDEOS_PER_PHASE}
                onClick={() => void handleMoveUncategorizedVideo(v, 'before')}
                className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 text-[11px] font-bold flex items-center gap-1 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                title={beforeVideos.length >= MAX_VIDEOS_PER_PHASE ? 'Nhóm Trước đã đủ 3 video' : 'Chuyển sang nhóm Trước khi làm'}
              >
                <ArrowRight className="w-3 h-3" />
                <span>Chuyển sang Trước ({beforeVideos.length}/{MAX_VIDEOS_PER_PHASE})</span>
              </button>

              <button
                type="button"
                disabled={isMovingThis || afterVideos.length >= MAX_VIDEOS_PER_PHASE}
                onClick={() => void handleMoveUncategorizedVideo(v, 'after')}
                className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 text-[11px] font-bold flex items-center gap-1 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                title={afterVideos.length >= MAX_VIDEOS_PER_PHASE ? 'Nhóm Sau đã đủ 3 video' : 'Chuyển sang nhóm Sau khi làm'}
              >
                <ArrowRight className="w-3 h-3" />
                <span>Chuyển sang Sau ({afterVideos.length}/{MAX_VIDEOS_PER_PHASE})</span>
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderPhaseGroup = (phase: WorkOrderVideoPhase) => {
    const isBefore = phase === 'before';
    const list = isBefore ? beforeVideos : afterVideos;
    const isFull = list.length >= MAX_VIDEOS_PER_PHASE;
    const libraryRef = isBefore ? beforeLibraryInputRef : afterLibraryInputRef;
    const cameraRef = isBefore ? beforeCameraInputRef : afterCameraInputRef;

    const wrapperClasses = isBefore
      ? 'p-4 rounded-3xl bg-amber-50/30 border border-amber-200/80 space-y-3'
      : 'p-4 rounded-3xl bg-emerald-50/30 border border-emerald-200/80 space-y-3';
    const headerBorder = isBefore ? 'border-amber-100' : 'border-emerald-100';
    const dotColor = isBefore ? 'bg-amber-500' : 'bg-emerald-500';
    const titleText = isBefore ? 'Video trước khi làm' : 'Video sau khi làm';
    const emptyBorder = isBefore ? 'border-amber-200' : 'border-emerald-200';
    const emptyIconColor = isBefore ? 'text-amber-400' : 'text-emerald-400';
    const primaryBtnClasses = isBefore
      ? 'bg-amber-600 hover:bg-amber-700 active:bg-amber-800 text-white'
      : 'bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white';
    const secondaryBtnClasses = isBefore
      ? 'bg-white hover:bg-amber-50 text-amber-900 border border-amber-300'
      : 'bg-white hover:bg-emerald-50 text-emerald-900 border border-emerald-300';

    return (
      <div className={wrapperClasses}>
        <div className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-2 border-b ${headerBorder}`}>
          <div className="flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${dotColor} shrink-0`} />
            <h4 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-800">
              {titleText}
            </h4>
            <span
              className={`px-2 py-0.5 rounded-full font-mono text-[11px] font-bold ${
                isFull
                  ? isBefore
                    ? 'bg-amber-200 text-amber-900'
                    : 'bg-emerald-200 text-emerald-900'
                  : list.length > 0
                  ? 'bg-blue-100 text-blue-800'
                  : 'bg-white text-slate-600 border border-slate-200'
              }`}
            >
              {list.length} / {MAX_VIDEOS_PER_PHASE}
            </span>
          </div>

          {canUpload && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isUploading || isFull}
                onClick={() => libraryRef.current?.click()}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs transition-all disabled:opacity-40 disabled:pointer-events-none ${primaryBtnClasses}`}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Tải video từ máy</span>
              </button>

              <button
                type="button"
                disabled={isUploading || isFull}
                onClick={() => cameraRef.current?.click()}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-2xs transition-all disabled:opacity-40 disabled:pointer-events-none ${secondaryBtnClasses}`}
              >
                <Film className="w-3.5 h-3.5 text-rose-600" />
                <span>Quay video trực tiếp</span>
              </button>
            </div>
          )}
        </div>

        {canUpload && isFull && (
          <div className="p-2.5 bg-white/80 border border-slate-200 rounded-xl text-[11px] text-slate-600 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Nhóm {getPhaseLabel(phase)} đã đủ tối đa {MAX_VIDEOS_PER_PHASE} video.
            </span>
          </div>
        )}

        {list.length === 0 ? (
          <div className={`py-6 px-4 rounded-2xl border-2 border-dashed ${emptyBorder} text-center space-y-1 bg-white/40`}>
            <Video className={`w-7 h-7 ${emptyIconColor} mx-auto`} />
            <div className="text-xs font-bold text-slate-700">
              {isBefore ? 'Chưa có video trước khi làm' : 'Chưa có video sau khi làm'}
            </div>
            <div className="text-[11px] text-slate-400">
              {canUpload
                ? `Tối đa ${MAX_VIDEOS_PER_PHASE} video, dung lượng mỗi video tối đa 300MB`
                : 'Chưa có video được ghi nhận cho nhóm này'}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">{list.map((v) => renderVideoItem(v, false))}</div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Hidden inputs for Before and After (File & Camera) */}
      <input
        ref={beforeLibraryInputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={handleFileChange('before')}
      />
      <input
        ref={beforeCameraInputRef}
        type="file"
        accept="video/*"
        capture="environment"
        className="hidden"
        onChange={handleFileChange('before')}
      />
      <input
        ref={afterLibraryInputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={handleFileChange('after')}
      />
      <input
        ref={afterCameraInputRef}
        type="file"
        accept="video/*"
        capture="environment"
        className="hidden"
        onChange={handleFileChange('after')}
      />

      {/* Overview Header */}
      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 font-bold text-slate-800">
            <Info className="w-3.5 h-3.5 text-blue-600" />
            <span>Video hiện trường (Google Drive)</span>
          </span>
          <span className="text-[11px] text-slate-500">
            Tối đa {MAX_VIDEOS_PER_PHASE} video / nhóm (tổng {MAX_VIDEOS_PER_PHASE * 2}) • Tối đa 300MB/video
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="flex items-center justify-between p-2.5 rounded-xl border bg-amber-50/70 border-amber-200 text-amber-900">
            <span className="font-semibold text-xs">Trước khi làm</span>
            <span className="font-bold text-xs font-mono">
              {beforeVideos.length} / {MAX_VIDEOS_PER_PHASE}
            </span>
          </div>
          <div className="flex items-center justify-between p-2.5 rounded-xl border bg-emerald-50/70 border-emerald-200 text-emerald-900">
            <span className="font-semibold text-xs">Sau khi làm</span>
            <span className="font-bold text-xs font-mono">
              {afterVideos.length} / {MAX_VIDEOS_PER_PHASE}
            </span>
          </div>
        </div>

        {!canUpload && isFinishedOrder && !isAdmin && (
          <div className="p-2.5 bg-slate-100 border border-slate-200 rounded-xl text-[11px] text-slate-600">
            Công việc đã Hoàn thành — Hai nhóm video ở chế độ chỉ xem (chỉ Quản trị viên mới được tải thêm).
          </div>
        )}
      </div>

      {/* Active Upload Progress Banner */}
      {isUploading && uploadProgress && (
        <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-2xl space-y-2 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
              <span className="text-xs font-bold text-slate-900 truncate">
                [{getPhaseLabel(uploadPhase)}] {selectedFile?.name || 'Đang tải video'}
              </span>
            </div>
            <span className="text-xs font-mono font-black text-blue-700 shrink-0">
              {uploadProgress.percent}%
            </span>
          </div>

          <div className="w-full h-2.5 bg-blue-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-blue-600 rounded-full transition-all duration-200"
              style={{ width: `${uploadProgress.percent}%` }}
            />
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
            <span className="truncate">{uploadProgress.statusText}</span>
            <button
              type="button"
              onClick={handleCancelUpload}
              className="text-rose-600 hover:text-rose-700 font-bold shrink-0 px-2 py-0.5 rounded-lg hover:bg-rose-50"
            >
              Hủy tải
            </button>
          </div>
        </div>
      )}

      {/* Upload Error + Retry Banner */}
      {!isUploading && uploadError && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl space-y-2.5">
          <div className="flex items-start gap-2 text-xs text-rose-800">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <div className="font-bold text-rose-900">
                Tải video ({getPhaseLabel(uploadPhase)}) chưa hoàn tất
              </div>
              <p className="text-[11px] text-rose-700 mt-0.5 break-words">{uploadError}</p>
            </div>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setUploadError(null);
                setSelectedFile(null);
              }}
              className="px-3 py-1.5 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              Đóng
            </button>
            {selectedFile && canUpload && (
              <button
                type="button"
                onClick={() => void startUpload(selectedFile, uploadPhase)}
                className="px-3.5 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg flex items-center gap-1.5 shadow-2xs"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Thử lại</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Group 1: Before */}
      {renderPhaseGroup('before')}

      {/* Group 2: After */}
      {renderPhaseGroup('after')}

      {/* Group 3: Legacy Uncategorized Videos (Only shown when old docs exist without phase) */}
      {uncategorizedVideos.length > 0 && (
        <div className="p-4 rounded-3xl bg-slate-50 border border-slate-200 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-slate-400 shrink-0" />
              <h4 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-700">
                Chưa phân loại (Video đã tải trước đây)
              </h4>
              <span className="px-2 py-0.5 rounded-full font-mono text-[11px] font-bold bg-slate-200 text-slate-700">
                {uncategorizedVideos.length}
              </span>
            </div>
          </div>

          <div className="space-y-2.5">
            {uncategorizedVideos.map((v) => renderVideoItem(v, true))}
          </div>
        </div>
      )}

      {/* Embedded Drive Preview Modal */}
      {previewVideo && (
        <div
          className="fixed inset-0 z-70 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
          onClick={() => setPreviewVideo(null)}
        >
          <div
            className="bg-slate-900 border border-slate-700 w-full max-w-4xl rounded-2xl overflow-hidden shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h4 className="text-xs sm:text-sm font-bold text-white truncate">
                  {previewVideo.fileName}
                </h4>
                <p className="text-[11px] text-slate-400 truncate">
                  {previewVideo.phase
                    ? `${getPhaseLabel(previewVideo.phase)} • `
                    : 'Chưa phân loại • '}
                  {previewVideo.uploadedByName} • {formatDateTime(previewVideo.uploadedAt)} •{' '}
                  {formatVideoSize(previewVideo.size)}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={
                    previewVideo.webViewLink ||
                    `https://drive.google.com/file/d/${encodeURIComponent(previewVideo.driveFileId)}/view`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5"
                >
                  <span>Mở ngoài</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewVideo(null)}
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="relative w-full aspect-video bg-black">
              <iframe
                src={`https://drive.google.com/file/d/${encodeURIComponent(previewVideo.driveFileId)}/preview`}
                title={previewVideo.fileName}
                allow="autoplay; fullscreen"
                allowFullScreen
                className="w-full h-full border-0"
              />
            </div>
          </div>
        </div>
      )}

      {/* Admin Delete Confirm Dialog */}
      <ConfirmDialog
        isOpen={Boolean(videoToDelete)}
        title="Xóa video này khỏi công việc?"
        message={`Video "${videoToDelete?.fileName || ''}" sẽ bị gỡ khỏi công việc ${workOrderCode}.`}
        confirmText="Xóa video"
        isLoading={isDeleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setVideoToDelete(null)}
      />
    </div>
  );
};
