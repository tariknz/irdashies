import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export function checkDiscordRelease(text: string, tag: string): string[] {
  const errors: string[] = [];
  if (text.length > 2000)
    errors.push('Discord posts are limited to 2000 characters.');
  const url = 'https://github.com/tariknz/irdashies/releases/tag/' + tag;
  if (text.trimEnd().split(/\s+/).at(-1) !== url)
    errors.push('End the post with the release URL for ' + tag + '.');

  const lines = text.replace(/https?:\/\/\S+/g, '').split(/\r?\n/);
  let credits: 'section' | 'namesOnly' | undefined;
  let paragraphHasCredit = false;
  let paragraphHasMaintainer = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    const hasMaintainer = /\b(?:tarik|tariknz)\b/i.test(line);
    const title = line.replace(/^#{1,6}\s+/, '');
    const headingText = title.replace(/^\*\*([^*]+)\*\*:?$/, '$1');
    const creditHeading =
      /^(?:contributors?|credits|thanks|acknowledg(?:e)?ments):?$/i.test(
        headingText
      );
    const markdownHeading = title !== line;
    const boldLabel =
      headingText !== title && !hasMaintainer && !headingText.includes('@');
    if (creditHeading || markdownHeading) {
      credits = creditHeading ? 'section' : undefined;
    } else if (boldLabel && (credits || paragraphHasCredit)) {
      credits = 'namesOnly';
    } else if (
      credits === 'namesOnly' &&
      line &&
      !/^(?:[-*+]\s+)?\S+$/.test(line)
    ) {
      credits = undefined;
    }
    if (!line || creditHeading || markdownHeading || boldLabel) {
      paragraphHasCredit = false;
      paragraphHasMaintainer = false;
    }
    paragraphHasCredit ||=
      /\b(thank(?:s| you)?|welcom(?:e|ing)|credit(?:s|ed)?|contributors?|shout.?out)\b/i.test(
        line
      );
    paragraphHasMaintainer ||= hasMaintainer;
    if ((credits || paragraphHasCredit) && paragraphHasMaintainer) {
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
