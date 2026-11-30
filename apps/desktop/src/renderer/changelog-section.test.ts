import { describe, expect, it } from 'vite-plus/test';

import { changelogSection } from './changelog-section.ts';

describe('changelogSection', () => {
  const markdown = [
    '# desktop',
    '## 1.0.0-beta.10',
    '### Minor Changes',
    '![版本图片](https://example.com/banner.png)',
    '',
    '```md',
    '## 2.0.0',
    '```',
    '## 1.0.0-beta.1',
    '早期测试版',
  ].join('\r\n');

  it('keeps nested headings, images and fenced examples in the requested section', () => {
    expect(changelogSection(markdown, '1.0.0-beta.10')).toBe(
      '### Minor Changes\n![版本图片](https://example.com/banner.png)\n\n```md\n## 2.0.0\n```',
    );
  });

  it('finds an exact version in the last section', () => {
    expect(changelogSection(markdown, 'v1.0.0-beta.1')).toBe('早期测试版');
    expect(changelogSection(markdown, '2.0.0')).toBeUndefined();
    expect(changelogSection(markdown, '1.0.0')).toBeUndefined();
  });
});
