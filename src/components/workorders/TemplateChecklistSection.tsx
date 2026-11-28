import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  ListChecks,
  ShieldCheck,
  CalendarCheck,
  ChevronDown,
  ChevronRight,
  Star,
  CheckCircle2,
  XCircle,
  Camera,
  Image as ImageIcon,
  Trash2,
  AlertTriangle,
  WifiOff,
  CloudCheck,
  Loader2,
  ArrowDownCircle,
  Send,
  Wrench,
  X,
  Info,
  RotateCcw,
} from 'lucide-react';
import {
  WorkOrder,
  WorkOrderPhoto,
  WorkOrderPhotoPhase,
  PpmTemplateItem,
  SafetySeverityCode,
  SAFETY_SEVERITY_LEVELS,
  TemplateChecklistResultEntry,
  TemplateChecklistSummary,
} from '../../types';
import {
  getChecklistItemKeys,
  getTemplateChecklistMap,
  validateChecklistEntry,
  computeTemplateChecklistStats,
  loadOfflineChecklistDraft,
  saveOfflineChecklistDraft,
} from '../../utils/checklistUtils';
import {
  processChecklistImage,
  ChecklistImageProcessResult,
} from '../../utils/imageCompressor';
import { PHOTO_STORAGE } from '../../config/photoStorage';
import {
  MAX_CHECKLIST_PHOTOS_PER_PHASE,
  uploadChecklistPhoto,
  fetchOriginalChecklistPhotoUrl,
  deleteChecklistDrivePhoto,
} from '../../services/checklistPhotoService';
import { formatDateOnly, formatRelativeTime } from '../../utils/formatters';
import { db } from '../../services/firebase';
import { doc, updateDoc, deleteDoc } from 'firebase/firestore';
import { useAuth } from '../../context/AuthContext';

interface TemplateChecklistSectionProps {
  workOrder: WorkOrder;
  locationName: string;
  equipmentName?: string;
  assigneeDisplay: string;
  photos: WorkOrderPhoto[];
  canEdit: boolean;
  canEditPhotos?: boolean;
  isSubmittingApproval?: boolean;
  onPhotoActivityChange?: (state: { hasBusyPhoto: boolean; hasErrorPhoto: boolean }) => void;
  onSubmitForApproval: (
    summary: TemplateChecklistSummary,
    latestMap: Record<string, TemplateChecklistResultEntry>
  ) => Promise<void>;
  onError: (msg: string) => void;
  onSuccessToast: (msg: string) => void;
}

interface LocalChecklistPhotoTask {
  id: string;
  itemKey: string;
  phase: WorkOrderPhotoPhase;
  file: File;
  processed?: ChecklistImageProcessResult;
  status: 'compressing' | 'uploading' | 'error';
  percent: number;
  statusText: string;
  error?: string;
}

let checklistTaskCounter = 0;

interface GroupedSection {
  groupId: string;
  sectionCode: string;
  sectionTitle: string;
  items: { item: PpmTemplateItem; key: string; flatIndex: number }[];
}

type SaveState = 'idle' | 'saving' | 'saved' | 'offline' | 'error';

const DEBOUNCE_MS = 1000;

function sanitizeEntryForFirestore(
  entry: TemplateChecklistResultEntry
): Record<string, any> {
  const clean: Record<string, any> = {
    updatedAt: entry.updatedAt || new Date().toISOString(),
  };
  if (entry.result === 'pass' || entry.result === 'fail') {
    clean.result = entry.result;
  }
  if (entry.result === 'fail' && (entry.severity === 'KC' || entry.severity === 'NT' || entry.severity === 'TD')) {
    clean.severity = entry.severity;
  }
  if (entry.reason && entry.reason.trim()) {
    clean.reason = entry.reason.trim();
  } else if (entry.reason === '') {
    clean.reason = '';
  }
  if (typeof entry.value === 'string') {
    clean.value = entry.value;
  }
  if (typeof entry.note === 'string') {
    clean.note = entry.note;
  }
  return clean;
}

export const TemplateChecklistSection: React.FC<TemplateChecklistSectionProps> = ({
  workOrder,
  locationName,
  equipmentName,
  assigneeDisplay,
  photos,
  canEdit,
  canEditPhotos,
  isSubmittingApproval = false,
  onPhotoActivityChange,
  onSubmitForApproval,
  onError,
  onSuccessToast,
}) => {
  const { userProfile, isAdmin } = useAuth();
  const isFirestoreStorage = PHOTO_STORAGE === 'firestore';
  const isOrderLocked = ['Chờ duyệt', 'Hoàn thành', 'Đã đóng'].includes(workOrder.status);
  const effectiveCanEditPhotos =
    typeof canEditPhotos === 'boolean' ? canEditPhotos : Boolean(canEdit && !isOrderLocked);
  const isSafety = workOrder.planType === 'safety';
  const planType = isSafety ? 'safety' : 'maintenance';
  const snapshot = useMemo(
    () => (Array.isArray(workOrder.checklistSnapshot) ? workOrder.checklistSnapshot : []),
    [workOrder.checklistSnapshot]
  );
  const itemKeys = useMemo(() => getChecklistItemKeys(snapshot), [snapshot]);

  // Local optimistic map merged with Firestore & offline localStorage draft
  const [localMap, setLocalMap] = useState<Record<string, TemplateChecklistResultEntry>>(() => {
    const serverMap = getTemplateChecklistMap(workOrder);
    const draft = loadOfflineChecklistDraft(workOrder.id);
    return { ...serverMap, ...draft.pendingKeys };
  });

  const [pendingOfflineKeys, setPendingOfflineKeys] = useState<Record<string, TemplateChecklistResultEntry>>(
    () => loadOfflineChecklistDraft(workOrder.id).pendingKeys
  );
  const [saveState, setSaveState] = useState<SaveState>(() =>
    Object.keys(loadOfflineChecklistDraft(workOrder.id).pendingKeys).length > 0 ? 'offline' : 'idle'
  );
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // Accordion UI state: groups start expanded; items start collapsed
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [expandedItems, setExpandedItems] = useState<Set<string>>(() => new Set());
  const itemRowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Photo local processing/error tasks & preview state per checklist item + phase
  const [localPhotoTasks, setLocalPhotoTasks] = useState<LocalChecklistPhotoTask[]>([]);
  const localTasksRef = useRef<LocalChecklistPhotoTask[]>([]);
  const [previewPhoto, setPreviewPhoto] = useState<WorkOrderPhoto | null>(null);
  const [previewOriginalUrl, setPreviewOriginalUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewDriveNotice, setPreviewDriveNotice] = useState(false);
  const [previewReloadSeed, setPreviewReloadSeed] = useState(0);
  const [deletingPhotoId, setDeletingPhotoId] = useState<string | null>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const libraryInputRef = useRef<HTMLInputElement>(null);
  const targetPhotoTargetRef = useRef<{ itemKey: string; phase: WorkOrderPhotoPhase } | null>(null);

  // Refs for debounced per-item Firestore writes & flush without stale closures
  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const latestMapRef = useRef<Record<string, TemplateChecklistResultEntry>>(localMap);
  const pendingOfflineRef = useRef<Record<string, TemplateChecklistResultEntry>>(pendingOfflineKeys);
  const workOrderRef = useRef<WorkOrder>(workOrder);

  latestMapRef.current = localMap;
  pendingOfflineRef.current = pendingOfflineKeys;
  workOrderRef.current = workOrder;

  // Sync incoming Firestore snapshot changes while preserving local unsynced/offline edits
  useEffect(() => {
    const serverMap = getTemplateChecklistMap(workOrder);
    const draft = loadOfflineChecklistDraft(workOrder.id);
    setPendingOfflineKeys(draft.pendingKeys);
    setLocalMap((prev) => {
      const merged: Record<string, TemplateChecklistResultEntry> = { ...serverMap };
      // Keep items currently waiting for debounce timer
      Object.keys(timersRef.current).forEach((k) => {
        if (prev[k]) merged[k] = prev[k];
      });
      // Keep items queued offline in localStorage
      Object.entries(draft.pendingKeys).forEach(([k, entry]) => {
        merged[k] = entry;
      });
      return merged;
    });
  }, [workOrder.id, workOrder.checklistResults]);

  // Write a single item via Firestore field-path updateDoc(`checklistResults.${key}`)
  const writeItemToFirestore = useCallback(
    async (itemKey: string, entry: TemplateChecklistResultEntry): Promise<boolean> => {
      const currentWo = workOrderRef.current;
      const cleanEntry = sanitizeEntryForFirestore(entry);

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const nextPending = { ...pendingOfflineRef.current, [itemKey]: cleanEntry };
        pendingOfflineRef.current = nextPending;
        setPendingOfflineKeys(nextPending);
        saveOfflineChecklistDraft(currentWo.id, nextPending);
        setSaveState('offline');
        return false;
      }

      try {
        setSaveState('saving');
        const payload: Record<string, any> = {
          [`checklistResults.${itemKey}`]: cleanEntry,
          updatedAt: new Date().toISOString(),
        };
        if (currentWo.status === 'Mới' || currentWo.status === 'Đã duyệt') {
          payload.status = 'Đang xử lý';
        }
        await updateDoc(doc(db, 'workOrders', currentWo.id), payload);

        if (pendingOfflineRef.current[itemKey]) {
          const nextPending = { ...pendingOfflineRef.current };
          delete nextPending[itemKey];
          pendingOfflineRef.current = nextPending;
          setPendingOfflineKeys(nextPending);
          saveOfflineChecklistDraft(currentWo.id, nextPending);
        }

        if (Object.keys(pendingOfflineRef.current).length > 0) {
          setSaveState('offline');
        } else {
          setSaveState('saved');
        }
        return true;
      } catch (err: any) {
        console.warn(`Lỗi lưu checklist mục ${itemKey}:`, err);
        const code = err?.code || '';
        const isNetworkIssue =
          (typeof navigator !== 'undefined' && !navigator.onLine) ||
          code === 'unavailable' ||
          code === 'deadline-exceeded' ||
          /network|offline|fetch/i.test(err?.message || '');

        if (isNetworkIssue) {
          const nextPending = { ...pendingOfflineRef.current, [itemKey]: cleanEntry };
          pendingOfflineRef.current = nextPending;
          setPendingOfflineKeys(nextPending);
          saveOfflineChecklistDraft(currentWo.id, nextPending);
          setSaveState('offline');
        } else {
          setSaveState('error');
        }
        return false;
      }
    },
    []
  );

  // Flush all queued offline items + active debounce timers
  const flushAllPending = useCallback(async (): Promise<boolean> => {
    const activeTimerKeys = Object.keys(timersRef.current);
    activeTimerKeys.forEach((k) => {
      clearTimeout(timersRef.current[k]);
      delete timersRef.current[k];
    });

    const keysToSync = new Set<string>([
      ...activeTimerKeys,
      ...Object.keys(pendingOfflineRef.current),
    ]);

    if (keysToSync.size === 0) return true;

    let allOk = true;
    for (const key of Array.from(keysToSync)) {
      const entry = pendingOfflineRef.current[key] || latestMapRef.current[key];
      if (!entry) continue;
      const ok = await writeItemToFirestore(key, entry);
      if (!ok) allOk = false;
    }
    return allOk;
  }, [writeItemToFirestore]);

  // Monitor browser online/offline and flush pending drafts automatically
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      flushAllPending();
    };
    const handleOffline = () => {
      setIsOnline(false);
      if (Object.keys(pendingOfflineRef.current).length > 0 || Object.keys(timersRef.current).length > 0) {
        setSaveState('offline');
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // Flush leftover offline draft on mount if already online
    if (typeof navigator !== 'undefined' && navigator.onLine && Object.keys(pendingOfflineRef.current).length > 0) {
      flushAllPending();
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [flushAllPending]);

  // Cleanup pending debounce timers on unmount (save pending to offline draft if unmounted mid-edit)
  useEffect(() => {
    return () => {
      const timerKeys = Object.keys(timersRef.current);
      if (timerKeys.length > 0) {
        const currentWo = workOrderRef.current;
        const nextPending = { ...pendingOfflineRef.current };
        timerKeys.forEach((k) => {
          clearTimeout(timersRef.current[k]);
          delete timersRef.current[k];
          if (latestMapRef.current[k]) {
            nextPending[k] = sanitizeEntryForFirestore(latestMapRef.current[k]);
          }
        });
        saveOfflineChecklistDraft(currentWo.id, nextPending);
      }
    };
  }, []);

  // Schedule debounced per-item field-path update
  const updateItemEntry = (
    itemKey: string,
    updater: (prev: TemplateChecklistResultEntry | undefined) => TemplateChecklistResultEntry
  ) => {
    if (!canEdit) return;
    const prevEntry = latestMapRef.current[itemKey];
    const nextEntry: TemplateChecklistResultEntry = {
      ...updater(prevEntry),
      updatedAt: new Date().toISOString(),
    };

    const nextMap = { ...latestMapRef.current, [itemKey]: nextEntry };
    latestMapRef.current = nextMap;
    setLocalMap(nextMap);

    // Save into offline draft immediately if browser is offline
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const nextPending = { ...pendingOfflineRef.current, [itemKey]: sanitizeEntryForFirestore(nextEntry) };
      pendingOfflineRef.current = nextPending;
      setPendingOfflineKeys(nextPending);
      saveOfflineChecklistDraft(workOrder.id, nextPending);
      setSaveState('offline');
      return;
    }

    setSaveState('saving');
    if (timersRef.current[itemKey]) {
      clearTimeout(timersRef.current[itemKey]);
    }
    timersRef.current[itemKey] = setTimeout(() => {
      delete timersRef.current[itemKey];
      writeItemToFirestore(itemKey, latestMapRef.current[itemKey]);
    }, DEBOUNCE_MS);
  };

  // Group items by sectionTitle / sectionCode while keeping exact snapshot order
  const groupedSections: GroupedSection[] = useMemo(() => {
    const groups: GroupedSection[] = [];
    const groupMap = new Map<string, GroupedSection>();

    snapshot.forEach((item, idx) => {
      const key = itemKeys[idx];
      const secTitle = (item.sectionTitle || '').trim() || 'Hạng mục kiểm tra chung';
      const secCode = (item.sectionCode || '').trim();
      const groupId = `${secCode}::${secTitle}`;

      let group = groupMap.get(groupId);
      if (!group) {
        group = {
          groupId,
          sectionCode: secCode,
          sectionTitle: secTitle,
          items: [],
        };
        groupMap.set(groupId, group);
        groups.push(group);
      }
      group.items.push({ item, key, flatIndex: idx });
    });

    return groups;
  }, [snapshot, itemKeys]);

  // Map photos attached specifically to checklist items
  const photosByItemKey = useMemo(() => {
    const map: Record<string, WorkOrderPhoto[]> = {};
    photos
      .filter((p) => p.kind === 'checklist' && p.itemNo)
      .forEach((p) => {
        const k = p.itemNo!;
        if (!map[k]) map[k] = [];
        map[k].push(p);
      });
    return map;
  }, [photos]);

  const stats = useMemo(
    () => computeTemplateChecklistStats(workOrder, localMap),
    [workOrder, localMap]
  );

  // Highlighted Failed Items list when Admin / reviewer inspects Chờ duyệt or finished order
  const failedItemsForReview = useMemo(() => {
    const severityWeight: Record<string, number> = { KC: 0, NT: 1, TD: 2 };
    return snapshot
      .map((item, idx) => {
        const key = itemKeys[idx];
        const entry = localMap[key];
        return { item, key, entry };
      })
      .filter(({ entry }) => entry?.result === 'fail')
      .sort((a, b) => {
        const wA = a.entry?.severity ? severityWeight[a.entry.severity] ?? 9 : 9;
        const wB = b.entry?.severity ? severityWeight[b.entry.severity] ?? 9 : 9;
        return wA - wB;
      });
  }, [snapshot, itemKeys, localMap]);

  const toggleGroup = (groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const toggleItem = (key: string) => {
    setExpandedItems((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleScrollToFirstIncomplete = () => {
    const targetKey = stats.firstIncompleteKey;
    if (!targetKey) return;

    // Ensure its group is expanded and item itself is expanded
    const ownerGroup = groupedSections.find((g) => g.items.some((i) => i.key === targetKey));
    if (ownerGroup) {
      setCollapsedGroups((prev) => {
        const next = new Set(prev);
        next.delete(ownerGroup.groupId);
        return next;
      });
    }
    setExpandedItems((prev) => {
      const next = new Set(prev);
      next.add(targetKey);
      return next;
    });

    setTimeout(() => {
      const el = itemRowRefs.current[targetKey];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 80);
  };

  // Notify parent modal when checklist photo tasks are busy or have errors
  const hasBusyPhoto = useMemo(
    () => localPhotoTasks.some((t) => t.status === 'compressing' || t.status === 'uploading'),
    [localPhotoTasks]
  );
  const hasErrorPhoto = useMemo(
    () => localPhotoTasks.some((t) => t.status === 'error'),
    [localPhotoTasks]
  );

  useEffect(() => {
    onPhotoActivityChange?.({ hasBusyPhoto, hasErrorPhoto });
  }, [hasBusyPhoto, hasErrorPhoto, onPhotoActivityChange]);

  // Reset local photo tasks if switching workOrder
  useEffect(() => {
    setLocalPhotoTasks([]);
    localTasksRef.current = [];
  }, [workOrder.id]);

  // Lightbox preview: dùng imageData/dataUrl trực tiếp nếu có; chỉ gọi Drive khi ảnh thuộc Drive & đang bật chế độ 'drive'
  useEffect(() => {
    let activeObjectUrl: string | null = null;
    const controller = new AbortController();

    setPreviewOriginalUrl(null);
    setPreviewDriveNotice(false);

    if (!previewPhoto) {
      setPreviewLoading(false);
      return () => controller.abort();
    }

    if (previewPhoto.imageData || previewPhoto.dataUrl) {
      setPreviewOriginalUrl(previewPhoto.imageData || previewPhoto.dataUrl || null);
      setPreviewLoading(false);
      return () => controller.abort();
    }

    if (!previewPhoto.driveFileId || isFirestoreStorage) {
      setPreviewOriginalUrl(previewPhoto.thumb || null);
      setPreviewDriveNotice(Boolean(previewPhoto.driveFileId));
      setPreviewLoading(false);
      return () => controller.abort();
    }

    setPreviewLoading(true);
    fetchOriginalChecklistPhotoUrl(previewPhoto.driveFileId, workOrder.id, controller.signal)
      .then((objUrl) => {
        if (controller.signal.aborted) {
          URL.revokeObjectURL(objUrl);
          return;
        }
        activeObjectUrl = objUrl;
        setPreviewOriginalUrl(objUrl);
      })
      .catch((err: any) => {
        if (err?.name === 'AbortError' || controller.signal.aborted) return;
        setPreviewOriginalUrl(previewPhoto.thumb || null);
        setPreviewDriveNotice(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setPreviewLoading(false);
        }
      });

    return () => {
      controller.abort();
      if (activeObjectUrl) {
        URL.revokeObjectURL(activeObjectUrl);
      }
    };
  }, [
    previewPhoto?.id,
    previewPhoto?.imageData,
    previewPhoto?.dataUrl,
    previewPhoto?.driveFileId,
    previewReloadSeed,
    workOrder.id,
    isFirestoreStorage,
  ]);

  const updateLocalTasks = (
    updater: (prev: LocalChecklistPhotoTask[]) => LocalChecklistPhotoTask[]
  ) => {
    setLocalPhotoTasks((prev) => {
      const next = updater(prev);
      localTasksRef.current = next;
      return next;
    });
  };

  // Photo handlers per checklist item & phase (Trước / Sau)
  const triggerItemCamera = (itemKey: string, phase: WorkOrderPhotoPhase) => {
    if (!effectiveCanEditPhotos || hasBusyPhoto) return;
    targetPhotoTargetRef.current = { itemKey, phase };
    if (cameraInputRef.current) {
      cameraInputRef.current.value = '';
      cameraInputRef.current.click();
    }
  };

  const triggerItemLibrary = (itemKey: string, phase: WorkOrderPhotoPhase) => {
    if (!effectiveCanEditPhotos || hasBusyPhoto) return;
    targetPhotoTargetRef.current = { itemKey, phase };
    if (libraryInputRef.current) {
      libraryInputRef.current.value = '';
      libraryInputRef.current.click();
    }
  };

  const runChecklistPhotoTask = async (task: LocalChecklistPhotoTask): Promise<boolean> => {
    const { id: taskId, itemKey, phase, file } = task;
    let processed = task.processed;

    if (!processed) {
      updateLocalTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? {
                ...t,
                status: 'compressing',
                percent: 10,
                statusText: 'Đang xử lý ảnh...',
                error: undefined,
              }
            : t
        )
      );

      try {
        processed = await processChecklistImage(file, PHOTO_STORAGE);
      } catch (procErr: any) {
        const msg = procErr?.message || 'Không thể xử lý tệp ảnh đã chọn.';
        updateLocalTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? { ...t, status: 'error', percent: 0, statusText: 'Lỗi', error: msg }
              : t
          )
        );
        onError(msg);
        return false;
      }
    }

    updateLocalTasks((prev) =>
      prev.map((t) =>
        t.id === taskId
          ? {
              ...t,
              processed,
              status: 'uploading',
              percent: isFirestoreStorage ? 70 : 15,
              statusText: isFirestoreStorage
                ? 'Đang xử lý ảnh...'
                : `Đang tải ảnh ${phase === 'before' ? 'Trước' : 'Sau'} lên Drive...`,
              error: undefined,
            }
          : t
      )
    );

    try {
      await uploadChecklistPhoto({
        workOrderId: workOrder.id,
        itemNo: itemKey,
        phase,
        processed,
        takenByName: userProfile?.displayName || userProfile?.email || 'Kỹ thuật viên',
        onProgress: (p) => {
          updateLocalTasks((prev) =>
            prev.map((t) =>
              t.id === taskId && t.status === 'uploading'
                ? {
                    ...t,
                    percent: p.percent,
                    statusText: isFirestoreStorage ? 'Đang xử lý ảnh...' : p.statusText,
                  }
                : t
            )
          );
        },
      });
      updateLocalTasks((prev) => prev.filter((t) => t.id !== taskId));
      return true;
    } catch (err: any) {
      const msg =
        err?.message ||
        (isFirestoreStorage
          ? 'Không thể lưu ảnh vào cơ sở dữ liệu.'
          : 'Không thể tải ảnh lên Google Drive.');
      updateLocalTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? {
                ...t,
                processed,
                status: 'error',
                percent: 0,
                statusText: 'Lỗi',
                error: msg,
              }
            : t
        )
      );
      onError(msg);
      return false;
    }
  };

  const handleItemPhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    // QUAN TRỌNG: Sao chép FileList sang mảng TRƯỚC khi đặt e.target.value = ''
    const selectedFiles = e.target.files ? Array.from(e.target.files) : [];
    const target = targetPhotoTargetRef.current;
    e.target.value = '';
    if (selectedFiles.length === 0 || !target) return;

    const { itemKey, phase } = target;
    targetPhotoTargetRef.current = null;

    if (!userProfile) {
      onError('Bạn cần đăng nhập để tải ảnh lên');
      return;
    }
    if (!effectiveCanEditPhotos) {
      onError('Phiếu đang khóa hoặc bạn không có quyền thêm ảnh.');
      return;
    }
    if (hasBusyPhoto) return;

    const existingSlot = (photosByItemKey[itemKey] || []).filter((p) => p.phase === phase);
    const localSlot = localTasksRef.current.filter(
      (t) => t.itemKey === itemKey && t.phase === phase
    );
    const remaining = MAX_CHECKLIST_PHOTOS_PER_PHASE - (existingSlot.length + localSlot.length);
    const phaseLabel = phase === 'before' ? 'Trước' : 'Sau';
    if (remaining <= 0) {
      onError(`Mỗi mục chỉ lưu tối đa ${MAX_CHECKLIST_PHOTOS_PER_PHASE} ảnh "${phaseLabel}".`);
      return;
    }

    const chosen = selectedFiles.slice(0, remaining);
    if (selectedFiles.length > remaining) {
      onError(
        `Chỉ còn trống ${remaining} ô ảnh "${phaseLabel}" (tối đa ${MAX_CHECKLIST_PHOTOS_PER_PHASE} ảnh).`
      );
    }

    const validFiles = chosen.filter((f) => {
      if (f.type && !f.type.startsWith('image/')) {
        onError(`Tệp "${f.name}" không phải định dạng ảnh hợp lệ.`);
        return false;
      }
      return true;
    });
    if (validFiles.length === 0) return;

    const newTasks: LocalChecklistPhotoTask[] = validFiles.map((file) => {
      checklistTaskCounter += 1;
      return {
        id: `chk_photo_${Date.now()}_${checklistTaskCounter}`,
        itemKey,
        phase,
        file,
        status: 'compressing',
        percent: 5,
        statusText: 'Đang xử lý ảnh...',
      };
    });

    updateLocalTasks((prev) => [...prev, ...newTasks]);

    let uploaded = 0;
    for (const task of newTasks) {
      const ok = await runChecklistPhotoTask(task);
      if (ok) uploaded++;
    }

    if (uploaded > 0) {
      onSuccessToast(`Đã thêm ${uploaded} ảnh "${phaseLabel}" cho mục #${itemKey}`);
    }
  };

  const handleRetryLocalPhotoTask = async (taskId: string) => {
    if (hasBusyPhoto || !effectiveCanEditPhotos) return;
    const task = localTasksRef.current.find((t) => t.id === taskId);
    if (!task) return;
    const ok = await runChecklistPhotoTask(task);
    if (ok) {
      const phaseLabel = task.phase === 'before' ? 'Trước' : 'Sau';
      onSuccessToast(`Đã lưu lại ảnh "${phaseLabel}" cho mục #${task.itemKey}`);
    }
  };

  const handleRemoveLocalPhotoTask = (taskId: string) => {
    updateLocalTasks((prev) => prev.filter((t) => t.id !== taskId));
  };

  const handleDeleteItemPhoto = async (photo: WorkOrderPhoto) => {
    if (!effectiveCanEditPhotos || deletingPhotoId) return;
    try {
      setDeletingPhotoId(photo.id);
      if (photo.storage === 'drive' && photo.driveFileId) {
        await deleteChecklistDrivePhoto(photo.id, workOrder.id);
      } else {
        await deleteDoc(doc(db, 'workOrderPhotos', photo.id));
      }
      onSuccessToast('Đã xóa ảnh checklist');
    } catch (err: any) {
      console.error('Lỗi xóa ảnh checklist:', err);
      onError(err?.message || 'Không thể xóa ảnh');
    } finally {
      setDeletingPhotoId(null);
    }
  };

  const handleTriggerSubmit = async () => {
    if (!stats.allValid || hasBusyPhoto || hasErrorPhoto) return;
    const flushed = await flushAllPending();
    if (!flushed) {
      onError('Chưa đồng bộ xong dữ liệu offline. Vui lòng kiểm tra mạng và thử lại.');
      return;
    }
    const submittedAt = new Date().toISOString();
    await onSubmitForApproval(
      {
        passCount: stats.passCount,
        failCount: stats.failCount,
        hasKC: stats.hasKC,
        submittedAt,
      },
      latestMapRef.current
    );
  };

  const progressPercent = stats.total > 0 ? Math.round((stats.evaluatedCount / stats.total) * 100) : 0;
  const dateDisplay = formatDateOnly(workOrder.dueDate || workOrder.createdAt);
  const toolsPrepText = useMemo(() => {
    if (!isSafety) return '';
    // Chỉ hiển thị dụng cụ chuẩn bị nếu có thiết bị/chi tiết được cấu hình hoặc ghi chú [Dụng cụ: ...]
    const match = (workOrder.description || '').match(/\[Dụng cụ:\s*([^\]]+)\]/i);
    if (match?.[1]?.trim()) return match[1].trim();
    if (equipmentName) return `Kiểm tra trực tiếp: ${equipmentName}`;
    return '';
  }, [isSafety, workOrder.description, equipmentName]);

  const showSubmitFooter =
    canEdit && workOrder.status !== 'Chờ duyệt' && workOrder.status !== 'Hoàn thành' && workOrder.status !== 'Đã đóng';

  const isReviewMode = workOrder.status === 'Chờ duyệt' || !canEdit;

  return (
    <div
      className={`rounded-3xl border-2 overflow-hidden shadow-xs ${
        isSafety
          ? 'border-emerald-200 bg-emerald-50/20'
          : 'border-indigo-200 bg-indigo-50/20'
      }`}
    >
      {/* Hidden file inputs for per-item mobile camera / gallery */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleItemPhotoSelected}
        className="sr-only"
      />
      <input
        ref={libraryInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleItemPhotoSelected}
        className="sr-only"
      />

      {/* 1. CHECKLIST HEADER METADATA */}
      <div
        className={`p-4 sm:p-5 border-b ${
          isSafety
            ? 'bg-gradient-to-r from-emerald-50 to-teal-50/70 border-emerald-200'
            : 'bg-gradient-to-r from-indigo-50 to-blue-50/70 border-indigo-200'
        }`}
      >
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 shadow-xs ${
                isSafety ? 'bg-emerald-600 text-white' : 'bg-indigo-600 text-white'
              }`}
            >
              {isSafety ? <ShieldCheck className="w-5 h-5" /> : <CalendarCheck className="w-5 h-5" />}
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base font-black text-slate-900">Checklist</h3>
                <span
                  className={`px-2 py-0.5 rounded-lg text-[11px] font-black border ${
                    isSafety
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      : 'bg-indigo-100 text-indigo-800 border-indigo-300'
                  }`}
                >
                  {isSafety ? 'An toàn' : 'Bảo dưỡng'}
                </span>
                <span className="px-2 py-0.5 rounded-lg text-[11px] font-mono font-bold bg-white text-slate-700 border border-slate-200">
                  Mẫu v{workOrder.templateVersion || 1}
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                Cơ sở: <strong className="text-slate-900">{locationName}</strong>
              </p>
            </div>
          </div>

          {/* Save status indicator */}
          <div className="flex items-center gap-1.5">
            {saveState === 'saving' && (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-xl bg-blue-100 text-blue-800 border border-blue-200">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Đang lưu...</span>
              </span>
            )}
            {saveState === 'saved' && (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-xl bg-emerald-100 text-emerald-800 border border-emerald-200">
                <CloudCheck className="w-3.5 h-3.5" />
                <span>Đã lưu</span>
              </span>
            )}
            {(saveState === 'offline' || (!isOnline && Object.keys(pendingOfflineKeys).length > 0)) && (
              <button
                type="button"
                onClick={() => flushAllPending()}
                className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-xl bg-amber-100 text-amber-900 border border-amber-300"
                title="Chạm để đồng bộ lại khi có mạng"
              >
                <WifiOff className="w-3.5 h-3.5" />
                <span>Chờ đồng bộ (offline: {Object.keys(pendingOfflineKeys).length})</span>
              </button>
            )}
            {saveState === 'error' && (
              <button
                type="button"
                onClick={() => flushAllPending()}
                className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-xl bg-rose-100 text-rose-800 border border-rose-300"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Lỗi lưu • Thử lại</span>
              </button>
            )}
          </div>
        </div>

        {/* Metadata row: Cơ sở, Loại, Phiên bản, Người thực hiện, Ngày */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3 text-xs bg-white/80 p-3 rounded-2xl border border-slate-200/80">
          <div>
            <span className="text-[10px] font-bold uppercase text-slate-400 block">Cơ sở</span>
            <span className="font-bold text-slate-800 truncate block">{locationName}</span>
          </div>
          <div>
            <span className="text-[10px] font-bold uppercase text-slate-400 block">Loại &amp; Phiên bản</span>
            <span className="font-bold text-slate-800">
              {isSafety ? 'An toàn' : 'Bảo dưỡng'} • v{workOrder.templateVersion || 1}
            </span>
          </div>
          <div>
            <span className="text-[10px] font-bold uppercase text-slate-400 block">Người thực hiện</span>
            <span className="font-bold text-slate-800 truncate block">{assigneeDisplay}</span>
          </div>
          <div>
            <span className="text-[10px] font-bold uppercase text-slate-400 block">Ngày</span>
            <span className="font-bold text-slate-800">{dateDisplay}</span>
          </div>
        </div>

        {/* Tools & Severity Legend for Safety checklists */}
        {isSafety && (
          <div className="mt-3 space-y-2">
            {toolsPrepText && (
              <div className="flex items-center gap-2 text-xs bg-white/90 px-3 py-2 rounded-xl border border-emerald-200 text-emerald-950">
                <Wrench className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>
                  <strong>Dụng cụ chuẩn bị:</strong> {toolsPrepText}
                </span>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-[11px]">
              {(['KC', 'NT', 'TD'] as SafetySeverityCode[]).map((code) => {
                const def = SAFETY_SEVERITY_LEVELS[code];
                return (
                  <div
                    key={code}
                    className={`px-2.5 py-1.5 rounded-xl border flex items-center gap-2 ${def.badgeClass}`}
                  >
                    <span className="font-black text-xs px-1.5 py-0.5 rounded bg-white/80 shrink-0">
                      {def.code}
                    </span>
                    <span className="leading-tight">
                      <strong>{def.label}:</strong> {def.description}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 2. PROGRESS BAR & SUMMARY */}
      <div className="p-4 bg-white border-b border-slate-200 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <div className="text-xs sm:text-sm font-black text-slate-900">
              Đã đánh giá <span className="text-blue-700 font-mono">{stats.evaluatedCount} / {stats.total}</span> hạng mục
            </div>
            <div className="text-xs text-slate-600 mt-0.5 flex items-center gap-2 flex-wrap">
              <span>
                Số mục Đạt: <strong className="text-emerald-700 font-mono">{stats.passCount} / {stats.total}</strong>
              </span>
              <span className="text-slate-300">|</span>
              <span>
                Số mục Không đạt: <strong className="text-rose-700 font-mono">{stats.failCount} / {stats.total}</strong>
              </span>
              {stats.hasKC && (
                <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-rose-600 text-white">
                  CÓ MỤC KC
                </span>
              )}
            </div>
          </div>

          {stats.firstIncompleteKey && (
            <button
              type="button"
              onClick={handleScrollToFirstIncomplete}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 active:scale-95 text-blue-800 border border-blue-200 font-bold text-xs flex items-center gap-1.5 transition-all touch-manipulation cursor-pointer"
            >
              <ArrowDownCircle className="w-4 h-4 text-blue-600 shrink-0" />
              <span>Cuộn tới mục chưa làm</span>
            </button>
          )}
        </div>

        <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              stats.allValid
                ? 'bg-emerald-500'
                : stats.failCount > 0
                ? 'bg-amber-500'
                : 'bg-blue-600'
            }`}
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        {stats.missingInfoCount > 0 && (
          <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2 font-medium">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              Có <strong>{stats.missingInfoCount}</strong> mục &quot;Không đạt&quot; đang thiếu thông tin bắt buộc ({isSafety ? 'chọn mức KC / NT / TD' : 'nhập lý do không đạt'}).
            </span>
          </div>
        )}
      </div>

      {/* 3. PRIORITY FAILED ITEMS BLOCK FOR REVIEW / CHỜ DUYỆT */}
      {isReviewMode && failedItemsForReview.length > 0 && (
        <div className="p-4 bg-rose-50/70 border-b border-rose-200 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs sm:text-sm font-black text-rose-900 uppercase tracking-wide flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>Hạng mục Không đạt ({failedItemsForReview.length}) — Ưu tiên kiểm tra</span>
            </h4>
            {stats.hasKC && (
              <span className="px-2.5 py-0.5 rounded-lg bg-rose-600 text-white text-xs font-black">
                KC KHẨN CẤP
              </span>
            )}
          </div>

          <div className="space-y-2">
            {failedItemsForReview.map(({ item, key, entry }) => {
              const sevDef = entry?.severity ? SAFETY_SEVERITY_LEVELS[entry.severity] : null;
              const attached = photosByItemKey[key] || [];
              const reading = (entry?.value || entry?.note || '').trim();
              return (
                <div
                  key={`review-fail-${key}`}
                  className={`p-3 rounded-2xl bg-white border space-y-1.5 shadow-2xs ${
                    entry?.severity === 'KC' ? 'border-rose-400 ring-2 ring-rose-200' : 'border-rose-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {item.no && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[11px] font-bold text-slate-700">
                          #{item.no}
                        </span>
                      )}
                      {item.isKey && (
                        <span className="inline-flex items-center text-amber-500" title="Hạng mục trọng yếu">
                          <Star className="w-3.5 h-3.5 fill-amber-400" />
                        </span>
                      )}
                      <span className="text-xs sm:text-sm font-bold text-slate-900">{item.name}</span>
                    </div>
                    {sevDef ? (
                      <span
                        className={`px-2.5 py-0.5 rounded-lg text-xs font-black border shrink-0 ${
                          entry?.severity === 'KC'
                            ? 'bg-rose-600 text-white border-rose-700'
                            : sevDef.badgeClass
                        }`}
                      >
                        {sevDef.code} • {sevDef.label}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-lg text-[11px] font-black bg-rose-100 text-rose-800 border border-rose-200 shrink-0">
                        Không đạt
                      </span>
                    )}
                  </div>

                  {sevDef && (
                    <p className="text-[11px] font-semibold text-rose-800">
                      Quy định xử lý: {sevDef.description}
                    </p>
                  )}
                  {entry?.reason && (
                    <p className="text-xs text-slate-700">
                      <strong className="text-rose-800">Lý do:</strong> {entry.reason}
                    </p>
                  )}
                  {reading && (
                    <p className="text-xs text-slate-600">
                      <strong>Giá trị đo / ghi chú:</strong> {reading}
                    </p>
                  )}
                  {attached.length > 0 && (
                    <div className="flex items-center gap-2 pt-1 flex-wrap">
                      {attached.map((photo) => {
                        const isLegacy = !photo.phase || !photo.storage;
                        const badgeText = isLegacy
                          ? 'Ảnh cũ'
                          : photo.phase === 'before'
                          ? 'Trước'
                          : 'Sau';
                        const thumbSrc = photo.thumb || photo.imageData || photo.dataUrl || '';
                        return (
                          <button
                            key={photo.id}
                            type="button"
                            onClick={() => setPreviewPhoto(photo)}
                            className="relative w-14 h-14 rounded-xl overflow-hidden border border-slate-200 hover:ring-2 hover:ring-blue-400 shrink-0 bg-slate-100"
                          >
                            {thumbSrc ? (
                              <img
                                src={thumbSrc}
                                alt={`Mục ${key}`}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <span className="w-full h-full flex items-center justify-center p-1 text-[9px] font-semibold text-slate-600 text-center">
                                Ảnh lưu ở Drive
                              </span>
                            )}
                            <span className="absolute bottom-0 inset-x-0 bg-slate-900/70 text-white text-[9px] font-bold text-center py-0.5 leading-none">
                              {badgeText}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 4. GROUPED CHECKLIST ACCORDIONS */}
      <div className="p-3 sm:p-4 space-y-3 bg-slate-50/70">
        {groupedSections.map((group) => {
          const isCollapsed = collapsedGroups.has(group.groupId);
          let groupDone = 0;
          let groupFail = 0;
          let groupMissing = 0;
          group.items.forEach(({ key }) => {
            const v = validateChecklistEntry(localMap[key], planType);
            if (v.evaluated) groupDone++;
            if (v.result === 'fail') groupFail++;
            if (v.missingInfo) groupMissing++;
          });

          return (
            <div
              key={group.groupId}
              className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-2xs"
            >
              {/* Section Header */}
              <button
                type="button"
                onClick={() => toggleGroup(group.groupId)}
                className="w-full min-h-[48px] px-3.5 py-2.5 bg-slate-100/80 hover:bg-slate-100 flex items-center justify-between gap-2 text-left transition-colors touch-manipulation cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {isCollapsed ? (
                    <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                  )}
                  {group.sectionCode && (
                    <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-[11px] font-bold text-slate-700 shrink-0">
                      {group.sectionCode}
                    </span>
                  )}
                  <span className="text-xs sm:text-sm font-black text-slate-900 truncate">
                    {group.sectionTitle}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {groupFail > 0 && (
                    <span className="px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-700 text-[10px] font-black">
                      {groupFail} K.đạt
                    </span>
                  )}
                  {groupMissing > 0 && (
                    <span className="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-black">
                      Thiếu TT
                    </span>
                  )}
                  <span
                    className={`px-2 py-0.5 rounded-lg text-[11px] font-mono font-bold border ${
                      groupDone === group.items.length
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                        : 'bg-white text-slate-700 border-slate-200'
                    }`}
                  >
                    {groupDone}/{group.items.length}
                  </span>
                </div>
              </button>

              {/* Section Items */}
              {!isCollapsed && (
                <div className="divide-y divide-slate-100">
                  {group.items.map(({ item, key }) => {
                    const entry = localMap[key];
                    const validation = validateChecklistEntry(entry, planType);
                    const isExpanded = expandedItems.has(key);
                    const itemPhotos = photosByItemKey[key] || [];
                    const beforePhotos = itemPhotos.filter((p) => p.phase === 'before');
                    const afterPhotos = itemPhotos.filter((p) => p.phase === 'after');
                    const legacyPhotos = itemPhotos.filter((p) => !p.phase || !p.storage);
                    const itemTasks = localPhotoTasks.filter((t) => t.itemKey === key);
                    const activeItemTask = itemTasks.find(
                      (t) => t.status === 'compressing' || t.status === 'uploading'
                    );
                    const itemFailedTasks = itemTasks.filter((t) => t.status === 'error');
                    const severity = entry?.severity;
                    const sevDef = severity ? SAFETY_SEVERITY_LEVELS[severity] : null;
                    const readingText = entry?.value ?? entry?.note ?? '';

                    const cardTintClass =
                      validation.result === 'pass'
                        ? 'bg-emerald-50/40'
                        : validation.result === 'fail'
                        ? 'bg-rose-50/45'
                        : 'bg-white';

                    return (
                      <div
                        key={key}
                        ref={(el) => {
                          itemRowRefs.current[key] = el;
                        }}
                        className={`transition-colors ${cardTintClass}`}
                      >
                        {/* Collapsed Summary Header (Tap to Expand) */}
                        <button
                          type="button"
                          onClick={() => toggleItem(key)}
                          className="w-full min-h-[52px] px-3.5 py-3 flex items-center justify-between gap-2 text-left touch-manipulation cursor-pointer hover:bg-slate-50/50"
                        >
                          <div className="flex items-start gap-2 min-w-0 flex-1">
                            <span className="mt-0.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[11px] font-bold shrink-0">
                              {item.no || key}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1 flex-wrap">
                                {item.isKey && (
                                  <span
                                    className="inline-flex items-center text-amber-500 shrink-0"
                                    title="Hạng mục trọng yếu (Key)"
                                  >
                                    <Star className="w-3.5 h-3.5 fill-amber-400" />
                                  </span>
                                )}
                                <span className="text-xs sm:text-sm font-bold text-slate-900 leading-snug break-words">
                                  {item.name}
                                </span>
                              </div>

                              {/* Status & info badges row */}
                              <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                {validation.result === 'pass' ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-200">
                                    <CheckCircle2 className="w-3 h-3" /> Đạt
                                  </span>
                                ) : validation.result === 'fail' ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-200">
                                    <XCircle className="w-3 h-3" /> Không đạt
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-500">
                                    Chưa đánh giá
                                  </span>
                                )}

                                {validation.result === 'fail' && sevDef && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-black border ${
                                      severity === 'KC'
                                        ? 'bg-rose-600 text-white border-rose-700'
                                        : sevDef.badgeClass
                                    }`}
                                  >
                                    {sevDef.code}
                                  </span>
                                )}

                                {validation.missingInfo && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300">
                                    <AlertTriangle className="w-3 h-3 text-amber-600" />
                                    Thiếu thông tin
                                  </span>
                                )}

                                {(beforePhotos.length > 0 || afterPhotos.length > 0) && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                                    <Camera className="w-3 h-3" />
                                    Trước {beforePhotos.length}/2 • Sau {afterPhotos.length}/2
                                  </span>
                                )}

                                {legacyPhotos.length > 0 && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                                    {legacyPhotos.length} ảnh cũ
                                  </span>
                                )}

                                {readingText.trim() && (
                                  <span className="text-[10px] text-slate-500 italic truncate max-w-[160px]">
                                    • {readingText.trim()}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <ChevronDown
                            className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
                              isExpanded ? 'rotate-180 text-blue-600' : ''
                            }`}
                          />
                        </button>

                        {/* Expanded Item Execution Body */}
                        {isExpanded && (
                          <div className="px-3.5 pb-4 pt-1 space-y-3 border-t border-slate-100/80 animate-in fade-in">
                            {/* Criteria & Template Note */}
                            <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-1.5 text-xs">
                              <div>
                                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                                  Tiêu chí đạt
                                </span>
                                <p className="text-slate-800 font-medium leading-relaxed whitespace-pre-wrap">
                                  {item.criteria || 'Kiểm tra đúng quy chuẩn vận hành an toàn.'}
                                </p>
                              </div>
                              {item.templateNote && (
                                <div className="pt-1 border-t border-slate-100 text-[11px] italic text-slate-600 flex items-start gap-1.5">
                                  <Info className="w-3.5 h-3.5 text-blue-500 shrink-0 mt-0.5 not-italic" />
                                  <span>{item.templateNote}</span>
                                </div>
                              )}
                            </div>

                            {/* Big Thumb-Friendly Pass / Fail Buttons */}
                            <div className="grid grid-cols-2 gap-2.5">
                              <button
                                type="button"
                                disabled={!canEdit}
                                onClick={() =>
                                  updateItemEntry(key, (prev) => ({
                                    ...prev,
                                    result: 'pass',
                                    severity: undefined,
                                  }))
                                }
                                className={`min-h-[48px] px-4 py-2.5 rounded-2xl font-black text-sm flex items-center justify-center gap-2 border-2 transition-all active:scale-97 touch-manipulation cursor-pointer disabled:opacity-70 ${
                                  validation.result === 'pass'
                                    ? 'bg-emerald-600 text-white border-emerald-700 shadow-md shadow-emerald-600/20'
                                    : 'bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                                }`}
                              >
                                <CheckCircle2 className="w-5 h-5" />
                                <span>Đạt</span>
                              </button>

                              <button
                                type="button"
                                disabled={!canEdit}
                                onClick={() =>
                                  updateItemEntry(key, (prev) => ({
                                    ...prev,
                                    result: 'fail',
                                  }))
                                }
                                className={`min-h-[48px] px-4 py-2.5 rounded-2xl font-black text-sm flex items-center justify-center gap-2 border-2 transition-all active:scale-97 touch-manipulation cursor-pointer disabled:opacity-70 ${
                                  validation.result === 'fail'
                                    ? 'bg-rose-600 text-white border-rose-700 shadow-md shadow-rose-600/20'
                                    : 'bg-white text-rose-700 border-rose-200 hover:bg-rose-50'
                                }`}
                              >
                                <XCircle className="w-5 h-5" />
                                <span>Không đạt</span>
                              </button>
                            </div>

                            {/* Safety Severity Picker (Only shown when Safety + Fail) */}
                            {isSafety && validation.result === 'fail' && (
                              <div className="p-3 rounded-2xl bg-rose-50/80 border border-rose-200 space-y-2">
                                <label className="block text-xs font-black text-rose-900">
                                  Chọn mức độ vi phạm bắt buộc (KC / NT / TD) *
                                </label>
                                <div className="grid grid-cols-3 gap-2">
                                  {(['KC', 'NT', 'TD'] as SafetySeverityCode[]).map((code) => {
                                    const def = SAFETY_SEVERITY_LEVELS[code];
                                    const selected = severity === code;
                                    return (
                                      <button
                                        key={code}
                                        type="button"
                                        disabled={!canEdit}
                                        onClick={() =>
                                          updateItemEntry(key, (prev) => ({
                                            ...prev,
                                            result: 'fail',
                                            severity: code,
                                          }))
                                        }
                                        className={`min-h-[44px] px-2 py-2 rounded-xl font-black text-xs border-2 transition-all active:scale-97 touch-manipulation cursor-pointer disabled:opacity-70 ${
                                          selected
                                            ? code === 'KC'
                                              ? 'bg-rose-600 text-white border-rose-700 shadow-sm'
                                              : code === 'NT'
                                              ? 'bg-amber-500 text-white border-amber-600 shadow-sm'
                                              : 'bg-sky-600 text-white border-sky-700 shadow-sm'
                                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                                        }`}
                                      >
                                        <div>{def.code}</div>
                                        <div className="text-[10px] font-semibold opacity-90">{def.label}</div>
                                      </button>
                                    );
                                  })}
                                </div>
                                {sevDef ? (
                                  <div className="text-xs font-bold text-rose-900 bg-white px-3 py-2 rounded-xl border border-rose-200">
                                    Quy định xử lý ({sevDef.code}): {sevDef.description}
                                  </div>
                                ) : (
                                  <div className="text-xs font-semibold text-amber-800">
                                    Vui lòng chọn 1 mức độ KC / NT / TD.
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Maintenance Fail Reason (Required when Maintenance + Fail) */}
                            {!isSafety && validation.result === 'fail' && (
                              <div>
                                <label className="block text-xs font-black text-rose-900 mb-1">
                                  Lý do không đạt *
                                </label>
                                <textarea
                                  rows={2}
                                  disabled={!canEdit}
                                  value={entry?.reason || ''}
                                  onChange={(e) =>
                                    updateItemEntry(key, (prev) => ({
                                      ...prev,
                                      result: 'fail',
                                      reason: e.target.value,
                                    }))
                                  }
                                  placeholder="Mô tả lỗi phát hiện hoặc nguyên nhân chưa đạt..."
                                  className="w-full px-3.5 py-2.5 rounded-xl border border-rose-300 bg-white text-xs sm:text-sm focus:ring-2 focus:ring-rose-500 disabled:opacity-70"
                                />
                              </div>
                            )}

                            {/* Free-text measurement / note field */}
                            <div>
                              <label className="block text-xs font-bold text-slate-700 mb-1">
                                Giá trị đo / ghi chú
                              </label>
                              <input
                                type="text"
                                disabled={!canEdit}
                                value={readingText}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  updateItemEntry(key, (prev) => ({
                                    ...prev,
                                    value: val,
                                    note: val,
                                  }));
                                }}
                                placeholder="VD: 220V / 4.2A / Đã siết chặt bu-lông..."
                                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm focus:ring-2 focus:ring-blue-500 disabled:opacity-70"
                              />
                            </div>

                            {/* Soft Warning if Failed without any Photo */}
                            {validation.result === 'fail' && itemPhotos.length === 0 && (
                              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-center gap-2">
                                <Camera className="w-4 h-4 text-amber-600 shrink-0" />
                                <span>
                                  Khuyến nghị chụp thêm ít nhất 1 ảnh minh họa cho hạng mục Không đạt (không bắt buộc).
                                </span>
                              </div>
                            )}

                            {/* Item Before / After Photo Compartments (Max 2 per phase) */}
                            <div className="p-3 rounded-2xl bg-white border border-slate-200 space-y-2.5">
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                                  <Camera className="w-4 h-4 text-blue-600" />
                                  <span>Ảnh Trước / Sau hạng mục</span>
                                </span>
                                {isOrderLocked && (
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                                    Chỉ xem (phiếu đã khóa)
                                  </span>
                                )}
                              </div>

                              {/* Active photo status for this item */}
                              {activeItemTask && (
                                isFirestoreStorage ? (
                                  <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 flex items-center gap-2 text-xs font-bold text-blue-900">
                                    <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600 shrink-0" />
                                    <span>Đang xử lý ảnh...</span>
                                  </div>
                                ) : (
                                  <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 space-y-1.5">
                                    <div className="flex items-center justify-between gap-2 text-xs">
                                      <span className="font-bold text-blue-900 flex items-center gap-1.5 truncate">
                                        <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600 shrink-0" />
                                        <span className="truncate">{activeItemTask.statusText}</span>
                                      </span>
                                      <span className="font-mono font-black text-blue-700 shrink-0">
                                        {activeItemTask.percent}%
                                      </span>
                                    </div>
                                    <div className="w-full h-2 bg-blue-100 rounded-full overflow-hidden">
                                      <div
                                        className="h-full bg-blue-600 rounded-full transition-all duration-200"
                                        style={{ width: `${activeItemTask.percent}%` }}
                                      />
                                    </div>
                                  </div>
                                )
                              )}

                              {/* Summary warning banner when any photo task failed on this item */}
                              {itemFailedTasks.length > 0 && !activeItemTask && (
                                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-start gap-2">
                                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                                  <div className="min-w-0 flex-1">
                                    <div className="font-bold">
                                      Có {itemFailedTasks.length} ảnh xử lý/lưu bị lỗi
                                    </div>
                                    <p className="text-[11px] text-rose-700 mt-0.5 break-words">
                                      {itemFailedTasks[0].error || 'Vui lòng bấm Thử lại hoặc xóa ảnh lỗi.'}
                                    </p>
                                  </div>
                                </div>
                              )}

                              {/* Two Side-by-Side Compartments: Trước & Sau */}
                              <div className="grid grid-cols-2 gap-2.5">
                                {(['before', 'after'] as WorkOrderPhotoPhase[]).map((phase) => {
                                  const isBefore = phase === 'before';
                                  const slotPhotos = isBefore ? beforePhotos : afterPhotos;
                                  const slotTasks = itemTasks.filter((t) => t.phase === phase);
                                  const totalInSlot = slotPhotos.length + slotTasks.length;
                                  const canAddToSlot =
                                    effectiveCanEditPhotos &&
                                    totalInSlot < MAX_CHECKLIST_PHOTOS_PER_PHASE;
                                  const isBusyThisSlot = slotTasks.some(
                                    (t) => t.status === 'compressing' || t.status === 'uploading'
                                  );

                                  return (
                                    <div
                                      key={phase}
                                      className={`p-2.5 rounded-xl border flex flex-col gap-2 ${
                                        isBefore
                                          ? 'bg-amber-50/40 border-amber-200'
                                          : 'bg-emerald-50/40 border-emerald-200'
                                      }`}
                                    >
                                      <div className="flex items-center justify-between gap-1">
                                        <span
                                          className={`text-xs font-black ${
                                            isBefore ? 'text-amber-900' : 'text-emerald-900'
                                          }`}
                                        >
                                          {isBefore ? 'Trước' : 'Sau'}
                                        </span>
                                        <span
                                          className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] font-bold ${
                                            slotPhotos.length >= MAX_CHECKLIST_PHOTOS_PER_PHASE
                                              ? isBefore
                                                ? 'bg-amber-200 text-amber-950'
                                                : 'bg-emerald-200 text-emerald-950'
                                              : 'bg-white text-slate-600 border border-slate-200'
                                          }`}
                                        >
                                          {slotPhotos.length}/{MAX_CHECKLIST_PHOTOS_PER_PHASE}
                                        </span>
                                      </div>

                                      {/* Thumbnails grid (saved photos + processing/error cards) */}
                                      {totalInSlot > 0 ? (
                                        <div className="grid grid-cols-2 gap-1.5">
                                          {slotPhotos.map((photo) => {
                                            const canDeleteThis =
                                              effectiveCanEditPhotos &&
                                              (isAdmin ||
                                                photo.takenBy === userProfile?.uid ||
                                                photo.uploadedBy === userProfile?.uid);
                                            const isDeletingThis = deletingPhotoId === photo.id;
                                            const thumbSrc =
                                              photo.thumb || photo.imageData || photo.dataUrl || '';
                                            return (
                                              <div
                                                key={photo.id}
                                                className="relative aspect-square rounded-xl overflow-hidden border border-slate-200 bg-slate-100"
                                              >
                                                <button
                                                  type="button"
                                                  onClick={() => setPreviewPhoto(photo)}
                                                  className="w-full h-full block cursor-pointer touch-manipulation"
                                                  title="Phóng to xem ảnh"
                                                >
                                                  {thumbSrc ? (
                                                    <img
                                                      src={thumbSrc}
                                                      alt={`${isBefore ? 'Trước' : 'Sau'} #${key}`}
                                                      className="w-full h-full object-cover"
                                                    />
                                                  ) : (
                                                    <span className="w-full h-full flex items-center justify-center p-1 text-[10px] font-semibold text-slate-600 text-center bg-slate-100">
                                                      Ảnh lưu ở Drive
                                                    </span>
                                                  )}
                                                </button>
                                                {canDeleteThis && (
                                                  <button
                                                    type="button"
                                                    disabled={isDeletingThis}
                                                    onClick={(ev) => {
                                                      ev.stopPropagation();
                                                      handleDeleteItemPhoto(photo);
                                                    }}
                                                    className="absolute top-1 right-1 min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg bg-rose-600/90 text-white hover:bg-rose-700 shadow-xs disabled:opacity-50 touch-manipulation cursor-pointer"
                                                    title="Xóa ảnh"
                                                  >
                                                    {isDeletingThis ? (
                                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                    ) : (
                                                      <Trash2 className="w-3.5 h-3.5" />
                                                    )}
                                                  </button>
                                                )}
                                              </div>
                                            );
                                          })}

                                          {slotTasks.map((task) => (
                                            <div
                                              key={task.id}
                                              className={`relative aspect-square rounded-xl overflow-hidden border bg-slate-100 ${
                                                task.status === 'error'
                                                  ? 'border-rose-400 ring-1 ring-rose-300'
                                                  : 'border-blue-300'
                                              }`}
                                            >
                                              {task.processed?.thumbDataUrl ? (
                                                <img
                                                  src={task.processed.thumbDataUrl}
                                                  alt="Đang xử lý ảnh"
                                                  className="w-full h-full object-cover"
                                                />
                                              ) : (
                                                <div className="w-full h-full flex items-center justify-center bg-slate-100 text-[10px] text-slate-400 px-1 text-center">
                                                  {task.status === 'error' ? 'Ảnh lỗi' : 'Đang nén...'}
                                                </div>
                                              )}

                                              {(task.status === 'compressing' ||
                                                task.status === 'uploading') && (
                                                <div className="absolute inset-0 bg-slate-900/55 flex flex-col items-center justify-center text-white px-1">
                                                  <Loader2 className="w-4 h-4 animate-spin mb-0.5" />
                                                  <span className="text-[10px] font-semibold">
                                                    {isFirestoreStorage
                                                      ? 'Đang xử lý...'
                                                      : `${task.percent}%`}
                                                  </span>
                                                </div>
                                              )}

                                              {task.status === 'error' && (
                                                <div className="absolute inset-0 bg-rose-950/70 flex flex-col items-center justify-center gap-1 p-1 text-center">
                                                  <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold">
                                                    Lỗi
                                                  </span>
                                                  <button
                                                    type="button"
                                                    disabled={hasBusyPhoto}
                                                    onClick={() => handleRetryLocalPhotoTask(task.id)}
                                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white text-rose-700 hover:bg-rose-50 text-[10px] font-bold shadow-xs disabled:opacity-50"
                                                  >
                                                    <RotateCcw className="w-2.5 h-2.5" />
                                                    <span>Thử lại</span>
                                                  </button>
                                                </div>
                                              )}

                                              {task.status === 'error' && (
                                                <button
                                                  type="button"
                                                  onClick={() => handleRemoveLocalPhotoTask(task.id)}
                                                  className="absolute top-1 right-1 w-6 h-6 rounded-full bg-slate-900/80 text-white flex items-center justify-center hover:bg-rose-600"
                                                  title="Xóa ảnh lỗi"
                                                >
                                                  <Trash2 className="w-3 h-3" />
                                                </button>
                                              )}
                                            </div>
                                          ))}
                                        </div>
                                      ) : (
                                        <div className="py-2 text-center text-[10px] text-slate-400">
                                          Chưa có ảnh
                                        </div>
                                      )}

                                      {/* Camera & Library buttons (touch-friendly >= 44px) */}
                                      {canAddToSlot && (
                                        <div className="grid grid-cols-2 gap-1.5 mt-auto">
                                          <button
                                            type="button"
                                            disabled={hasBusyPhoto}
                                            onClick={() => triggerItemCamera(key, phase)}
                                            className={`min-h-[44px] px-2 py-1.5 rounded-xl text-[11px] font-bold flex flex-col sm:flex-row items-center justify-center gap-1 active:scale-95 transition-all touch-manipulation cursor-pointer disabled:opacity-50 ${
                                              isBefore
                                                ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                            }`}
                                          >
                                            {isBusyThisSlot ? (
                                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                            ) : (
                                              <Camera className="w-3.5 h-3.5 shrink-0" />
                                            )}
                                            <span>Chụp</span>
                                          </button>
                                          <button
                                            type="button"
                                            disabled={hasBusyPhoto}
                                            onClick={() => triggerItemLibrary(key, phase)}
                                            className="min-h-[44px] px-2 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-200 text-[11px] font-bold flex flex-col sm:flex-row items-center justify-center gap-1 active:scale-95 transition-all touch-manipulation cursor-pointer disabled:opacity-50"
                                          >
                                            <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                                            <span>Thư viện</span>
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>

                              {/* Legacy Photos (without phase or storage) - read-only compatible display */}
                              {legacyPhotos.length > 0 && (
                                <div className="pt-2 border-t border-slate-100 space-y-1.5">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] font-bold text-slate-600">
                                      Ảnh cũ ({legacyPhotos.length})
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
                                      ảnh cũ
                                    </span>
                                  </div>
                                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                                    {legacyPhotos.map((photo) => {
                                      const canDeleteLegacy =
                                        effectiveCanEditPhotos &&
                                        (isAdmin || photo.takenBy === userProfile?.uid);
                                      return (
                                        <div
                                          key={photo.id}
                                          className="relative aspect-square rounded-xl overflow-hidden border border-slate-200 bg-slate-100"
                                        >
                                          <button
                                            type="button"
                                            onClick={() => setPreviewPhoto(photo)}
                                            className="w-full h-full block cursor-pointer"
                                          >
                                            <img
                                              src={photo.dataUrl || photo.thumb}
                                              alt={`Ảnh cũ mục ${key}`}
                                              className="w-full h-full object-cover"
                                            />
                                          </button>
                                          <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-slate-900/75 text-white text-[9px] font-bold">
                                            ảnh cũ
                                          </span>
                                          {canDeleteLegacy && (
                                            <button
                                              type="button"
                                              disabled={deletingPhotoId === photo.id}
                                              onClick={(ev) => {
                                                ev.stopPropagation();
                                                handleDeleteItemPhoto(photo);
                                              }}
                                              className="absolute top-1 right-1 min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg bg-rose-600/90 text-white hover:bg-rose-700 disabled:opacity-50"
                                              title="Xóa ảnh"
                                            >
                                              <Trash2 className="w-3 h-3" />
                                            </button>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* 5. SUBMIT FOR APPROVAL FOOTER ACTION */}
      {showSubmitFooter && (
        <div className="p-4 bg-white border-t border-slate-200 space-y-2">
          {hasBusyPhoto && (
            <p className="text-xs text-blue-700 text-center font-medium">
              Đang xử lý ảnh checklist, vui lòng đợi hoàn tất trước khi gửi duyệt.
            </p>
          )}
          {!hasBusyPhoto && hasErrorPhoto && (
            <p className="text-xs text-rose-700 text-center font-medium">
              Còn ảnh bị lỗi, vui lòng bấm &quot;Thử lại&quot; hoặc xóa ảnh lỗi trước khi gửi duyệt.
            </p>
          )}
          {!hasBusyPhoto && !hasErrorPhoto && !stats.allValid && (
            <p className="text-xs text-slate-500 text-center">
              Cần đánh giá đủ <strong>{stats.total}/{stats.total}</strong> mục và điền đủ thông tin cho mọi mục &quot;Không đạt&quot; trước khi gửi nghiệm thu.
            </p>
          )}
          <button
            type="button"
            disabled={!stats.allValid || hasBusyPhoto || hasErrorPhoto || isSubmittingApproval}
            onClick={handleTriggerSubmit}
            className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:scale-98 disabled:bg-slate-200 disabled:text-slate-400 text-white font-black text-sm flex items-center justify-center gap-2 shadow-md shadow-emerald-600/20 disabled:shadow-none transition-all touch-manipulation cursor-pointer disabled:cursor-not-allowed"
          >
            {isSubmittingApproval ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
            <span>
              {isSubmittingApproval
                ? 'Đang gửi nghiệm thu...'
                : hasBusyPhoto
                ? 'Đang xử lý ảnh...'
                : 'Gửi nghiệm thu'}
            </span>
          </button>
        </div>
      )}

      {/* Fullscreen Photo Preview Modal */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-70 bg-slate-950/92 flex flex-col items-center justify-center p-4 animate-in fade-in"
          onClick={() => setPreviewPhoto(null)}
        >
          <div className="w-full max-w-3xl flex items-center justify-between text-white mb-3 gap-2">
            <div className="text-xs min-w-0">
              <div className="font-bold flex items-center gap-2 flex-wrap">
                <span>Ảnh hạng mục #{previewPhoto.itemNo}</span>
                {previewPhoto.phase ? (
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                      previewPhoto.phase === 'before'
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                        : 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                    }`}
                  >
                    {previewPhoto.phase === 'before' ? 'Trước' : 'Sau'}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-white/15 text-slate-200">
                    ảnh cũ
                  </span>
                )}
                {previewPhoto.width && previewPhoto.height && (
                  <span className="text-[10px] font-mono text-slate-400">
                    {previewPhoto.width}×{previewPhoto.height}
                  </span>
                )}
              </div>
              <div className="text-slate-300 truncate mt-0.5">
                {previewPhoto.uploadedByName || previewPhoto.takenByName} •{' '}
                {formatRelativeTime(previewPhoto.uploadedAt || previewPhoto.takenAt)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPreviewPhoto(null)}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-white/15 hover:bg-white/25 text-white shrink-0 touch-manipulation cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div
            className="relative flex flex-col items-center justify-center max-h-[82vh] max-w-full"
            onClick={(e) => e.stopPropagation()}
          >
            {previewLoading ? (
              <div className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-slate-900/90 border border-slate-700 text-xs text-slate-200">
                <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
                <span>Đang tải ảnh gốc từ Google Drive...</span>
              </div>
            ) : previewOriginalUrl || previewPhoto.thumb || previewPhoto.dataUrl ? (
              <img
                src={previewOriginalUrl || previewPhoto.thumb || previewPhoto.dataUrl}
                alt="Checklist preview"
                className="max-h-[76vh] max-w-full rounded-2xl object-contain shadow-2xl"
              />
            ) : (
              <div className="p-6 rounded-2xl bg-slate-900 border border-slate-700 text-center space-y-2 max-w-sm">
                <ImageIcon className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-xs font-medium text-slate-200">Ảnh lưu ở Drive</p>
              </div>
            )}

            {previewDriveNotice && !previewLoading && (
              <div className="mt-2.5 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900/90 border border-slate-700 text-xs text-slate-200">
                <span>Ảnh lưu ở Drive</span>
                {!isFirestoreStorage && (
                  <button
                    type="button"
                    onClick={() => setPreviewReloadSeed((s) => s + 1)}
                    className="px-2 py-0.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-white font-bold flex items-center gap-1 shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Thử lại</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
