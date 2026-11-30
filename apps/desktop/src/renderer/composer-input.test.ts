import { expect, it } from 'vite-plus/test';

import { composerIntent } from './composer-input.ts';

it('recognizes a standalone compaction command without attachments', () => {
  expect(composerIntent(' /compact\n', false)).toBe('compact');
  expect(composerIntent('/compact', true)).toBe('send');
  expect(composerIntent('/compact extra text', false)).toBe('send');
  expect(composerIntent('/skill:notes', false)).toBe('send');
  expect(composerIntent(' ', true)).toBe('send');
  expect(composerIntent(' ', false)).toBeUndefined();
});
