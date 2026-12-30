import React, { useState } from 'react';
import { deleteTeacherWeekApi, extractApiError, publishTeacherWeekApi } from '../api/client';
import { TeacherWeekSummary } from '../types/weeklyLab';
import { formatWeekName } from '../utils/format';
import { confirmAction } from './ConfirmDialog';

type Week = Pick<TeacherWeekSummary, 'id' | 'kind' | 'week_number' | 'title' | 'is_published'>;

/** Publish and delete of a week. Used in the lab's week list and on the week page. */
export const WeekActions: React.FC<{
  labId: number;
  week: Week;
  canDelete: boolean;
  onPublished: (isPublished: boolean) => void;
  onDeleted: () => void;
  onError: (message: string | null) => void;
}> = ({ labId, week, canDelete, onPublished, onDeleted, onError }) => {
  const [isBusy, setIsBusy] = useState(false);

  const isCat = week.kind === 'cat';

  const handlePublish = async () => {
    if (isCat && week.is_published) {
      const isConfirmed = await confirmAction({
        title: 'Unpublish this CAT?',
        message:
          'Students can no longer see it, and the code of everyone who is still writing is submitted now.',
        confirmLabel: 'Unpublish',
        isDanger: true,
      });
      if (!isConfirmed) return;
    }
    onError(null);
    setIsBusy(true);
    try {
      const saved = await publishTeacherWeekApi(labId, week.id, !week.is_published);
      onPublished(saved.is_published);
    } catch (err) {
      onError(extractApiError(err, 'Could not change the status.'));
    } finally {
      setIsBusy(false);
    }
  };

  const handleDelete = async () => {
    const isConfirmed = await confirmAction({
      title: `Delete ${formatWeekName(week)}, ${week.title}?`,
      message: `This permanently removes its ${isCat ? '' : 'study materials, '}student submissions and marks. The questions and their test cases stay available to reuse.`,
      confirmLabel: isCat ? 'Delete CAT' : 'Delete Week',
      isDanger: true,
    });
    if (!isConfirmed) return;
    onError(null);
    setIsBusy(true);
    try {
      await deleteTeacherWeekApi(labId, week.id);
      onDeleted();
    } catch (err) {
      onError(extractApiError(err, 'Could not delete it.'));
      setIsBusy(false);
    }
  };

  return (
    <div className="question-row-actions">
      <button
        type="button"
        className={`btn btn-sm ${week.is_published ? 'btn-secondary' : 'btn-primary'}`}
        title={
          week.is_published
            ? 'Published. Click to hide it from students.'
            : 'Draft. Click to show it to students.'
        }
        disabled={isBusy}
        onClick={handlePublish}
      >
        {week.is_published ? 'Unpublish' : 'Publish'}
      </button>
      {canDelete && (
        <button
          type="button"
          className="btn btn-danger-outline btn-sm"
          disabled={isBusy}
          onClick={handleDelete}
        >
          Delete
        </button>
      )}
    </div>
  );
};
