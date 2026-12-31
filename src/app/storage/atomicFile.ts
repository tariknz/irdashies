import fsp from 'node:fs/promises';

let sequence = 0;

export async function writeFileAtomically(
  filePath: string,
  payload: string | Uint8Array
) {
  const temporary = `${filePath}.${process.pid}.${++sequence}.tmp`;
  try {
    await fsp.writeFile(temporary, payload, 'utf8');
    // Node replaces an existing file on Windows too. If a scanner/lock
    // prevents that, fail safely: never unlink the destination to retry.
    await fsp.rename(temporary, filePath);
  } catch (error) {
    await fsp.unlink(temporary).catch(() => undefined);
    throw error;
  }
}
