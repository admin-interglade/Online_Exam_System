/**
 * The release identifier of this deployment (docs/error-tracking-api.md decision 2):
 * `api@2026.10.30.1`, `evaluation-worker@2026.10.30.1`. CI sets RELEASE_VERSION
 * (`YYYY.MM.DD.<run number>`); without it the package version plus the short commit is used, and
 * `dev` for a local checkout. Pure: reads only the values it is given.
 */
const SAFE_VERSION = /^[A-Za-z0-9._+-]{1,64}$/;

export interface ReleaseInputs {
  readonly releaseVersion?: string | undefined;
  readonly packageVersion?: string | undefined;
  readonly gitSha?: string | undefined;
}

export function releaseVersion(inputs: ReleaseInputs): string {
  const explicit = inputs.releaseVersion?.trim();
  if (explicit && SAFE_VERSION.test(explicit)) return explicit;
  const sha = inputs.gitSha?.trim().slice(0, 7);
  const base = inputs.packageVersion?.trim();
  if (base && sha && SAFE_VERSION.test(`${base}+${sha}`)) return `${base}+${sha}`;
  return 'dev';
}

/** `component@version`, the name Sentry groups regressions by. */
export function releaseFor(component: string, inputs: ReleaseInputs): string {
  return `${component}@${releaseVersion(inputs)}`;
}
