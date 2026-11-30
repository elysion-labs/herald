import mammoth from 'mammoth';
import readXlsxFile from 'read-excel-file/node';
import type { CellValue } from 'read-excel-file/node';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

/** 每个工作表最多转换的行列数和单元格长度，超出部分在表格后注明。 */
const sheetLimits = { rows: 500, columns: 40, cell: 200 };

function createTurndown() {
  const service = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
  });

  service.use(gfm);
  // mammoth 会把图片内联成 base64，转成占位文字以免撑爆上下文。
  service.addRule('image', {
    filter: 'img',
    replacement: (_content, node) => {
      const alt = (node as { getAttribute?: (name: string) => string | null }).getAttribute?.(
        'alt',
      );

      return alt ? `[图片：${alt}]` : '[图片]';
    },
  });

  // 单元格里的段落压成一行，否则会把 Markdown 表格拆断。
  service.addRule('cellParagraph', {
    filter: node => node.nodeName === 'P' && /^T[DH]$/.test(node.parentNode?.nodeName ?? ''),
    replacement: content => `${content.trim()} `,
  });

  // 与 GFM 插件的单元格规则一致，只是去掉段落留下的首尾空白。
  service.addRule('tableCell', {
    filter: ['th', 'td'],
    replacement: (content, node) => {
      const first = node.parentNode?.firstChild === node;

      return `${first ? '| ' : ' '}${content.trim()} |`;
    },
  });

  return service;
}

/** Word 表格没有表头标记，GFM 插件只转换有表头的表格，所以把每个表格的第一行当作表头。 */
function headedTables(html: string) {
  return html.replaceAll(
    /<table>(<tbody>)?<tr>([\s\S]*?)<\/tr>/g,
    (_match, body: string | undefined, cells: string) =>
      `<table>${body ?? ''}<tr>${cells.replaceAll(/<td(?=[\s>])/g, '<th').replaceAll('</td>', '</th>')}</tr>`,
  );
}

async function docxToMarkdown(buffer: Buffer) {
  const { value } = await mammoth.convertToHtml({ buffer });

  return createTurndown().turndown(headedTables(value)).trim();
}

function cellText(value: CellValue | null) {
  if (value === null) {
    return '';
  }

  const text =
    value instanceof Date ? value.toISOString().replace(/T00:00:00\.000Z$/, '') : String(value);

  const line = text
    .replaceAll(/\s+/g, ' ')
    .trim()
    .replaceAll('|', String.raw`\|`);

  return line.length > sheetLimits.cell ? `${line.slice(0, sheetLimits.cell)}…` : line;
}

/** 去掉末尾的空行和空列后，把工作表转成 Markdown 表格，第一行作为表头。 */
function sheetToMarkdown(name: string, rows: (CellValue | null)[][]) {
  const filled = rows.filter(row => row.some(cell => cellText(cell) !== ''));
  const width = Math.max(0, ...filled.map(row => row.findLastIndex(cell => cellText(cell)) + 1));

  if (!filled.length || !width) {
    return `## ${name}\n\n（空工作表）`;
  }

  const columns = Math.min(width, sheetLimits.columns);
  const shown = filled.slice(0, sheetLimits.rows + 1);

  const line = (row: (CellValue | null)[]) =>
    `| ${Array.from({ length: columns }, (_, index) => cellText(row[index] ?? null)).join(' | ')} |`;

  const [header, ...body] = shown;

  const notes = [
    filled.length > shown.length &&
      `仅显示前 ${sheetLimits.rows} 行数据，共 ${filled.length - 1} 行。`,
    width > columns && `仅显示前 ${columns} 列，共 ${width} 列。`,
  ].filter(Boolean);

  return [
    `## ${name}`,
    '',
    `| ${Array.from({ length: columns }, (_, index) => cellText(header[index] ?? null) || `列 ${index + 1}`).join(' | ')} |`,
    `| ${Array.from({ length: columns }, () => '---').join(' | ')} |`,
    ...body.map(line),
    ...(notes.length ? ['', `（${notes.join('')}）`] : []),
  ].join('\n');
}

async function xlsxToMarkdown(buffer: Buffer) {
  const sheets = await readXlsxFile(buffer);

  return sheets.map(({ sheet, data }) => sheetToMarkdown(sheet, data)).join('\n\n');
}

const converters = [
  { pattern: /\.docx$/i, convert: docxToMarkdown },
  { pattern: /\.xlsx$/i, convert: xlsxToMarkdown },
] as const;

export async function documentToMarkdown(name: string, buffer: Buffer) {
  const converter = converters.find(({ pattern }) => pattern.test(name));

  if (!converter) {
    throw new Error(`不支持转换这个文档：${name}`);
  }

  return converter.convert(buffer);
}
