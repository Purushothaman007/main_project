import { Copy, Trash2 } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  attachQuestionsApi,
  bankQuestionPath,
  copyBankQuestionApi,
  createBankQuestionApi,
  deleteBankQuestionApi,
  extractApiError,
  getBankQuestionApi,
  getOwnQuestionsApi,
  updateBankQuestionApi,
} from '../api/client';
import { BankQuestion, BankQuestionDetail, QuestionUse } from '../types/weeklyLab';
import { formatDate, formatWeekName, matchesSearch } from '../utils/format';
import {
  EmptyBox,
  FilterOption,
  FilterSelect,
  labOptions,
  plural,
  RefreshButton,
} from './AdminShared';
import { useTeacherWeeks } from './AdminWeeks';
import { confirmAction } from './ConfirmDialog';
import { LabPicker } from './LabPicker';
import { Modal } from './Modal';
import { BackLink } from './PageHeader';
import {
  EMPTY_QUESTION,
  QuestionFields,
  toQuestionFields,
  toQuestionRequest,
  validateQuestionFields,
} from './QuestionFields';
import { QuestionSteps, TeacherTestGenerationPage } from './TeacherTestGeneration';
import { ErrorAlert, SearchField, useLoaded } from './TeacherWeekMarks';

const BANK = '/teacher/question-bank';
const MAX_SHOWN_USES = 3;

/** "DSA Lab · Week 01". */
const placeName = (week: Pick<QuestionUse, 'lab_name' | 'kind' | 'week_number'>): string =>
  `${week.lab_name} · ${formatWeekName(week)}`;

const SHOW_OPTIONS: (FilterOption & { matches: (question: BankQuestion) => boolean })[] = [
  { value: 'used', label: 'Used in a week', matches: (q) => q.uses.length > 0 },
  { value: 'unused', label: 'Not used yet', matches: (q) => q.uses.length === 0 },
  { value: 'review', label: 'Test cases to review', matches: (q) => q.pending_test_count > 0 },
  { value: 'untested', label: 'No hidden test cases', matches: (q) => q.hidden_test_count === 0 },
];

/** The weeks with a question, as links to them. */
const UseLinks: React.FC<{ uses: QuestionUse[]; onNavigate: (path: string) => void }> = ({
  uses,
  onNavigate,
}) => (
  <>
    {uses.map((use, index) => (
      <React.Fragment key={use.week_id}>
        {index > 0 && ', '}
        <button
          type="button"
          className="link-button bank-use"
          title={`Open ${use.week_title}`}
          onClick={() =>
            onNavigate(`/teacher/labs/${use.lab_id}/weeks/${use.week_id}/questions`)
          }
        >
          {placeName(use)}
        </button>
      </React.Fragment>
    ))}
  </>
);

/** Tells which weeks get the changes made in the bank, and which do not. */
const ReachNote: React.FC<{ question: BankQuestion; onNavigate: (path: string) => void }> = ({
  question,
  onNavigate,
}) => {
  const reached = question.uses.filter((use) => use.is_current);
  const separate = question.uses.filter((use) => !use.is_current);
  if (question.uses.length === 0 && question.other_use_count === 0) return null;
  return (
    <div className="status-box bank-reach">
      {reached.length > 0 && (
        <p className="status-box-text">
          Your changes also reach: <UseLinks uses={reached} onNavigate={onNavigate} />
        </p>
      )}
      {separate.length > 0 && (
        <p className="status-box-text">
          Not changed, because they have their own version:{' '}
          <UseLinks uses={separate} onNavigate={onNavigate} />
        </p>
      )}
      {question.other_use_count > 0 && (
        <p className="status-box-text">
          Not changed: {plural(question.other_use_count, 'week')} in labs of other teachers.
        </p>
      )}
    </div>
  );
};

/** Asks for the week, without the weeks that already have the question. */
const AddToWeek: React.FC<{
  question: BankQuestion;
  labs: FilterOption[];
  onClose: () => void;
  onPick: (labId: number, weekId: number, name: string) => void;
}> = ({ question, labs, onClose, onPick }) => {
  const { data: weeks, error } = useTeacherWeeks();
  const title = `Add "${question.title}"`;
  if (!weeks) {
    return (
      <Modal title={title} onClose={onClose}>
        {error ? <ErrorAlert message={error} /> : <p className="loading-text">Loading weeks...</p>}
      </Modal>
    );
  }
  const usedIds = new Set(question.uses.map((use) => use.week_id));
  return (
    <LabPicker
      title={title}
      labs={labs}
      weekLabel="Week or CAT"
      noWeeksText="This lab has no other week for this question. Create a week first."
      weeksOf={(labId) =>
        weeks
          .filter((week) => week.lab_id === labId && !usedIds.has(week.id))
          .map((week) => ({
            value: String(week.id),
            label: `${formatWeekName(week)} · ${week.title}`,
          }))
      }
      onClose={onClose}
      onPick={(labId, weekId) => {
        const week = weeks.find((item) => item.id === weekId);
        if (week) onPick(labId, week.id, placeName(week));
      }}
    />
  );
};

const QuestionRow: React.FC<{
  question: BankQuestion;
  isBusy: boolean;
  canAdd: boolean;
  onAdd: () => void;
  onCopy: () => void;
  onDelete: () => void;
  onNavigate: (path: string) => void;
}> = ({ question, isBusy, canAdd, onAdd, onCopy, onDelete, onNavigate }) => {
  const editPath = `${BANK}/${question.id}`;
  const more = question.uses.length - MAX_SHOWN_USES;
  return (
    <div className="question-row">
      <div className="question-row-main">
        <div className="lab-list-main">
          <div className="lab-list-title-row">
            <button
              type="button"
              className="link-button table-link bank-title"
              onClick={() => onNavigate(editPath)}
            >
              {question.title}
            </button>
            {question.pending_test_count > 0 && (
              <span className="status-pill status-pill-info">
                {question.pending_test_count} to review
              </span>
            )}
          </div>
          <span className="bank-note">
            {plural(question.sample_count, 'sample')} &middot;{' '}
            {plural(question.hidden_test_count, 'hidden test')} &middot;{' '}
            {question.has_solution ? 'Source code added' : 'No source code'} &middot; Version{' '}
            {question.version} &middot; Created {formatDate(question.created_at)}
          </span>
          <span className="bank-note">
            {question.uses.length === 0 ? (
              'Not used in a week yet'
            ) : (
              <>
                Used in{' '}
                <UseLinks
                  uses={question.uses.slice(0, MAX_SHOWN_USES)}
                  onNavigate={onNavigate}
                />
                {more > 0 && ` and ${more} more`}
              </>
            )}
          </span>
        </div>
      </div>
      <div className="question-row-actions">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={isBusy || !canAdd}
          title={canAdd ? undefined : 'Create a lab first'}
          onClick={onAdd}
        >
          Add to Week
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={isBusy}
          onClick={() => onNavigate(`${editPath}/tests`)}
        >
          Test Cases
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={isBusy}
          onClick={() => onNavigate(editPath)}
        >
          Edit
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm btn-square"
          disabled={isBusy}
          title="Make a copy"
          aria-label={`Make a copy of ${question.title}`}
          onClick={onCopy}
        >
          <Copy size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="btn btn-danger-outline btn-sm btn-square"
          disabled={isBusy}
          title="Delete"
          aria-label={`Delete ${question.title}`}
          onClick={onDelete}
        >
          <Trash2 size={14} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};

/** All questions the teacher made, also those that are not in a week. */
export const TeacherQuestionBank: React.FC<{
  labs: FilterOption[];
  onNavigate: (path: string) => void;
}> = ({ labs, onNavigate }) => {
  const { data, error, reload } = useLoaded(
    getOwnQuestionsApi,
    'Unable to load your questions.',
    'teacher-questions'
  );
  const [search, setSearch] = useState('');
  const [labId, setLabId] = useState('');
  const [show, setShow] = useState('');
  const [adding, setAdding] = useState<BankQuestion | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<{ text: string } | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const [notice, setNotice] = useState<{ text: string; path?: string } | null>(null);

  // The message is above the list. The clicked button can be far below it.
  useEffect(() => {
    if (actionError) errorRef.current?.scrollIntoView({ block: 'nearest' });
  }, [actionError]);

  const isShown = SHOW_OPTIONS.find((option) => option.value === show)?.matches;
  const questions = data?.filter(
    (question) =>
      (!labId || question.uses.some((use) => use.lab_id === Number(labId))) &&
      (!isShown || isShown(question)) &&
      matchesSearch(search, [
        question.title,
        ...question.uses.flatMap((use) => [placeName(use), use.week_title]),
      ])
  );

  const clearMessages = () => {
    setActionError(null);
    setNotice(null);
  };

  const runAction = async (id: number, action: () => Promise<void>, failure: string) => {
    clearMessages();
    setBusyId(id);
    try {
      await action();
    } catch (err) {
      setActionError({ text: extractApiError(err, failure) });
    } finally {
      setBusyId(null);
    }
  };

  const handleAdd = (question: BankQuestion, lab: number, week: number, name: string) => {
    setAdding(null);
    void runAction(
      question.id,
      async () => {
        await attachQuestionsApi(lab, week, [question.question_id]);
        setNotice({
          text: `"${question.title}" was added to ${name}.`,
          path: `/teacher/labs/${lab}/weeks/${week}/questions`,
        });
        reload();
      },
      'Could not add the question.'
    );
  };

  const handleCopy = (question: BankQuestion) =>
    runAction(
      question.id,
      async () => {
        const copy = await copyBankQuestionApi(question.id);
        onNavigate(`${BANK}/${copy.id}`);
      },
      'Could not copy the question.'
    );

  const handleDelete = async (question: BankQuestion) => {
    clearMessages();
    if (question.uses.length > 0) {
      const places = question.uses.map(placeName).join(', ');
      setActionError({
        text: `"${question.title}" is used in ${places}. Remove it from there before you delete it.`,
      });
      return;
    }
    const isConfirmed = await confirmAction({
      title: `Delete "${question.title}"?`,
      message: 'Its source code and test cases are deleted too. It cannot be undone.',
      confirmLabel: 'Delete Question',
      isDanger: true,
    });
    if (!isConfirmed) return;
    await runAction(
      question.id,
      async () => {
        await deleteBankQuestionApi(question.id);
        setNotice({ text: `"${question.title}" was deleted.` });
        reload();
      },
      'Could not delete the question.'
    );
  };

  const createButton = (
    <button
      type="button"
      className="btn btn-primary"
      onClick={() => onNavigate(`${BANK}/new`)}
    >
      + Create Question
    </button>
  );

  return (
    <section className="portal-section">
      <div className="section-header section-header-row">
        <div>
          <h1>Question Bank</h1>
          <p>All questions you made. Edit them here, or add them to a week or CAT.</p>
        </div>
        <div className="header-actions">
          <RefreshButton onClick={reload} />
          {createButton}
        </div>
      </div>

      <ErrorAlert message={error} />

      {!data || !questions ? (
        !error && <p className="loading-text">Loading questions...</p>
      ) : (
        <>
          {data.length > 0 && (
            <>
              <div className="filter-bar">
                <SearchField
                  label="Search"
                  placeholder="Title, lab or week"
                  value={search}
                  onChange={setSearch}
                />
                <FilterSelect
                  id="bank-lab"
                  label="Lab"
                  allLabel="All labs"
                  value={labId}
                  options={labOptions(data.flatMap((question) => question.uses))}
                  onChange={setLabId}
                />
                <FilterSelect
                  id="bank-show"
                  label="Show"
                  allLabel="All questions"
                  value={show}
                  options={SHOW_OPTIONS}
                  onChange={setShow}
                />
              </div>
              <p className="table-note" role="status">
                {questions.length} of {plural(data.length, 'question')}
              </p>
            </>
          )}

          <div ref={errorRef}>
            <ErrorAlert message={actionError?.text ?? null} />
          </div>
          {notice && (
            <div className="alert alert-success" role="status">
              {notice.text}{' '}
              {notice.path && (
                <button
                  type="button"
                  className="link-button"
                  onClick={() => onNavigate(notice.path!)}
                >
                  Open it there
                </button>
              )}
            </div>
          )}

          {data.length === 0 ? (
            <div className="status-box empty-state-box">
              <p className="status-box-title">No questions yet</p>
              <p className="status-box-text">
                Questions you create here or in a week are listed on this page.
              </p>
            </div>
          ) : questions.length === 0 ? (
            <EmptyBox>Nothing matches these filters.</EmptyBox>
          ) : (
            <div className="lab-list">
              {questions.map((question) => (
                <QuestionRow
                  key={question.id}
                  question={question}
                  isBusy={busyId === question.id}
                  canAdd={labs.length > 0}
                  onAdd={() => setAdding(question)}
                  onCopy={() => void handleCopy(question)}
                  onDelete={() => void handleDelete(question)}
                  onNavigate={onNavigate}
                />
              ))}
            </div>
          )}
        </>
      )}

      {adding && (
        <AddToWeek
          question={adding}
          labs={labs}
          onClose={() => setAdding(null)}
          onPick={(lab, week, name) => handleAdd(adding, lab, week, name)}
        />
      )}
    </section>
  );
};

const useBankQuestion = (id: number) => {
  const load = useCallback(() => getBankQuestionApi(id), [id]);
  return useLoaded(load, 'Unable to load this question.');
};

/** Creates a question that is not in a week yet, or edits one the teacher made. */
export const BankQuestionFormPage: React.FC<{
  questionId: number | null;
  onNavigate: (path: string) => void;
}> = ({ questionId, onNavigate }) =>
  questionId === null ? (
    <QuestionForm question={null} onNavigate={onNavigate} />
  ) : (
    <EditQuestion questionId={questionId} onNavigate={onNavigate} />
  );

const EditQuestion: React.FC<{
  questionId: number;
  onNavigate: (path: string) => void;
}> = ({ questionId, onNavigate }) => {
  const { data, error } = useBankQuestion(questionId);
  return data ? (
    <QuestionForm key={data.id} question={data} onNavigate={onNavigate} />
  ) : (
    <section className="portal-section">
      <BackLink onClick={() => onNavigate(BANK)}>Question Bank</BackLink>
      {error ? <ErrorAlert message={error} /> : <p className="loading-text">Loading...</p>}
    </section>
  );
};

const QuestionForm: React.FC<{
  question: BankQuestionDetail | null;
  onNavigate: (path: string) => void;
}> = ({ question, onNavigate }) => {
  const [fields, setFields] = useState(() =>
    question ? toQuestionFields(question) : EMPTY_QUESTION
  );
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (continueToTests: boolean) => {
    const problem = validateQuestionFields(fields);
    setError(problem);
    if (problem) return;

    setIsSaving(true);
    try {
      const request = toQuestionRequest(fields);
      const saved = question
        ? await updateBankQuestionApi(question.id, request)
        : await createBankQuestionApi(request);
      onNavigate(continueToTests ? `${BANK}/${saved.id}/tests` : BANK);
    } catch (err) {
      setError(extractApiError(err, 'Could not save question.'));
      setIsSaving(false);
    }
  };

  return (
    <section className="portal-section">
      <BackLink onClick={() => onNavigate(BANK)}>Question Bank</BackLink>

      <div className="section-header">
        <h1>{question ? 'Edit Question' : 'Create Question'}</h1>
        {!question && <p>You can add it to a week or CAT after you save it.</p>}
      </div>

      <QuestionSteps
        current={1}
        onTests={question ? () => onNavigate(`${BANK}/${question.id}/tests`) : undefined}
      />

      {question && <ReachNote question={question} onNavigate={onNavigate} />}
      <ErrorAlert message={error} />

      <form
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit(false);
        }}
      >
        <QuestionFields value={fields} disabled={isSaving} onChange={setFields} />
        <div className="form-actions-between">
          <button type="submit" className="btn btn-primary" disabled={isSaving}>
            {isSaving ? 'Saving...' : 'Save'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={isSaving}
            onClick={() => void handleSubmit(true)}
          >
            {isSaving ? 'Saving...' : 'Save & Add Source Code'}
          </button>
        </div>
      </form>
    </section>
  );
};

/** Source code and test cases of a question, before or after it is in a week. */
export const BankQuestionTestsPage: React.FC<{
  questionId: number;
  onNavigate: (path: string) => void;
}> = ({ questionId, onNavigate }) => {
  const { data } = useBankQuestion(questionId);
  return (
    <TeacherTestGenerationPage
      apiPath={bankQuestionPath(questionId)}
      detailsPath={`${BANK}/${questionId}`}
      backPath={BANK}
      backLabel="Question Bank"
      onNavigate={onNavigate}
    >
      {data && <ReachNote question={data} onNavigate={onNavigate} />}
    </TeacherTestGenerationPage>
  );
};
