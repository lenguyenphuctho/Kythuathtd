import {
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  setDoc,
  deleteDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  MaintenancePlanType,
  PpmTemplate,
  PpmTemplateItem,
  PpmTemplateVersion,
  UserProfile,
} from '../types';

const MAX_ARCHIVED_VERSIONS = 10;

export async function savePpmTemplate(params: {
  type: MaintenancePlanType;
  fileName: string;
  items: PpmTemplateItem[];
  user: UserProfile;
}): Promise<PpmTemplate> {
  const { type, fileName, items, user } = params;
  const templateRef = doc(db, 'ppmTemplates', type);
  const now = new Date().toISOString();

  // Làm sạch dữ liệu trước khi lưu vào Firestore
  const sanitizedItems: PpmTemplateItem[] = items.map((item, idx) => ({
    no: (item.no || '').trim() || String(idx + 1),
    name: (item.name || '').trim(),
    criteria: (item.criteria || '').trim(),
    templateNote: (item.templateNote || '').trim(),
    isKey: Boolean(item.isKey),
    sectionCode: (item.sectionCode || '').trim(),
    sectionTitle: (item.sectionTitle || '').trim(),
  }));

  try {
    const existingSnap = await getDoc(templateRef);
    let nextVersion = 1;

    if (existingSnap.exists()) {
      const prevData = existingSnap.data() as Partial<PpmTemplate>;
      const prevVersion = Number(prevData.version) || 1;
      nextVersion = prevVersion + 1;

      // Lưu bản cũ vào subcollection versions
      const versionDocId = `v${String(prevVersion).padStart(4, '0')}_${Date.now()}`;
      const versionRef = doc(db, 'ppmTemplates', type, 'versions', versionDocId);
      await setDoc(versionRef, {
        id: type,
        type,
        version: prevVersion,
        fileName: prevData.fileName || '',
        items: Array.isArray(prevData.items) ? prevData.items : [],
        updatedBy: prevData.updatedBy || '',
        updatedByName: prevData.updatedByName || '',
        updatedAt: prevData.updatedAt || now,
        archivedAt: now,
      });

      // Giữ tối đa 10 bản gần nhất
      const versionsSnap = await getDocs(
        query(collection(db, 'ppmTemplates', type, 'versions'), orderBy('version', 'desc'))
      );
      if (versionsSnap.docs.length > MAX_ARCHIVED_VERSIONS) {
        const docsToDelete = versionsSnap.docs.slice(MAX_ARCHIVED_VERSIONS);
        await Promise.all(
          docsToDelete.map((d) => deleteDoc(d.ref).catch((err) => console.warn('Không thể xóa bản cũ vượt quá 10:', err)))
        );
      }
    }

    const newTemplate: PpmTemplate = {
      id: type,
      type,
      version: nextVersion,
      fileName: fileName.trim() || `mau-${type}.xlsx`,
      items: sanitizedItems,
      updatedBy: user.uid,
      updatedByName: user.displayName || user.email,
      updatedAt: now,
    };

    await setDoc(templateRef, newTemplate);
    return newTemplate;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `ppmTemplates/${type}`);
    throw err;
  }
}

export async function fetchPpmTemplateVersions(
  type: MaintenancePlanType
): Promise<PpmTemplateVersion[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'ppmTemplates', type, 'versions'), orderBy('version', 'desc'))
    );
    return snap.docs.map((d) => ({
      versionId: d.id,
      ...(d.data() as PpmTemplate),
      archivedAt: d.data().archivedAt,
    }));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `ppmTemplates/${type}/versions`);
    return [];
  }
}
