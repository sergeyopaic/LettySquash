import type { Page } from '@playwright/test';
import { demoStorage } from '../fixtures/seed';

/** Loads sample records before the app starts, without overwriting later changes. */
export const seedDemo = (page: Page) => page.addInitScript(({ key, value }) => {
  if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
}, demoStorage());
