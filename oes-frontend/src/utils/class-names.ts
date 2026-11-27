type ClassValue = string | false | null | undefined;

/**
 * Joins truthy class names with a space.
 * @example cn(styles.button, isActive && styles.active) // "button active"
 */
export function cn(...values: ClassValue[]): string {
  return values.filter(Boolean).join(' ');
}
