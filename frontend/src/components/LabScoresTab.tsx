import React, { useCallback, useEffect, useState } from 'react';
import { getLabScoresApi } from '../api/client';
import { downloadCsv, formatWeekName, matchesSearch } from '../utils/format';
import { formatMarks } from './SubmissionScore';
import { ErrorAlert, POLL_MS, SearchField, useLoaded } from './TeacherWeekMarks';

/** Every student's total mark per week, and for the whole lab. */
export const LabScoresTab: React.FC<{
  labId: number;
  labName: string;
  onNavigate: (path: string) => void;
}> = ({ labId, labName, onNavigate }) => {
  const load = useCallback(() => getLabScoresApi(labId), [labId]);
  const { data, error, reload } = useLoaded(load, 'Unable to load the scores.');
  const [search, setSearch] = useState('');
  const pendingCount = data?.pending_count ?? 0;

  useEffect(() => {
    if (pendingCount === 0) return;
    const timer = window.setTimeout(reload, POLL_MS);
    return () => window.clearTimeout(timer);
  }, [pendingCount, data, reload]);

  if (!data) {
    return error ? (
      <ErrorAlert message={error} />
    ) : (
      <p className="loading-text">Loading scores...</p>
    );
  }
  if (data.weeks.length === 0 || data.students.length === 0) {
    return (
      <div className="status-box">
        <p className="status-box-title">No scores yet</p>
        <p className="status-box-text">
          {data.students.length === 0
            ? 'No students have joined this lab yet.'
            : 'Publish a week with questions to see scores here.'}
        </p>
      </div>
    );
  }

  const students = data.students.filter((s) => matchesSearch(search, [s.roll_no, s.name, s.email]));

  const handleDownload = () =>
    downloadCsv(`${labName.replace(/[^\p{L}\p{N}]+/gu, '-')}-scores.csv`, [
      [
        'Roll No',
        'Name',
        'Email',
        'Department',
        ...data.weeks.map((w) => `${formatWeekName(w)} ${w.title} (${w.max_total})`),
        `Total (${data.max_total})`,
      ],
      ...students.map((s) => [
        s.roll_no,
        s.name,
        s.email,
        s.department,
        ...s.week_totals,
        s.total,
      ]),
    ]);

  return (
    <>
      <ErrorAlert message={error} />
      <div className="filter-bar">
        <SearchField value={search} onChange={setSearch} />
        <div className="filter-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={students.length === 0}
            onClick={handleDownload}
          >
            Download CSV
          </button>
        </div>
      </div>
      <p className="table-note" role="status">
        Click a week or CAT to change its marks. A CAT counts after you decide its final marks.
        {pendingCount > 0 &&
          ` Scoring ${pendingCount} ${pendingCount === 1 ? 'submission' : 'submissions'}, marks may still change.`}
      </p>
      {students.length === 0 ? (
        <div className="status-box">
          <p className="status-box-text">No students match your search.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Roll No</th>
                <th>Name</th>
                <th>Email</th>
                {data.weeks.map((week) => (
                  <th key={week.id}>
                    <button
                      type="button"
                      className="link-button"
                      title={week.title}
                      onClick={() => 
                        onNavigate(
                          `/teacher/labs/${labId}/weeks/${week.id}/${week.kind === 'cat' ? 'students' : 'scores'}`
                        )
                      }
                    >
                      {formatWeekName(week)} ({week.max_total})
                    </button>
                  </th>
                ))}
                <th>Total ({data.max_total})</th>
              </tr>
            </thead>
            <tbody>
              {students.map((student) => (
                <tr key={student.student_id}>
                  <td>{student.roll_no ?? '—'}</td>
                  <td>{student.name}</td>
                  <td>{student.email}</td>
                  {student.week_totals.map((total, index) => (
                    <td key={data.weeks[index].id}>{total === null ? '—' : formatMarks(total)}</td>
                  ))}
                  <td>
                    <strong>{formatMarks(student.total)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
};
