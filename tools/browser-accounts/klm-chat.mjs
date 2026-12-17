import source from './klm.worker.js';

// One inference worker per local server. Never wait for it on the socket
// path and keep the number of pending PMs bounded during the first download.
export function createChatModel(game) {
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
    timer = setTimeout(failed, 120000);
    worker.postMessage({text: queue[0].text, game});
  }
  return (text, deliver) => {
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
          const reply = data.reply.replace(/[^ -~]/g, ' ').trim().slice(0, 80);
          if (reply && !/[<>]/.test(reply)) job.deliver(reply);
          next();
        };
      }
      queue.push({text, deliver});
      if (queue.length === 1) next();
    } catch { failed(); }
  };
}
