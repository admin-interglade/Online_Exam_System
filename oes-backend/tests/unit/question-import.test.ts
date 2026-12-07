import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import * as files from '../../src/modules/question-import/question-import.files.js';
import * as rules from '../../src/modules/question-import/question-import.rules.js';
import {
  markDuplicates,
  validateRow,
} from '../../src/modules/question-import/question-import.service.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const category = {
  id: '3f2b8f0e-6f5e-4c53-9a3c-0f6a6a1d2b11',
  code: 'JUNIOR',
  name: 'Junior',
  active: true,
};
const lookup = {
  byId: new Map([[category.id, category]]),
  byCode: new Map([['JUNIOR', category]]),
};
const candidate = (text: string, categoryId: string, complexity: string, label: string) =>
  rules.toCandidate(text, categoryId, complexity, label);

const FILE = `category_code,complexity,question_text,answer_text,answer_type,marks,explanation,image_reference
JUNIOR,EASY,What is 7 + 5?,12,INTEGER,1,Add them,
junior,medium,What is 3 - 10?,-7,NEGATIVE,2,,pic.png
JUNIOR,HARD,"Half, as a fraction?",1/2,FRACTION,1.5,,https://example.com/h.png
NOPE,EASY,Bad category,1,INTEGER,1,,
JUNIOR,EASY,What is 7 + 5?,12,INTEGER,1,,
JUNIOR,EASY,Bad answer,abc,INTEGER,0,,
JUNIOR,EASY,Missing image,1,INTEGER,1,,gone.png
`;

describe('answers, marks, headers and image URLs', () => {
  it('checks each answer type', () => {
    expect(rules.parseAnswer('INTEGER', '12').ok).toBe(true);
    expect(rules.parseAnswer('INTEGER', '-7').ok).toBe(false);
    expect(rules.parseAnswer('NEGATIVE', '-7').ok).toBe(true);
    expect(rules.parseAnswer('NEGATIVE', '7').ok).toBe(false);
    expect(rules.parseAnswer('DECIMAL', '0.25').ok).toBe(true);
    expect(rules.parseAnswer('DECIMAL', '12').ok).toBe(false);
    expect(rules.parseAnswer('FRACTION', '1/2')).toEqual({
      ok: true,
      answer: { value: 0.5, numerator: 1, denominator: 2 },
    });
    expect(rules.parseAnswer('FRACTION', '1/0').ok).toBe(false);
  });

  it('checks marks', () => {
    expect(rules.parseMarks('2.5').ok).toBe(true);
    expect(rules.parseMarks('0').ok).toBe(false);
    expect(rules.parseMarks('1.234').ok).toBe(false);
  });

  it('accepts only public https image URLs and safe paths', () => {
    expect(rules.checkImageUrl('https://cdn.example.com/a.png').ok).toBe(true);
    expect(rules.checkImageUrl('http://cdn.example.com/a.png').ok).toBe(false);
    expect(rules.checkImageUrl('https://127.0.0.1/a.png').ok).toBe(false);
    expect(rules.checkImageUrl('https://localhost/a.png').ok).toBe(false);
    expect(rules.checkImageUrl('https://user:pw@example.com/a.png').ok).toBe(false);
    expect(rules.isUnsafePath('../x.png')).toBe(true);
    expect(rules.isUnsafePath('a/b.png')).toBe(false);
  });

  it('recognises header spellings', () => {
    expect(rules.headerField('Question Text *')).toBe('question_text');
    expect(rules.headerField('category_id')).toBe('category');
    expect(rules.headerField('unknown')).toBeNull();
  });
});

describe('duplicate classification', () => {
  const existing = candidate('what is 7+5', 'A', 'EASY', 'existing');
  it('is exact for the same text, category and complexity', () => {
    expect(
      rules.classifyDuplicate(candidate('What is 7 + 5?', 'A', 'EASY', 'r'), [existing]).kind,
    ).toBe('EXACT');
  });
  it('is similar for the same text at another complexity or nearly the same wording', () => {
    expect(
      rules.classifyDuplicate(candidate('What is 7 + 5?', 'A', 'HARD', 'r'), [existing]).kind,
    ).toBe('SIMILAR');
    const long = candidate(
      'Find the value of the sum of seven and five together',
      'A',
      'EASY',
      'e',
    );
    const near = candidate(
      'Find the value of the sum of seven and five together please',
      'A',
      'EASY',
      'r',
    );
    expect(rules.classifyDuplicate(near, [long]).kind).toBe('SIMILAR');
  });
  it('ignores other categories', () => {
    expect(
      rules.classifyDuplicate(candidate('What is 7 + 5?', 'B', 'EASY', 'r'), [existing]).kind,
    ).toBe('NONE');
  });
});

describe('question files', () => {
  it('ignores the template example rows', async () => {
    for (const [name, bytes] of [
      ['q.csv', files.templateCsv()],
      ['q.xlsx', await files.templateXlsx()],
    ] as const) {
      const problem = await files
        .parseQuestionFile({ name, bytes })
        .catch((error: unknown) => error);
      expect(problem).toBeInstanceOf(files.ImportFileProblem);
      expect((problem as Error).message).toContain('no question rows');
    }
  });

  it('validates rows with categories, images and duplicates', async () => {
    const parsed = await files.parseQuestionFile({ name: 'q.csv', bytes: Buffer.from(FILE) });
    expect(parsed.rows).toHaveLength(7);
    const zip = files.readImageZip({
      name: 'i.zip',
      bytes: Buffer.from(
        zipSync({ 'images/pic.png': new Uint8Array(PNG), 'readme.txt': strToU8('x') }),
      ),
    });
    const rows = parsed.rows.map((row) => validateRow(row.rowNumber, row.values, lookup, zip));
    markDuplicates(rows, [candidate('Half as a fraction', category.id, 'HARD', 'existing')]);
    const row = (n: number) => {
      const found = rows.find((item) => item.rowNumber === n);
      if (!found) throw new Error(`row ${String(n)}`);
      return found;
    };
    expect(row(2).draft?.complexity).toBe('EASY');
    expect(row(3).draft?.image).toBeTruthy();
    expect(row(4).draft?.imageUrl).toBeTruthy();
    expect(row(4).duplicate).toBe('EXACT');
    expect(row(5).issues.map((issue) => issue.field)).toEqual(['category']);
    expect(row(6).duplicate).toBe('EXACT');
    expect(
      row(7)
        .issues.map((issue) => issue.field)
        .sort(),
    ).toEqual(['answer_text', 'marks']);
    expect(row(8).issues.map((issue) => issue.field)).toEqual(['image_reference']);
  });

  it('reports file-level problems with the field', async () => {
    const fail = async (name: string, bytes: Buffer) => {
      try {
        await files.parseQuestionFile({ name, bytes });
      } catch (error) {
        return error as files.ImportFileProblem;
      }
      throw new Error('expected a file problem');
    };
    expect((await fail('q.csv', Buffer.from('a,b\n1,2\n'))).field).toBe('file.columns');
    expect((await fail('q.xlsx', Buffer.from(FILE))).status).toBe('unsupported');
    expect((await fail('q.csv', Buffer.from([0, 1, 2, 255, 254]))).status).toBe('unsupported');
  });

  it('refuses unsafe or unreadable ZIPs', () => {
    const evil = Buffer.from(zipSync({ '../evil.png': new Uint8Array(PNG) }));
    expect(() => files.readImageZip({ name: 'e.zip', bytes: evil })).toThrow(/unsafe/);
    expect(() =>
      files.readImageZip({ name: 'e.zip', bytes: Buffer.from('not a zip at all....') }),
    ).toThrow();
  });

  it('reads the multipart upload and writes the error report', async () => {
    const form = new FormData();
    form.append('file', new File([Buffer.from(FILE)], 'q.csv', { type: 'text/csv' }));
    form.append(
      'images',
      new File([Buffer.from(zipSync({ 'a.png': new Uint8Array(PNG) }))], 'i.zip'),
    );
    const request = new Request('http://localhost/', { method: 'POST', body: form });
    const raw = Buffer.from(await request.arrayBuffer());
    const part = await files.readMultipart(raw, request.headers.get('content-type') ?? '');
    expect(part.file.name).toBe('q.csv');
    expect(part.images).not.toBeNull();
    await expect(
      files.readMultipart(Buffer.from('garbage'), 'multipart/form-data; boundary=x'),
    ).rejects.toBeInstanceOf(files.ImportFileProblem);
    const report = await files.reportFile([['2', 'q', 'marks', 'bad', 'REJECTED']], 'csv');
    expect(report.toString()).toContain('Original Row');
  });
});
