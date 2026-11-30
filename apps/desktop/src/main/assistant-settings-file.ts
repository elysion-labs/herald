import { readFile, writeFile } from 'node:fs/promises';

import {
  createAssistantSettingsFile,
  parseAssistantSettingsFile,
} from '@herald/live-assistant/settings';
import type { AssistantSettings } from '@herald/live-assistant/settings';
import { ORPCError } from '@orpc/server';
import { dialog } from 'electron';
import type { BrowserWindow } from 'electron';

const filters = [{ name: 'JSON 文件', extensions: ['json'] }];

export async function exportAssistantSettings(
  window: BrowserWindow,
  getSettings: () => AssistantSettings,
) {
  const { canceled, filePath } = await dialog.showSaveDialog(window, {
    title: '导出直播助手设置',
    defaultPath: 'herald-assistant-settings.json',
    filters,
  });

  if (canceled || !filePath) {
    return false;
  }

  const file = createAssistantSettingsFile(getSettings());

  try {
    await writeFile(filePath, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
  } catch (error) {
    throw new ORPCError('INTERNAL_SERVER_ERROR', {
      message: '无法写入直播助手设置文件',
      cause: error,
    });
  }

  return true;
}

export async function readAssistantSettingsImport(window: BrowserWindow) {
  const {
    canceled,
    filePaths: [path],
  } = await dialog.showOpenDialog(window, {
    title: '导入直播助手设置',
    properties: ['openFile'],
    filters,
  });

  if (canceled || !path) {
    return null;
  }

  let json: string;

  try {
    json = await readFile(path, 'utf8');
  } catch (error) {
    throw new ORPCError('BAD_REQUEST', { message: '无法读取直播助手设置文件', cause: error });
  }

  try {
    return parseAssistantSettingsFile(json);
  } catch (error) {
    throw new ORPCError('BAD_REQUEST', {
      message: error instanceof Error ? error.message : '直播助手设置文件无效',
      cause: error,
    });
  }
}
