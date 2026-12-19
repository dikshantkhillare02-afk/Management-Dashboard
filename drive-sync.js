/* GymDashboard Drive sync — one-time connection version.
   The browser never holds a Google token. It talks only to your Cloudflare
   Worker (see worker.js + SETUP.md), which holds a Google refresh token per
   customer and mints fresh Google access tokens behind the scenes forever.
   So Connect Google Drive is a true one-time setup per customer. */
const DriveSync = (() => {
  // Fill these in after deploying the Worker (see SETUP.md).
  const WORKER_URL = 'https://PUT-YOUR-WORKER-URL-HERE.workers.dev';
  const APP_KEY = 'PUT-THE-SAME-STRING-YOU-SET-AS-API_KEY-HERE';

  function connectedKey() { return customerSetting('drive-connected'); }
  function filename(mobile) { return 'GymDashboard-' + mobile + '.json'; }
  function isConnected() { try { return localStorage.getItem(connectedKey()) === '1'; } catch (e) { return false; } }

  async function call(path, opts) {
    opts = opts || {};
    const headers = Object.assign({ 'X-App-Key': APP_KEY }, opts.headers);
    if (opts.body && typeof opts.body !== 'string') { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(opts.body); }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try { return await fetch(WORKER_URL + path, Object.assign({}, opts, { headers, signal: controller.signal })); }
    catch (e) { if (e.name === 'AbortError') throw new Error('Google Drive took too long. Tap Sync now to retry.'); throw new Error('Could not reach the sync server. Check the internet and try again.'); }
    finally { clearTimeout(timer); }
  }

  function connect(mobile) {
    return new Promise((resolve, reject) => {
      const ret = location.href.split('#')[0];
      const popup = window.open(WORKER_URL + '/start?mobile=' + encodeURIComponent(mobile) + '&return=' + encodeURIComponent(ret), 'drive-connect', 'width=480,height=640');
      if (!popup) return reject(new Error('Google sign-in was blocked. Allow pop-ups and tap Connect again.'));
      let done = false;
      const onMsg = e => {
        if (e.origin !== location.origin) return;
        if (e.data && typeof e.data.driveSync === 'boolean') {
          done = true; window.removeEventListener('message', onMsg); clearInterval(poll);
          if (e.data.driveSync) { try { localStorage.setItem(connectedKey(), '1'); } catch (er) {} resolve(); }
          else reject(new Error('Could not connect Google Drive. Try again.'));
        }
      };
      window.addEventListener('message', onMsg);
      const poll = setInterval(() => { if (popup.closed && !done) { clearInterval(poll); window.removeEventListener('message', onMsg); reject(new Error('Google sign-in window was closed before finishing.')); } }, 500);
    });
  }

  function authorize() { return Promise.resolve(); } // nothing to do — the Worker always has a fresh token

  function disconnect() {
    try { localStorage.removeItem(connectedKey()); } catch (e) {}
    call('/disconnect', { method: 'POST', body: { mobile: LIC.mobile } }).catch(() => {});
  }

  async function readBundle() {
    const res = await call('/bundle?mobile=' + encodeURIComponent(LIC.mobile));
    if (res.status === 409) { try { localStorage.removeItem(connectedKey()); } catch (e) {} throw new Error('Google Drive is not connected. Tap Connect Google Drive in Settings.'); }
    if (!res.ok) throw new Error('Could not reach Google Drive. Check the internet and try again.');
    const { text } = await res.json();
    let bundle;
    try { bundle = JSON.parse(text); } catch (e) { throw new Error('The Google Drive backup file is unreadable.'); }
    if (!bundle || typeof bundle !== 'object') bundle = { v: 1, mobile: LIC.mobile, dashboard: null, attendance: { buckets: {} } };
    if (!bundle.attendance || typeof bundle.attendance !== 'object') bundle.attendance = { buckets: {} };
    if (!bundle.attendance.buckets || typeof bundle.attendance.buckets !== 'object') bundle.attendance.buckets = {};
    return bundle;
  }

  async function getVersion() {
    const res = await call('/version?mobile=' + encodeURIComponent(LIC.mobile));
    if (res.status === 409) throw new Error('Google Drive is not connected.');
    if (!res.ok) throw new Error('Could not reach Google Drive. Check the internet and try again.');
    return (await res.json()).version;
  }

  async function writeBundle(bundle, expectedVersion) {
    const res = await call('/save', { method: 'POST', body: { mobile: LIC.mobile, text: JSON.stringify(bundle), expectedVersion } });
    if (res.status === 409) {
      const j = await res.json().catch(() => ({}));
      const e = new Error(j.error === 'version-conflict' ? 'version-conflict' : 'Google Drive is not connected.');
      if (j.error === 'version-conflict') e.code = 'version-conflict';
      throw e;
    }
    if (!res.ok) throw new Error('Could not save to Google Drive. Check the internet and try again.');
    return (await res.json()).version;
  }

  async function update(mutate) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const version = await getVersion();
      const bundle = await readBundle();
      const outcome = await mutate(bundle);
      try { await writeBundle(outcome.bundle, version); return outcome.result; }
      catch (e) { if (e.code === 'version-conflict') continue; throw e; }
    }
    throw new Error('Another device saved changes at the same time. Try again.');
  }

  return { isConnected, connect, disconnect, authorize, readBundle, update, filename, hasToken: () => true };
})();
