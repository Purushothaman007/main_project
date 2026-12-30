import React, { useCallback, useState } from 'react';
import { getAdminSubmissionsApi, getTeacherSubmissionsApi } from '../api/client';
import { AdminSubmission, SCORING_LABELS, ScoringStatus } from '../types/admin';
import { LANGUAGE_NAMES, SUPPORTED_LANGUAGES, SupportedLanguage } from '../types/weeklyLab';
import { formatDateTime, formatWeekName } from '../utils/format';
import {
  Area,
  EmptyBox,
  FilterOption,
  FilterSelect,
  LabLink,
  LoadMore,
  RefreshButton,
  ScoringPill,
  usePages,
  useSettled,
} from './AdminShared';
import { formatMarks } from './SubmissionScore';
import { ErrorAlert, SearchField } from './TeacherWeekMarks';

export const languageName = (language: string): string =>
  LANGUAGE_NAMES[language as SupportedLanguage] ?? language;

const scoreText = ({ scoring, score, max_score }: AdminSubmission): string =>
  scoring === 'done' && score !== null && max_score !== null
    ? `${formatMarks(score)} / ${max_score}`
    : '—';

/** Teachers open the submitted code, students open the question. */
const submissionPath = (area: Area, item: AdminSubmission): string => {
  const week = `/${area}/labs/${item.lab_id}/weeks/${item.week_id}`;
  return area === 'teacher'
    ? `${week}/submissions/${item.id}`
    : `${week}/questions/${item.question_id}`;
};

export const SubmissionTable: React.FC<{
  area: Area;
  items: AdminSubmission[];
  isLoading?: boolean;
  /** Not needed on a page about one student in one lab. */
  showStudent?: boolean;
  showLab?: boolean;
  onNavigate: (path: string) => void;
}> = ({
  area,
  items,
  isLoading = false,
  showStudent = area !== 'student',
  showLab = true,
  onNavigate,
}) => (
  <div className="table-wrap" aria-busy={isLoading}>
    <table className={`data-table ${showStudent ? 'data-table-wide' : 'data-table-medium'}`}>
      <thead>
        <tr>
          <th>Submitted</th>
          {showStudent && <th>Student</th>}
          <th>Question</th>
          {showLab && <th>Lab</th>}
          <th>Language</th>
          <th>Scoring</th>
          {area !== 'admin' && <th>Tests passed</th>}
          <th>Score</th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => (
          <tr key={item.id}>
            <td className="cell-nowrap">{formatDateTime(item.submitted_at, true)}</td>
            {showStudent && (
              <td>
                {item.student_name}
                {item.student_roll_no && <span className="cell-note">{item.student_roll_no}</span>}
              </td>
            )}
            <td>
              {area === 'admin' ? (
                item.question_title
              ) : (
                <button
                  type="button"
                  className="link-button table-link"
                  title={area === 'teacher' ? 'Open the submitted code' : 'Open the question'}
                  onClick={() => onNavigate(submissionPath(area, item))}
                >
                  {item.question_title}
                </button>
              )}
              <span className="cell-note">{formatWeekName(item)}</span>
            </td>
            {showLab && (
              <td>
                <LabLink
                  id={item.lab_id}
                  name={item.lab_name}
                  area={area}
                  onNavigate={onNavigate}
                />
              </td>
            )}
            <td className="cell-nowrap">{languageName(item.language)}</td>
            <td>
              <ScoringPill scoring={item.scoring} />
            </td>
            {area !== 'admin' && (
              <td className="cell-nowrap">
                {item.scoring === 'done' && item.passed_tests !== null
                  ? `${item.passed_tests} of ${item.total_tests}`
                  : '—'}
              </td>
            )}
            <td className="cell-nowrap">{scoreText(item)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

/** Submissions page by page, for one person or for a filter. */
export const SubmissionPages: React.FC<{
  area: Area;
  fetchPage: (offset: number) => Promise<AdminSubmission[]>;
  emptyText: string;
  showStudent?: boolean;
  showLab?: boolean;
  onNavigate: (path: string) => void;
}> = ({ fetchPage, emptyText, ...table }) => {
  const { items, hasMore, isLoading, error, loadMore } = usePages(
    fetchPage,
    'Unable to load the submissions.'
  );
  return (
    <>
      <ErrorAlert message={error} />
      {!items ? (
        !error && <p className="loading-text">Loading submissions...</p>
      ) : items.length === 0 ? (
        <EmptyBox>{emptyText}</EmptyBox>
      ) : (
        <>
          <SubmissionTable items={items} isLoading={isLoading} {...table} />
          {hasMore && <LoadMore isLoading={isLoading} onClick={loadMore} />}
        </>
      )}
    </>
  );
};

/** All submissions a teacher or an admin may see, with a search and filters. */
export const SubmissionBrowser: React.FC<{
  area: 'admin' | 'teacher';
  scoring: ScoringStatus | null;
  /** Path of this page. The scoring filter is added to it. */
  path: string;
  /** Changing this number loads the list again. */
  version: number;
  labs?: FilterOption[];
  onNavigate: (path: string) => void;
}> = ({ area, scoring, path, version, labs, onNavigate }) => {
  const [search, setSearch] = useState('');
  const [language, setLanguage] = useState('');
  const [labId, setLabId] = useState('');
  const q = useSettled(search.trim());

  const fetchPage = useCallback(
    (offset: number) => {
      const filters = {
        q,
        offset,
        scoring: scoring ?? undefined,
        language: language || undefined,
      };
      return area === 'admin'
        ? getAdminSubmissionsApi(filters)
        : getTeacherSubmissionsApi({ ...filters, lab_id: labId ? Number(labId) : undefined });
    },
    // A new version loads the list again.
    [area, q, scoring, language, labId, version]
  );

  return (
    <>
      <div className="filter-bar filter-bar-tight">
        <SearchField
          label="Search submissions"
          placeholder="Student, question or lab"
          value={search}
          onChange={setSearch}
        />
        {labs && (
          <FilterSelect
            id="submission-lab"
            label="Lab"
            allLabel="All labs"
            value={labId}
            options={labs}
            onChange={setLabId}
          />
        )}
        <FilterSelect
          id="submission-scoring"
          label="Scoring"
          value={scoring ?? ''}
          options={Object.entries(SCORING_LABELS).map(([value, label]) => ({ value, label }))}
          onChange={(value) => onNavigate(value ? `${path}/${value}` : path)}
        />
        <FilterSelect
          id="submission-language"
          label="Language"
          value={language}
          options={SUPPORTED_LANGUAGES.map((name) => ({ value: name, label: languageName(name) }))}
          onChange={setLanguage}
        />
      </div>
      <SubmissionPages
        area={area}
        fetchPage={fetchPage}
        emptyText={
          q || scoring || language || labId
            ? 'Nothing matches these filters.'
            : 'No student has submitted code yet.'
        }
        onNavigate={onNavigate}
      />
    </>
  );
};

export const TeacherSubmissions: React.FC<{
  scoring: ScoringStatus | null;
  labs: FilterOption[];
  onNavigate: (path: string) => void;
}> = ({ scoring, labs, onNavigate }) => {
  const [version, setVersion] = useState(0);
  return (
    <section className="portal-section subsection">
      <div className="section-header section-header-row">
        <div>
          <h1>Submissions</h1>
          <p>Code from all your labs, the newest first. Open one to see its test results.</p>
        </div>
        <RefreshButton onClick={() => setVersion((v) => v + 1)} />
      </div>
      <SubmissionBrowser
        area="teacher"
        scoring={scoring}
        path="/teacher/submissions"
        version={version}
        labs={labs}
        onNavigate={onNavigate}
      />
    </section>
  );
};
