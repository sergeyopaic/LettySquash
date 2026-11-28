import React, { StrictMode } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SingleTabGuard } from '../src/components/SingleTabGuard';

const original = Object.getOwnPropertyDescriptor(navigator, 'locks');
const setLocks = (locks: unknown) => Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
afterEach(() => {
  cleanup();
  if (original) Object.defineProperty(navigator, 'locks', original);
  else Reflect.deleteProperty(navigator, 'locks');
});

it('mounts the app only after acquiring the lock and releases it on unmount', async () => {
  let released = false;
  setLocks({ request: vi.fn(async (_name, _options, callback) => {
    await callback({ name: 'editor' });
    released = true;
  }) });
  const view = render(<SingleTabGuard><div>Scorekeeper</div></SingleTabGuard>);
  await view.findByText('Scorekeeper');
  expect(released).toBe(false);
  view.unmount();
  await waitFor(() => expect(released).toBe(true));
});

it('does not mount storage writers when another tab owns the lock', async () => {
  const mount = vi.fn();
  const Writers = () => { mount(); return <div>Scorekeeper</div>; };
  setLocks({ request: vi.fn(async (_name, _options, callback) => callback(null)) });
  const view = render(<SingleTabGuard><Writers /></SingleTabGuard>);
  await view.findByText('Letty is open in another tab');
  expect(mount).not.toHaveBeenCalled();
});

it('retries and mounts fresh app state after the first tab closes', async () => {
  let available = false;
  setLocks({ request: vi.fn(async (_name, _options, callback) => callback(available ? {} : null)) });
  const view = render(<SingleTabGuard><div>Fresh scorekeeper</div></SingleTabGuard>);
  await view.findByText('Letty is open in another tab');
  available = true;
  fireEvent.click(view.getByRole('button', { name: 'Check again' }));
  await view.findByText('Fresh scorekeeper');
});

it('handles missing browser support without mounting unprotected writers', async () => {
  setLocks(undefined);
  const view = render(<SingleTabGuard><div>Scorekeeper</div></SingleTabGuard>);
  await view.findByText('Unable to open Letty safely');
  expect(view.queryByText('Scorekeeper')).toBeNull();
});

it('handles a denied lock request and supports React StrictMode cleanup', async () => {
  setLocks({ request: vi.fn(async () => { throw new DOMException('Denied', 'SecurityError'); }) });
  const view = render(<StrictMode><SingleTabGuard><div>Scorekeeper</div></SingleTabGuard></StrictMode>);
  await view.findByText('Unable to open Letty safely');
  expect(view.queryByText('Scorekeeper')).toBeNull();
  expect(view.getByRole('button', { name: 'Check again' })).toBeTruthy();
});
