/** Behavioural UI constants. Visual values live in styles/tokens.css, not here. */

/** Toasts auto-dismiss after this many ms. Error toasts persist until closed. */
export const TOAST_AUTO_DISMISS_MS = 5000;

/** Maximum number of toasts visible at once; older ones are dropped. */
export const TOAST_MAX_VISIBLE = 5;

/** Selects become searchable when they have more options than this. */
export const SELECT_SEARCH_THRESHOLD = 10;

/** Delay before a tooltip appears on hover, in ms. */
export const TOOLTIP_DELAY_MS = 300;

/** Debounce applied to search/filter inputs before querying, in ms. */
export const SEARCH_DEBOUNCE_MS = 300;

/** Page sizes offered by table pagination. */
export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

export const DEFAULT_PAGE_SIZE = PAGE_SIZE_OPTIONS[0];

/** Number of skeleton rows rendered while a table loads. */
export const TABLE_SKELETON_ROWS = 5;
