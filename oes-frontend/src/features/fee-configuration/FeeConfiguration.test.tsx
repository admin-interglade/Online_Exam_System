import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import {
  feeConfigurationService,
  parseCouponList,
  parseFeeList,
} from '@/services/fee-configuration/fee-configuration-service';
import { publicSiteService } from '@/services/public-site/public-site-service';
import { schoolService } from '@/services/schools/school-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type SessionUser } from '@/types/auth';
import { type ConfigPage, type Coupon, type FeeConfiguration } from '@/types/fee-configuration';

import {
  couponFormFrom,
  couponInputFrom,
  feeFormFrom,
  validateCouponForm,
  validateFeeForm,
} from './fee-model';

const ADMIN: SessionUser = {
  id: 'org-1',
  displayName: 'Org Admin',
  roles: ['ORGANIZATION_ADMIN'],
  permissions: ['configuration:read', 'configuration:manage', 'schools:manage'],
  dashboard: 'ORGANIZATION_ADMIN',
};

const FEE: FeeConfiguration = {
  id: 'FEE-101',
  categoryId: 'CAT-01',
  categoryName: null,
  examCycleId: 'CYCLE-01',
  examCycleName: null,
  registrationFee: 1000,
  reattemptFee: 500,
  currency: 'INR',
  effectiveFrom: '2026-11-01',
  effectiveTo: '2027-03-31',
  status: 'ACTIVE',
};

const COUPON: Coupon = {
  id: 'COUPON-101',
  code: 'SCHOOL10',
  discountType: 'PERCENTAGE',
  discountValue: 10,
  currency: null,
  validFrom: '2026-11-01T00:00:00Z',
  validTo: '2026-12-31T23:59:59Z',
  usageLimit: 100,
  usedCount: 12,
  schoolIds: ['SCHOOL-01'],
  status: 'ACTIVE',
};

function page<T>(items: T[]): ConfigPage<T> {
  return { items, totalItems: items.length };
}

async function renderAt(url: string, heading = 'Fees and coupons') {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  return screen.findByRole('heading', { name: heading, level: 1 });
}

beforeEach(() => {
  queryClient.clear();
  store.dispatch(sessionEstablished(ADMIN));
  vi.spyOn(publicSiteService, 'fetchCategories').mockResolvedValue([
    { id: 'CAT-01', name: 'Junior', appliesTo: 'Grades 3–4' },
    { id: 'CAT-02', name: 'Senior', appliesTo: 'Grades 5–6' },
  ]);
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('Fee configurations page', () => {
  it('lists fees with category, cycle, both fees, dates and status', async () => {
    const list = vi.spyOn(feeConfigurationService, 'listFees').mockResolvedValue(page([FEE]));
    await renderAt('/app/payments/fees');

    const row = (await screen.findByText('CYCLE-01')).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('Junior');
    expect(row).toHaveTextContent('CYCLE-01');
    expect(row).toHaveTextContent('₹1,000.00');
    expect(row).toHaveTextContent('₹500.00');
    expect(row).toHaveTextContent(/Nov 1, 2026 – Mar 31, 2027/);
    expect(row).toHaveTextContent('Active');
    expect(list).toHaveBeenCalledWith(
      { page: 1, pageSize: 20, categoryId: null, examCycleId: '', status: null },
      expect.anything(),
    );
  });

  it('filters by category and status', async () => {
    const list = vi.spyOn(feeConfigurationService, 'listFees').mockResolvedValue(page([FEE]));
    const user = userEvent.setup();
    await renderAt('/app/payments/fees');
    await screen.findByText('CYCLE-01');

    await user.click(screen.getByRole('combobox', { name: 'Category' }));
    await user.click(await screen.findByRole('option', { name: 'Senior' }));
    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    await user.click(await screen.findByRole('option', { name: 'Inactive' }));
    await waitFor(() => {
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ categoryId: 'CAT-02', status: 'INACTIVE', page: 1 }),
        expect.anything(),
      );
    });
  });

  it('validates, asks for confirmation, then creates a configuration', async () => {
    vi.spyOn(feeConfigurationService, 'listFees').mockResolvedValue(page([FEE]));
    const save = vi.spyOn(feeConfigurationService, 'saveFee').mockResolvedValue();
    const user = userEvent.setup();
    await renderAt('/app/payments/fees');
    await screen.findByText('CYCLE-01');

    await user.click(screen.getByRole('button', { name: 'Add fee configuration' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add fee configuration' });
    await user.click(within(dialog).getByRole('button', { name: 'Review changes' }));
    expect(within(dialog).getByText('Choose a category.')).toBeInTheDocument();
    expect(within(dialog).getByText('Enter the registration fee.')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('combobox', { name: /Category/ }));
    await user.click(await screen.findByRole('option', { name: 'Senior' }));
    await user.type(within(dialog).getByLabelText(/Exam cycle ID/), 'CYCLE-02');
    await user.type(within(dialog).getByLabelText(/Registration fee/), '1200');
    await user.type(within(dialog).getByLabelText(/Re-attempt fee/), '-5');
    await user.type(within(dialog).getByLabelText(/Effective from/), '2027-04-01');
    await user.click(within(dialog).getByRole('button', { name: 'Review changes' }));
    expect(within(dialog).getByText(/Enter the re-attempt fee as a number/)).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText(/Re-attempt fee/));
    await user.type(within(dialog).getByLabelText(/Re-attempt fee/), '600');
    await user.click(within(dialog).getByRole('button', { name: 'Review changes' }));

    const review = await screen.findByRole('dialog', { name: 'Review and save' });
    expect(within(review).getByText('Senior')).toBeInTheDocument();
    expect(within(review).getByText('₹1,200.00')).toBeInTheDocument();
    expect(within(review).getByText('No end date')).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();

    await user.click(within(review).getByRole('button', { name: 'Add configuration' }));
    await waitFor(() => {
      expect(save).toHaveBeenCalledWith(null, {
        categoryId: 'CAT-02',
        examCycleId: 'CYCLE-02',
        registrationFee: 1200,
        reattemptFee: 600,
        effectiveFrom: '2027-04-01',
        effectiveTo: null,
        status: 'ACTIVE',
      });
    });
    expect(await screen.findByText('Fee configuration added.')).toBeInTheDocument();
  });

  it('explains an overlapping configuration (409) and keeps the form', async () => {
    vi.spyOn(feeConfigurationService, 'listFees').mockResolvedValue(page([FEE]));
    vi.spyOn(feeConfigurationService, 'saveFee').mockRejectedValue(
      new ApiError('conflict', { status: 409 }),
    );
    const user = userEvent.setup();
    await renderAt('/app/payments/fees');

    await user.click(await screen.findByRole('button', { name: 'Actions for Junior CYCLE-01' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit fee configuration' });
    expect(within(dialog).getByLabelText(/Registration fee/)).toHaveValue('1000');
    await user.click(within(dialog).getByRole('button', { name: 'Review changes' }));
    await user.click(await screen.findByRole('button', { name: 'Save changes' }));

    const back = await screen.findByRole('dialog', { name: 'Edit fee configuration' });
    expect(within(back).getByText(/overlaps these dates/)).toBeInTheDocument();
  });

  it('deactivates after confirmation', async () => {
    vi.spyOn(feeConfigurationService, 'listFees').mockResolvedValue(page([FEE]));
    const setStatus = vi.spyOn(feeConfigurationService, 'setFeeStatus').mockResolvedValue();
    const user = userEvent.setup();
    await renderAt('/app/payments/fees');

    await user.click(await screen.findByRole('button', { name: 'Actions for Junior CYCLE-01' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Deactivate' }));
    const confirm = await screen.findByRole('dialog', { name: /Deactivate the fee for Junior/ });
    expect(setStatus).not.toHaveBeenCalled();
    await user.click(within(confirm).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => {
      expect(setStatus).toHaveBeenCalledWith('FEE-101', 'INACTIVE');
    });
    expect(await screen.findByText(/Deactivated the fee for Junior/)).toBeInTheDocument();
  });

  it('is read-only without configuration:manage', async () => {
    store.dispatch(sessionCleared());
    store.dispatch(
      sessionEstablished({ ...ADMIN, permissions: ['configuration:read', 'schools:manage'] }),
    );
    vi.spyOn(feeConfigurationService, 'listFees').mockResolvedValue(page([FEE]));
    await renderAt('/app/payments/fees');
    await screen.findByText('CYCLE-01');
    expect(screen.queryByRole('button', { name: 'Add fee configuration' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Actions for/ })).toBeNull();
  });

  it('keeps users without configuration:read out', async () => {
    store.dispatch(sessionCleared());
    store.dispatch(
      sessionEstablished({
        id: 's1',
        displayName: 'Student',
        roles: ['STUDENT'],
        permissions: ['payments:read'],
        dashboard: 'STUDENT',
      }),
    );
    const list = vi.spyOn(feeConfigurationService, 'listFees');
    await act(() => router.navigate('/app/payments/fees'));
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/unauthorized');
    });
    expect(list).not.toHaveBeenCalled();
  });

  it('shows empty and error states', async () => {
    vi.spyOn(feeConfigurationService, 'listFees')
      .mockRejectedValueOnce(new ApiError('validation', { status: 400 }))
      .mockResolvedValue(page([]));
    const user = userEvent.setup();
    await renderAt('/app/payments/fees');
    expect(
      await screen.findByText('The fee configurations could not be loaded.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('No fee configurations yet')).toBeInTheDocument();
  });
});

describe('Coupons page', () => {
  beforeEach(() => {
    vi.spyOn(schoolService, 'fetchSchools').mockResolvedValue({
      items: [],
      page: { page: 1, pageSize: 100, totalItems: 0, totalPages: 0 },
    });
  });

  it('lists coupons with discount, validity, usage, schools and status', async () => {
    vi.spyOn(feeConfigurationService, 'listCoupons').mockResolvedValue(page([COUPON]));
    await renderAt('/app/payments/coupons');

    const row = (await screen.findByText('SCHOOL10')).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('SCHOOL10');
    expect(row).toHaveTextContent('10% off');
    expect(row).toHaveTextContent('12 of 100 used');
    expect(row).toHaveTextContent('1 school');
    expect(row).toHaveTextContent('Active');
  });

  it('searches by code', async () => {
    const list = vi.spyOn(feeConfigurationService, 'listCoupons').mockResolvedValue(page([COUPON]));
    const user = userEvent.setup();
    await renderAt('/app/payments/coupons');
    await screen.findByText('SCHOOL10');

    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'school');
    await waitFor(() => {
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: 'school', page: 1 }),
        expect.anything(),
      );
    });
  });

  it('creates a coupon after review, with code in capitals and unlimited usage', async () => {
    vi.spyOn(feeConfigurationService, 'listCoupons').mockResolvedValue(page([]));
    const save = vi.spyOn(feeConfigurationService, 'saveCoupon').mockResolvedValue();
    const user = userEvent.setup();
    await renderAt('/app/payments/coupons');

    await user.click(await screen.findByRole('button', { name: 'Create coupon' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create coupon' });
    await user.type(within(dialog).getByLabelText(/Coupon code/), 'welcome20');
    await user.type(within(dialog).getByLabelText(/Discount \(%\)/), '120');
    await user.type(within(dialog).getByLabelText(/Valid from/), '2026-12-01T00:00');
    await user.type(within(dialog).getByLabelText(/Valid to/), '2026-11-01T00:00');
    await user.click(within(dialog).getByRole('button', { name: 'Review changes' }));
    expect(
      within(dialog).getByText('A percentage discount can be at most 100%.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('The expiry must be after the start.')).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText(/Discount \(%\)/));
    await user.type(within(dialog).getByLabelText(/Discount \(%\)/), '20');
    await user.clear(within(dialog).getByLabelText(/Valid to/));
    await user.type(within(dialog).getByLabelText(/Valid to/), '2026-12-31T23:59');
    await user.click(within(dialog).getByRole('button', { name: 'Review changes' }));

    const review = await screen.findByRole('dialog', { name: 'Review and save' });
    expect(within(review).getByText('WELCOME20')).toBeInTheDocument();
    expect(within(review).getByText('Unlimited')).toBeInTheDocument();
    expect(within(review).getByText('All schools')).toBeInTheDocument();
    await user.click(within(review).getByRole('button', { name: 'Create coupon' }));
    await waitFor(() => {
      expect(save).toHaveBeenCalledWith(
        null,
        expect.objectContaining({
          code: 'WELCOME20',
          discountType: 'PERCENTAGE',
          discountValue: 20,
          usageLimit: null,
          schoolIds: [],
          status: 'ACTIVE',
          validFrom: new Date('2026-12-01T00:00').toISOString(),
        }),
      );
    });
    expect(await screen.findByText('Coupon created.')).toBeInTheDocument();
  });

  it('explains a duplicate code (409)', async () => {
    vi.spyOn(feeConfigurationService, 'listCoupons').mockResolvedValue(page([COUPON]));
    vi.spyOn(feeConfigurationService, 'saveCoupon').mockRejectedValue(
      new ApiError('conflict', { status: 409 }),
    );
    const user = userEvent.setup();
    await renderAt('/app/payments/coupons');

    await user.click(await screen.findByRole('button', { name: 'Actions for coupon SCHOOL10' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit coupon' });
    await user.click(within(dialog).getByRole('button', { name: 'Review changes' }));
    await user.click(await screen.findByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/A coupon with this code already exists/)).toBeInTheDocument();
  });
});

describe('fee configuration model and parsing', () => {
  it('parses the ticket list shape and reads FIXED as FLAT', () => {
    expect(
      parseFeeList({
        success: true,
        data: [{ ...FEE, categoryName: undefined, examCycleName: undefined, secret: 'x' }],
      }).items[0],
    ).toEqual(FEE);
    const coupons = parseCouponList({
      data: { items: [{ ...COUPON, discountType: 'FIXED', currency: 'inr' }], page: {} },
    });
    expect(coupons.items[0]?.discountType).toBe('FLAT');
    expect(coupons.items[0]?.currency).toBe('INR');
    expect(() => parseFeeList({ data: [{ ...FEE, registrationFee: -1 }] })).toThrow(ApiError);
  });

  it('validates fee dates and amounts', () => {
    const form = feeFormFrom(FEE);
    expect(validateFeeForm(form)).toEqual({});
    expect(validateFeeForm({ ...form, effectiveTo: '2026-10-01' }).effectiveTo).toMatch(
      /on or after/,
    );
    expect(validateFeeForm({ ...form, registrationFee: '10.999' }).registrationFee).toBeDefined();
    expect(validateFeeForm({ ...form, effectiveTo: '' })).toEqual({});
  });

  it('validates coupons and round-trips them', () => {
    const form = couponFormFrom(COUPON);
    expect(validateCouponForm(form)).toEqual({});
    expect(couponInputFrom(form)).toEqual({
      code: 'SCHOOL10',
      discountType: 'PERCENTAGE',
      discountValue: 10,
      validFrom: new Date(form.validFrom).toISOString(),
      validTo: new Date(form.validTo).toISOString(),
      usageLimit: 100,
      schoolIds: ['SCHOOL-01'],
      status: 'ACTIVE',
    });
    expect(validateCouponForm({ ...form, usageLimit: '0' }).usageLimit).toBeDefined();
    expect(validateCouponForm({ ...form, code: 'a b' }).code).toBeDefined();
    expect(
      validateCouponForm({ ...form, discountType: 'FLAT', discountValue: '250' }).discountValue,
    ).toBeUndefined();
  });
});
