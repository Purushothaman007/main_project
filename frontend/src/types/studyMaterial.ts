export interface StudyMaterialItem {
  id: number;
  week_id: number;
  uploaded_by: number;
  uploader_name: string | null;
  title: string;
  description: string | null;
  file_name: string;
  file_type: string;
  file_size: number;
  created_at: string;
}

export type StudyMaterialAccessMode = 'preview' | 'download';

export interface StudyMaterialAccessResponse {
  id: number;
  title: string;
  file_name: string;
  file_type: string;
  file_size: number;
  url: string;
  expires_in: number;
  mode: StudyMaterialAccessMode;
}

export const ALLOWED_STUDY_MATERIAL_EXTENSIONS = [
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
] as const;

export const ALLOWED_STUDY_MATERIAL_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

export const MAX_STUDY_MATERIAL_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export const ACCEPT_STUDY_MATERIAL_ATTR =
  '.pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp';

export const formatFileSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb < 10 ? 2 : 1)} MB`;
};

export const getFileTypeLabel = (mimeType: string, fileName?: string): string => {
  const normalized = (mimeType || '').toLowerCase();
  if (normalized === 'application/pdf') return 'PDF';
  if (normalized === 'image/png') return 'PNG';
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') return 'JPEG';
  if (normalized === 'image/webp') return 'WEBP';

  if (fileName) {
    const ext = fileName.split('.').pop()?.toLowerCase();
    if (ext === 'pdf') return 'PDF';
    if (ext === 'png') return 'PNG';
    if (ext === 'jpg' || ext === 'jpeg') return 'JPEG';
    if (ext === 'webp') return 'WEBP';
  }
  return 'FILE';
};

export const isPdfMaterial = (mimeType: string): boolean =>
  (mimeType || '').toLowerCase() === 'application/pdf';

export const isImageMaterial = (mimeType: string): boolean => {
  const normalized = (mimeType || '').toLowerCase();
  return (
    normalized === 'image/png' ||
    normalized === 'image/jpeg' ||
    normalized === 'image/jpg' ||
    normalized === 'image/webp'
  );
};

export const validateStudyMaterialFile = (file: File): string | null => {
  if (file.size === 0) {
    return 'The selected file is empty.';
  }
  if (file.size > MAX_STUDY_MATERIAL_SIZE_BYTES) {
    return 'File exceeds the maximum allowed size of 10 MB.';
  }

  const lowerName = file.name.toLowerCase();
  const hasAllowedExt = ALLOWED_STUDY_MATERIAL_EXTENSIONS.some((ext) =>
    lowerName.endsWith(ext)
  );
  if (!hasAllowedExt) {
    return 'Unsupported file type. Allowed formats: PDF, PNG, JPG/JPEG, WEBP.';
  }

  const mime = (file.type || '').toLowerCase();
  if (mime && !ALLOWED_STUDY_MATERIAL_MIME_TYPES.has(mime)) {
    return 'Unsupported file format. Allowed formats: PDF, PNG, JPG/JPEG, WEBP.';
  }

  return null;
};
