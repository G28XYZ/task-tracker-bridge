import { Injectable } from '@nestjs/common';

@Injectable()
export class KeyedMutex {
  private readonly tails = new Map<string, Promise<void>>();

  public async runExclusive<T>(keys: readonly string[], operation: () => Promise<T>): Promise<T> {
    const uniqueKeys = [...new Set(keys)].sort();
    const releases: Array<() => void> = [];
    const waits: Promise<void>[] = [];

    for (const key of uniqueKeys) {
      const previous = this.tails.get(key) ?? Promise.resolve();
      waits.push(previous);
      let release!: () => void;
      const next = new Promise<void>((resolve) => { release = resolve; });
      const tail = previous.then(() => next);
      this.tails.set(key, tail);
      releases.push(() => {
        release();
        if (this.tails.get(key) === tail) this.tails.delete(key);
      });
    }

    await Promise.all(waits);
    try {
      return await operation();
    } finally {
      for (const release of releases.reverse()) release();
    }
  }
}
