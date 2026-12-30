/**
 * 불변 스냅샷 기반 Undo / Redo 히스토리 스택.
 */

export class HistoryStack<T> {
  private readonly past: T[] = [];
  private present: T;
  private readonly future: T[] = [];
  private readonly maxDepth: number;

  constructor(initialState: T, maxDepth = 100) {
    if (!Number.isInteger(maxDepth) || maxDepth < 1) {
      throw new Error(`maxDepth는 1 이상의 정수여야 합니다: ${maxDepth}`);
    }
    this.present = structuredClone(initialState);
    this.maxDepth = maxDepth;
  }

  get current(): T {
    return structuredClone(this.present);
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  get undoCount(): number {
    return this.past.length;
  }

  get redoCount(): number {
    return this.future.length;
  }

  push(nextState: T): void {
    this.past.push(structuredClone(this.present));
    if (this.past.length > this.maxDepth) {
      this.past.shift();
    }
    this.present = structuredClone(nextState);
    this.future.length = 0;
  }

  replaceCurrent(nextState: T): void {
    this.present = structuredClone(nextState);
  }

  undo(): T | null {
    const previous = this.past.pop();
    if (previous === undefined) return null;
    this.future.push(structuredClone(this.present));
    this.present = previous;
    return this.current;
  }

  redo(): T | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(structuredClone(this.present));
    this.present = next;
    return this.current;
  }

  reset(initialState: T): void {
    this.past.length = 0;
    this.future.length = 0;
    this.present = structuredClone(initialState);
  }
}
