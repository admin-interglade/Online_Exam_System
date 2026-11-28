/**
 * Loader for the supported CAPTCHA providers. All three expose the same explicit-render API
 * (`render`, `reset`, optional `remove`), so one widget component serves whichever provider
 * the project approves. Only the public site key is used here; the secret key and the token
 * verification live on the backend.
 */
export const CAPTCHA_PROVIDERS = ['turnstile', 'hcaptcha', 'recaptcha'] as const;
export type CaptchaProvider = (typeof CAPTCHA_PROVIDERS)[number];

export type CaptchaWidgetId = string | number;

export interface CaptchaApi {
  render: (container: HTMLElement, params: Record<string, unknown>) => CaptchaWidgetId;
  reset: (widgetId?: CaptchaWidgetId) => void;
  remove?: (widgetId: CaptchaWidgetId) => void;
}

interface ProviderDefinition {
  scriptUrl: string;
  /** Name of the global object the provider script defines. */
  globalName: string;
  /** Narrowest width (px) the standard widget fits in; below it the compact size is used. */
  minWidth: number;
  /** `size` value for containers at least `minWidth` wide. */
  regularSize: string;
}

const PROVIDER_DEFINITIONS: Record<CaptchaProvider, ProviderDefinition> = {
  turnstile: {
    scriptUrl: 'https://challenges.cloudflare.com/turnstile/v0/api.js',
    globalName: 'turnstile',
    minWidth: 300,
    regularSize: 'flexible',
  },
  hcaptcha: {
    scriptUrl: 'https://js.hcaptcha.com/1/api.js',
    globalName: 'hcaptcha',
    minWidth: 304,
    regularSize: 'normal',
  },
  recaptcha: {
    scriptUrl: 'https://www.google.com/recaptcha/api.js',
    globalName: 'grecaptcha',
    minWidth: 304,
    regularSize: 'normal',
  },
};

const LOAD_TIMEOUT_MS = 15_000;

const pendingLoads = new Map<CaptchaProvider, Promise<CaptchaApi>>();

function isCaptchaApi(value: unknown): value is CaptchaApi {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<Record<keyof CaptchaApi, unknown>>;
  return typeof candidate.render === 'function' && typeof candidate.reset === 'function';
}

/** Widget `size` that fits a container of the given width, down to 320px viewports. */
export function captchaSizeFor(provider: CaptchaProvider, containerWidth: number): string {
  const { minWidth, regularSize } = PROVIDER_DEFINITIONS[provider];
  // A width of 0 means "not measurable" (e.g. not laid out yet), not "too narrow".
  return containerWidth > 0 && containerWidth < minWidth ? 'compact' : regularSize;
}

/**
 * Loads the provider script once per page and resolves with its API. A failed load is not
 * cached, so calling again retries (for example after a network drop).
 */
export function loadCaptchaApi(provider: CaptchaProvider): Promise<CaptchaApi> {
  const pending = pendingLoads.get(provider);
  if (pending) return pending;

  const { scriptUrl, globalName } = PROVIDER_DEFINITIONS[provider];
  const callbackName = `__oesCaptchaLoaded_${provider}`;
  const globals = window as unknown as Record<string, unknown>;

  const load = new Promise<CaptchaApi>((resolve, reject) => {
    const script = document.createElement('script');
    let timer = 0;
    const fail = () => {
      window.clearTimeout(timer);
      script.remove();
      // Left as a no-op so a late provider callback cannot throw.
      globals[callbackName] = () => undefined;
      pendingLoads.delete(provider);
      reject(new Error('The CAPTCHA script could not be loaded.'));
    };
    timer = window.setTimeout(fail, LOAD_TIMEOUT_MS);

    globals[callbackName] = () => {
      const api = globals[globalName];
      if (!isCaptchaApi(api)) {
        fail();
        return;
      }
      window.clearTimeout(timer);
      resolve(api);
    };

    script.src = `${scriptUrl}?render=explicit&onload=${callbackName}`;
    script.async = true;
    script.defer = true;
    script.addEventListener('error', fail);
    document.head.append(script);
  });

  pendingLoads.set(provider, load);
  return load;
}
