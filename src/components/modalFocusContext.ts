import { createContext } from 'react';

// A loading panel and the dialog replacing it share the original opener.
export const ModalFocusOrigin = createContext<HTMLElement | null | undefined>(undefined);
