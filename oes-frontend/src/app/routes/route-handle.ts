import { type ComponentType } from 'react';
import { type RouteObject, type UIMatch } from 'react-router';
import { type LucideIcon } from 'lucide-react';

import { type AccessRequirement } from '@/types/auth';

/**
 * Metadata attached to a route via `handle`. Layouts read it to set the document title and
 * build breadcrumbs, so pages never wire these up themselves.
 */
export interface RouteHandle {
  /** Document title segment for this route. */
  title?: string;
  /** Breadcrumb label; omit to leave the route out of the trail. */
  breadcrumb?: string;
  /** Public layout only: let the page span the full viewport width (e.g. the landing page). */
  fullBleed?: boolean;
  /** Auth layout only: use the wide card for long forms (e.g. registration). */
  wideCard?: boolean;
}

/** A sidebar entry contributed by a feature module. */
export interface NavigationItem {
  id: string;
  label: string;
  to: string;
  icon: LucideIcon;
  /** Hidden when the current user does not satisfy it. Backend must still enforce. */
  access?: AccessRequirement;
  /** Lower numbers render first. */
  order?: number;
}

/**
 * The contract a feature module implements to plug into the app: register it once in
 * app/routes/feature-registry.ts. `routes` nest under the authenticated admin shell;
 * `publicRoutes` nest under PublicLayout and are reachable by anonymous visitors;
 * `guestRoutes` nest under AuthLayout for signed-out users only (signed-in users are
 * redirected away), e.g. registration.
 */
/**
 * A control a feature adds to the signed-in header (e.g. a notification bell). Loaded lazily, so
 * it may import the router and other app modules without an import cycle.
 */
export interface HeaderAction {
  id: string;
  /** Hidden when the current user does not satisfy it. Backend must still enforce. */
  access?: AccessRequirement;
  load: () => Promise<{ default: ComponentType }>;
  /** Lower numbers render first (left of the theme and account menus). */
  order?: number;
}

export interface FeatureModule {
  id: string;
  routes: RouteObject[];
  publicRoutes?: RouteObject[];
  guestRoutes?: RouteObject[];
  /**
   * Pages opened from an emailed link carrying a one-time token (password reset, invitation).
   * Rendered in AuthLayout for everyone: signed-in users are asked to sign out instead of being
   * redirected, which would lose the token (see SignOutToContinue).
   */
  linkRoutes?: RouteObject[];
  navigation?: NavigationItem[];
  headerActions?: HeaderAction[];
}

export function getRouteHandle(match: UIMatch): RouteHandle | undefined {
  const { handle } = match;
  if (typeof handle !== 'object' || handle === null) return undefined;
  return handle;
}
