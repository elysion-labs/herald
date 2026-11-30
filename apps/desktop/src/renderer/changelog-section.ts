const versionHeading = /^ {0,3}##[\t ]+v?(\d+\.\d+\.\d+[-+.\w]*)[\t ]*(?:[\t ]+#+[\t ]*)?$/;
const fenceMarker = /^ {0,3}(`{3,}|~{3,})(.*)$/;

export function changelogSection(markdown: string, version: string): string | undefined {
  const lines = markdown.split(/\r?\n/);
  let start = -1;
  let fence: string | undefined;

  for (const [index, line] of lines.entries()) {
    const marker = fenceMarker.exec(line);

    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) {
        fence = undefined;
      }

      continue;
    }

    if (marker) {
      fence = marker[1];
      continue;
    }

    const heading = versionHeading.exec(line)?.[1];

    if (!heading) {
      continue;
    }

    if (start >= 0) {
      return lines.slice(start, index).join('\n').trim();
    }

    if (heading === version.replace(/^v/, '')) {
      start = index + 1;
    }
  }

  return start < 0 ? undefined : lines.slice(start).join('\n').trim();
}
