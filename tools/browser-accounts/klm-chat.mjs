import source from './klm.worker.js';

// Keep loading in the background if the download outlasts a chat exchange.
// Settle each message only once, including queued messages and late results.
export function createChatModel() {
  let worker, timer, retryAfter = 0;
  const queue = [];
  function release() {
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
  }
  function failed() {
    retryAfter = Date.now() + 30000;
    release();
    for (const job of queue.splice(0)) job.finish();
  }
  function next() {
    clearTimeout(timer);
    while (queue.length) {
      const job = queue[0];
      const prompt = !job.done && job.prompt();
      if (prompt) {
        timer = setTimeout(failed, 120000);
        try { worker.postMessage({...prompt, expires: job.expires}); } catch { failed(); }
        return;
      }
      queue.shift();
      job.cancel();
    }
    timer = setTimeout(release, 60000);
  }
  return (prompt, deliver, fallback) => {
    if (Date.now() < retryAfter || queue.length >= 4 || typeof Worker !== 'function') {
      fallback();
      return;
    }
    const job = {
      prompt, done: false, expires: Date.now() + 12000,
      cancel() { job.done = true; clearTimeout(job.deadline); },
      finish(reply) {
        if (job.done) return;
        job.cancel();
        if (reply) deliver(reply);
        else fallback();
      },
    };
    job.deadline = setTimeout(() => job.finish(), 12000);
    queue.push(job);
    if (queue.length > 1) return;
    try {
      if (!worker) {
        const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}));
        try { worker = new Worker(url); } finally { URL.revokeObjectURL(url); }
        const current = worker;
        worker.onerror = worker.onmessageerror = () => { if (worker === current) failed(); };
        worker.onmessage = ({data}) => {
          if (worker !== current || !queue.length) return;
          if (typeof data?.reply !== 'string') return failed();
          let reply = data.reply.replace(/[^ -~]/g, ' ').trim();
          if (reply.length > 80) reply = reply.slice(0, 77).replace(/\s+\S*$/, '') + '...';
          queue.shift().finish(/[<>]/.test(reply) ? null : reply);
          next();
        };
      }
      next();
    } catch { failed(); }
  };
}
