/**
 * An unbounded async queue: producers `push` from callbacks or concurrent
 * tasks, one consumer reads with `for await`. `fail` ends the iteration by
 * throwing, after anything already queued has been read.
 */
export class Channel<T> implements AsyncIterable<T> {
  private readonly items: T[] = []
  private waiting: (() => void) | undefined
  private closed = false
  private error: unknown

  push(item: T): void {
    if (this.closed) return
    this.items.push(item)
    this.wake()
  }

  close(): void {
    this.closed = true
    this.wake()
  }

  fail(error: unknown): void {
    if (this.closed) return
    this.error = error
    this.close()
  }

  private wake(): void {
    this.waiting?.()
    this.waiting = undefined
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<T> {
    for (;;) {
      if (this.items.length > 0) {
        yield this.items.shift() as T
        continue
      }
      if (this.closed) {
        if (this.error !== undefined) throw this.error
        return
      }
      await new Promise<void>((resolve) => {
        this.waiting = resolve
      })
    }
  }
}
