/** Breakpoints in px. Mirrors the documented values in styles/tokens.css. */
export const BREAKPOINTS = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
  '2xl': 1536,
} as const;

export type Breakpoint = keyof typeof BREAKPOINTS;

/** Media query that matches viewports at or above the given breakpoint. */
export const mediaUp = (breakpoint: Breakpoint): string =>
  `(min-width: ${BREAKPOINTS[breakpoint]}px)`;
