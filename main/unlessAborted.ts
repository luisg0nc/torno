/** `work`'s answer, unless the signal aborts first. The work goes on: a quiet build is there for the next asking. */
export function unlessAborted<T>(work: Promise<T>, signal: AbortSignal, words: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => reject(new Error(words))
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}
