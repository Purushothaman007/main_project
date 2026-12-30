import React from 'react';
import { CatSettings, CatSettingsRequest } from '../types/cat';

export interface CatFieldValues {
  /** In the format of a datetime-local input, in the teacher's time zone. */
  starts_at: string;
  ends_at: string;
  /** Empty gives everyone until the end time. */
  duration_minutes: string;
  allow_run: boolean;
  free_switches: number;
  reductions: number[];
}

const MAX_REDUCTIONS = 20;

const PRESETS: { name: string; free_switches: number; reductions: number[] }[] = [
  { name: 'Standard', free_switches: 1, reductions: [5, 10, 15, 20] },
  { name: 'Strict', free_switches: 1, reductions: [20, 15, 13, 10, 7] },
  { name: 'Count only', free_switches: 20, reductions: [] },
];

const toInputTime = (date: Date): string => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
};

export const toCatFields = (settings: CatSettings | null): CatFieldValues => {
  if (settings) {
    return {
      starts_at: toInputTime(new Date(settings.starts_at)),
      ends_at: toInputTime(new Date(settings.ends_at)),
      duration_minutes: String(settings.duration_minutes ?? ''),
      allow_run: settings.allow_run,
      free_switches: settings.free_switches,
      reductions: settings.reductions,
    };
  }
  // Tomorrow at 9, for one hour.
  const start = new Date();
  start.setDate(start.getDate() + 1);
  start.setHours(9, 0, 0, 0);
  return {
    starts_at: toInputTime(start),
    ends_at: toInputTime(new Date(start.getTime() + 60 * 60000)),
    duration_minutes: '',
    allow_run: true,
    free_switches: PRESETS[0].free_switches,
    reductions: PRESETS[0].reductions,
  };
};

export const toCatRequest = (fields: CatFieldValues): CatSettingsRequest => ({
  starts_at: new Date(fields.starts_at).toISOString(),
  ends_at: new Date(fields.ends_at).toISOString(),
  duration_minutes: fields.duration_minutes === '' ? null : Number(fields.duration_minutes),
  allow_run: fields.allow_run,
  free_switches: fields.free_switches,
  reductions: fields.reductions,
});

/** Returns the problem to show, or null when the values can be saved. */
export const validateCatFields = (fields: CatFieldValues): string | null => {
  if (!fields.starts_at || !fields.ends_at) return 'Set the start and end time.';
  if (new Date(fields.ends_at) <= new Date(fields.starts_at)) {
    return 'The end time must be after the start time.';
  }
  const minutes = Number(fields.duration_minutes);
  if (fields.duration_minutes !== '' && !(Number.isInteger(minutes) && minutes >= 1)) {
    return 'The time per student must be a whole number of minutes.';
  }
  if (!Number.isInteger(fields.free_switches) || fields.free_switches < 0) {
    return 'The number of free switches must be 0 or more.';
  }
  if (fields.reductions.some((percent) => !(percent >= 0 && percent <= 100))) {
    return 'Each reduction must be between 0 and 100 percent.';
  }
  return null;
};

export const CatFields: React.FC<{
  value: CatFieldValues;
  disabled: boolean;
  onChange: (value: CatFieldValues) => void;
}> = ({ value, disabled, onChange }) => {
  const { free_switches: free, reductions } = value;
  const preset = PRESETS.findIndex(
    (p) => p.free_switches === free && p.reductions.join() === reductions.join()
  );
  const setReduction = (index: number, percent: number) =>
    onChange({ ...value, reductions: reductions.map((r, i) => (i === index ? percent : r)) });
  let total = 0;

  return (
    <>
      <fieldset className="settings-group" disabled={disabled}>
        <legend>Time</legend>
        <div className="form-row-3">
          <div className="field">
            <label htmlFor="cat-start">Start</label>
            <input
              id="cat-start"
              type="datetime-local"
              required
              value={value.starts_at}
              onChange={(e) => onChange({ ...value, starts_at: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="cat-end">End</label>
            <input
              id="cat-end"
              type="datetime-local"
              required
              value={value.ends_at}
              onChange={(e) => onChange({ ...value, ends_at: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="cat-duration">Minutes per student (optional)</label>
            <input
              id="cat-duration"
              type="number"
              min={1}
              max={1440}
              value={value.duration_minutes}
              placeholder="Until the end time"
              onChange={(e) => onChange({ ...value, duration_minutes: e.target.value })}
            />
          </div>
        </div>
        <p className="muted-text">
          You can change the times or stop the CAT at any moment. Students see it only while it is
          published.
        </p>
      </fieldset>

      <fieldset className="settings-group" disabled={disabled}>
        <legend>Leaving the exam screen (tab switches)</legend>
        <div className="form-row-3">
          <div className="field">
            <label htmlFor="cat-preset">Rule</label>
            <select
              id="cat-preset"
              value={preset}
              onChange={(e) => {
                const chosen = PRESETS[Number(e.target.value)];
                if (chosen) {
                  onChange({
                    ...value,
                    free_switches: chosen.free_switches,
                    reductions: chosen.reductions,
                  });
                }
              }}
            >
              {PRESETS.map((p, index) => (
                <option key={p.name} value={index}>
                  {p.name}
                </option>
              ))}
              <option value={-1} disabled>
                Your own
              </option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="cat-free">Free switches (warning only)</label>
            <input
              id="cat-free"
              type="number"
              min={0}
              max={20}
              required
              value={free}
              onChange={(e) => onChange({ ...value, free_switches: Number(e.target.value) })}
            />
          </div>
        </div>

        {reductions.length > 0 && (
          <table className="data-table reduction-table">
            <thead>
              <tr>
                <th>Switch</th>
                <th>Reduce by (% of total marks)</th>
                <th>Reduced so far</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {reductions.map((percent, index) => {
                total = Math.min(100, total + percent);
                return (
                  <tr key={index}>
                    <td>{free + index + 1}</td>
                    <td>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="0.5"
                        required
                        aria-label={`Reduction for switch ${free + index + 1}`}
                        value={percent}
                        onChange={(e) => setReduction(index, Number(e.target.value))}
                      />
                    </td>
                    <td>{total}%</td>
                    <td>
                      <button
                        type="button"
                        className="link-button"
                        aria-label={`Remove switch ${free + index + 1}`}
                        onClick={() =>
                          onChange({ ...value, reductions: reductions.filter((_, i) => i !== index) })
                        }
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={reductions.length >= MAX_REDUCTIONS}
            onClick={() =>
              onChange({ ...value, reductions: [...reductions, reductions[reductions.length - 1] ?? 5] })
            }
          >
            + Add Switch
          </button>
        </div>
        <p className="muted-text">
          Switch number {free + reductions.length + 1} submits the CAT automatically. You still
          choose between the full score and the reduced score for each student.
        </p>
      </fieldset>
    </>
  );
};
