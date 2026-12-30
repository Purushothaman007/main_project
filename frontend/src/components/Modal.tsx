import React, { useLayoutEffect, useRef } from 'react';

/** Closes with Escape, the Close button, or a click outside. */
export const Modal: React.FC<{
  title: string;
  onClose: () => void;
  /** A question with its own heading and buttons. */
  isAlert?: boolean;
  children: React.ReactNode;
}> = ({ title, onClose, isAlert = false, children }) => {
  const ref = useRef<HTMLDialogElement>(null);

  // Closing it before it leaves the page gives the focus back to the button that opened it.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className={`modal ${isAlert ? 'modal-alert' : ''}`}
      role={isAlert ? 'alertdialog' : undefined}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="modal-body">
        {!isAlert && (
          <div className="modal-header">
            <h2>{title}</h2>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
              Close
            </button>
          </div>
        )}
        {children}
      </div>
    </dialog>
  );
};
