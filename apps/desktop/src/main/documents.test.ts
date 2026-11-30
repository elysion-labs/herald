import JSZip from 'jszip';
import { expect, it, vi } from 'vite-plus/test';

import { prepareConversationInput } from './conversation-input.ts';
import { documentToMarkdown } from './documents.ts';

async function zip(files: Record<string, string>) {
  const archive = new JSZip();

  for (const [path, content] of Object.entries(files)) {
    archive.file(path, content);
  }

  return archive.generateAsync({ type: 'nodebuffer' });
}

const relationships = (items: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items}</Relationships>`;

function docx(body: string) {
  return zip({
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels': relationships(
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>',
    ),
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  });
}

const paragraph = (text: string, style?: string) =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t>${text}</w:t></w:r></w:p>`;

const cell = (text: string) => `<w:tc>${paragraph(text)}</w:tc>`;

function xlsx(sheets: Record<string, (string | number)[][]>) {
  const names = Object.keys(sheets);

  const cells = (rows: (string | number)[][]) =>
    rows
      .map(
        (row, index) =>
          `<row r="${index + 1}">${row
            .map((value, column) => {
              const ref = `${String.fromCodePoint(65 + column)}${index + 1}`;

              return typeof value === 'number'
                ? `<c r="${ref}"><v>${value}</v></c>`
                : `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
            })
            .join('')}</row>`,
      )
      .join('');

  return zip({
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${names
      .map(
        (_, index) =>
          `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join('')}</Types>`,
    '_rels/.rels': relationships(
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
    ),
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names
      .map((name, index) => `<sheet name="${name}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
      .join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relationships(
      names
        .map(
          (_, index) =>
            `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
        )
        .join(''),
    ),
    ...Object.fromEntries(
      names.map((name, index) => [
        `xl/worksheets/sheet${index + 1}.xml`,
        `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${cells(sheets[name])}</sheetData></worksheet>`,
      ]),
    ),
  });
}

it('converts docx headings, paragraphs and tables to markdown', async () => {
  const buffer = await docx(
    [
      paragraph('直播策划', 'Heading1'),
      paragraph('周五晚上 8 点开播'),
      `<w:tbl><w:tr>${cell('环节')}${cell('时长')}</w:tr><w:tr>${cell('开场')}${cell('10 分钟')}</w:tr></w:tbl>`,
    ].join(''),
  );

  const markdown = await documentToMarkdown('策划.docx', buffer);

  expect(markdown).toContain('周五晚上 8 点开播');
  expect(markdown).toContain('| 环节 | 时长 |');
  expect(markdown).toContain('| 开场 | 10 分钟 |');
});

it('converts each xlsx sheet to a markdown table', async () => {
  const buffer = await xlsx({
    礼物: [
      ['观众', '礼物', '金额'],
      ['小鱼干', '小心心', 1],
      ['阿 | 杰', '火箭', 500],
    ],
    空表: [],
  });

  const markdown = await documentToMarkdown('流水.xlsx', buffer);

  expect(markdown).toContain('## 礼物');
  expect(markdown).toContain('| 观众 | 礼物 | 金额 |\n| --- | --- | --- |');
  expect(markdown).toContain(String.raw`| 阿 \| 杰 | 火箭 | 500 |`);
  expect(markdown).toContain('## 空表\n\n（空工作表）');
});

it('truncates long sheets and saves long documents for the read tool', async () => {
  const rows = Array.from({ length: 2000 }, (_, index) => [
    `观众 ${index}`,
    '这是一段比较长的备注内容'.repeat(10),
  ]);

  const buffer = await xlsx({ 名单: [['昵称', '备注'], ...rows] });
  const saveDocument = vi.fn(() => 'attachments/2026-11-30-abcd1234-名单.md');

  const input = await prepareConversationInput(
    '看看这份名单',
    [{ name: '名单.xlsx', mimeType: '', data: buffer.toString('base64') }],
    { saveDocument },
  );

  const [, markdown] = saveDocument.mock.calls[0] as unknown as [string, string];
  expect(markdown).toContain('仅显示前 500 行数据，共 2000 行');
  expect(input.text).toContain('<attachment name="名单.xlsx">');
  expect(input.text).toContain('完整内容已保存到 attachments/2026-11-30-abcd1234-名单.md');
  expect(input.text.length).toBeLessThan(42_000);
});

it('rejects documents that cannot be parsed', async () => {
  await expect(
    prepareConversationInput(
      '',
      [{ name: '坏文件.docx', mimeType: '', data: Buffer.from('not a zip').toString('base64') }],
      { saveDocument: () => '' },
    ),
  ).rejects.toThrow('无法读取这个文档：坏文件.docx');
});
