import { setTimeout as delay } from 'node:timers/promises';

import { net } from 'electron';
import { z } from 'zod';

import type { openAppSettings } from './app-settings.ts';
import { selectLatestRelease } from './releases.ts';
import type { DesktopRelease } from './releases.ts';

const releasesUrl = 'https://api.github.com/repos/elysion-labs/herald/releases';
const releaseList = z.array(z.unknown());
const startupDelayMs = 4000;
const requestTimeoutMs = 10000;

export type UpdateResult =
  | { status: 'available'; release: DesktopRelease }
  | { status: 'skipped'; version: string }
  | { status: 'latest' }
  | { status: 'failed' };

async function fetchLatestRelease(currentVersion: string) {
  const signal = AbortSignal.timeout(requestTimeoutMs);
  const releases: unknown[] = [];

  for (let page = 1; ; page++) {
    const response = await net.fetch(`${releasesUrl}?per_page=100&page=${page}`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal,
      credentials: 'omit',
    });

    if (!response.ok) {
      throw new Error(`GitHub Releases HTTP ${response.status}`);
    }

    releases.push(...releaseList.parse(await response.json()));

    if (!response.headers.get('link')?.includes('rel="next"')) {
      return selectLatestRelease(releases, currentVersion);
    }
  }
}

export function createUpdateChecker(
  currentVersion: string,
  settings: Pick<ReturnType<typeof openAppSettings>, 'skippedVersions' | 'skipVersion'>,
) {
  type ReleaseLookup = DesktopRelease | undefined | null;
  let inFlight: Promise<ReleaseLookup> | undefined;

  function lookup() {
    inFlight ??= fetchLatestRelease(currentVersion)
      .catch((error: unknown) => {
        console.warn('检查 Herald 更新失败', error);

        return null;
      })
      .finally(() => {
        inFlight = undefined;
      });

    return inFlight;
  }

  const startup = delay(startupDelayMs, undefined, { ref: false }).then(lookup);

  async function result(pending: Promise<ReleaseLookup>): Promise<UpdateResult> {
    const release = await pending;

    if (release === null) {
      return { status: 'failed' };
    }

    if (!release) {
      return { status: 'latest' };
    }

    if (settings.skippedVersions().includes(release.version)) {
      return { status: 'skipped', version: release.version };
    }

    return { status: 'available', release };
  }

  return {
    startup: () => result(startup),
    check: () => result(lookup()),
    skip: settings.skipVersion,
  };
}
