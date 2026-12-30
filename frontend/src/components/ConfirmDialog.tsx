import { CircleHelp, TriangleAlert } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Modal } from './Modal';

interface ConfirmOptions {
  /** The question, for example "Delete this lab?". */
  title: string;
  /** What happens after a yes. */
  message: string;
  /** The text of the button that says yes. */
  confirmLabel: string;
  /** For actions that remove something or cannot be undone. */
  isDanger?: boolean;
}

type ConfirmRequest = ConfirmOptions & { resolve: (isConfirmed: boolean) => void };

let show = (request: ConfirmRequest): void => request.resolve(false);

/** Asks before an action, in place of window.confirm. The answer is false for Cancel and Escape. */
export const confirmAction = (options: ConfirmOptions): Promise<boolean> =>
  new Promise((resolve) => show({ ...options, resolve }));

/** Shows the questions of confirmAction. It is on the page once, next to the app. */
export const ConfirmHost: React.FC = () => {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);

  useEffect(() => {
    show = setRequest;
  }, []);

  useEffect(() => {
    if (!request) return;
    // The Back button leaves the page that asked, so the question is over.
    const cancel = () => {
      request.resolve(false);
      setRequest(null);
    };
    window.addEventListener('popstate', cancel);
    return () => window.removeEventListener('popstate', cancel);
  }, [request]);

  if (!request) return null;

  const { title, message, confirmLabel, isDanger = false } = request;
  const answer = (isConfirmed: boolean) => {
    request.resolve(isConfirmed);
    setRequest(null);
  };
  const Icon = isDanger ? TriangleAlert : CircleHelp;

  return (
    <Modal title={title} isAlert onClose={() => answer(false)}>
      <div className="confirm-content">
        <span className={`confirm-icon ${isDanger ? 'is-danger' : ''}`} aria-hidden="true">
          <Icon size={20} />
        </span>
        <div className="confirm-text">
          <h2>{title}</h2>
          <p className="pre-wrap-text">{message}</p>
        </div>
      </div>
      {/* Cancel is first, so it has the focus when the question opens. */}
      <div className="confirm-actions">
        <button type="button" className="btn btn-secondary" onClick={() => answer(false)}>
          Cancel
        </button>
        <button
          type="button"
          className={`btn ${isDanger ? 'btn-danger' : 'btn-primary'}`}
          onClick={() => answer(true)}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
};
