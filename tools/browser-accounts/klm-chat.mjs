import source from './klm.worker.js';

// One inference worker per local server. Never wait for it on the socket
// path and keep the number of pending PMs bounded during the first download.
export function createChatModel() {
  let worker, timer, disabled = false;
  const queue = [];
  function release() {
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
  }
  function failed() {
    disabled = true;
    queue.length = 0;
    release();
  }
  function next() {
    clearTimeout(timer);
    if (!queue.length) {
      timer = setTimeout(release, 120000);
      return;
    }
    const prompt = queue[0].prompt();
    if (!prompt) {
      queue.shift();
      return next();
    }
    timer = setTimeout(failed, 120000);
    worker.postMessage(prompt);
  }
  return (prompt, deliver) => {
    if (disabled || queue.length >= 4 || typeof Worker !== 'function') return;
    try {
      if (!worker) {
        const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}));
        try { worker = new Worker(url); } finally { URL.revokeObjectURL(url); }
        worker.onerror = failed;
        worker.onmessage = ({data}) => {
          if (!queue.length || data.error) return failed();
          const job = queue.shift();
          // The client expects a single CP1252 line of at most 80 bytes.
          let reply = data.reply.replace(/[^ -~]/g, ' ').trim();
          if (reply.length > 80) reply = reply.slice(0, 78).replace(/\s+\S*$/, '') + '...';
          if (reply && !/[<>]/.test(reply)) job.deliver(reply);
          next();
        };
      }
      queue.push({prompt, deliver});
      if (queue.length === 1) next();
    } catch { failed(); }
  };
}
