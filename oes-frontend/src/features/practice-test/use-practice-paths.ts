import { useLocation } from 'react-router';

import {
  APP_PRACTICE_PATHS,
  isPublicPracticePath,
  type PracticePaths,
  PUBLIC_PRACTICE_PATHS,
} from './paths';

/**
 * The practice screens run in two layouts: inside the signed-in app (`/app/practice…`) and on
 * the public site (`/practice-test…`, for visitors). Links and redirects stay in the layout the
 * user is in.
 */
export function usePracticePaths(): PracticePaths {
  const { pathname } = useLocation();
  return isPublicPracticePath(pathname) ? PUBLIC_PRACTICE_PATHS : APP_PRACTICE_PATHS;
}
