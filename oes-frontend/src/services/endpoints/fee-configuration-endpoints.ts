/**
 * Fee configuration and coupons (Organization Admin, Portal Admin), as listed in the ticket
 * "Registration fee and discount configuration". Paths are relative to VITE_API_BASE_URL.
 */
export const FEE_CONFIGURATION_ENDPOINTS = {
  /** GET ?page&pageSize&categoryId&examCycleId&status. POST: create. */
  fees: '/admin/fee-configurations',
  /** PUT: update one configuration. */
  fee: (id: string) => `/admin/fee-configurations/${encodeURIComponent(id)}`,
  /** PATCH { status }: activate or deactivate. */
  feeStatus: (id: string) => `/admin/fee-configurations/${encodeURIComponent(id)}/status`,
  /** GET ?page&pageSize&q&status&discountType. POST: create. */
  coupons: '/admin/coupons',
  /** PUT: update one coupon. */
  coupon: (id: string) => `/admin/coupons/${encodeURIComponent(id)}`,
  /** PATCH { status }: activate or deactivate. */
  couponStatus: (id: string) => `/admin/coupons/${encodeURIComponent(id)}/status`,
} as const;
