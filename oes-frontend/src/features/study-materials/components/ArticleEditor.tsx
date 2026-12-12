import { useRef } from 'react';

import { Button } from '@/components/buttons/Button';
import { Tabs } from '@/components/common/Tabs';
import { Textarea } from '@/components/inputs/Textarea';
import { SanitizedHtml } from '@/components/media/SanitizedHtml';

import { wrapSelection } from '../form-model';

import styles from '../StudyMaterials.module.css';

const TOOLS = [
  { label: 'Heading', before: '<h2>', after: '</h2>', placeholder: 'Heading' },
  { label: 'Bold', before: '<strong>', after: '</strong>', placeholder: 'bold text' },
  { label: 'Italic', before: '<em>', after: '</em>', placeholder: 'italic text' },
  { label: 'List', before: '<ul>\n  <li>', after: '</li>\n</ul>', placeholder: 'item' },
  { label: 'Link', before: '<a href="https://">', after: '</a>', placeholder: 'link text' },
] as const;

const HELP =
  'Write simple HTML. Allowed: headings, paragraphs, bold, italic, lists, links (https or mailto), tables, quotes, code and images from https. Scripts, styles, frames and event handlers are removed when it is saved.';

/**
 * Article body as sanitized-preview HTML: a textarea with insert buttons for the basic tags and a
 * preview that shows exactly what students will see (same allowlist as the server).
 */
export function ArticleEditor({
  value,
  maxLength,
  error,
  disabled,
  onChange,
  onBlur,
}: {
  value: string;
  maxLength: number;
  error: string | undefined;
  disabled: boolean;
  onChange: (value: string) => void;
  onBlur: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);

  const insert = (tool: (typeof TOOLS)[number]) => {
    const field = ref.current;
    const start = field?.selectionStart ?? value.length;
    const end = field?.selectionEnd ?? value.length;
    const next = wrapSelection(value, start, end, tool.before, tool.after, tool.placeholder);
    onChange(next.value);
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(next.start, next.end);
    });
  };

  return (
    <Tabs
      aria-label="Article editor"
      items={[
        {
          value: 'write',
          label: 'Write',
          content: (
            <div className={styles.column}>
              <div className={styles.editorToolbar} role="toolbar" aria-label="Insert formatting">
                {TOOLS.map((tool) => (
                  <Button
                    key={tool.label}
                    size="sm"
                    variant="secondary"
                    disabled={disabled}
                    onClick={() => {
                      insert(tool);
                    }}
                  >
                    {tool.label}
                  </Button>
                ))}
              </div>
              <Textarea
                ref={ref}
                name="content"
                label="Article content"
                rows={14}
                maxLength={maxLength}
                textareaClassName={styles.editor}
                helperText={HELP}
                value={value}
                error={error}
                disabled={disabled}
                spellCheck
                onChange={(event) => {
                  onChange(event.target.value);
                }}
                onBlur={onBlur}
              />
            </div>
          ),
        },
        {
          value: 'preview',
          label: 'Preview',
          content: (
            <div className={styles.previewBox} aria-label="Article preview">
              {value.trim() === '' ? (
                <p className={styles.muted}>Nothing to preview yet.</p>
              ) : (
                <SanitizedHtml html={value} />
              )}
            </div>
          ),
        },
      ]}
    />
  );
}
