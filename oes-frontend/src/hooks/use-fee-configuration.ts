import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  couponListQueryKey,
  FEE_CONFIGURATION_QUERY_KEY,
  feeConfigurationService,
  feeListQueryKey,
} from '@/services/fee-configuration/fee-configuration-service';
import {
  type ConfigStatus,
  type CouponInput,
  type CouponQuery,
  type FeeConfigurationInput,
  type FeeConfigurationQuery,
} from '@/types/fee-configuration';

const LIST_OPTIONS = {
  placeholderData: keepPreviousData,
  retry: (failureCount: number, error: ApiError) => !error.isClientError && failureCount < 2,
  meta: { suppressErrorNotification: true },
} as const;

export function useFeeConfigurations(query: FeeConfigurationQuery) {
  return useQuery({
    queryKey: feeListQueryKey(query),
    queryFn: ({ signal }) => feeConfigurationService.listFees(query, signal),
    ...LIST_OPTIONS,
  });
}

export function useCoupons(query: CouponQuery) {
  return useQuery({
    queryKey: couponListQueryKey(query),
    queryFn: ({ signal }) => feeConfigurationService.listCoupons(query, signal),
    ...LIST_OPTIONS,
  });
}

/** Every write re-reads the lists afterwards, whatever the outcome. Never retried. */
function useConfigMutation<TVariables>(mutationFn: (variables: TVariables) => Promise<void>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    retry: false,
    meta: { suppressErrorNotification: true },
    onSettled: () => queryClient.invalidateQueries({ queryKey: FEE_CONFIGURATION_QUERY_KEY }),
  });
}

export function useSaveFeeConfiguration() {
  return useConfigMutation((request: { id: string | null; input: FeeConfigurationInput }) =>
    feeConfigurationService.saveFee(request.id, request.input),
  );
}

export function useSetFeeStatus() {
  return useConfigMutation((request: { id: string; status: ConfigStatus }) =>
    feeConfigurationService.setFeeStatus(request.id, request.status),
  );
}

export function useSaveCoupon() {
  return useConfigMutation((request: { id: string | null; input: CouponInput }) =>
    feeConfigurationService.saveCoupon(request.id, request.input),
  );
}

export function useSetCouponStatus() {
  return useConfigMutation((request: { id: string; status: ConfigStatus }) =>
    feeConfigurationService.setCouponStatus(request.id, request.status),
  );
}
