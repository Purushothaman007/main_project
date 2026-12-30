import React, { useState } from 'react';
import { FilterOption } from './AdminShared';
import { Modal } from './Modal';

/** Asks in which lab, and if there are weeks also in which week, something is created. */
export const LabPicker: React.FC<{
  title: string;
  labs: FilterOption[];
  /** Weeks of a lab. Left out when only a lab is needed. */
  weeksOf?: (labId: number) => FilterOption[];
  weekLabel?: string;
  noWeeksText?: string;
  onClose: () => void;
  onPick: (labId: number, weekId: number | null) => void;
}> = ({
  title,
  labs,
  weeksOf,
  weekLabel = 'Week',
  noWeeksText = 'This lab has no weeks yet. Create a week first.',
  onClose,
  onPick,
}) => {
  const [labId, setLabId] = useState(labs[0].value);
  const weeks = weeksOf?.(Number(labId)) ?? null;
  const [weekChoice, setWeekChoice] = useState('');
  // The choice belongs to the lab that was selected when it was made.
  const week = weeks?.find((option) => option.value === weekChoice) ?? weeks?.[0] ?? null;

  return (
    <Modal title={title} onClose={onClose}>
      <form
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          onPick(Number(labId), week ? Number(week.value) : null);
        }}
      >
        <div className="field">
          <label htmlFor="pick-lab">Lab</label>
          <select id="pick-lab" value={labId} onChange={(e) => setLabId(e.target.value)}>
            {labs.map((lab) => (
              <option key={lab.value} value={lab.value}>
                {lab.label}
              </option>
            ))}
          </select>
        </div>
        {weeks && (
          <div className="field">
            <label htmlFor="pick-week">{weekLabel}</label>
            {weeks.length === 0 ? (
              <p className="muted-text">{noWeeksText}</p>
            ) : (
              <select
                id="pick-week"
                value={week?.value}
                onChange={(e) => setWeekChoice(e.target.value)}
              >
                {weeks.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
        <div>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={weeks !== null && weeks.length === 0}
          >
            Continue
          </button>
        </div>
      </form>
    </Modal>
  );
};
