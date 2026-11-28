import React from 'react';

/** Existing card toolbars keep their pointer actions; this native action adds keyboard/AT access. */
export const CardKeyboardAction: React.FC<{ label: string; onActivate: () => void; disabled?: boolean }> = ({ label, onActivate, disabled }) => (
  <button type="button" data-card-keyboard-action aria-label={label} disabled={disabled}
    className="absolute inset-0 z-10 rounded-[inherit] pointer-events-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-900 focus-visible:outline-none"
    onClick={event => { event.stopPropagation(); onActivate(); }} />
);
