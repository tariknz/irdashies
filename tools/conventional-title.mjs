import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const conventionalTitle =
  /^(?:feat|fix|perf|refactor|docs|test|build|ci|chore|style|revert)(?:\([^)]+\))?!?: \S/;

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [subject] = (await readFile(process.argv[2], 'utf8')).split(/\r?\n/);
  if (
    !conventionalTitle.test(subject) &&
    !/^(?:Merge |Revert "|(?:fixup|squash|amend)! )/.test(subject)
  ) {
    process.stderr.write(
      'Start the commit subject with a conventional type and description.\n'
    );
    process.exitCode = 1;
  }
}
