import { useDispatch, useSelector } from 'react-redux';

import { type AppDispatch, type RootState } from './index';

/** Typed Redux hooks. Always use these instead of the untyped react-redux versions. */
export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
