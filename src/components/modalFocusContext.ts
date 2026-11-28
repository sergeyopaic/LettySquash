import { createContext } from 'react';

// A loading panel and the dialog replacing it share the original opener.
export const ModalFocusOrigin = createContext<HTMLElement | null | undefined>(undefined);

let pointerOpener: HTMLElement | null = null;

// Safari does not focus a button on pointer click. Remember the real opener rather
// than relying only on document.activeElement, which may still be the old input.
export const rememberModalPointer = (event: { target: EventTarget | null }): void => {
  pointerOpener = event.target instanceof Element
    ? event.target.closest<HTMLElement>('button, a[href], input, select, textarea, [tabindex], [role="button"]')
      ?? event.target.closest('[data-card-action]')?.querySelector<HTMLElement>('[data-card-keyboard-action]') ?? null : null;
};
export const clearModalPointer = (): void => { pointerOpener = null; };
export const getModalOpener = (): HTMLElement | null => pointerOpener?.isConnected ? pointerOpener
  : document.activeElement instanceof HTMLElement ? document.activeElement : null;
