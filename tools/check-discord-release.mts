import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export function checkDiscordRelease(text: string, tag: string): string[] {
  const errors: string[] = [];
  if (text.length > 2000)
    errors.push('Discord posts are limited to 2000 characters.');
  const url = 'https://github.com/tariknz/irdashies/releases/tag/' + tag;
  if (text.trimEnd().split(/\s+/).at(-1) !== url)
    errors.push('End the post with the release URL for ' + tag + '.');

  const paragraphs = text.replace(/https?:\/\/\S+/g, '').split(/\r?\n\s*\r?\n/);
  let inCredits = false;
  for (const paragraph of paragraphs) {
    const firstLine = paragraph.trimStart().split(/\r?\n/, 1)[0].trimEnd();
    if (
      /^(?:#{1,6}\s+|\*\*)?(?:contributors?|credits|thanks|acknowledg(?:e)?ments)(?:\*\*)?:?$/i.test(
        firstLine
      )
    ) {
      inCredits = true;
    } else if (/^(?:#{1,6}\s|\*\*[^*]+\*\*:?$)/.test(firstLine)) {
      inCredits = false;
    }
    if (
      (inCredits ||
        /\b(thank(?:s| you)?|welcom(?:e|ing)|credit(?:s|ed)?|contributors?|shout.?out)\b/i.test(
          paragraph
        )) &&
      /\b(?:tarik|tariknz)\b/i.test(paragraph)
    ) {
      errors.push('Omit the maintainer from contributor credits.');
      break;
    }
  }
  return errors;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [, , filename, tag] = process.argv;
  if (!filename || !tag)
    throw new Error(
      'Usage: npm run release-notes:check-discord -- <file> <tag>'
    );
  const errors = checkDiscordRelease(await readFile(filename, 'utf8'), tag);
  if (errors.length) {
    process.stderr.write(errors.join('\n') + '\n');
    process.exitCode = 1;
  }
}
