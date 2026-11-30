import { gt, valid } from 'semver';
import { z } from 'zod';

const githubRelease = z.object({
  tag_name: z.string(),
  draft: z.literal(false),
  body: z.string().nullish(),
});

export interface DesktopRelease {
  version: string;
  notes: string;
  url: string;
}

export function selectLatestRelease(releases: readonly unknown[], currentVersion: string) {
  let latest: DesktopRelease | undefined;

  for (const release of releases) {
    const parsed = githubRelease.safeParse(release);

    if (!parsed.success) {
      continue;
    }

    const { tag_name: tag, body } = parsed.data;
    const version = valid(tag);

    if (version && gt(version, latest?.version ?? currentVersion)) {
      latest = {
        version,
        notes: body ?? '',
        url: `https://github.com/elysion-labs/herald/releases/tag/${encodeURIComponent(tag)}`,
      };
    }
  }

  return latest;
}
