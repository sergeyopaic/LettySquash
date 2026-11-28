import { ModalFocusOrigin } from './modalFocusContext';
import React, { useContext, useEffect, useRef } from 'react';

const overlays: HTMLElement[] = [];
let previousBodyOverflow = '';
const syncStack = () => {
  const top = overlays.at(-1);
  for (const overlay of overlays) {
    const hidden = overlay !== top && !!top && !overlay.contains(top);
    overlay.inert = hidden;
    if (hidden) overlay.setAttribute('aria-hidden', 'true');
    else overlay.removeAttribute('aria-hidden');
  }
};
const focusable = (root: HTMLElement): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>(
  'button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
)).filter(element => element.tabIndex >= 0 && !element.closest('[hidden], [inert]')
  && getComputedStyle(element).visibility !== 'hidden' && element.getClientRects().length > 0);

interface ModalOverlayProps extends React.HTMLAttributes<HTMLDivElement> {
  label: string;
  onClose?: () => void;
}

/** The topmost overlay owns focus and Escape. Nested dialogs restore their trigger. */
export const ModalOverlay: React.FC<ModalOverlayProps> = ({ label, onClose, className, children, ...props }) => {
  const root = useRef<HTMLDivElement>(null);
  const inheritedTrigger = useContext(ModalFocusOrigin);
  const trigger = useRef(inheritedTrigger === undefined ? (document.activeElement instanceof HTMLElement ? document.activeElement : null) : inheritedTrigger);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const element = root.current!;
    const returnFocus = trigger.current;
    if (overlays.length === 0) {
      previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    overlays.push(element);
    syncStack();
    const isTop = () => overlays.at(-1) === element;
    const focusFirst = () => (focusable(element)[0] ?? element).focus();
    if (!element.contains(document.activeElement)) focusFirst();
    const keydown = (event: KeyboardEvent) => {
      if (!isTop()) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        close.current?.();
      } else if (event.key === 'Tab') {
        const targets = focusable(element);
        if (!targets.length) { event.preventDefault(); element.focus(); return; }
        const first = targets[0]; const last = targets.at(-1)!;
        if (!element.contains(document.activeElement) || (event.shiftKey && document.activeElement === first)) {
          event.preventDefault(); (event.shiftKey ? last : first).focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault(); first.focus();
        }
      }
    };
    const focusin = (event: FocusEvent) => {
      if (isTop() && event.target instanceof Node && !element.contains(event.target)) focusFirst();
    };
    window.addEventListener('keydown', keydown, true);
    document.addEventListener('focusin', focusin, true);
    return () => {
      window.removeEventListener('keydown', keydown, true);
      document.removeEventListener('focusin', focusin, true);
      const index = overlays.indexOf(element);
      if (index >= 0) overlays.splice(index, 1);
      syncStack();
      if (!overlays.length) document.body.style.overflow = previousBodyOverflow;
      if (returnFocus?.isConnected) returnFocus.focus();
    };
  }, []);
  return <div {...props} ref={root} className={`letty-modal ${className ?? ''}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>{children}</div>;
};
