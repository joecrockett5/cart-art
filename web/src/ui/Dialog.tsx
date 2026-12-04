// Modal dialog with a focus trap (.claude/rules/web.md): Tab cycles inside, Escape closes, focus returns to the
// element that opened it, and everything behind the top dialog is inert.

import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The open dialogs, bottom to top. */
const stack: symbol[] = [];
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function setBackgroundInert(): void {
  const main = document.getElementById('main-content');
  if (main) main.inert = stack.length > 0;
}

export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    // `:disabled` also covers controls inside a disabled <fieldset>, which can't take focus either.
    (el) => !el.matches(':disabled') && !el.closest('[inert]') && el.getAttribute('aria-hidden') !== 'true',
  );
}

export interface DialogProps {
  title: string;
  onClose: () => void;
  children: ComponentChildren;
  /** CSS class for size (e.g. 'dialog-wide'). */
  class?: string;
  /** Short description, read with the title. */
  description?: string;
  /** Escape and the close button are disabled (e.g. while a task that can't be cancelled runs). */
  locked?: boolean;
  /** Hide the header's close button. */
  hideClose?: boolean;
  /** `alertdialog` for confirmations. */
  role?: 'dialog' | 'alertdialog';
}

let nextId = 0;

export function Dialog(props: DialogProps) {
  const ref = useRef<HTMLDivElement>(null);
  const me = useRef(Symbol('dialog'));
  const ids = useRef(`dlg-${++nextId}`);
  const [top, setTop] = useState(true);
  const opener = useRef<HTMLElement | null>(null);
  const onClose = useRef(props.onClose);
  onClose.current = props.onClose;
  const locked = useRef(props.locked);
  locked.current = props.locked;

  useLayoutEffect(() => {
    opener.current = document.activeElement as HTMLElement | null;
    stack.push(me.current);
    setBackgroundInert();
    notify();
    const update = () => setTop(stack[stack.length - 1] === me.current);
    listeners.add(update);
    update();
    const root = ref.current;
    if (root) {
      const first =
        root.querySelector<HTMLElement>('[data-autofocus]') ??
        focusables(root.querySelector('.dialog-body') ?? root)[0];
      (first ?? root).focus();
    }
    return () => {
      listeners.delete(update);
      const i = stack.indexOf(me.current);
      if (i >= 0) stack.splice(i, 1);
      setBackgroundInert();
      notify();
      // Preact can run this cleanup before it re-renders the rest of the page, while the opener is still disabled
      // (e.g. a bulk button during its task): if focus didn't land, try again once the render has settled.
      const back = opener.current;
      if (!back) return;
      if (back.isConnected) back.focus();
      if (document.activeElement !== back) {
        setTimeout(() => {
          const a = document.activeElement;
          if (back.isConnected && (!a || a === document.body)) back.focus();
        });
      }
    };
  }, []);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    root.inert = !top;
  }, [top]);

  // Keys are handled on the document so Escape and the Tab trap still work when focus has fallen to <body>
  // (e.g. after the focused control was removed). A layout effect, so the listener is there as soon as the dialog
  // is: a plain effect waits for the next paint, and an Escape pressed before it was lost.
  useLayoutEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== me.current || e.defaultPrevented) return;
      const root = ref.current;
      if (!root) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!locked.current) onClose.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const list = focusables(root);
      if (list.length === 0) {
        e.preventDefault();
        return;
      }
      const first = list[0]!;
      const last = list[list.length - 1]!;
      const active = document.activeElement;
      if (!active || !root.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && (active === first || active === root)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div
      class="dialog-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && !props.locked && props.onClose()}
    >
      <div
        ref={ref}
        class={`dialog ${props.class ?? ''}`}
        role={props.role ?? 'dialog'}
        aria-modal="true"
        aria-labelledby={`${ids.current}-t`}
        aria-describedby={props.description ? `${ids.current}-d` : undefined}
        tabIndex={-1}
      >
        <header class="dialog-head">
          <h2 id={`${ids.current}-t`}>{props.title}</h2>
          {!props.hideClose && (
            <button
              type="button"
              class="icon-button"
              aria-label="Close"
              title="Close (Esc)"
              disabled={props.locked}
              onClick={() => props.onClose()}
            >
              ×
            </button>
          )}
        </header>
        {props.description && (
          <p id={`${ids.current}-d`} class="dialog-desc">
            {props.description}
          </p>
        )}
        <div class="dialog-body">{props.children}</div>
      </div>
    </div>
  );
}

export interface ConfirmProps {
  title: string;
  message: ComponentChildren;
  confirm: string;
  cancel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog(p: ConfirmProps) {
  return (
    <Dialog title={p.title} onClose={p.onCancel} role="alertdialog" class="dialog-small" hideClose>
      <div class="confirm-message">{p.message}</div>
      <div class="dialog-actions">
        <button type="button" onClick={p.onCancel} data-autofocus>
          {p.cancel ?? 'Cancel'}
        </button>
        <button type="button" class={p.danger ? 'danger' : 'primary'} onClick={p.onConfirm}>
          {p.confirm}
        </button>
      </div>
    </Dialog>
  );
}
