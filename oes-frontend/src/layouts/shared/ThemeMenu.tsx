import { Monitor, Moon, Sun } from 'lucide-react';

import { IconButton } from '@/components/buttons/IconButton';
import { DropdownMenu } from '@/components/dropdowns/DropdownMenu';
import { type ThemePreference, useTheme } from '@/context/theme-context';

const OPTIONS: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'Match system' },
];

/** Header control for choosing light, dark or system theme. */
export function ThemeMenu() {
  const { preference, resolvedTheme, setPreference } = useTheme();
  const TriggerIcon = preference === 'system' ? Monitor : resolvedTheme === 'dark' ? Moon : Sun;

  return (
    <DropdownMenu
      label="Theme"
      align="end"
      items={OPTIONS.map((option) => ({
        id: option.value,
        type: 'checkbox',
        label: option.label,
        checked: preference === option.value,
        onCheckedChange: () => {
          setPreference(option.value);
        },
      }))}
      renderTrigger={(triggerProps) => (
        <IconButton
          {...triggerProps}
          aria-label="Change theme"
          icon={<TriggerIcon aria-hidden="true" />}
        />
      )}
    />
  );
}
