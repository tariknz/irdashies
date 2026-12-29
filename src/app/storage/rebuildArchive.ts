import * as fs from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomically } from './atomicFile';

const pending = new Map<string, Promise<void>>();
export async function serializeRebuild(
  file: string,
  update: () => Promise<void>,
  batch?: RebuildBatch
) {
  const previous = pending.get(file) ?? Promise.resolve();
  const operation = previous.catch(() => undefined).then(update);
  const held = batch
    ? operation.then(
        () => batch.finished.promise,
        () => batch.finished.promise
      )
    : operation;
  pending.set(file, held);
  const release = () => {
    if (pending.get(file) === held) pending.delete(file);
  };
  void held.then(release, release);
  await operation;
}

// Hold the per-file queues and paused writers until every archive is durable.
export class RebuildBatch {
  readonly finished = Promise.withResolvers<undefined>();
  private readonly entries: {
    file: string;
    payload: string;
    publish: () => void;
    valid: () => boolean;
  }[] = [];
  private readonly releases: (() => void)[] = [];
  hold(release: () => void) {
    this.releases.push(release);
  }
  stage(
    file: string,
    payload: string,
    publish: () => void = () => undefined,
    valid = () => true
  ) {
    this.entries.push({ file, payload, publish, valid });
  }
  async commit(active = () => true) {
    const undo: (() => Promise<void>)[] = [];
    const check = () => {
      if (!active() || this.entries.some((entry) => !entry.valid()))
        throw new Error('Archive changed during rebuild');
    };
    try {
      for (const { file, payload } of this.entries) {
        check();
        await fs.mkdir(path.dirname(file), { recursive: true });
        const before = await fs
          .readFile(file, 'utf8')
          .catch((err: NodeJS.ErrnoException) => {
            if (err.code === 'ENOENT') return null;
            throw err;
          });
        check();
        await writeFileAtomically(file, payload);
        undo.push(() =>
          before === null
            ? fs.rm(file, { force: true })
            : writeFileAtomically(file, before)
        );
      }
      check();
      for (const entry of this.entries) entry.publish();
    } catch (error) {
      const failed = (
        await Promise.allSettled(undo.map((restore) => restore()))
      ).filter((result) => result.status === 'rejected');
      if (failed.length)
        throw new AggregateError(
          [error, ...failed.map((result) => result.reason)],
          'Failed to restore replay archives',
          { cause: error }
        );
      throw error;
    }
  }
  release() {
    for (const resume of this.releases.splice(0)) resume();
    this.finished.resolve(undefined);
  }
}
export async function stageRebuild(
  batch: RebuildBatch | undefined,
  prepare: (target: RebuildBatch) => Promise<void>
) {
  if (batch) return prepare(batch);
  const target = new RebuildBatch();
  try {
    await prepare(target);
    await target.commit();
  } finally {
    target.release();
  }
}
