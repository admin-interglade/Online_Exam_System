import type { Logger } from 'pino';

/**
 * Runtime log-level control (docs/structured-logging-api.md, decision 7). The configured
 * `LOG_LEVEL` is the default. An operator can change the level of THIS instance for a limited
 * time (at most 60 minutes, so a forgotten DEBUG never runs for days); it then reverts by itself.
 * The change is per instance and per environment, never persisted.
 */
export const RUNTIME_LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'fatal'] as const;
export type RuntimeLogLevel = (typeof RUNTIME_LOG_LEVELS)[number];

export const MAX_LEVEL_MINUTES = 60;
export const DEFAULT_LEVEL_MINUTES = 15;

export interface LogLevelState {
  readonly level: string;
  readonly defaultLevel: string;
  readonly expiresAt: Date | null;
}

export class LogLevelController {
  private timer: NodeJS.Timeout | undefined;
  private expiresAt: Date | null = null;

  constructor(
    private readonly logger: Logger,
    private readonly defaultLevel: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  state(): LogLevelState {
    return { level: this.logger.level, defaultLevel: this.defaultLevel, expiresAt: this.expiresAt };
  }

  /** Sets a temporary level. Returns the previous level and the new state. */
  set(
    level: RuntimeLogLevel,
    minutes: number = DEFAULT_LEVEL_MINUTES,
  ): LogLevelState & {
    readonly previousLevel: string;
  } {
    const previousLevel = this.logger.level;
    const bounded = Math.min(MAX_LEVEL_MINUTES, Math.max(1, Math.floor(minutes)));
    this.clearTimer();
    if (level === this.defaultLevel) {
      this.logger.level = this.defaultLevel;
      this.expiresAt = null;
    } else {
      this.logger.level = level;
      this.expiresAt = new Date(this.now().getTime() + bounded * 60_000);
      this.timer = setTimeout(() => {
        this.reset();
      }, bounded * 60_000);
      this.timer.unref();
    }
    return { ...this.state(), previousLevel };
  }

  /** Back to the configured level (the timer calls it; tests call it directly). */
  reset(): void {
    this.clearTimer();
    this.logger.level = this.defaultLevel;
    this.expiresAt = null;
    this.logger.info({ operation: 'logging.level.reverted' }, 'log level reverted to the default');
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }
}

const controllers = new WeakMap<Logger, LogLevelController>();

/** One controller per logger, created on first use with the logger's current level as default. */
export function logLevelControllerFor(logger: Logger): LogLevelController {
  let controller = controllers.get(logger);
  if (!controller) {
    controller = new LogLevelController(logger, logger.level);
    controllers.set(logger, controller);
  }
  return controller;
}
