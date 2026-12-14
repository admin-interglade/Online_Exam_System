import { currentCorrelationId } from './correlation-scope';
import { logger } from './logger';

/**
 * Logs the browser going offline and coming back (the exam runner adds its own attempt-level
 * entries). One id per outage, so the disconnect and the reconnect can be found together.
 * Returns a function that removes the listeners.
 */
export function installNetworkLogging(target: Window = window): () => void {
  let outageId: string | null = null;
  let offlineAt = 0;
  const onOffline = () => {
    if (outageId) return;
    outageId = currentCorrelationId();
    offlineAt = Date.now();
    logger.warn('Network disconnected', {
      operation: 'network.disconnected',
      correlationId: outageId,
    });
  };
  const onOnline = () => {
    if (!outageId) return;
    logger.info('Network reconnected', {
      operation: 'network.reconnected',
      correlationId: outageId,
      durationMs: Date.now() - offlineAt,
    });
    outageId = null;
  };
  target.addEventListener('offline', onOffline);
  target.addEventListener('online', onOnline);
  return () => {
    target.removeEventListener('offline', onOffline);
    target.removeEventListener('online', onOnline);
  };
}
