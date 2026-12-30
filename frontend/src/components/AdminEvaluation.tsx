import React, { useState } from 'react';
import { getExecutionHealthApi } from '../api/client';
import { SCORING_LABELS, ScoringStatus } from '../types/admin';
import { SUPPORTED_LANGUAGES } from '../types/weeklyLab';
import { languageItems, scoringItems, useAdminDashboard } from './AdminDashboard';
import { BarList, count, RefreshButton, StatCard } from './AdminShared';
import { languageName, SubmissionBrowser } from './SubmissionList';
import { ErrorAlert, useLoaded } from './TeacherWeekMarks';

const HINT_PROVIDERS: Record<string, string> = { ollama: 'Ollama', gemini: 'Gemini', groq: 'Groq' };

const StatusRow: React.FC<{ label: string; isOk: boolean; text: string }> = ({
  label,
  isOk,
  text,
}) => (
  <>
    <dt>{label}</dt>
    <dd>
      <span className={`status-pill status-pill-${isOk ? 'published' : 'error'}`}>{text}</span>
    </dd>
  </>
);

/** Scoring results, the state of the code runner and the AI hint settings. */
export const AdminEvaluation: React.FC<{
  scoring: ScoringStatus | null;
  onNavigate: (path: string) => void;
}> = ({ scoring, onNavigate }) => {
  const dashboard = useAdminDashboard();
  const health = useLoaded(getExecutionHealthApi, 'Unable to check the code runner.');
  const [version, setVersion] = useState(0);

  const handleRefresh = () => {
    dashboard.reload();
    health.reload();
    setVersion((v) => v + 1);
  };

  const evaluation = dashboard.data?.evaluation;
  const hints = dashboard.data?.hints;

  return (
    <div className="section-stack">
      <section className="portal-section">
        <div className="section-header section-header-row">
          <div>
            <h1>Evaluation</h1>
            <p>Submitted code is run against the test cases of its question and scored.</p>
          </div>
          <RefreshButton onClick={handleRefresh} />
        </div>
        <ErrorAlert message={dashboard.error} />
        {!evaluation ? (
          !dashboard.error && <p className="loading-text">Loading statistics...</p>
        ) : (
          <div className="stats-grid stats-grid-wide">
            <StatCard label="Submissions" value={count(evaluation.total)} />
            <StatCard label="Scored" value={count(evaluation.done)} />
            <StatCard label="Waiting to be scored" value={count(evaluation.pending)} />
            <StatCard
              label="Scoring failed"
              value={count(evaluation.failed)}
              note={
                evaluation.failed > 0 ? 'A teacher can score them again on the Tests page' : undefined
              }
            />
            <StatCard
              label="Average score"
              value={evaluation.average_percent === null ? '—' : `${evaluation.average_percent}%`}
              note="of the scored submissions"
            />
          </div>
        )}
      </section>

      <div className="dashboard-charts dashboard-charts-even">
        <section className="portal-section section-stack">
          <div className="subsection">
            <h2 className="subsection-title">Scoring of all submissions</h2>
            {evaluation && <BarList items={scoringItems(evaluation)} unit="submissions" />}
            <p className="muted-text">
              &ldquo;{SCORING_LABELS.unscored}&rdquo; means the question had no approved test cases
              when the code was submitted.
            </p>
          </div>
          {evaluation && evaluation.total > 0 && (
            <div className="subsection">
              <h2 className="subsection-title">Languages</h2>
              <BarList items={languageItems(evaluation.by_language)} unit="submissions" />
            </div>
          )}
        </section>
        <section className="portal-section section-stack">
          <div className="subsection">
            <h2 className="subsection-title">Code runner</h2>
            <ErrorAlert message={health.error} />
            {!health.data ? (
              !health.error && <p className="loading-text">Checking the code runner...</p>
            ) : (
              <dl className="detail-list">
                <StatusRow
                  label="Docker"
                  isOk={health.data.docker_reachable}
                  text={health.data.docker_reachable ? 'Running' : 'Not reachable'}
                />
                {/* Without Docker nobody knows which language images exist. */}
                {health.data.docker_reachable &&
                  SUPPORTED_LANGUAGES.map((name) => (
                    <StatusRow
                      key={name}
                      label={languageName(name)}
                      isOk={health.data!.images[name]}
                      text={health.data!.images[name] ? 'Ready' : 'Image missing'}
                    />
                  ))}
              </dl>
            )}
            {health.data && !health.data.docker_reachable && (
              <p className="muted-text">
                Code cannot be run or scored until Docker is started on the server.
              </p>
            )}
          </div>
          {dashboard.data && hints && (
            <div className="subsection">
              <h2 className="subsection-title">AI hints</h2>
              <dl className="detail-list">
                <dt>Provider</dt>
                <dd>{HINT_PROVIDERS[hints.provider] ?? hints.provider}</dd>
                <dt>Model</dt>
                <dd>{hints.model || 'Not set'}</dd>
                <dt>Turned on in</dt>
                <dd>
                  {hints.enabled_assignments} of {dashboard.data.published_assignments} published
                  assignments
                </dd>
              </dl>
              <p className="muted-text">
                Hints are always off during a CAT. The system does not record how often hints are
                used.
              </p>
            </div>
          )}
        </section>
      </div>

      <section className="portal-section subsection">
        <h2 className="subsection-title">Submissions</h2>
        <SubmissionBrowser
          area="admin"
          scoring={scoring}
          path="/admin/evaluation"
          version={version}
          onNavigate={onNavigate}
        />
      </section>
    </div>
  );
};
