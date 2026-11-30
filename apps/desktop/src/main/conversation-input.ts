import { ORPCError } from '@orpc/server';

import {
  attachmentBlock,
  isDocumentAttachment,
  isImageAttachment,
  isTextAttachment,
  maxInlineDocumentChars,
  maxTextAttachmentBytes,
} from '../shared/attachments.ts';
import type { Attachment } from '../shared/attachments.ts';
import { documentToMarkdown } from './documents.ts';

/** agent 未命名会话时的兜底标题：去掉技能命令后的首条消息，或第一个附件名。 */
function fallbackTitle(text: string, attachments: readonly Attachment[]) {
  const body = text.replace(/^(?:\/skill:\S+\s*)+/, '');

  return (body || attachments[0]?.name || text).slice(0, 60);
}

interface InputOptions {
  /** 保存转换后的完整文档，返回 agent 可以用 read 工具读取的相对路径。 */
  saveDocument: (name: string, markdown: string) => string;
}

/** 文档转为 Markdown；过长时只内联开头，并告诉 agent 完整内容在哪个文件。 */
async function documentBlock(file: Attachment, buffer: Buffer, { saveDocument }: InputOptions) {
  let markdown: string;

  try {
    markdown = await documentToMarkdown(file.name, buffer);
  } catch (error) {
    console.warn('文档转换失败', error);
    throw new ORPCError('BAD_REQUEST', { message: `无法读取这个文档：${file.name}` });
  }

  if (!markdown) {
    return attachmentBlock(file.name, '（文档没有可读取的文字内容）');
  }

  if (markdown.length <= maxInlineDocumentChars) {
    return attachmentBlock(file.name, markdown);
  }

  const path = saveDocument(file.name, markdown);

  return attachmentBlock(
    file.name,
    [
      markdown.slice(0, maxInlineDocumentChars),
      '',
      `[文档较长，以上是转换为 Markdown 后的前 ${maxInlineDocumentChars} 字，全文共 ${markdown.length} 字。完整内容已保存到 ${path}，需要时用 read 工具分段读取。]`,
    ].join('\n'),
  );
}

/** 图片交给模型原生识别；文本类文件以原文拼进消息；Word、Excel 转为 Markdown；其他类型明确拒绝。 */
export async function prepareConversationInput(
  text: string,
  attachments: readonly Attachment[],
  options: InputOptions,
) {
  const images: { type: 'image'; data: string; mimeType: string }[] = [];
  const blocks: string[] = [];

  for (const file of attachments) {
    if (isImageAttachment(file.mimeType)) {
      images.push({ type: 'image', data: file.data, mimeType: file.mimeType });
      continue;
    }

    const buffer = Buffer.from(file.data, 'base64');

    if (isDocumentAttachment(file.name)) {
      blocks.push(await documentBlock(file, buffer, options));
      continue;
    }

    if (!isTextAttachment(file.name, file.mimeType)) {
      throw new ORPCError('BAD_REQUEST', { message: `暂不支持这个文件类型：${file.name}` });
    }

    if (buffer.byteLength > maxTextAttachmentBytes) {
      throw new ORPCError('BAD_REQUEST', { message: `文本文件超过 512 KB：${file.name}` });
    }

    blocks.push(attachmentBlock(file.name, buffer.toString('utf8')));
  }

  return {
    text: [text, ...blocks].filter(Boolean).join('\n\n'),
    images,
    streamerText: text,
    fallbackTitle: fallbackTitle(text, attachments),
  };
}
