import React from 'react';
import {
  LANGUAGE_NAMES,
  SUPPORTED_LANGUAGES,
  SupportedLanguage,
  TeacherWeekDetail,
  WeekKind,
  WeekUpsertRequest,
} from '../types/weeklyLab';
import { CatFields, CatFieldValues, toCatFields, toCatRequest, validateCatFields } from './CatFields';

export interface WeekFieldValues {
  week_number: number;
  title: string;
  instructions: string;
  allow_copy_paste: boolean;
  hints_enabled: boolean;
  allowed_languages: SupportedLanguage[];
  /** Only for a CAT. */
  cat: CatFieldValues | null;
}

export const toWeekFields = (
  week: TeacherWeekDetail | null,
  kind: WeekKind = week?.kind ?? 'lab'
): WeekFieldValues => ({
  week_number: week?.week_number ?? 1,
  title: week?.title ?? '',
  instructions: week?.instructions ?? '',
  allow_copy_paste: week?.allow_copy_paste ?? false,
  hints_enabled: week?.hints_enabled ?? true,
  allowed_languages: week?.allowed_languages ?? SUPPORTED_LANGUAGES,
  cat: kind === 'cat' ? toCatFields(week?.cat ?? null) : null,
});

export const toWeekRequest = (
  fields: WeekFieldValues,
  isPublished: boolean
): WeekUpsertRequest => ({
  ...fields,
  title: fields.title.trim(),
  instructions: fields.instructions.trim() || null,
  is_published: isPublished,
  cat: fields.cat ? toCatRequest(fields.cat) : undefined,
});

/** Returns the problem to show, or null when the values can be saved. */
export const validateWeekFields = (fields: WeekFieldValues): string | null => {
  if (!Number.isInteger(fields.week_number) || fields.week_number < 1) {
    return 'The number must be 1 or more.';
  }
  if (!fields.title.trim()) return 'Title is required.';
  if (fields.allowed_languages.length === 0) return 'Allow at least one language.';
  return fields.cat ? validateCatFields(fields.cat) : null;
};

export const WeekFields: React.FC<{
  value: WeekFieldValues;
  disabled: boolean;
  onChange: (value: WeekFieldValues) => void;
}> = ({ value, disabled, onChange }) => (
  <>
    <div className="form-row-2">
      <div className="field">
        <label htmlFor="week-number">{value.cat ? 'CAT number' : 'Week number'}</label>
        <input
          id="week-number"
          type="number"
          min={1}
          max={100}
          required
          value={value.week_number || ''}
          onChange={(e) => onChange({ ...value, week_number: Number(e.target.value) })}
          disabled={disabled}
        />
      </div>
      <div className="field">
        <label htmlFor="week-title">Title</label>
        <input
          id="week-title"
          type="text"
          required
          maxLength={150}
          value={value.title}
          onChange={(e) => onChange({ ...value, title: e.target.value })}
          placeholder="e.g. Arrays"
          disabled={disabled}
        />
      </div>
    </div>

    <div className="field">
      <label htmlFor="week-instructions">Description</label>
      <textarea
        id="week-instructions"
        rows={6}
        maxLength={10000}
        value={value.instructions}
        onChange={(e) => onChange({ ...value, instructions: e.target.value })}
        placeholder="Lab session notes, objectives, or guidelines for students..."
        disabled={disabled}
      />
    </div>

    {value.cat && (
      <CatFields
        value={value.cat}
        disabled={disabled}
        onChange={(cat) => onChange({ ...value, cat })}
      />
    )}

    <fieldset className="settings-group" disabled={disabled}>
      <legend>Allowed languages</legend>
      <div className="checkbox-row">
        {SUPPORTED_LANGUAGES.map((language) => (
          <label key={language} className="checkbox-label">
            <input
              type="checkbox"
              checked={value.allowed_languages.includes(language)}
              onChange={(e) =>
                onChange({
                  ...value,
                  allowed_languages: SUPPORTED_LANGUAGES.filter((l) =>
                    l === language ? e.target.checked : value.allowed_languages.includes(l)
                  ),
                })
              }
            />
            <span>{LANGUAGE_NAMES[language]}</span>
          </label>
        ))}
      </div>
    </fieldset>

    <fieldset className="settings-group" disabled={disabled}>
      <legend>Environment settings</legend>
      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={value.allow_copy_paste}
          onChange={(e) => onChange({ ...value, allow_copy_paste: e.target.checked })}
        />
        <span>Allow copy and paste in the code editor</span>
      </label>
      {value.cat ? (
        <>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={value.cat.allow_run}
              onChange={(e) =>
                onChange({
                  ...value,
                  cat: value.cat && { ...value.cat, allow_run: e.target.checked },
                })
              }
            />
            <span>Allow students to run their code</span>
          </label>
          <p className="muted-text">AI hints are always off in a CAT.</p>
        </>
      ) : (
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={value.hints_enabled}
            onChange={(e) => onChange({ ...value, hints_enabled: e.target.checked })}
          />
          <span>Enable AI hints</span>
        </label>
      )}
    </fieldset>
  </>
);
