// The dialog's key handling is live from the moment it is rendered, before the next paint runs Preact's effects.

import { render } from 'preact';
import { afterEach, expect, it, vi } from 'vitest';
import { Dialog } from './Dialog';

let root: HTMLDivElement | undefined;

afterEach(() => {
  if (root) render(null, root);
  root?.remove();
  root = undefined;
});

it('closes on an Escape pressed straight after it opens', () => {
  root = document.createElement('div');
  document.body.append(root);
  const onClose = vi.fn();
  // No act(): only the commit and its layout effects have run, as when a key arrives before the next frame.
  render(
    <Dialog title="Edit" onClose={onClose}>
      <button type="button">Inside</button>
    </Dialog>,
    root,
  );
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  expect(onClose).toHaveBeenCalledTimes(1);
});
