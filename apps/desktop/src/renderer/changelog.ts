import markdown from '../../CHANGELOG.md?raw';
import { desktopVersion } from '../shared/version.ts';
import { changelogSection } from './changelog-section.ts';

export const completeChangelog = markdown;

export const currentChangelog = changelogSection(markdown, desktopVersion);
