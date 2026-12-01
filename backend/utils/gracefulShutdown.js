// Drain HTTP before closing resources used by in-flight requests.
function registerGracefulShutdown({ server, analyticsWorker, sequelize, signals = process, timeoutMs = 25000 }) {
  let closing;
  const shutdown = () => {
    if (closing) return closing;
    const deadline = setTimeout(() => {
      console.error(JSON.stringify({ component: 'api', errorCode: 'SHUTDOWN_TIMEOUT' }));
      signals.exit(1);
    }, timeoutMs);
    deadline.unref?.();
    closing = (async () => {
      try {
        await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      } catch {
        signals.exitCode = 1;
      }
      try { await analyticsWorker.stop(); }
      catch { signals.exitCode = 1; }
      try { await sequelize.close(); }
      catch { signals.exitCode = 1; }
      clearTimeout(deadline);
      signals.removeListener('SIGTERM', shutdown);
      signals.removeListener('SIGINT', shutdown);
    })();
    return closing;
  };
  signals.on('SIGTERM', shutdown);
  signals.on('SIGINT', shutdown);
  return shutdown;
}
module.exports = { registerGracefulShutdown };
