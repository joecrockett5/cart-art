// Keyboard handling for the cart grid (.claude/rules/web.md): a pure mapping from a key event to an action, so the
// grid component stays thin and the rules are tested on their own.

export type GridAction =
  | { type: 'focus'; index: number; extend: boolean }
  | { type: 'toggle'; index: number }
  | { type: 'range'; index: number }
  | { type: 'open'; index: number }
  | { type: 'selectAll' }
  | { type: 'selectNone' };

export interface KeyLike {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

/**
 * - Arrows move focus by one card or one row; Home/End to the first/last; PageUp/PageDown by `pageRows` rows.
 * - Shift+arrow (and Shift+Home/End/Page) moves and extends the selection from the anchor.
 * - Space toggles; Shift+Space selects the range from the anchor.
 * - Enter opens the editor.
 * - Ctrl/Cmd+A selects every visible cart; Escape clears the selection.
 */
export function gridKey(
  e: KeyLike,
  index: number,
  count: number,
  columns: number,
  pageRows: number,
): GridAction | null {
  if (count === 0) return null;
  const mod = e.ctrlKey || e.metaKey;
  if (e.altKey) return null;
  if (mod && !e.shiftKey && (e.key === 'a' || e.key === 'A')) return { type: 'selectAll' };
  if (mod) return null;
  const at = Math.min(Math.max(index, 0), count - 1);
  const cols = Math.max(1, columns);
  const move = (to: number): GridAction => ({
    type: 'focus',
    index: Math.min(count - 1, Math.max(0, to)),
    extend: e.shiftKey,
  });
  switch (e.key) {
    case 'ArrowRight':
      return move(at + 1);
    case 'ArrowLeft':
      return move(at - 1);
    case 'ArrowDown':
      return at + cols < count || Math.floor(at / cols) < Math.floor((count - 1) / cols)
        ? move(Math.min(at + cols, count - 1))
        : move(at);
    case 'ArrowUp':
      return move(at - cols >= 0 ? at - cols : at);
    case 'Home':
      return move(0);
    case 'End':
      return move(count - 1);
    case 'PageDown':
      return move(at + cols * Math.max(1, pageRows));
    case 'PageUp':
      return move(at - cols * Math.max(1, pageRows));
    case ' ':
    case 'Spacebar':
      return e.shiftKey ? { type: 'range', index: at } : { type: 'toggle', index: at };
    case 'Enter':
      return e.shiftKey ? null : { type: 'open', index: at };
    case 'Escape':
      return { type: 'selectNone' };
    default:
      return null;
  }
}
