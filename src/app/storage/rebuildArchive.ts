import * as fs from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomically } from './atomicFile';

// Display loaders may recover from corrupt files. A rebuild must never use
// that fallback as the starting point for a replacement file.
export async function readForRebuild(file: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

const pending = new Map<string, Promise<void>>();
export async function serializeRebuild(
  file: string,
  update: () => Promise<void>
) {
  const previous = pending.get(file) ?? Promise.resolve();
  const operation = previous.catch(() => undefined).then(update);
  pending.set(file, operation);
  try {
    await operation;
  } finally {
    if (pending.get(file) === operation) pending.delete(file);
  }
}

export async function writeRebuild(file: string, data: unknown) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await writeFileAtomically(file, JSON.stringify(data));
}
