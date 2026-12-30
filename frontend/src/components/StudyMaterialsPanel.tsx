import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Image as ImageIcon,
  Loader2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  deleteTeacherStudyMaterialApi,
  extractApiError,
  getStudentStudyMaterialAccessApi,
  getStudentStudyMaterialsApi,
  getTeacherStudyMaterialAccessApi,
  getTeacherStudyMaterialsApi,
  uploadTeacherStudyMaterialApi,
} from '../api/client';
import {
  ACCEPT_STUDY_MATERIAL_ATTR,
  StudyMaterialItem,
  formatFileSize,
  getFileTypeLabel,
  isImageMaterial,
  isPdfMaterial,
  validateStudyMaterialFile,
} from '../types/studyMaterial';
import { confirmAction } from './ConfirmDialog';

interface StudyMaterialsPanelProps {
  mode: 'teacher' | 'student';
  labId: number;
  weekId: number;
  id?: string;
  canDelete?: boolean;
}

const formatUploadedDate = (isoString: string): string => {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const suggestTitleFromFilename = (filename: string): string => {
  const withoutExt = filename.replace(/\.[^/.]+$/, '');
  return withoutExt.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150);
};

export const StudyMaterialsPanel: React.FC<StudyMaterialsPanelProps> = ({
  mode,
  labId,
  weekId,
  id,
  canDelete = true,
}) => {
  const isTeacher = mode === 'teacher';

  const [materials, setMaterials] = useState<StudyMaterialItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  // Teacher upload state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Row action state
  const [busyActionId, setBusyActionId] = useState<number | null>(null);
  const [busyActionType, setBusyActionType] = useState<'download' | 'delete' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Preview modal state
  const [previewMaterial, setPreviewMaterial] = useState<StudyMaterialItem | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const loadMaterials = useCallback(async () => {
    setIsLoading(true);
    setListError(null);
    try {
      const data = isTeacher
        ? await getTeacherStudyMaterialsApi(labId, weekId)
        : await getStudentStudyMaterialsApi(labId, weekId);
      setMaterials(data);
    } catch (err) {
      setListError(extractApiError(err, 'Unable to load study materials.'));
    } finally {
      setIsLoading(false);
    }
  }, [isTeacher, labId, weekId]);

  useEffect(() => {
    loadMaterials();
  }, [loadMaterials]);

  // Close preview modal with Escape key
  useEffect(() => {
    if (!previewMaterial) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPreviewMaterial(null);
        setPreviewUrl(null);
        setPreviewError(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [previewMaterial]);

  const handleFileSelection = (file: File | null) => {
    setUploadError(null);
    setUploadSuccess(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }

    const validationError = validateStudyMaterialFile(file);
    if (validationError) {
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      setUploadError(validationError);
      return;
    }

    setSelectedFile(file);
    if (!title.trim()) {
      setTitle(suggestTitleFromFilename(file.name));
    }
  };

  const handleClearFile = () => {
    setSelectedFile(null);
    setUploadError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    if (isUploading) return;
    const droppedFile = event.dataTransfer.files?.[0] ?? null;
    handleFileSelection(droppedFile);
  };

  const handleUploadSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isTeacher || isUploading) return;

    setUploadError(null);
    setUploadSuccess(null);
    setActionError(null);
    setActionSuccess(null);

    if (!selectedFile) {
      setUploadError('Please choose a PDF or image file to upload.');
      return;
    }

    const fileError = validateStudyMaterialFile(selectedFile);
    if (fileError) {
      setUploadError(fileError);
      return;
    }

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setUploadError('Please enter a title for the study material.');
      return;
    }

    setIsUploading(true);
    setUploadProgress(0);

    try {
      const created = await uploadTeacherStudyMaterialApi(
        labId,
        weekId,
        {
          title: trimmedTitle,
          description: description.trim() || undefined,
          file: selectedFile,
        },
        (percent) => setUploadProgress(percent)
      );
      setMaterials((prev) => [created, ...prev]);
      setSelectedFile(null);
      setTitle('');
      setDescription('');
      setUploadProgress(100);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      setUploadSuccess(`"${created.title}" uploaded successfully.`);
    } catch (err) {
      setUploadError(extractApiError(err, 'Failed to upload study material.'));
    } finally {
      setIsUploading(false);
    }
  };

  const fetchAccessUrl = useCallback(
    async (materialId: number, accessMode: 'preview' | 'download') => {
      return isTeacher
        ? getTeacherStudyMaterialAccessApi(labId, weekId, materialId, accessMode)
        : getStudentStudyMaterialAccessApi(labId, weekId, materialId, accessMode);
    },
    [isTeacher, labId, weekId]
  );

  const handlePreview = async (material: StudyMaterialItem) => {
    setActionError(null);
    setPreviewMaterial(material);
    setPreviewUrl(null);
    setPreviewError(null);
    setIsLoadingPreview(true);

    try {
      const access = await fetchAccessUrl(material.id, 'preview');
      setPreviewUrl(access.url);
    } catch (err) {
      setPreviewError(extractApiError(err, 'Unable to load file preview.'));
    } finally {
      setIsLoadingPreview(false);
    }
  };

  const handleClosePreview = () => {
    setPreviewMaterial(null);
    setPreviewUrl(null);
    setPreviewError(null);
  };

  const handleDownload = async (material: StudyMaterialItem) => {
    setActionError(null);
    setActionSuccess(null);
    setBusyActionId(material.id);
    setBusyActionType('download');

    try {
      const access = await fetchAccessUrl(material.id, 'download');
      const link = document.createElement('a');
      link.href = access.url;
      link.download = access.file_name || material.file_name;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      setActionError(extractApiError(err, 'Unable to download study material.'));
    } finally {
      setBusyActionId(null);
      setBusyActionType(null);
    }
  };

  const handleDelete = async (material: StudyMaterialItem) => {
    if (!isTeacher) return;
    const isConfirmed = await confirmAction({
      title: `Delete "${material.title}"?`,
      message: `Students can no longer open the file ${material.file_name}. This cannot be undone.`,
      confirmLabel: 'Delete File',
      isDanger: true,
    });
    if (!isConfirmed) return;

    setActionError(null);
    setActionSuccess(null);
    setUploadSuccess(null);
    setBusyActionId(material.id);
    setBusyActionType('delete');

    try {
      await deleteTeacherStudyMaterialApi(labId, weekId, material.id);
      setMaterials((prev) => prev.filter((item) => item.id !== material.id));
      if (previewMaterial?.id === material.id) {
        handleClosePreview();
      }
      setActionSuccess(`"${material.title}" deleted.`);
    } catch (err) {
      setActionError(extractApiError(err, 'Unable to delete study material.'));
    } finally {
      setBusyActionId(null);
      setBusyActionType(null);
    }
  };

  const renderMaterialIcon = (mimeType: string) => {
    if (isPdfMaterial(mimeType)) {
      return (
        <span className="material-icon material-icon-pdf" aria-hidden="true">
          <FileText size={18} />
        </span>
      );
    }
    return (
      <span className="material-icon material-icon-image" aria-hidden="true">
        <ImageIcon size={18} />
      </span>
    );
  };

  return (
    <div id={id} className="subsection">
      <div className="subsection-header-row">
        <div className="materials-heading-group">
          <h2 className="subsection-title">STUDY MATERIALS</h2>
          {!isLoading && materials.length > 0 && (
            <span className="materials-count-badge">
              {materials.length} {materials.length === 1 ? 'file' : 'files'}
            </span>
          )}
        </div>
      </div>

      {isTeacher && (
        <form className="material-upload-card" onSubmit={handleUploadSubmit} noValidate>
          <div className="material-upload-card-header">
            <Upload size={16} aria-hidden="true" />
            <span>Upload Study Material</span>
          </div>

          {uploadError && (
            <div className="alert alert-error material-alert" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{uploadError}</span>
            </div>
          )}

          {uploadSuccess && (
            <div className="alert alert-success material-alert" role="status">
              <CheckCircle2 size={16} aria-hidden="true" />
              <span>{uploadSuccess}</span>
            </div>
          )}

          <div
            className={`material-dropzone ${isDragging ? 'is-dragging' : ''} ${
              isUploading ? 'is-disabled' : ''
            }`}
            onDragEnter={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (!isUploading) setIsDragging(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (!isUploading) setIsDragging(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragging(false);
            }}
            onDrop={handleDrop}
          >
            <input
              ref={fileInputRef}
              id={`material-file-${weekId}`}
              type="file"
              accept={ACCEPT_STUDY_MATERIAL_ATTR}
              className="sr-only"
              disabled={isUploading}
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                handleFileSelection(file);
              }}
            />

            {selectedFile ? (
              <div className="material-selected-file">
                <div className="material-selected-info">
                  {isPdfMaterial(selectedFile.type) ||
                  selectedFile.name.toLowerCase().endsWith('.pdf') ? (
                    <span className="material-icon material-icon-pdf" aria-hidden="true">
                      <FileText size={18} />
                    </span>
                  ) : (
                    <span className="material-icon material-icon-image" aria-hidden="true">
                      <ImageIcon size={18} />
                    </span>
                  )}
                  <div className="material-selected-meta">
                    <span className="material-selected-name">{selectedFile.name}</span>
                    <span className="material-selected-details">
                      <span className="material-type-pill">
                        {getFileTypeLabel(selectedFile.type, selectedFile.name)}
                      </span>
                      <span>{formatFileSize(selectedFile.size)}</span>
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleClearFile}
                  disabled={isUploading}
                  aria-label="Remove selected file"
                >
                  <X size={14} aria-hidden="true" />
                  Remove
                </button>
              </div>
            ) : (
              <div className="material-dropzone-empty">
                <Upload size={22} className="material-dropzone-icon" aria-hidden="true" />
                <p className="material-dropzone-title">
                  Drag and drop a PDF or image here
                </p>
                <p className="material-dropzone-hint">
                  Accepted formats: PDF, PNG, JPG/JPEG, WEBP &middot; Max 10 MB
                </p>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={isUploading}
                  onClick={() => fileInputRef.current?.click()}
                >
                  Choose File
                </button>
              </div>
            )}
          </div>

          <div className="material-upload-fields">
            <div className="field">
              <label htmlFor={`material-title-${weekId}`}>Material Title</label>
              <input
                id={`material-title-${weekId}`}
                type="text"
                maxLength={150}
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Lecture 3 — Recursion Slides"
                disabled={isUploading}
              />
            </div>

            <div className="field">
              <label htmlFor={`material-desc-${weekId}`}>
                Description <span className="muted-text">(optional)</span>
              </label>
              <textarea
                id={`material-desc-${weekId}`}
                rows={2}
                maxLength={2000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Add brief notes or reading guidance for students..."
                disabled={isUploading}
              />
            </div>
          </div>

          {isUploading && (
            <div className="material-progress-wrap" role="status" aria-live="polite">
              <div className="material-progress-label">
                <span>
                  {uploadProgress < 100
                    ? `Uploading file... ${uploadProgress}%`
                    : 'Saving to secure storage...'}
                </span>
              </div>
              <div className="material-progress-track">
                <div
                  className="material-progress-bar"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          <div className="material-upload-actions">
            <button
              type="submit"
              className="btn btn-primary btn-sm material-btn-icon"
              disabled={isUploading || !selectedFile}
            >
              {isUploading ? (
                <>
                  <Loader2 size={14} className="ws-spin" aria-hidden="true" />
                  Uploading...
                </>
              ) : (
                <>
                  <Upload size={14} aria-hidden="true" />
                  Upload Material
                </>
              )}
            </button>
          </div>
        </form>
      )}

      {actionError && (
        <div className="alert alert-error material-alert" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{actionError}</span>
        </div>
      )}

      {actionSuccess && (
        <div className="alert alert-success material-alert" role="status">
          <CheckCircle2 size={16} aria-hidden="true" />
          <span>{actionSuccess}</span>
        </div>
      )}

      {listError ? (
        <div className="alert alert-error material-alert" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{listError}</span>
        </div>
      ) : isLoading ? (
        <div className="status-box material-loading-box">
          <Loader2 size={16} className="ws-spin" aria-hidden="true" />
          <span className="loading-text">Loading study materials...</span>
        </div>
      ) : materials.length === 0 ? (
        <div className="status-box empty-state-box">
          <p className="status-box-text">No study materials available for this week.</p>
        </div>
      ) : (
        <div className="lab-list">
          {materials.map((material) => {
            const isBusy = busyActionId === material.id;
            const isDownloading = isBusy && busyActionType === 'download';
            const isDeleting = isBusy && busyActionType === 'delete';

            return (
              <div key={material.id} className="material-row">
                <div className="material-row-main">
                  {renderMaterialIcon(material.file_type)}
                  <div className="material-row-text">
                    <span className="lab-list-title">{material.title}</span>
                    {material.description && (
                      <p className="material-row-desc pre-wrap-text">
                        {material.description}
                      </p>
                    )}
                    <div className="material-row-meta">
                      <span className="material-type-pill">
                        {getFileTypeLabel(material.file_type, material.file_name)}
                      </span>
                      <span>{formatFileSize(material.file_size)}</span>
                      <span className="material-meta-sep" aria-hidden="true">
                        &middot;
                      </span>
                      <span className="material-filename" title={material.file_name}>
                        {material.file_name}
                      </span>
                      <span className="material-meta-sep" aria-hidden="true">
                        &middot;
                      </span>
                      <span>{formatUploadedDate(material.created_at)}</span>
                    </div>
                  </div>
                </div>

                <div className="material-row-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm material-btn-icon"
                    disabled={isBusy}
                    onClick={() => handlePreview(material)}
                  >
                    <Eye size={14} aria-hidden="true" />
                    Preview
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm material-btn-icon"
                    disabled={isBusy}
                    onClick={() => handleDownload(material)}
                  >
                    {isDownloading ? (
                      <Loader2 size={14} className="ws-spin" aria-hidden="true" />
                    ) : (
                      <Download size={14} aria-hidden="true" />
                    )}
                    Download
                  </button>
                  {isTeacher && canDelete && (
                    <button
                      type="button"
                      className="btn btn-danger-outline btn-sm material-btn-icon"
                      disabled={isBusy}
                      onClick={() => handleDelete(material)}
                    >
                      {isDeleting ? (
                        <Loader2 size={14} className="ws-spin" aria-hidden="true" />
                      ) : (
                        <Trash2 size={14} aria-hidden="true" />
                      )}
                      Delete
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {previewMaterial && (
        <div
          className="material-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) handleClosePreview();
          }}
        >
          <div
            className="material-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="material-preview-title"
          >
            <div className="material-modal-header">
              <div className="material-modal-title-group">
                {renderMaterialIcon(previewMaterial.file_type)}
                <div className="material-modal-heading">
                  <h3 id="material-preview-title">{previewMaterial.title}</h3>
                  <p className="material-modal-subtitle">
                    {previewMaterial.file_name} &middot;{' '}
                    {getFileTypeLabel(previewMaterial.file_type, previewMaterial.file_name)}{' '}
                    &middot; {formatFileSize(previewMaterial.file_size)}
                  </p>
                </div>
              </div>

              <div className="material-modal-actions">
                {previewUrl && (
                  <a
                    href={previewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-secondary btn-sm material-btn-icon"
                  >
                    <ExternalLink size={14} aria-hidden="true" />
                    Open
                  </a>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm material-btn-icon"
                  onClick={() => handleDownload(previewMaterial)}
                >
                  <Download size={14} aria-hidden="true" />
                  Download
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm material-modal-close"
                  onClick={handleClosePreview}
                  aria-label="Close preview"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="material-modal-body">
              {isLoadingPreview ? (
                <div className="material-modal-state">
                  <Loader2 size={22} className="ws-spin" aria-hidden="true" />
                  <p>Generating secure preview...</p>
                </div>
              ) : previewError ? (
                <div className="alert alert-error material-alert" role="alert">
                  <AlertCircle size={16} aria-hidden="true" />
                  <span>{previewError}</span>
                </div>
              ) : previewUrl ? (
                isPdfMaterial(previewMaterial.file_type) ? (
                  <iframe
                    src={previewUrl}
                    title={previewMaterial.title}
                    className="material-preview-iframe"
                  />
                ) : isImageMaterial(previewMaterial.file_type) ? (
                  <div className="material-preview-image-wrap">
                    <img
                      src={previewUrl}
                      alt={previewMaterial.title}
                      className="material-preview-image"
                    />
                  </div>
                ) : (
                  <div className="material-modal-state">
                    <p>Preview is not supported for this file type. Use Download instead.</p>
                  </div>
                )
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
