export function createRetentionScheduler({
  retention,
  intervalMs = 6 * 60 * 60 * 1000,
  onError = (error) => console.error('Document retention scheduler run failed:', error?.message || error)
}) {
  let timer = null;
  let running = false;

  async function runOnce() {
    if (running) return [];
    running = true;
    try {
      return await retention.runEligibleJobs();
    } catch (error) {
      onError(error);
      return [];
    } finally {
      running = false;
    }
  }

  function start() {
    if (timer) return;
    runOnce();
    timer = setInterval(() => { runOnce(); }, intervalMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  function stop() {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  }

  return { start, stop, runOnce };
}
