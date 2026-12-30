import React from 'react';
import {
  QuestionContentRequest,
  TeacherQuestionDetail,
  TestCaseInput,
} from '../types/weeklyLab';

export interface QuestionFieldValues {
  title: string;
  problem_statement: string;
  input_format: string;
  output_format: string;
  constraints_text: string;
  /** Only the ones entered by hand. Generated ones are managed on the Test Cases page. */
  test_cases: TestCaseInput[];
}

const newTestCase = (isSample: boolean): TestCaseInput => ({
  input_data: '',
  expected_output: '',
  is_sample: isSample,
  weight: 1,
});

export const EMPTY_QUESTION: QuestionFieldValues = {
  title: '',
  problem_statement: '',
  input_format: '',
  output_format: '',
  constraints_text: '',
  test_cases: [newTestCase(true)],
};

export const toQuestionFields = (
  question: Pick<TeacherQuestionDetail, keyof QuestionFieldValues>
): QuestionFieldValues => {
  const ownCases = question.test_cases.filter((tc) => tc.source === 'teacher');
  return {
    title: question.title,
    problem_statement: question.problem_statement,
    input_format: question.input_format ?? '',
    output_format: question.output_format ?? '',
    constraints_text: question.constraints_text ?? '',
    test_cases:
      ownCases.length > 0
        ? ownCases.map(({ input_data, expected_output, is_sample, weight }) => ({
            input_data,
            expected_output,
            is_sample,
            weight,
          }))
        : EMPTY_QUESTION.test_cases,
  };
};

export const toQuestionRequest = (fields: QuestionFieldValues): QuestionContentRequest => ({
  title: fields.title.trim(),
  problem_statement: fields.problem_statement.trim(),
  input_format: fields.input_format.trim() || null,
  output_format: fields.output_format.trim() || null,
  constraints_text: fields.constraints_text.trim() || null,
  test_cases: fields.test_cases.map((tc, index) => ({ ...tc, sequence_number: index + 1 })),
});

/** Returns the problem to show, or null when the values can be saved. */
export const validateQuestionFields = (fields: QuestionFieldValues): string | null => {
  if (!fields.title.trim() || !fields.problem_statement.trim()) {
    return 'Title and problem statement are required.';
  }
  const incomplete = fields.test_cases.findIndex((tc) => !tc.expected_output.trim());
  return incomplete >= 0 ? `Test case ${incomplete + 1} expected output is required.` : null;
};

/** The text and the hand-entered test cases of a question. `children` go between them. */
export const QuestionFields: React.FC<{
  value: QuestionFieldValues;
  disabled: boolean;
  onChange: (value: QuestionFieldValues) => void;
  children?: React.ReactNode;
}> = ({ value, disabled, onChange, children }) => {
  const setTestCases = (testCases: TestCaseInput[]) =>
    onChange({ ...value, test_cases: testCases });
  const addTestCase = () => setTestCases([...value.test_cases, newTestCase(false)]);
  const removeTestCase = (index: number) =>
    setTestCases(value.test_cases.filter((_, idx) => idx !== index));
  const updateTestCase = (index: number, patch: Partial<TestCaseInput>) =>
    setTestCases(value.test_cases.map((tc, idx) => (idx === index ? { ...tc, ...patch } : tc)));

  return (
    <>
      <div className="field">
        <label htmlFor="q-title">Title</label>
        <input
          id="q-title"
          type="text"
          required
          maxLength={200}
          value={value.title}
          onChange={(e) => onChange({ ...value, title: e.target.value })}
          placeholder="e.g. Find the largest element"
          disabled={disabled}
        />
      </div>

      <div className="field">
        <label htmlFor="q-statement">Problem statement</label>
        <textarea
          id="q-statement"
          rows={5}
          required
          maxLength={20000}
          value={value.problem_statement}
          onChange={(e) => onChange({ ...value, problem_statement: e.target.value })}
          placeholder="Describe the problem clearly..."
          disabled={disabled}
        />
      </div>

      <div className="field">
        <label htmlFor="q-input-format">Input format (optional)</label>
        <textarea
          id="q-input-format"
          rows={2}
          maxLength={5000}
          value={value.input_format}
          onChange={(e) => onChange({ ...value, input_format: e.target.value })}
          disabled={disabled}
        />
      </div>

      <div className="field">
        <label htmlFor="q-output-format">Output format (optional)</label>
        <textarea
          id="q-output-format"
          rows={2}
          maxLength={5000}
          value={value.output_format}
          onChange={(e) => onChange({ ...value, output_format: e.target.value })}
          disabled={disabled}
        />
      </div>

      <div className="field">
        <label htmlFor="q-constraints">
          Constraints (needed to generate test cases)
        </label>
        <textarea
          id="q-constraints"
          rows={2}
          maxLength={5000}
          value={value.constraints_text}
          onChange={(e) => onChange({ ...value, constraints_text: e.target.value })}
          disabled={disabled}
        />
        <p className="muted-text">
          If each input must have only one answer, add: Exactly one valid answer exists. If
          several answers are correct, add a checker on the Test Cases page instead.
        </p>
      </div>

      {children}

      <div className="subsection">
        <div className="subsection-header-row">
          <h2 className="subsection-title">SAMPLES AND MANUAL TEST CASES</h2>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={addTestCase}
            disabled={disabled}
          >
            + Add
          </button>
        </div>

        {value.test_cases.length === 0 ? (
          <p className="muted-text">No test cases added.</p>
        ) : (
          <div className="test-case-list">
            {value.test_cases.map((tc, index) => (
              <div key={index} className="test-case-card">
                <div className="test-case-card-header">
                  <span className="test-case-label">
                    Test case {index + 1} &middot;{' '}
                    {tc.is_sample ? 'Sample' : 'Hidden'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-danger-outline btn-sm"
                    onClick={() => removeTestCase(index)}
                    disabled={disabled}
                  >
                    Remove
                  </button>
                </div>

                <div className="form-row-2">
                  <div className="field">
                    <label htmlFor={`tc-in-${index}`}>Input</label>
                    <textarea
                      id={`tc-in-${index}`}
                      rows={3}
                      value={tc.input_data}
                      onChange={(e) =>
                        updateTestCase(index, { input_data: e.target.value })
                      }
                      disabled={disabled}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={`tc-out-${index}`}>Expected output</label>
                    <textarea
                      id={`tc-out-${index}`}
                      rows={3}
                      required
                      value={tc.expected_output}
                      onChange={(e) =>
                        updateTestCase(index, {
                          expected_output: e.target.value,
                        })
                      }
                      disabled={disabled}
                    />
                  </div>
                </div>

                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={!tc.is_sample}
                    onChange={(e) =>
                      updateTestCase(index, { is_sample: !e.target.checked })
                    }
                    disabled={disabled}
                  />
                  <span>Hidden test case (kept private from students)</span>
                </label>
                <div className="test-weight">
                  <label htmlFor={`tc-weight-${index}`}>Weight</label>
                  <input
                    id={`tc-weight-${index}`}
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={tc.weight}
                    onChange={(e) =>
                      updateTestCase(index, {
                        weight: Math.min(
                          100,
                          Math.max(0, Math.trunc(Number(e.target.value)) || 0)
                        ),
                      })
                    }
                    disabled={disabled}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
};
