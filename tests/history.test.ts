import { describe, expect, it } from 'vitest';
import { HistoryStack } from '../src/core/history';

describe('HistoryStack (Undo / Redo)', () => {
  it('supports push, undo, redo and clears redo branch on new push', () => {
    const history = new HistoryStack({ count: 0 });
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);

    history.push({ count: 1 });
    history.push({ count: 2 });
    expect(history.current).toEqual({ count: 2 });
    expect(history.undoCount).toBe(2);

    expect(history.undo()).toEqual({ count: 1 });
    expect(history.canRedo).toBe(true);
    expect(history.redo()).toEqual({ count: 2 });

    history.undo();
    history.push({ count: 99 });
    expect(history.canRedo).toBe(false);
    expect(history.current).toEqual({ count: 99 });
    expect(history.undo()).toEqual({ count: 1 });
  });

  it('prevents external mutation from corrupting stored snapshots', () => {
    const history = new HistoryStack({ items: ['a'] });
    const snapshot = history.current;
    snapshot.items.push('mutated');
    expect(history.current.items).toEqual(['a']);
  });

  it('respects maxDepth limit', () => {
    const history = new HistoryStack({ value: 0 }, 3);
    history.push({ value: 1 });
    history.push({ value: 2 });
    history.push({ value: 3 });
    history.push({ value: 4 });
    expect(history.undoCount).toBe(3);
    expect(history.undo()).toEqual({ value: 3 });
    expect(history.undo()).toEqual({ value: 2 });
    expect(history.undo()).toEqual({ value: 1 });
    expect(history.undo()).toBeNull();
  });
});
