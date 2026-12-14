import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import {
  detectFileType,
  detectOfficeType,
  MIME_BY_TYPE,
} from '../../src/common/security/upload-policy.js';
import {
  allowedActions,
  classificationIssues,
  classifyUpload,
  escapeLike,
  hashIp,
  isVisibleToStudent,
  publishIssues,
  sanitizeArticleHtml,
  studentMayDownload,
  validateVideoUrl,
  visibilityIssues,
} from '../../src/modules/study-materials/study-materials.rules.js';

const PROVIDERS = ['youtube.com', 'youtu.be', 'vimeo.com'];
const LEVEL = '11111111-1111-4111-8111-111111111111';
const OTHER_LEVEL = '22222222-2222-4222-8222-222222222222';
const SCHOOL = '33333333-3333-4333-8333-333333333333';
const CATEGORY = '44444444-4444-4444-8444-444444444444';
const OTHER_CATEGORY = '55555555-5555-4555-8555-555555555555';

const pdf = () => Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');
const office = (folder: 'word' | 'xl' | 'ppt', part: string) =>
  Buffer.from(
    zipSync({
      '[Content_Types].xml': strToU8('<Types/>'),
      [`${folder}/${part}`]: strToU8('<x/>'),
    }),
  );
const mp4 = () =>
  Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0]);
const webm = () => Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01]);
const png = () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe('study material visibility', () => {
  const student = { schoolId: SCHOOL, categoryId: CATEGORY, qualifiedLevelIds: new Set<string>() };
  const material = (
    visibility: Parameters<typeof isVisibleToStudent>[0]['visibility'],
    overrides: Partial<Parameters<typeof isVisibleToStudent>[0]> = {},
  ) => ({ schoolId: null, levelId: LEVEL, visibility, ...overrides });

  it('shows ALL_STUDENTS to everyone, narrowed only by school', () => {
    const all = { type: 'ALL_STUDENTS', categoryIds: [] } as const;
    expect(isVisibleToStudent(material(all), student)).toBe(true);
    expect(isVisibleToStudent(material(all, { schoolId: SCHOOL }), student)).toBe(true);
    expect(isVisibleToStudent(material(all, { schoolId: OTHER_LEVEL }), student)).toBe(false);
    expect(
      isVisibleToStudent(material(all, { schoolId: SCHOOL }), { ...student, schoolId: null }),
    ).toBe(false);
  });

  it('shows NON_QUALIFIED_STUDENTS to students who have not qualified for the level', () => {
    const rule = { type: 'NON_QUALIFIED_STUDENTS', categoryIds: [] } as const;
    // Never attempted: visible.
    expect(isVisibleToStudent(material(rule), student)).toBe(true);
    // Qualified for the target level: hidden.
    expect(
      isVisibleToStudent(material(rule), { ...student, qualifiedLevelIds: new Set([LEVEL]) }),
    ).toBe(false);
    // Qualified for a different level only: still visible.
    expect(
      isVisibleToStudent(material(rule), { ...student, qualifiedLevelIds: new Set([OTHER_LEVEL]) }),
    ).toBe(true);
    // No target level: cannot be decided, so hidden.
    expect(isVisibleToStudent(material(rule, { levelId: null }), student)).toBe(false);
  });

  it('shows SPECIFIC_CATEGORIES only to the listed categories', () => {
    const rule = { type: 'SPECIFIC_CATEGORIES', categoryIds: [CATEGORY] } as const;
    expect(isVisibleToStudent(material(rule), student)).toBe(true);
    expect(isVisibleToStudent(material(rule), { ...student, categoryId: OTHER_CATEGORY })).toBe(
      false,
    );
    expect(isVisibleToStudent(material(rule), { ...student, categoryId: null })).toBe(false);
  });
});

describe('study material visibility settings', () => {
  it('needs 1 to 20 distinct, known categories for SPECIFIC_CATEGORIES', () => {
    const issues = (categoryIds: string[], unknown: string[] = []) =>
      visibilityIssues({ type: 'SPECIFIC_CATEGORIES', categoryIds }, LEVEL, unknown).map(
        (item) => item.field,
      );
    expect(issues([])).toEqual(['categoryIds']);
    expect(issues([CATEGORY])).toEqual([]);
    expect(issues([CATEGORY, CATEGORY])).toEqual(['categoryIds']);
    expect(issues([CATEGORY], [CATEGORY])).toEqual(['categoryIds']);
    const many = Array.from({ length: 21 }, (_, index) => String(index).padStart(8, '0'));
    expect(issues(many)).toEqual(['categoryIds']);
  });

  it('needs the target level for NON_QUALIFIED_STUDENTS and no categories elsewhere', () => {
    expect(visibilityIssues({ type: 'NON_QUALIFIED_STUDENTS', categoryIds: [] }, null)).toEqual([
      expect.objectContaining({ field: 'levelId' }),
    ]);
    expect(visibilityIssues({ type: 'NON_QUALIFIED_STUDENTS', categoryIds: [] }, LEVEL)).toEqual(
      [],
    );
    expect(visibilityIssues({ type: 'ALL_STUDENTS', categoryIds: [CATEGORY] }, LEVEL)).toEqual([
      expect.objectContaining({ field: 'categoryIds' }),
    ]);
  });
});

describe('study material classification', () => {
  const active = { isActive: true };
  const base = {
    levelId: LEVEL,
    level: active,
    categoryId: CATEGORY,
    category: active,
    sectionId: null,
    section: null,
    topicId: null,
    topic: null,
  };
  const all = new Set(['level', 'category', 'section', 'topic'] as const);

  it('accepts a complete, consistent classification', () => {
    expect(
      classificationIssues(
        {
          ...base,
          sectionId: 's1',
          section: active,
          topicId: 't1',
          topic: { isActive: true, sectionId: 's1' },
        },
        all,
      ),
    ).toEqual([]);
  });

  it('rejects a topic without a section and a topic of another section', () => {
    expect(
      classificationIssues(
        { ...base, topicId: 't1', topic: { isActive: true, sectionId: 's1' } },
        all,
      ).map((item) => item.field),
    ).toEqual(['sectionId']);
    expect(
      classificationIssues(
        {
          ...base,
          sectionId: 's2',
          section: active,
          topicId: 't1',
          topic: { isActive: true, sectionId: 's1' },
        },
        all,
      ).map((item) => item.field),
    ).toEqual(['topicId']);
  });

  it('rejects unknown and (when checked) inactive values', () => {
    expect(classificationIssues({ ...base, level: null }, all).map((i) => i.field)).toEqual([
      'levelId',
    ]);
    const inactive = { ...base, category: { isActive: false } };
    expect(classificationIssues(inactive, all).map((item) => item.field)).toEqual(['categoryId']);
    // A value that was chosen earlier and is only being kept may have been deactivated since.
    expect(classificationIssues(inactive, new Set(['level'] as const))).toEqual([]);
  });
});

describe('publishing', () => {
  const complete: Parameters<typeof publishIssues>[0] = {
    title: 'Counting',
    type: 'PDF',
    storageKey: 'org/study-materials/a.pdf',
    externalUrl: null,
    content: null,
    visibility: { type: 'ALL_STUDENTS', categoryIds: [] },
    levelId: LEVEL,
    categoryId: CATEGORY,
    classification: [],
    unknownVisibilityCategoryIds: [],
  };

  it('accepts a complete material', () => {
    expect(publishIssues(complete)).toEqual([]);
  });

  it('asks for the source of each type', () => {
    const fields = (overrides: Partial<Parameters<typeof publishIssues>[0]>) =>
      publishIssues({ ...complete, ...overrides }).map((item) => item.field);
    expect(fields({ storageKey: null })).toEqual(['source']);
    expect(fields({ type: 'VIDEO_LINK', storageKey: null })).toEqual(['source']);
    expect(
      fields({ type: 'VIDEO_LINK', storageKey: null, externalUrl: 'https://youtu.be/x' }),
    ).toEqual([]);
    expect(fields({ type: 'ARTICLE', storageKey: null, content: '  ' })).toEqual(['source']);
    expect(fields({ type: 'ARTICLE', storageKey: null, content: '<p>Hi</p>' })).toEqual([]);
  });

  it('reports title, type, level and category together', () => {
    expect(
      publishIssues({ ...complete, title: ' ', type: 'DOCX', levelId: null, categoryId: null }).map(
        (item) => item.field,
      ),
    ).toEqual(['title', 'type', 'levelId', 'categoryId']);
    // A level is also what NON_QUALIFIED_STUDENTS visibility depends on.
    expect(
      publishIssues({
        ...complete,
        levelId: null,
        visibility: { type: 'NON_QUALIFIED_STUDENTS', categoryIds: [] },
      }).map((item) => item.field),
    ).toEqual(['levelId', 'levelId']);
  });
});

describe('actions and downloads', () => {
  it('derives the allowed actions from status, type and permission', () => {
    expect(allowedActions('DRAFT', 'PDF', true)).toContain('PUBLISH');
    expect(allowedActions('DRAFT', 'PDF', true)).toContain('REPLACE_FILE');
    expect(allowedActions('DRAFT', 'ARTICLE', true)).not.toContain('REPLACE_FILE');
    expect(allowedActions('PUBLISHED', 'VIDEO', true)).toContain('UNPUBLISH');
    expect(allowedActions('ARCHIVED', 'PDF', true)).toEqual(['RESTORE', 'PREVIEW']);
    expect(allowedActions('PUBLISHED', 'PDF', false)).toEqual(['PREVIEW']);
  });

  it('never offers a download for articles and video links', () => {
    expect(studentMayDownload('PDF', true)).toBe(true);
    expect(studentMayDownload('PDF', false)).toBe(false);
    expect(studentMayDownload('ARTICLE', true)).toBe(false);
    expect(studentMayDownload('VIDEO_LINK', true)).toBe(false);
  });
});

describe('video links', () => {
  const check = (url: string) => validateVideoUrl(url, PROVIDERS);

  it('accepts https links on allowed providers and parses the video id', () => {
    expect(check('https://www.youtube.com/watch?v=abc123')).toMatchObject({
      ok: true,
      provider: 'youtube',
      reference: 'abc123',
    });
    expect(check('https://youtu.be/xyz789?t=5')).toMatchObject({
      ok: true,
      provider: 'youtube',
      reference: 'xyz789',
    });
    expect(check('https://youtube.com/embed/emb42')).toMatchObject({ reference: 'emb42' });
    expect(check('https://vimeo.com/123456789')).toMatchObject({
      ok: true,
      provider: 'vimeo',
      reference: '123456789',
    });
    expect(check('https://player.vimeo.com/video/987')).toMatchObject({ reference: '987' });
  });

  it('keeps the link but no reference when the id cannot be parsed', () => {
    expect(check('https://www.youtube.com/@channel')).toMatchObject({ ok: true, reference: null });
  });

  it('rejects other schemes, credentials, ports, look-alike hosts and junk', () => {
    for (const url of [
      'http://www.youtube.com/watch?v=a',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'ftp://youtube.com/a',
      'https://user:pass@www.youtube.com/watch?v=a',
      'https://www.youtube.com:8443/watch?v=a',
      'https://evilyoutube.com/watch?v=a',
      'https://youtube.com.evil.example/watch?v=a',
      'https://example.com/video',
      'not a url',
      '',
    ]) {
      expect(check(url).ok, url).toBe(false);
    }
  });

  it('follows the configured provider list', () => {
    expect(validateVideoUrl('https://videos.school.example/a', ['school.example']).ok).toBe(true);
    expect(validateVideoUrl('https://www.youtube.com/watch?v=a', ['school.example']).ok).toBe(
      false,
    );
  });
});

describe('article sanitizer', () => {
  it('keeps allowed structure and emphasis', () => {
    const html =
      '<h2>Title</h2><p>Some <strong>bold</strong> and <em>italic</em></p><ul><li>one</li></ul>' +
      '<table><thead><tr><th>A</th></tr></thead><tbody><tr><td colspan="2">1</td></tr></tbody></table>';
    expect(sanitizeArticleHtml(html)).toBe(html);
  });

  it('removes scripts, styles, event handlers, iframes and forms', () => {
    const dirty =
      '<p onclick="steal()">Hi</p><script>alert(1)</script><style>p{color:red}</style>' +
      '<iframe src="https://evil.example"></iframe><form action="/x"><input></form>' +
      '<object data="x"></object><svg onload="x()"></svg><p style="color:red">Styled</p>';
    const clean = sanitizeArticleHtml(dirty);
    expect(clean).toBe('<p>Hi</p><p>Styled</p>');
  });

  it('allows only http, https and mailto links and adds rel to every link', () => {
    expect(sanitizeArticleHtml('<a href="https://example.com/a" target="_blank">x</a>')).toBe(
      '<a href="https://example.com/a" rel="noopener noreferrer">x</a>',
    );
    expect(sanitizeArticleHtml('<a href="mailto:teacher@example.com">mail</a>')).toBe(
      '<a href="mailto:teacher@example.com" rel="noopener noreferrer">mail</a>',
    );
    expect(sanitizeArticleHtml('<a href="javascript:alert(1)">bad</a>')).toBe(
      '<a rel="noopener noreferrer">bad</a>',
    );
    expect(sanitizeArticleHtml('<a href="data:text/html;base64,AA==">bad</a>')).toBe(
      '<a rel="noopener noreferrer">bad</a>',
    );
    // A rel the author sent does not survive: ours always replaces it.
    expect(sanitizeArticleHtml('<a href="https://example.com" rel="opener">x</a>')).toContain(
      'rel="noopener noreferrer"',
    );
  });

  it('allows images from https only', () => {
    expect(sanitizeArticleHtml('<img src="https://cdn.example/a.png" alt="A">')).toBe(
      '<img src="https://cdn.example/a.png" alt="A" />',
    );
    expect(sanitizeArticleHtml('<p>x</p><img src="http://cdn.example/a.png">')).toBe('<p>x</p>');
    expect(sanitizeArticleHtml('<p>x</p><img src="javascript:alert(1)">')).toBe('<p>x</p>');
    expect(sanitizeArticleHtml('<p>x</p><img src="data:image/png;base64,AA==">')).toBe('<p>x</p>');
    expect(sanitizeArticleHtml('<p>x</p><img src="//cdn.example/a.png">')).toBe('<p>x</p>');
    expect(sanitizeArticleHtml('<p>x</p><img src="/local.png">')).toBe('<p>x</p>');
  });

  it('escapes raw text that only looks like markup', () => {
    expect(sanitizeArticleHtml('1 < 2 & 3 > 2')).toBe('1 &lt; 2 &amp; 3 &gt; 2');
  });
});

describe('uploaded files', () => {
  const file = (name: string, contentType: string, bytes: Buffer) => ({ name, contentType, bytes });

  it('detects the new kinds by their bytes', () => {
    expect(detectFileType(mp4())).toBe('mp4');
    expect(detectFileType(webm())).toBe('webm');
    expect(detectFileType(pdf())).toBe('pdf');
    expect(detectOfficeType(office('word', 'document.xml'))).toBe('docx');
    expect(detectOfficeType(office('xl', 'workbook.xml'))).toBe('xlsx');
    expect(detectOfficeType(office('ppt', 'presentation.xml'))).toBe('pptx');
    expect(detectOfficeType(Buffer.from(zipSync({ 'a.txt': strToU8('hi') })))).toBeNull();
    expect(detectOfficeType(pdf())).toBeNull();
  });

  it('accepts a file whose bytes, extension and MIME type agree and fit the material type', () => {
    expect(classifyUpload('PDF', file('a.pdf', MIME_BY_TYPE.pdf, pdf()))).toMatchObject({
      ok: true,
      type: 'pdf',
    });
    expect(
      classifyUpload('PDF', file('a.docx', MIME_BY_TYPE.docx, office('word', 'document.xml'))),
    ).toMatchObject({ ok: true, type: 'docx' });
    expect(
      classifyUpload('WORKSHEET', file('a.xlsx', MIME_BY_TYPE.xlsx, office('xl', 'workbook.xml'))),
    ).toMatchObject({ ok: true, type: 'xlsx' });
    expect(
      classifyUpload('WORKSHEET', file('a.pptx', MIME_BY_TYPE.pptx, office('ppt', 'slide.xml'))),
    ).toMatchObject({ ok: true, type: 'pptx' });
    expect(classifyUpload('WORKSHEET', file('a.png', 'image/png', png()))).toMatchObject({
      ok: true,
      type: 'png',
    });
    expect(classifyUpload('VIDEO', file('a.mp4', 'video/mp4', mp4()))).toMatchObject({ ok: true });
    expect(classifyUpload('VIDEO', file('a.webm', 'video/webm; codecs=vp9', webm()))).toMatchObject(
      { ok: true, type: 'webm' },
    );
  });

  it('rejects a file whose extension, MIME type or bytes disagree', () => {
    const rejected = (verdict: ReturnType<typeof classifyUpload>) =>
      verdict.ok ? 'ok' : verdict.kind;
    // A PDF renamed to .docx.
    expect(rejected(classifyUpload('PDF', file('a.docx', MIME_BY_TYPE.docx, pdf())))).toBe(
      'rejected',
    );
    // A PDF declared as video.
    expect(rejected(classifyUpload('PDF', file('a.pdf', 'video/mp4', pdf())))).toBe('rejected');
    // An executable named .pdf has no known signature at all.
    expect(
      rejected(classifyUpload('PDF', file('a.pdf', MIME_BY_TYPE.pdf, Buffer.from('MZ\x90\x00')))),
    ).toBe('unsupported');
    // A plain ZIP is not an Office file.
    expect(
      rejected(
        classifyUpload(
          'PDF',
          file('a.docx', MIME_BY_TYPE.docx, Buffer.from(zipSync({ 'a.txt': strToU8('x') }))),
        ),
      ),
    ).toBe('unsupported');
    expect(rejected(classifyUpload('PDF', file('a.exe', 'application/octet-stream', pdf())))).toBe(
      'unsupported',
    );
  });

  it('rejects a kind of file that does not fit the material type', () => {
    expect(classifyUpload('PDF', file('a.mp4', 'video/mp4', mp4()))).toMatchObject({
      ok: false,
      kind: 'rejected',
    });
    expect(classifyUpload('VIDEO', file('a.pdf', MIME_BY_TYPE.pdf, pdf()))).toMatchObject({
      ok: false,
      kind: 'rejected',
    });
    // Images are for worksheets only.
    expect(classifyUpload('PDF', file('a.png', 'image/png', png()))).toMatchObject({
      ok: false,
      kind: 'rejected',
    });
    expect(classifyUpload('ARTICLE', file('a.pdf', MIME_BY_TYPE.pdf, pdf()))).toMatchObject({
      ok: false,
      kind: 'rejected',
    });
    expect(classifyUpload('PDF', file('a.pdf', MIME_BY_TYPE.pdf, Buffer.alloc(0)))).toMatchObject({
      ok: false,
      kind: 'rejected',
    });
  });
});

describe('small helpers', () => {
  it('escapes the characters of an ilike pattern', () => {
    expect(escapeLike('50%_off\\now')).toBe('50\\%\\_off\\\\now');
  });

  it('hashes an address with a pepper and never returns it', () => {
    const hash = hashIp('203.0.113.9', 'pepper-one');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain('203');
    expect(hashIp('203.0.113.9', 'pepper-one')).toBe(hash);
    expect(hashIp('203.0.113.9', 'pepper-two')).not.toBe(hash);
  });
});
