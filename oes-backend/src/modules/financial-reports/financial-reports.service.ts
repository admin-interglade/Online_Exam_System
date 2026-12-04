import { type Kysely, sql } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import type { SortField } from '../../common/http/pagination.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';
import type { DbExecutor } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { MAX_PERIOD_DAYS, type ReportingPeriod, resolvePeriod } from '../admin-dashboard/index.js';
import { todayInTimeZone } from '../auth/index.js';
import {
  addMoney,
  defaultRevenuePeriod,
  FALLBACK_CURRENCY,
  money,
  OrganizationRevenueRepository,
  PAYMENT_STATUSES,
  type PaymentStatus,
  PURPOSE_FILTERS,
  type PurposeFilter,
  type RevenueScope,
  type RevenueWindow,
  statusGroup,
  subtractMoney,
} from '../organization-revenue/index.js';

import type { Cell, ReportDocument } from './financial-report-renderer.js';
import { FinancialReportsRepository } from './financial-reports.repository.js';
import {
  columnAvailability,
  COLUMNS,
  EXPORT_BATCH_SIZE,
  EXPORT_FORMATS,
  EXPORT_MAX_ROWS,
  EXPORT_RETENTION_DAYS,
  type ExportFormat,
  formatDateTime,
  NO_INVOICE_DATA,
  NOT_RECORDED_REASONS,
  PURPOSE_LABELS,
  REPORT_TITLES,
  type ReportType,
  SCHEDULING_UNAVAILABLE,
  STATUS_LABELS,
  UNAVAILABLE_FILTERS,
} from './financial-reports.rules.js';
import {
  DEFAULT_SUMMARY_SORT,
  DEFAULT_TRANSACTION_SORT,
  type ReportFilters,
  type SchoolSummaryQuery,
  type SchoolSummaryRowDto,
  SUMMARY_SORT_FIELDS,
  TRANSACTION_SORT_FIELDS,
  type TransactionRowDto,
  type TransactionsQuery,
} from './financial-reports.schemas.js';

export interface FinancialReportsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly timeZone: string;
  readonly now?: () => Date;
}

/** Filters with the period and currency made explicit, as stored on an export job. */
export interface ResolvedFilters {
  readonly from: string;
  readonly to: string;
  readonly currency: string;
  readonly purpose: PurposeFilter;
  readonly schoolId?: string | undefined;
  readonly categoryId?: string | undefined;
  readonly method?: string | undefined;
  readonly status?: PaymentStatus | undefined;
}

export type TransactionSort = SortField<(typeof TRANSACTION_SORT_FIELDS)[number]>[];
export type SummarySort = SortField<(typeof SUMMARY_SORT_FIELDS)[number]>[];

/** Expected failures of a generation, reported to the user as they are. */
export class ReportFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly rowCount: number | null = null,
  ) {
    super(message);
  }
}

interface SchoolRef {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
}

const TRANSACTION_COLUMNS_SQL: Record<TransactionSort[number]['field'], string> = {
  transactionDate: 's.txn_at',
  amount: 's.amount',
  schoolName: 'sc.name',
  status: 's.status',
  studentName: 's.full_name',
};

export function sortText(sort: readonly SortField<string>[]): string {
  return sort.map(({ field, direction }) => `${direction === 'desc' ? '-' : ''}${field}`).join(',');
}

const ZERO_FIGURES = {
  paymentCount: 0,
  totalAmount: '0.00',
  collectedCount: 0,
  gross: '0.00',
  refunds: '0.00',
  net: '0.00',
  pendingCount: 0,
  pendingAmount: '0.00',
  failedCount: 0,
  failedAmount: '0.00',
};
type SummaryFigures = typeof ZERO_FIGURES;

function sumFigures(items: readonly SummaryFigures[]): SummaryFigures {
  const total = (
    key: 'totalAmount' | 'gross' | 'refunds' | 'net' | 'pendingAmount' | 'failedAmount',
  ) => addMoney('0.00', ...items.map((item) => item[key]));
  const count = (key: 'paymentCount' | 'collectedCount' | 'pendingCount' | 'failedCount') =>
    items.reduce((sum, item) => sum + item[key], 0);
  return {
    paymentCount: count('paymentCount'),
    totalAmount: total('totalAmount'),
    collectedCount: count('collectedCount'),
    gross: total('gross'),
    refunds: total('refunds'),
    net: total('net'),
    pendingCount: count('pendingCount'),
    pendingAmount: total('pendingAmount'),
    failedCount: count('failedCount'),
    failedAmount: total('failedAmount'),
  };
}

/**
 * Financial report previews and the report documents the export job writes (ADR 0018). Figures
 * come from the revenue module's repository (ADR 0016) with the same scope, so a report and the
 * revenue dashboard agree for the same filters. Every call is bounded by the session's
 * organization; school and category filters are checked against it.
 */
export class FinancialReportsService {
  private readonly now: () => Date;

  constructor(private readonly deps: FinancialReportsDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  organizationOf(principal: Principal): string {
    const tenant = requireTenant(principal);
    if (tenant.schoolId) throw AppError.forbidden(undefined, 'school-scoped-session');
    return tenant.organizationId;
  }

  async options(principal: Principal) {
    const organizationId = this.organizationOf(principal);
    const revenue = new OrganizationRevenueRepository(this.deps.db);
    const [schools, categories, currencies, methods] = await Promise.all([
      new FinancialReportsRepository(this.deps.db).schools(organizationId),
      revenue.categories(organizationId),
      revenue.currencies(organizationId),
      revenue.methods(organizationId),
    ]);
    const now = this.now();
    return {
      timeZone: this.deps.timeZone,
      today: todayInTimeZone(now, this.deps.timeZone),
      defaultPeriod: defaultRevenuePeriod(now, this.deps.timeZone),
      maxRangeDays: MAX_PERIOD_DAYS,
      defaultCurrency: currencies[0] ?? FALLBACK_CURRENCY,
      currencies: currencies.length > 0 ? currencies : [FALLBACK_CURRENCY],
      purposes: [...PURPOSE_FILTERS],
      defaultPurpose: 'REGISTRATION_FEE' as const,
      statuses: [...PAYMENT_STATUSES],
      methods,
      schools: schools.map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        isActive: row.is_active,
      })),
      categories: categories.map((row) => ({
        id: row.id,
        name: row.name,
        isActive: row.is_active,
      })),
      reportTypes: [
        {
          type: 'TRANSACTIONS' as const,
          title: REPORT_TITLES.TRANSACTIONS,
          description:
            'Every payment in the period with its student, school, amounts, status and dates.',
          columns: columnAvailability('TRANSACTIONS'),
          sortFields: [...TRANSACTION_SORT_FIELDS],
          defaultSort: DEFAULT_TRANSACTION_SORT,
        },
        {
          type: 'SCHOOL_PAYMENT_SUMMARY' as const,
          title: REPORT_TITLES.SCHOOL_PAYMENT_SUMMARY,
          description:
            'Payments grouped by school: paid, refunded, net, pending and failed. Not an invoice report: the platform does not issue invoices.',
          columns: columnAvailability('SCHOOL_PAYMENT_SUMMARY'),
          sortFields: [...SUMMARY_SORT_FIELDS],
          defaultSort: DEFAULT_SUMMARY_SORT,
        },
      ],
      formats: EXPORT_FORMATS.map((format) => ({
        format,
        maxRows: EXPORT_MAX_ROWS[format],
        extension: format.toLowerCase(),
      })),
      retentionDays: EXPORT_RETENTION_DAYS,
      filters: UNAVAILABLE_FILTERS,
      scheduling: SCHEDULING_UNAVAILABLE,
    };
  }

  /** Validates filters against the organization and makes the period and currency explicit. */
  async resolve(organizationId: string, filters: ReportFilters): Promise<ResolvedFilters> {
    const revenue = new OrganizationRevenueRepository(this.deps.db);
    const now = this.now();
    const range: ReportingPeriod =
      filters.from === undefined && filters.to === undefined
        ? defaultRevenuePeriod(now, this.deps.timeZone)
        : resolvePeriod(filters, now, this.deps.timeZone);
    const [schoolOk, categoryOk, currencies] = await Promise.all([
      filters.schoolId ? revenue.schoolExists(organizationId, filters.schoolId) : true,
      filters.categoryId && filters.categoryId !== 'UNASSIGNED'
        ? revenue.categoryExists(organizationId, filters.categoryId)
        : true,
      filters.currency ? [] : revenue.currencies(organizationId),
    ]);
    // Another organization's school or category looks exactly like one that does not exist.
    const issues = [
      ...(schoolOk ? [] : [{ field: 'schoolId', issue: 'no such school in your organization' }]),
      ...(categoryOk
        ? []
        : [{ field: 'categoryId', issue: 'no such category in your organization' }]),
    ];
    if (issues.length > 0) throw AppError.validation(issues);
    return {
      from: range.from,
      to: range.to,
      currency: filters.currency ?? currencies[0] ?? FALLBACK_CURRENCY,
      purpose: filters.purpose,
      ...(filters.schoolId ? { schoolId: filters.schoolId } : {}),
      ...(filters.categoryId ? { categoryId: filters.categoryId } : {}),
      ...(filters.method ? { method: filters.method } : {}),
      ...(filters.status ? { status: filters.status } : {}),
    };
  }

  private scope(organizationId: string, filters: ResolvedFilters) {
    const scope: RevenueScope = {
      organizationId,
      currency: filters.currency,
      purpose: filters.purpose,
      schoolId: filters.schoolId,
      categoryId: filters.categoryId,
      method: filters.method,
    };
    const window: RevenueWindow = {
      range: { from: filters.from, to: filters.to },
      timeZone: this.deps.timeZone,
    };
    return { scope, window };
  }

  private context(filters: ResolvedFilters, type: ReportType) {
    return {
      currency: filters.currency,
      period: { from: filters.from, to: filters.to },
      purpose: filters.purpose,
      timeZone: this.deps.timeZone,
      columns: columnAvailability(type),
    };
  }

  // --- previews -----------------------------------------------------------------------------

  async transactions(principal: Principal, query: TransactionsQuery) {
    const organizationId = this.organizationOf(principal);
    const filters = await this.resolve(organizationId, query);
    const { limit, offset } = toLimitOffset(query);
    const page = await this.transactionPage(this.deps.db, organizationId, filters, query.sort, {
      limit,
      offset,
    });
    await this.deps.audit.record({
      action: 'financial-reports.transactions.previewed',
      outcome: 'success',
      actor: { type: 'user', id: principal.userId },
      resource: { type: 'payment', id: null },
      tenant: { organizationId },
      metadata: {
        filters,
        page: query.page,
        returned: page.items.length,
        total: page.totals.count,
      },
    });
    return {
      ...this.context(filters, 'TRANSACTIONS'),
      items: page.items,
      page: buildPageMeta(query, page.totals.count),
      totals: page.totals,
    };
  }

  async schoolSummary(principal: Principal, query: SchoolSummaryQuery) {
    const organizationId = this.organizationOf(principal);
    const filters = await this.resolve(organizationId, query);
    const summary = await this.schoolSummaryData(organizationId, filters, query.sort);
    return {
      ...this.context(filters, 'SCHOOL_PAYMENT_SUMMARY'),
      invoices: NO_INVOICE_DATA,
      ...summary,
    };
  }

  // --- shared by previews and exports -------------------------------------------------------

  async transactionPage(
    db: DbExecutor,
    organizationId: string,
    filters: ResolvedFilters,
    sort: TransactionSort,
    paging: { limit: number; offset: number },
    schools?: ReadonlyMap<string, SchoolRef>,
  ) {
    const { scope, window } = this.scope(organizationId, filters);
    const schoolMap = schools ?? (await this.schoolMap(db, organizationId));
    const { rows, totals } = await new OrganizationRevenueRepository(db).transactions(
      scope,
      window,
      {
        status: filters.status,
        orderBy: sort.map(({ field, direction }) => ({
          column: TRANSACTION_COLUMNS_SQL[field],
          direction,
        })),
        limit: paging.limit,
        offset: paging.offset,
      },
    );
    const items: TransactionRowDto[] = rows.map((row) => {
      const status = row.status as PaymentStatus;
      // Same rule as the revenue dashboard: the amount counts as paid only when collected.
      const paidAmount = statusGroup(status) === 'COLLECTED' ? money(row.amount) : '0.00';
      const refunded = money(row.amount_refunded);
      const school = row.school_id ? schoolMap.get(row.school_id) : undefined;
      return {
        paymentId: row.id,
        gatewayTransactionId: row.provider_transaction_id,
        student: { id: row.student_id, name: row.full_name },
        school: school ? { id: school.id, code: school.code, name: school.name } : null,
        category:
          row.category_id && row.category_name
            ? { id: row.category_id, name: row.category_name }
            : null,
        purpose: row.purpose,
        paymentMode: 'ONLINE' as const,
        method: row.method,
        currency: row.currency,
        amount: money(row.amount),
        tax: null,
        paidAmount,
        refundedAmount: refunded,
        netAmount: subtractMoney(paidAmount, refunded),
        status,
        transactionDate: row.txn_at.toISOString(),
        paidAt: row.paid_at?.toISOString() ?? null,
        lastRefundAt: row.last_refund_at?.toISOString() ?? null,
        invoiceReference: null,
        settlementReference: null,
      };
    });
    return {
      items,
      totals: {
        count: Number(totals.count),
        amount: money(totals.amount),
        paidAmount: money(totals.paid_amount),
        refundedAmount: money(totals.refunded_amount),
        netAmount: subtractMoney(money(totals.paid_amount), money(totals.refunded_amount)),
      },
    };
  }

  /**
   * Payments by school with the revenue dashboard's rules: payments by transaction date,
   * refunds by refund date. Lists every school of the organization (or the filtered one), plus
   * a "no school" row when some payments have none.
   */
  async schoolSummaryData(
    organizationId: string,
    filters: ResolvedFilters,
    sort: SummarySort,
    db: DbExecutor = this.deps.db,
  ): Promise<{ items: SchoolSummaryRowDto[]; totals: SummaryFigures }> {
    const { scope, window } = this.scope(organizationId, filters);
    const revenue = new OrganizationRevenueRepository(db);
    const [schools, payments, refunds] = await Promise.all([
      new FinancialReportsRepository(db).schools(organizationId),
      revenue.payments(scope, window, { kind: 'school' }),
      revenue.refunds(scope, window, { kind: 'school' }),
    ]);
    const paymentsBy = new Map(payments.map((row) => [row.key, row]));
    const refundsBy = new Map(refunds.map((row) => [row.key, row]));
    const figures = (key: string): SummaryFigures => {
      const p = paymentsBy.get(key);
      const r = refundsBy.get(key);
      if (!p && !r) return ZERO_FIGURES;
      const gross = money(p?.gross);
      const refundTotal = money(r?.refunds);
      return {
        paymentCount: Number(p?.payment_count ?? 0),
        totalAmount: money(p?.amount),
        collectedCount: Number(p?.collected_count ?? 0),
        gross,
        refunds: refundTotal,
        net: subtractMoney(gross, refundTotal),
        pendingCount: Number(p?.pending_count ?? 0),
        pendingAmount: money(p?.pending_amount),
        failedCount: Number(p?.failed_count ?? 0),
        failedAmount: money(p?.failed_amount),
      };
    };
    const listed = filters.schoolId
      ? schools.filter((row) => row.id === filters.schoolId)
      : schools;
    const items: SchoolSummaryRowDto[] = listed.map((row) => ({
      school: { id: row.id, code: row.code, name: row.name, isActive: row.is_active },
      ...figures(row.id),
    }));
    if (!filters.schoolId && (paymentsBy.has('') || refundsBy.has(''))) {
      items.push({ school: null, ...figures('') });
    }
    const name = (item: SchoolSummaryRowDto) => item.school?.name ?? '\uFFFF';
    items.sort((a, b) => {
      for (const { field, direction } of sort) {
        const order = direction === 'desc' ? -1 : 1;
        const compared =
          field === 'schoolName'
            ? name(a).localeCompare(name(b))
            : field === 'collectedCount'
              ? a.collectedCount - b.collectedCount
              : Number(a[field]) - Number(b[field]);
        if (compared !== 0) return compared * order;
      }
      return name(a).localeCompare(name(b));
    });
    return { items, totals: sumFigures(items) };
  }

  private async schoolMap(db: DbExecutor, organizationId: string) {
    const schools = await new FinancialReportsRepository(db).schools(organizationId);
    return new Map<string, SchoolRef>(
      schools.map((row) => [
        row.id,
        { id: row.id, code: row.code, name: row.name, isActive: row.is_active },
      ]),
    );
  }

  // --- export documents ---------------------------------------------------------------------

  /**
   * Builds the document an export writes. Transactions are read in batches inside one
   * REPEATABLE READ transaction, so the rows and the totals come from the same snapshot even if
   * payments change while the export runs.
   */
  async buildDocument(job: {
    organizationId: string;
    reference: string;
    reportType: ReportType;
    format: ExportFormat;
    filters: ResolvedFilters;
    sort: string | undefined;
    onProgress: (progress: number) => Promise<void>;
  }): Promise<{ document: ReportDocument; rowCount: number }> {
    const { organizationId, filters } = job;
    const meta = await this.meta(organizationId, job.reference, filters, job.sort);
    const limit = EXPORT_MAX_ROWS[job.format];
    const columns = COLUMNS[job.reportType];
    const notRecorded = columns.filter((column) => column.notRecorded);
    const notes = [
      ...[...new Set(notRecorded.map((column) => column.notRecorded))].map((reason) => {
        const headers = notRecorded
          .filter((column) => column.notRecorded === reason)
          .map((column) => column.header)
          .join(', ');
        return `${headers}: not recorded. ${reason ? NOT_RECORDED_REASONS[reason].message : ''}`;
      }),
      'Payment mode: every payment is an online gateway payment; offline payments are not recorded.',
      'Amounts are in the currency shown and are never added across currencies.',
    ];

    if (job.reportType === 'SCHOOL_PAYMENT_SUMMARY') {
      const sort = parseSort(job.sort ?? DEFAULT_SUMMARY_SORT, SUMMARY_SORT_FIELDS);
      const { items, totals } = await this.schoolSummaryData(organizationId, filters, sort);
      await job.onProgress(60);
      const row = (label: [string, string], figures: SummaryFigures): Cell[] => [
        label[0],
        label[1],
        filters.currency,
        figures.paymentCount,
        figures.totalAmount,
        figures.collectedCount,
        figures.gross,
        figures.refunds,
        figures.net,
        figures.pendingCount,
        figures.pendingAmount,
        figures.failedCount,
        figures.failedAmount,
        null,
        null,
        null,
        null,
        null,
      ];
      return {
        document: {
          title: REPORT_TITLES.SCHOOL_PAYMENT_SUMMARY,
          subtitle:
            'Payments grouped by school. This is not an invoice report: the platform does not issue invoices.',
          meta: [...meta, ['Schools', String(items.length)]],
          notes: [
            ...notes,
            'Payments and amounts count payments by transaction date (paid time when paid, otherwise creation time); refunds count on the date the refund succeeded, so net revenue matches the revenue dashboard.',
          ],
          columns,
          rows: items.map((item) =>
            row(
              item.school
                ? [item.school.code, item.school.name]
                : ['', 'No school (student not linked to a school)'],
              item,
            ),
          ),
          totals: row(['Total', ''], totals),
          emptyMessage: 'There are no schools in this organization.',
          pageSize: 'A4',
        },
        rowCount: items.length,
      };
    }

    const sort = parseSort(job.sort ?? DEFAULT_TRANSACTION_SORT, TRANSACTION_SORT_FIELDS);
    return this.deps.db
      .transaction()
      .setIsolationLevel('repeatable read')
      .execute(async (trx) => {
        const schools = await this.schoolMap(trx, organizationId);
        const first = await this.transactionPage(
          trx,
          organizationId,
          filters,
          sort,
          { limit: EXPORT_BATCH_SIZE, offset: 0 },
          schools,
        );
        const totals = first.totals;
        if (totals.count > limit) {
          throw new ReportFailure(
            'TOO_MANY_ROWS',
            `The report has ${String(totals.count)} rows; a ${job.format} export holds at most ${String(limit)}. Narrow the filters or choose another format.`,
            totals.count,
          );
        }
        const items = [...first.items];
        while (items.length < totals.count) {
          await job.onProgress(10 + Math.floor((items.length / totals.count) * 60));
          const next = await this.transactionPage(
            trx,
            organizationId,
            filters,
            sort,
            { limit: EXPORT_BATCH_SIZE, offset: items.length },
            schools,
          );
          if (next.items.length === 0) break;
          items.push(...next.items);
        }
        await job.onProgress(70);
        const zone = this.deps.timeZone;
        const rows: Cell[][] = items.map((item) => [
          item.paymentId,
          item.gatewayTransactionId,
          item.student.id,
          item.student.name,
          item.school?.code ?? null,
          item.school?.name ?? null,
          item.category?.name ?? null,
          PURPOSE_LABELS[item.purpose] ?? item.purpose,
          'Online',
          item.method,
          item.currency,
          item.amount,
          null,
          item.paidAmount,
          item.refundedAmount,
          item.netAmount,
          STATUS_LABELS[item.status] ?? item.status,
          formatDateTime(new Date(item.transactionDate), zone),
          formatDateTime(item.paidAt ? new Date(item.paidAt) : null, zone),
          formatDateTime(item.lastRefundAt ? new Date(item.lastRefundAt) : null, zone),
          null,
          null,
        ]);
        const totalsRow: Cell[] = columns.map(() => null);
        totalsRow[0] = `Total (${String(totals.count)} transactions)`;
        totalsRow[11] = totals.amount;
        totalsRow[13] = totals.paidAmount;
        totalsRow[14] = totals.refundedAmount;
        totalsRow[15] = totals.netAmount;
        return {
          document: {
            title: REPORT_TITLES.TRANSACTIONS,
            meta: [...meta, ['Rows', String(totals.count)]],
            notes: [
              ...notes,
              'Transaction date: paid time for paid payments, otherwise the time the payment was created. Refund amount: everything refunded on the payment so far; the revenue dashboard and the school summary count refunds on their own refund date.',
              'Paid amount counts only collected payments (successful, partially refunded or refunded); pending and failed payments show 0.00.',
            ],
            columns,
            rows,
            totals: totalsRow,
            emptyMessage: 'No transactions match these filters.',
            pageSize: 'A3' as const,
          },
          rowCount: totals.count,
        };
      });
  }

  private async meta(
    organizationId: string,
    reference: string,
    filters: ResolvedFilters,
    sort: string | undefined,
  ): Promise<[string, string][]> {
    const db = this.deps.db;
    const zone = this.deps.timeZone;
    const organization = await sql<{ name: string }>`
      select name from organizations where id = ${organizationId}
    `.execute(db);
    const meta: [string, string][] = [
      ['Organization', organization.rows[0]?.name ?? organizationId],
      ['Job ID', reference],
      ['Period', `${filters.from} to ${filters.to} (${zone})`],
      ['Fee type', PURPOSE_LABELS[filters.purpose] ?? filters.purpose],
      ['Currency', filters.currency],
    ];
    if (filters.schoolId) {
      const school = await sql<{ name: string; code: string }>`
        select name, code from schools where id = ${filters.schoolId}
      `.execute(db);
      const row = school.rows[0];
      meta.push(['School', row ? `${row.name} (${row.code})` : 'Unknown school']);
    }
    if (filters.categoryId === 'UNASSIGNED') {
      meta.push(['Category', 'Students without a category']);
    } else if (filters.categoryId) {
      const category = await sql<{ name: string }>`
        select name from student_categories where id = ${filters.categoryId}
      `.execute(db);
      meta.push(['Category', category.rows[0]?.name ?? 'Unknown category']);
    }
    if (filters.method) meta.push(['Payment method', filters.method]);
    if (filters.status)
      meta.push(['Payment status', STATUS_LABELS[filters.status] ?? filters.status]);
    if (sort) meta.push(['Sorted by', sort]);
    meta.push(['Generated', `${formatDateTime(this.now(), zone) ?? ''} (${zone})`]);
    return meta;
  }
}

/** Parses a stored sort text; unknown fields are dropped (stored values were validated). */
export function parseSort<const TField extends string>(
  text: string,
  allowed: readonly TField[],
): SortField<TField>[] {
  return text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map((part) => ({
      field: part.replace(/^[-+]/, '') as TField,
      direction: part.startsWith('-') ? ('desc' as const) : ('asc' as const),
    }))
    .filter((item) => allowed.includes(item.field));
}
