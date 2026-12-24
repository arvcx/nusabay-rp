// Installed at document start by the RP WebKit host, including the inventory hotbar frame.
(() => {
  'use strict';
  const bridge = window.webkit?.messageHandlers?.rpDiagnostic;
  if (!bridge) return;
  const filename = value => {
    const name = String(value || '').split(/[?#]/, 1)[0].split('/').pop();
    return /^[a-z0-9_.-]{1,80}$/i.test(name) ? name : 'unknown';
  };
  function report(kind, err, url, line, column) {
    const frames = [];
    for (const frame of String(err?.stack || '').slice(0, 12000).split('\n')) {
      const m = frame.match(/([^\s/@():?#]+\.(?:js|html)):(\d+):(\d+)\)?$/i);
      if (m) frames.push(filename(m[1]) + ':' + m[2] + ':' + m[3]);
      if (frames.length === 24) break;
    }
    const reason = ['TypeError','RangeError','ReferenceError','SyntaxError','URIError','EvalError'].includes(err?.name) ? err.name : kind;
    // Only code coordinates and the error class cross the bridge. Rejection values can contain chat or login data.
    const trigger = kind === 'UnhandledRejection' ? 'rejection' : kind === 'ScriptLoadError' ? 'resource' : 'error';
    bridge.postMessage({reason, trigger, file:filename(url), line:line || 0, column:column || 0, frames});
  }
  addEventListener('error', e => {
    if (e.target?.tagName === 'SCRIPT') report('ScriptLoadError', null, e.target.src);
    else if (e instanceof ErrorEvent) report('ScriptError', e.error, e.filename, e.lineno, e.colno);
  }, true);
  addEventListener('unhandledrejection', e => report('UnhandledRejection', e.reason, location.pathname));
})();
