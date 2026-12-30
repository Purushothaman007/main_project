import Editor from '@monaco-editor/react';
import React, { useCallback, useEffect, useState } from 'react';
import {
  approveGeneratedTestApi,
  approveGeneratedTestsApi,
  changeTestSettingsApi,
  deleteAllGeneratedTestsApi,
  deleteAnswerCheckerApi,
  deleteGeneratedTestApi,
  extractApiError,
  getApiErrorStatus,
  getGenerationStateApi,
  regradeSubmissionsApi,
  saveAnswerCheckerApi,
  saveQuestionSolutionApi,
  startTestGenerationApi,
  updateGeneratedTestApi,
} from '../api/client';
import {
  GenerationState,
  QuestionTest,
  SupportedLanguage,
  TestCategory,
} from '../types/weeklyLab';
import { confirmAction } from './ConfirmDialog';
import { BackLink } from './PageHeader';

const POLL_INTERVAL_MS = 2000;
const PREVIEW_LENGTH = 600;

const CATEGORY_LABELS: Record<TestCategory, string> = {
  minimum: 'Minimum',
  maximum: 'Maximum',
  special: 'Special cases',
  random: 'Random',
};
const CATEGORIES = Object.keys(CATEGORY_LABELS) as TestCategory[];

const STATUS_PILLS: Record<QuestionTest['status'], [string, string]> = {
  draft: ['Needs approval', 'status-pill-draft'],
  approved: ['Approved', 'status-pill-published'],
  stale: ['Outdated', 'status-pill-error'],
};

const MAX_WEIGHT = 100;

const CHECKER_TEMPLATE = `def check(input_text, expected, actual):
    # Return True if the student's answer is correct. All three values are text.
    # This example is for "print two positions whose values add up to the target".
    values = list(map(int, input_text.split()))
    n, nums, target = values[0], values[1:-1], values[-1]

    if expected.split() == ["-1", "-1"]:
        return actual.split() == ["-1", "-1"]  # there is no answer

    i, j = map(int, actual.split())
    return 0 <= i < n and 0 <= j < n and i != j and nums[i] + nums[j] == target
`;

const formatMarks = (marks: number): string =>
  marks.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** The tests that count for marks, once any drafts are approved. */
const getScoringTests = (tests: QuestionTest[]): QuestionTest[] => {
  const draftJobs = new Set(
    tests.filter((t) => t.status === 'draft').map((t) => t.job_id)
  );
  return tests.filter(
    (t) =>
      t.source === 'teacher' ||
      (t.status !== 'stale' && (draftJobs.size === 0 || draftJobs.has(t.job_id)))
  );
};

const isJobActive = (state: GenerationState | null): boolean =>
  state?.job?.status === 'queued' || state?.job?.status === 'running';

/** The steps shown on both the question form and the generation page. */
export const QuestionSteps: React.FC<{
  current: 1 | 2 | 3 | 4;
  onDetails?: () => void;
  onTests?: () => void;
}> = ({ current, onDetails, onTests }) => {
  const labels = ['Details', 'Source code', 'Generate', 'Review'];
  return (
    <ol className="step-list">
      {labels.map((label, index) => {
        const isCurrent = index + 1 === current;
        const onClick = index === 0 ? onDetails : current === 1 ? onTests : undefined;
        return (
          <li
            key={label}
            className={isCurrent ? 'is-current' : undefined}
            aria-current={isCurrent ? 'step' : undefined}
          >
            <span className="step-number">{index + 1}</span>
            {onClick && !isCurrent ? (
              <button type="button" className="link-button" onClick={onClick}>
                {label}
              </button>
            ) : (
              label
            )}
          </li>
        );
      })}
    </ol>
  );
};

const TextPreview: React.FC<{ text: string }> = ({ text }) => {
  const [isOpen, setIsOpen] = useState(false);
  const isLong = text.length > PREVIEW_LENGTH;
  return (
    <>
      <pre className="code-block generated-test-text">
        {isLong && !isOpen ? `${text.slice(0, PREVIEW_LENGTH)}...` : text}
      </pre>
      {isLong && (
        <button type="button" className="link-button" onClick={() => setIsOpen(!isOpen)}>
          {isOpen ? 'Show less' : `Show all ${text.length.toLocaleString()} characters`}
        </button>
      )}
    </>
  );
};

const TestCard: React.FC<{
  test: QuestionTest;
  label: string;
  disabled: boolean;
  weight: number;
  /** What passing this test is worth, for example "4 marks". */
  worth: string;
  onWeight: (test: QuestionTest, weight: number) => void;
  onSample: (test: QuestionTest, isSample: boolean) => void;
  onSave: (test: QuestionTest, input: string) => Promise<boolean>;
  onApprove: (test: QuestionTest) => void;
  onDelete: (test: QuestionTest) => void;
}> = ({
  test,
  label,
  disabled,
  weight,
  worth,
  onWeight,
  onSample,
  onSave,
  onApprove,
  onDelete,
}) => {
  const [draft, setDraft] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [pillText, pillClass] = STATUS_PILLS[test.status];

  const handleSave = async () => {
    if (draft === null) return;
    setIsSaving(true);
    const saved = await onSave(test, draft);
    setIsSaving(false);
    if (saved) setDraft(null);
  };

  return (
    <div className="test-case-card">
      <div className="test-case-card-header">
        <span className="test-case-label">{label}</span>
        <div className="question-row-actions">
          <span className={`status-pill ${pillClass}`}>{pillText}</span>
          {draft === null && test.source === 'generated' && (
            <>
              {test.status === 'draft' && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={disabled}
                  onClick={() => onApprove(test)}
                >
                  Approve
                </button>
              )}
              {test.status !== 'stale' && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={disabled}
                  onClick={() => setDraft(test.input_data)}
                >
                  Edit
                </button>
              )}
              <button
                type="button"
                className="btn btn-danger-outline btn-sm"
                disabled={disabled}
                onClick={() => onDelete(test)}
              >
                Delete
              </button>
            </>
          )}
        </div>
      </div>
      <div className="form-row-2">
        <div className="field">
          <label htmlFor={`gen-in-${test.id}`}>Input</label>
          {draft === null ? (
            <TextPreview text={test.input_data} />
          ) : (
            <textarea
              id={`gen-in-${test.id}`}
              rows={5}
              value={draft}
              disabled={isSaving}
              onChange={(e) => setDraft(e.target.value)}
            />
          )}
        </div>
        <div className="field">
          <label>Expected output</label>
          {draft === null ? (
            <TextPreview text={test.expected_output} />
          ) : (
            <p className="muted-text">Your code runs on the new input when you save.</p>
          )}
        </div>
      </div>
      <div className="test-settings">
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={test.is_sample}
            disabled={disabled}
            onChange={(e) => onSample(test, e.target.checked)}
          />
          <span>Sample test case (students can see it)</span>
        </label>
        <div className="test-weight">
          <label htmlFor={`weight-${test.id}`}>Weight</label>
          <input
            id={`weight-${test.id}`}
            type="number"
            min={0}
            max={MAX_WEIGHT}
            step={1}
            value={weight}
            disabled={disabled}
            onChange={(e) =>
              onWeight(
                test,
                Math.min(MAX_WEIGHT, Math.max(0, Math.trunc(Number(e.target.value)) || 0))
              )
            }
          />
          <span className="muted-text">{worth}</span>
        </div>
      </div>
      {draft !== null && (
        <div className="form-actions">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={disabled || isSaving}
            onClick={handleSave}
          >
            {isSaving ? 'Running your code...' : 'Save'}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={isSaving}
            onClick={() => setDraft(null)}
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
};

/** Lets the teacher accept any correct answer instead of one exact output. */
const AnswerCheckerSection: React.FC<{
  saved: string | null;
  disabled: boolean;
  canSave: boolean;
  onSave: (sourceCode: string) => Promise<boolean>;
  onRemove: () => Promise<boolean>;
}> = ({ saved, disabled, canSave, onSave, onRemove }) => {
  // null while nothing is being edited
  const [draft, setDraft] = useState<string | null>(null);
  const code = draft ?? saved;
  const isSaved = code === saved;

  const handleToggle = async (enabled: boolean) => {
    if (enabled) {
      setDraft(CHECKER_TEMPLATE);
      return;
    }
    if (saved !== null) {
      const isConfirmed = await confirmAction({
        title: 'Remove the checker?',
        message: 'Answers must then match the expected output exactly.',
        confirmLabel: 'Remove Checker',
        isDanger: true,
      });
      if (!isConfirmed || !(await onRemove())) return;
    }
    setDraft(null);
  };

  return (
    <div className="subsection">
      <h2 className="subsection-title">HOW ANSWERS ARE CHECKED</h2>
      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={code !== null}
          disabled={disabled}
          onChange={(e) => void handleToggle(e.target.checked)}
        />
        <span>This question can have more than one correct answer</span>
      </label>
      {code === null ? (
        <p className="muted-text">A student&apos;s output must match the expected output exactly.</p>
      ) : (
        <>
          <p className="muted-text">
            This Python program decides whether an output that differs from the expected one is also
            correct. Change the example to fit your question. Students never see it.
          </p>
          <div className="solution-editor">
            <Editor
              height="300px"
              language="python"
              value={code}
              onChange={(value) => setDraft(value ?? '')}
              options={{
                readOnly: disabled,
                minimap: { enabled: false },
                fontSize: 13,
                scrollBeyondLastLine: false,
                automaticLayout: true,
              }}
            />
          </div>
          {!canSave && (
            <p className="muted-text">Add a test case first. The checker is tried on it.</p>
          )}
          <div className="form-actions">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={disabled || isSaved || !canSave || !code.trim()}
              onClick={async () => {
                if (await onSave(code)) setDraft(null);
              }}
            >
              {isSaved ? 'Checker Saved' : 'Test & Save Checker'}
            </button>
          </div>
        </>
      )}
    </div>
  );
};

export const TeacherTestGenerationPage: React.FC<{
  /** From weekQuestionPath or bankQuestionPath. */
  apiPath: string;
  detailsPath: string;
  backPath: string;
  backLabel: string;
  onNavigate: (path: string) => void;
  /** Shown above the source code. */
  children?: React.ReactNode;
}> = ({ apiPath, detailsPath, backPath, backLabel, onNavigate, children }) => {
  const [state, setState] = useState<GenerationState | null>(null);
  const [language, setLanguage] = useState<SupportedLanguage>('python');
  const [sourceCode, setSourceCode] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pollError, setPollError] = useState(false);
  // Weights typed but not saved yet, by test id.
  const [weightEdits, setWeightEdits] = useState<Record<number, number>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const isGenerating = isJobActive(state);

  useEffect(() => {
    let cancelled = false;
    getGenerationStateApi(apiPath)
      .then((data) => {
        if (cancelled) return;
        setState(data);
        if (data.solution) {
          setLanguage(data.solution.language);
          setSourceCode(data.solution.source_code);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(extractApiError(err, 'Unable to load this question.'));
      });
    return () => {
      cancelled = true;
    };
  }, [apiPath]);

  useEffect(() => {
    if (!isGenerating) return;
    let cancelled = false;
    let timer = 0;
    const poll = async () => {
      try {
        const data = await getGenerationStateApi(apiPath);
        if (cancelled) return;
        setPollError(false);
        setState(data);
      } catch {
        if (cancelled) return;
        setPollError(true);
      }
      timer = window.setTimeout(poll, POLL_INTERVAL_MS);
    };
    timer = window.setTimeout(poll, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isGenerating, apiPath]);

  /** Runs one server action and shows its result. Returns false if it failed. */
  const runAction = useCallback(
    async (action: () => Promise<GenerationState>, fallback: string): Promise<boolean> => {
      setError(null);
      setNotice(null);
      setIsBusy(true);
      try {
        setState(await action());
        return true;
      } catch (err) {
        setError(extractApiError(err, fallback));
        return false;
      } finally {
        setIsBusy(false);
      }
    },
    []
  );

  if (!state) {
    return (
      <section className="portal-section">
        <BackLink onClick={() => onNavigate(backPath)}>{backLabel}</BackLink>
        {error ? (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        ) : (
          <p className="loading-text">Loading...</p>
        )}
      </section>
    );
  }

  const { job, solution, test_cases: allTests } = state;
  const tests = allTests.filter((t) => t.source === 'generated');
  const ownTests = allTests.filter((t) => t.source === 'teacher');
  const isCodeSaved =
    solution !== null &&
    solution.language === language &&
    solution.source_code === sourceCode;
  const draftCount = tests.filter((t) => t.status === 'draft').length;
  const staleCount = tests.filter((t) => t.status === 'stale').length;
  const isLocked = isBusy || isGenerating;
  // The warnings are about generated tests, so they go away with them.
  const wereTestsDeleted = tests.length === 0 && (job?.report?.counts.created ?? 0) > 0;
  const missing = [
    state.sample_count === 0 ? 'a sample case' : null,
    state.has_constraints ? null : 'constraints',
  ].filter(Boolean);

  const weightOf = (test: QuestionTest): number => weightEdits[test.id] ?? test.weight;
  const scoringTests = getScoringTests(allTests);
  const totalWeight = scoringTests.reduce((sum, t) => sum + weightOf(t), 0);
  // In the question bank the points are not known yet, so tests show their share in percent.
  const points = state.points;
  const worthOf = (test: QuestionTest): string => {
    if (!scoringTests.includes(test) || totalWeight === 0) return 'Not counted';
    const share = weightOf(test) / totalWeight;
    return points === null
      ? `${formatMarks(share * 100)}% of the marks`
      : `${formatMarks(share * points)} marks`;
  };
  const changedWeights = allTests.filter((t) => weightOf(t) !== t.weight);

  const saveWeights = async (): Promise<boolean> => {
    if (changedWeights.length === 0) return true;
    const saved = await runAction(
      () =>
        changeTestSettingsApi(
          apiPath,
          changedWeights.map((t) => ({ id: t.id, weight: weightOf(t) }))
        ),
      'Could not save the weights.'
    );
    if (saved) setWeightEdits({});
    return saved;
  };

  /** Any change can move the question to a new version with new test ids, so save weights first. */
  const withSavedWeights = async (action: () => Promise<unknown>) => {
    if (await saveWeights()) await action();
  };

  const handleSample = (test: QuestionTest, isSample: boolean) => {
    const showSample = (value: boolean) =>
      setState(
        (prev) =>
          prev && {
            ...prev,
            test_cases: prev.test_cases.map((t) =>
              t.id === test.id ? { ...t, is_sample: value } : t
            ),
          }
      );
    showSample(isSample); // Show the tick at once; undo it if saving fails.
    void runAction(
      () =>
        changeTestSettingsApi(apiPath, [
          {
            id: test.id,
            is_sample: isSample,
          },
          ...changedWeights.map((t) => ({ id: t.id, weight: weightOf(t) })),
        ]),
      'Could not change the test case.'
    ).then((saved) => {
      if (saved) setWeightEdits({});
      else showSample(!isSample);
    });
  };

  const handleRegrade = async () => {
    if (!(await saveWeights())) return;
    const started = await runAction(
      () => regradeSubmissionsApi(apiPath),
      'Could not score the submissions again.'
    );
    if (started) setNotice('Scoring started. Results appear on the submissions page.');
  };

  const renderCard = (test: QuestionTest, label: string) => (
    <TestCard
      key={test.id}
      test={test}
      label={label}
      disabled={isLocked}
      weight={weightOf(test)}
      worth={worthOf(test)}
      onWeight={(t, weight) => setWeightEdits((prev) => ({ ...prev, [t.id]: weight }))}
      onSample={handleSample}
      onSave={handleSaveTest}
      onApprove={handleApproveTest}
      onDelete={handleDeleteTest}
    />
  );

  const saveCode = () =>
    runAction(
      () =>
        saveQuestionSolutionApi(apiPath, {
          language,
          source_code: sourceCode,
        }),
      'Could not save your source code.'
    );

  const handleGenerate = async () => {
    if (draftCount > 0) {
      const isConfirmed = await confirmAction({
        title: 'Generate again?',
        message: 'Test cases you have not approved will be replaced.',
        confirmLabel: 'Generate Again',
      });
      if (!isConfirmed) return;
    }
    if (!(await saveWeights())) return;
    if (!isCodeSaved && !(await saveCode())) return;
    await runAction(
      () => startTestGenerationApi(apiPath),
      'Could not start generating test cases.'
    );
  };

  const handleSaveTest = async (test: QuestionTest, input: string): Promise<boolean> => {
    const save = (ignoreConstraints: boolean) =>
      updateGeneratedTestApi(apiPath, test.id, input, ignoreConstraints);
    if (changedWeights.length > 0) {
      setError('Save or undo your weight changes before you edit a test case.');
      return false;
    }
    setError(null);
    setIsBusy(true);
    try {
      try {
        setState(await save(false));
      } catch (err) {
        // 400 means only the constraint checker objected, and it can be overruled.
        if (getApiErrorStatus(err) !== 400) throw err;
        const message = extractApiError(err, 'The input breaks the constraints.');
        const isConfirmed = await confirmAction({
          title: 'Save it anyway?',
          message,
          confirmLabel: 'Save Anyway',
        });
        if (!isConfirmed) return false;
        setState(await save(true));
      }
      return true;
    } catch (err) {
      setError(extractApiError(err, 'Could not save the test case.'));
      return false;
    } finally {
      setIsBusy(false);
    }
  };

  const handleApproveTest = (test: QuestionTest) => {
    if (changedWeights.length > 0) {
      setError('Save or undo your weight changes before you approve a test case.');
      return;
    }
    void runAction(
      () => approveGeneratedTestApi(apiPath, test.id),
      'Could not approve the test case.'
    );
  };

  const handleDeleteAll = async () => {
    const samples =
      ownTests.length > 0 ? ' Test cases you entered by hand are kept.' : '';
    const running = state.is_published
      ? ' This question is started, so new submissions will not be tested against them.'
      : '';
    const isConfirmed = await confirmAction({
      title: `Delete all ${tests.length} generated test cases?`,
      message: `Approved ones are deleted too.${samples}${running}`,
      confirmLabel: 'Delete All',
      isDanger: true,
    });
    if (!isConfirmed) return;
    const deleted = await runAction(
      () => deleteAllGeneratedTestsApi(apiPath),
      'Could not delete the test cases.'
    );
    if (deleted) setWeightEdits({});
  };

  const handleDeleteTest = async (test: QuestionTest) => {
    if (changedWeights.length > 0) {
      setError('Save or undo your weight changes before you delete a test case.');
      return;
    }
    const isConfirmed = await confirmAction({
      title: 'Delete this test case?',
      message: 'New submissions are no longer checked with it.',
      confirmLabel: 'Delete Test Case',
      isDanger: true,
    });
    if (!isConfirmed) return;
    await runAction(
      () => deleteGeneratedTestApi(apiPath, test.id),
      'Could not delete the test case.'
    );
  };

  const currentStep = isGenerating ? 3 : tests.length > 0 ? 4 : solution ? 3 : 2;

  return (
    <section className="portal-section">
      <BackLink onClick={() => onNavigate(backPath)}>{backLabel}</BackLink>

      <div className="section-header">
        <p className="eyebrow-text">
          {state.title} &middot; Version {state.question_version}
        </p>
        <h1>Test Cases</h1>
      </div>

      <QuestionSteps current={currentStep} onDetails={() => onNavigate(detailsPath)} />

      <div className="section-stack">
        {error && (
          <div className="alert alert-error pre-wrap-text" role="alert">
            {error}
          </div>
        )}

        {children}

        <div className="subsection">
          <div className="subsection-header-row">
            <h2 className="subsection-title">YOUR SOURCE CODE</h2>
            <select
              className="lang-select"
              aria-label="Source code language"
              value={language}
              disabled={isLocked}
              onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}
            >
              <option value="python">Python</option>
              <option value="cpp">C++</option>
              <option value="java">Java</option>
            </select>
          </div>
          <p className="muted-text">
            Expected outputs come from running this code. It must read from standard input
            {language === 'java' ? ' and use a class named Main' : ''}. Students never see it.
          </p>
          <div className="solution-editor">
            <Editor
              height="320px"
              language={language}
              value={sourceCode}
              onChange={(value) => setSourceCode(value ?? '')}
              options={{
                readOnly: isLocked,
                minimap: { enabled: false },
                fontSize: 13,
                scrollBeyondLastLine: false,
                automaticLayout: true,
              }}
            />
          </div>

          {missing.length > 0 && (
            <div className="status-box">
              <p className="status-box-text">
                Add {missing.join(' and ')} to the question before generating.{' '}
                <button
                  type="button"
                  className="link-button"
                  onClick={() => onNavigate(detailsPath)}
                >
                  Edit details
                </button>
              </p>
            </div>
          )}

          <div className="form-actions">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={isLocked || isCodeSaved || !sourceCode.trim()}
              onClick={saveCode}
            >
              {isCodeSaved ? 'Code Saved' : 'Save Code'}
            </button>
            <button
              type="button"
              className={`btn ${tests.length > 0 ? 'btn-secondary' : 'btn-primary'}`}
              disabled={isLocked || !sourceCode.trim() || missing.length > 0}
              onClick={handleGenerate}
            >
              {isGenerating
                ? 'Generating...'
                : tests.length > 0
                  ? 'Generate Again'
                  : 'Generate Test Cases'}
            </button>
          </div>
        </div>

        <AnswerCheckerSection
          saved={state.checker}
          disabled={isLocked}
          canSave={allTests.some((t) => t.status !== 'stale')}
          onSave={async (code) =>
            (await saveWeights()) &&
            runAction(
              () => saveAnswerCheckerApi(apiPath, code),
              'Could not save the checker.'
            )
          }
          onRemove={async () =>
            (await saveWeights()) &&
            runAction(
              () => deleteAnswerCheckerApi(apiPath),
              'Could not remove the checker.'
            )
          }
        />

        {isGenerating && (
          <div className="status-box" role="status">
            <p className="status-box-title">{job?.step ?? 'Generating test cases'}...</p>
            <p className="status-box-text">
              {pollError
                ? 'Connection lost. Trying again...'
                : 'This can take a few minutes. You can leave this page and come back.'}
            </p>
          </div>
        )}

        {!isGenerating && job?.error && (
          <div className="alert alert-error pre-wrap-text" role="alert">
            {job.error}
          </div>
        )}

        {!isGenerating && job && !wereTestsDeleted && (job.report?.warnings.length ?? 0) > 0 && (
          <div className="status-box">
            <p className="status-box-title">Check before you approve</p>
            <ul className="warning-list">
              {job.report?.warnings.map((warning) => (
                <li key={warning} className="pre-wrap-text">
                  {warning}
                </li>
              ))}
            </ul>
          </div>
        )}

        {!isGenerating && staleCount > 0 && (
          <div className="status-box">
            <p className="status-box-text">
              The question or source code changed, so {staleCount} test{' '}
              {staleCount === 1 ? 'case is' : 'cases are'} outdated. Generate again to replace{' '}
              {staleCount === 1 ? 'it' : 'them'}.
            </p>
          </div>
        )}

          {allTests.length > 0 && (
          <div className="subsection">
            <div className="subsection-header-row">
              <h2 className="subsection-title">REVIEW ({allTests.length})</h2>
              <div className="question-row-actions">
                {draftCount > 0 && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={isLocked}
                    onClick={() =>
                      withSavedWeights(() =>
                        runAction(
                          () => approveGeneratedTestsApi(apiPath),
                          'Could not approve the test cases.'
                        )
                      )
                    }
                  >
                    Approve All ({draftCount})
                  </button>
                )}
                {tests.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-danger-outline"
                    disabled={isLocked}
                    onClick={handleDeleteAll}
                  >
                    Delete All Generated ({tests.length})
                  </button>
                )}
              </div>
            </div>

            <div className="status-box marks-bar">
              <div>
                <p className="status-box-title">
                  {points === null ? '' : `${points} marks across `}
                  {scoringTests.length} test {scoringTests.length === 1 ? 'case' : 'cases'}
                  {draftCount > 0 ? ' after approval' : ''}
                </p>
                <p className="status-box-text">
                  {totalWeight > 0
                    ? `Marks for a test = its weight ÷ ${totalWeight} (all weights) × ${
                        points ?? 'the points of the question in the week'
                      }`
                    : 'Give at least one test case a weight above 0, or every score will be 0.'}
                </p>
              </div>
              <div className="question-row-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={isLocked || allTests.every((t) => weightOf(t) === 1)}
                  onClick={() =>
                    setWeightEdits(Object.fromEntries(allTests.map((t) => [t.id, 1])))
                  }
                >
                  Make Equal
                </button>
                {changedWeights.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={isLocked}
                    onClick={() => setWeightEdits({})}
                  >
                    Undo
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={isLocked || changedWeights.length === 0}
                  onClick={saveWeights}
                >
                  Save Weights
                </button>
              </div>
            </div>

            {state.submission_count > 0 && (
              <div className="status-box marks-bar">
                <p className="status-box-text">
                  {notice ??
                    `Changes here do not update the ${state.submission_count} existing ${
                      state.submission_count === 1 ? 'submission' : 'submissions'
                    } until you score again${
                      points === null ? '. Open the question in its week to do that' : ''
                    }.`}
                </p>
                {points !== null && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={isLocked}
                    onClick={handleRegrade}
                  >
                    Score Again
                  </button>
                )}
              </div>
            )}

            {ownTests.length > 0 && (
              <div className="test-case-list">
                <h3 className="generated-group-title">Entered by hand ({ownTests.length})</h3>
                {ownTests.map((test, index) => renderCard(test, `Test case ${index + 1}`))}
              </div>
            )}

            {CATEGORIES.map((category) => {
              const group = tests.filter((t) => t.category === category);
              if (group.length === 0) return null;
              return (
                <div key={category} className="test-case-list">
                  <h3 className="generated-group-title">
                    {CATEGORY_LABELS[category]} ({group.length})
                  </h3>
                  {group.map((test, index) =>
                    renderCard(test, `${CATEGORY_LABELS[category]} ${index + 1}`)
                  )}
                </div>
              );
            })}
          </div>
        )}

        {!isGenerating && job && (job.validator_script || job.generator_script) && (
          <details className="script-details">
            <summary>Scripts written by the AI ({job.model}, seed {job.seed})</summary>
            {job.validator_script && (
              <div className="field">
                <label>Constraint checker: does it match your constraints?</label>
                <pre className="code-block">{job.validator_script}</pre>
              </div>
            )}
            {job.report?.answer_rule && (
              <div className="field">
                <label>Answer counter: does it count every correct answer?</label>
                <pre className="code-block">{job.report.answer_rule.script}</pre>
              </div>
            )}
            {job.generator_script && (
              <div className="field">
                <label>Input generator</label>
                <pre className="code-block">{job.generator_script}</pre>
              </div>
            )}
          </details>
        )}
      </div>
    </section>
  );
};
