import { type RefObject } from 'react';
import { Bold, Heading2, Italic, Link2, List, Pilcrow } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Textarea, type TextareaProps } from '@/components/inputs/Textarea';

import { wrapSelection } from '../template-form-model';

import styles from '../EmailTemplates.module.css';

const FORMATS = [
  { id: 'bold', label: 'Bold', icon: Bold, before: '<strong>', after: '</strong>' },
  { id: 'italic', label: 'Italic', icon: Italic, before: '<em>', after: '</em>' },
  { id: 'heading', label: 'Heading', icon: Heading2, before: '<h2>', after: '</h2>' },
  { id: 'paragraph', label: 'Paragraph', icon: Pilcrow, before: '<p>', after: '</p>' },
  { id: 'list', label: 'List', icon: List, before: '<ul>\n  <li>', after: '</li>\n</ul>' },
  { id: 'link', label: 'Link', icon: Link2, before: '<a href="https://">', after: '</a>' },
] as const;

export interface HtmlEditorProps extends Omit<TextareaProps, 'ref' | 'value' | 'label'> {
  value: string;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  /** Called with the new source and where the caret belongs after a formatting action. */
  onFormat: (value: string, caret: number) => void;
}

/**
 * HTML source editor. The formatting buttons wrap the selected text in the matching tags; the
 * backend decides which HTML is allowed and renders the preview.
 */
export function HtmlEditor({ value, textareaRef, onFormat, disabled, ...rest }: HtmlEditorProps) {
  const apply = (before: string, after: string) => {
    const element = textareaRef.current;
    const start = element?.selectionStart ?? value.length;
    const end = element?.selectionEnd ?? value.length;
    const next = wrapSelection(value, start, end, before, after);
    onFormat(next.value, next.caret);
  };

  return (
    <div className={styles.column}>
      <div role="toolbar" aria-label="HTML formatting" className={styles.formatBar}>
        {FORMATS.map(({ id, label, icon: Icon, before, after }) => (
          <Button
            key={id}
            variant="secondary"
            size="sm"
            disabled={disabled}
            leadingIcon={<Icon aria-hidden="true" />}
            onClick={() => {
              apply(before, after);
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      <Textarea
        {...rest}
        ref={textareaRef}
        label="HTML body"
        value={value}
        disabled={disabled}
        rows={14}
        spellCheck={false}
        className={styles.code}
      />
    </div>
  );
}
