import React, { useCallback, useState } from 'react';
import {
  extractApiError,
  getAdminMaterialAccessApi,
  getAdminMaterialsApi,
  getStudentMaterialsApi,
  getStudentStudyMaterialAccessApi,
  getTeacherMaterialsApi,
  getTeacherStudyMaterialAccessApi,
} from '../api/client';
import { AdminMaterial } from '../types/admin';
import {
  formatFileSize,
  getFileTypeLabel,
  StudyMaterialAccessMode,
  StudyMaterialAccessResponse,
} from '../types/studyMaterial';
import { formatDate, formatWeekName, matchesSearch } from '../utils/format';
import {
  Area,
  EmptyBox,
  FilterOption,
  FilterSelect,
  LabLink,
  labOptions,
  plural,
  RefreshButton,
} from './AdminShared';
import { useTeacherWeeks } from './AdminWeeks';
import { LabPicker } from './LabPicker';
import { ErrorAlert, SearchField, useLoaded } from './TeacherWeekMarks';

const LOADERS: Record<Area, (labId?: number) => Promise<AdminMaterial[]>> = {
  admin: getAdminMaterialsApi,
  teacher: getTeacherMaterialsApi,
  student: getStudentMaterialsApi,
};

const getAccess = (
  area: Area,
  file: AdminMaterial,
  mode: StudyMaterialAccessMode
): Promise<StudyMaterialAccessResponse> => {
  if (area === 'admin') return getAdminMaterialAccessApi(file.id);
  const get =
    area === 'teacher' ? getTeacherStudyMaterialAccessApi : getStudentStudyMaterialAccessApi;
  return get(file.lab_id, file.week_id, file.id, mode);
};

/** The files of all labs, or of one lab. */
export const useMaterials = (area: Area, labId?: number) => {
  const load = useCallback(() => LOADERS[area](labId), [area, labId]);
  return useLoaded(
    load,
    'Unable to load the study materials.',
    `${area}-materials${labId === undefined ? '' : `-${labId}`}`
  );
};

/** Study files with a search and their open and download buttons. */
export const MaterialList: React.FC<{
  area: Area;
  data: AdminMaterial[] | null;
  error: string | null;
  emptyText: string;
  /** The page of one lab does not repeat its name in every row. */
  showLab?: boolean;
  onNavigate: (path: string) => void;
}> = ({ area, data, error, emptyText, showLab = true, onNavigate }) => {
  const [search, setSearch] = useState('');
  const [labId, setLabId] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  const materials = data?.filter(
    (m) =>
      (!labId || m.lab_id === Number(labId)) &&
      matchesSearch(search, [m.title, m.file_name, m.lab_name, m.uploader_name, m.week_title])
  );
  const totalSize = materials?.reduce((sum, m) => sum + m.file_size, 0) ?? 0;

  const handleOpen = async (material: AdminMaterial, mode: StudyMaterialAccessMode) => {
    setOpenError(null);
    setBusyId(material.id);
    try {
      const { url } = await getAccess(area, material, mode);
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      if (mode === 'download') link.download = material.file_name;
      link.click();
    } catch (err) {
      setOpenError(extractApiError(err, 'Unable to open this file.'));
    } finally {
      setBusyId(null);
    }
  };

  const weekPath = (m: AdminMaterial) =>
    `/${area}/labs/${m.lab_id}/weeks/${m.week_id}/materials`;

  return (
    <>
      <ErrorAlert message={error ?? openError} />
      {!data || !materials ? (
        !error && <p className="loading-text">Loading study materials...</p>
      ) : data.length === 0 ? (
        <EmptyBox>{emptyText}</EmptyBox>
      ) : (
        <>
          <div className="filter-bar">
            <SearchField
              label="Search"
              placeholder={area === 'student' ? 'Title, file or week' : 'Title, file, lab or teacher'}
              value={search}
              onChange={setSearch}
            />
            {showLab && (
              <FilterSelect
                id="material-lab"
                label="Lab"
                allLabel="All labs"
                value={labId}
                options={labOptions(data)}
                onChange={setLabId}
              />
            )}
          </div>
          <p className="table-note" role="status">
            {materials.length} of {plural(data.length, 'file')}, {formatFileSize(totalSize)}
          </p>
          {materials.length === 0 ? (
            <EmptyBox>Nothing matches these filters.</EmptyBox>
          ) : (
            <div className="table-wrap">
              <table className={`data-table ${showLab ? 'data-table-wide' : 'data-table-medium'}`}>
                <thead>
                  <tr>
                    <th>Title</th>
                    {showLab && <th>Lab</th>}
                    <th>Week</th>
                    <th>Type</th>
                    <th>Size</th>
                    <th>Uploaded by</th>
                    <th>Uploaded</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {materials.map((material) => (
                    <tr key={material.id}>
                      <td>
                        <span className="cell-title">{material.title}</span>
                        <span className="cell-note">{material.file_name}</span>
                      </td>
                      {showLab && (
                        <td>
                          <LabLink
                            id={material.lab_id}
                            name={material.lab_name}
                            area={area}
                            onNavigate={onNavigate}
                          />
                        </td>
                      )}
                      <td>
                        {area === 'admin' ? (
                          material.week_title
                        ) : (
                          <button
                            type="button"
                            className="link-button table-link"
                            onClick={() => onNavigate(weekPath(material))}
                          >
                            {material.week_title}
                          </button>
                        )}
                        <span className="cell-note">{formatWeekName(material)}</span>
                      </td>
                      <td>{getFileTypeLabel(material.file_type, material.file_name)}</td>
                      <td className="cell-nowrap">{formatFileSize(material.file_size)}</td>
                      <td>{material.uploader_name ?? '—'}</td>
                      <td className="cell-nowrap">{formatDate(material.created_at)}</td>
                      <td>
                        <span className="cell-actions">
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            aria-label={`Open ${material.title}`}
                            disabled={busyId !== null}
                            onClick={() => void handleOpen(material, 'preview')}
                          >
                            {busyId === material.id ? 'Opening...' : 'Open'}
                          </button>
                          {area !== 'admin' && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              aria-label={`Download ${material.title}`}
                              disabled={busyId !== null}
                              onClick={() => void handleOpen(material, 'download')}
                            >
                              Download
                            </button>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
};

/** Study files inside the page of a lab. */
export const LabMaterialsTab: React.FC<{
  area: 'teacher' | 'student';
  labId: number;
  onNavigate: (path: string) => void;
}> = ({ area, labId, onNavigate }) => {
  const { data, error } = useMaterials(area, labId);
  return (
    <MaterialList
      area={area}
      data={data}
      error={error}
      showLab={false}
      emptyText={
        area === 'teacher'
          ? 'No files yet. Open a week and use its Study Material tab to upload one.'
          : 'Your teacher has not uploaded a file for this lab yet.'
      }
      onNavigate={onNavigate}
    />
  );
};

const PAGE_TEXT: Record<Area, { about: string; empty: string }> = {
  admin: {
    about: 'Files that teachers uploaded for their labs, the newest first.',
    empty: 'No teacher has uploaded a file yet.',
  },
  teacher: {
    about: 'Files in all your labs, the newest first. Open the week of a file to delete it.',
    empty: 'You have not uploaded a file yet.',
  },
  student: {
    about: 'Files your teachers uploaded, the newest first.',
    empty: 'Your teachers have not uploaded a file yet.',
  },
};

/** Every study file this person may see. `actions` are shown next to Refresh. */
export const MaterialsPage: React.FC<{
  area: Area;
  actions?: React.ReactNode;
  onNavigate: (path: string) => void;
}> = ({ area, actions, onNavigate }) => {
  const { data, error, reload } = useMaterials(area);
  return (
    <section className="portal-section">
      <div className="section-header section-header-row">
        <div>
          <h1>Study Materials</h1>
          <p>{PAGE_TEXT[area].about}</p>
        </div>
        <div className="header-actions">
          <RefreshButton onClick={reload} />
          {actions}
        </div>
      </div>
      <MaterialList
        area={area}
        data={data}
        error={error}
        emptyText={PAGE_TEXT[area].empty}
        onNavigate={onNavigate}
      />
    </section>
  );
};

/** The upload form is on the page of a week, so the button first asks for the week. */
export const TeacherMaterials: React.FC<{
  labs: FilterOption[];
  onNavigate: (path: string) => void;
}> = ({ labs, onNavigate }) => {
  const { data: weeks, error } = useTeacherWeeks();
  const [isPicking, setIsPicking] = useState(false);
  const weeksOf = (labId: number): FilterOption[] =>
    (weeks ?? [])
      .filter((week) => week.kind === 'lab' && week.lab_id === labId)
      .map((week) => ({
        value: String(week.id),
        label: `${formatWeekName(week)} · ${week.title}`,
      }));

  return (
    <>
      <ErrorAlert message={error} />
      <MaterialsPage
        area="teacher"
        actions={
          <button
            type="button"
            className="btn btn-primary"
            disabled={labs.length === 0 || !weeks}
            title={labs.length === 0 ? 'Create a lab first' : undefined}
            onClick={() => setIsPicking(true)}
          >
            + Upload File
          </button>
        }
        onNavigate={onNavigate}
      />
      {isPicking && (
        <LabPicker
          title="Upload a Study File"
          labs={labs}
          weeksOf={weeksOf}
          onClose={() => setIsPicking(false)}
          onPick={(labId, weekId) => onNavigate(`/teacher/labs/${labId}/weeks/${weekId}/materials`)}
        />
      )}
    </>
  );
};
