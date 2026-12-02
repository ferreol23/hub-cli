// A cancelled question must settle its promise without closing the chat's readline.
export function askConfirmation(rl, question) {
  if (rl.closed) return Promise.resolve('');
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    let finished = false;
    function cleanup() {
      rl.off('SIGINT', cancel);
      rl.off('close', cancel);
      rl.input.off('keypress', keypress);
    }
    function finish(answer) {
      if (finished) return;
      finished = true;
      cleanup();
      resolve(answer);
    }
    function cancel() {
      controller.abort();
      finish('');
    }
    function keypress(_text, key = {}) {
      if (key.name === 'escape') cancel();
    }
    rl.once('SIGINT', cancel);
    rl.once('close', cancel);
    rl.input.on('keypress', keypress);
    try { rl.question(question, { signal: controller.signal }, finish); }
    catch (error) { cleanup(); reject(error); }
  });
}
