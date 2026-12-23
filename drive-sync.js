/* Google Drive-backed storage for the whole dashboard (members, plans, bills
   and attendance). Replaces the old Google Sheets / Apps Script backend.
   One private JSON file per customer lives in that customer's own Google
   Drive ("GymDashboard-<mobile>.json"), visible to them (drive.file scope).
   Customer storage (localStorage) stays the source of truth on this device;
   this module only mirrors it to Drive and reads it back on another device. */
const DriveSync = (() => {
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  let tokenClient = null, accessToken = '', tokenExpiresAt = 0, gisReady = null;
  let tokenPromise = null, rejectToken = null, silentDeniedUntil = 0;
  let fileId = '';

  function clientId() { return typeof DRIVE_CLIENT_ID !== 'undefined' ? DRIVE_CLIENT_ID : ''; }
  function fileIdKey() { return customerSetting('drive-file-id'); }
  function connectedKey() { return customerSetting('drive-connected'); }
  function accountKey() { return customerSetting('drive-account-email'); }
  function accountHint() {
    try { return localStorage.getItem(accountKey()) || ''; } catch (e) { return ''; }
  }
  function filename(mobile) { return 'GymDashboard-' + mobile + '.json'; }

  function isConnected() {
    try { return localStorage.getItem(connectedKey()) === '1'; } catch (e) { return false; }
  }

  function waitForGis() {
    if (gisReady) return gisReady;
    gisReady = new Promise((resolve, reject) => {
      const start = Date.now();
      (function poll() {
        if (window.google && google.accounts && google.accounts.oauth2) return resolve();
        if (Date.now() - start > 12000) return reject(new Error('Could not load Google sign-in. Check the internet and reload.'));
        setTimeout(poll, 100);
      })();
    });
    return gisReady;
  }

  function client() {
    if (tokenClient) return tokenClient;
    if (!clientId()) throw new Error('Google Drive is not set up yet. Ask the dashboard owner to add a Drive client ID.');
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId(), scope: SCOPE, login_hint: accountHint() || undefined, callback: () => {},
      error_callback: error => {
        if (rejectToken) rejectToken(new Error(error?.type === 'popup_failed_to_open'
          ? 'Google sign-in was blocked. Allow pop-ups and tap Sync now.'
          : 'Google sign-in was closed. Tap Sync now to try again.'));
      }
    });
    return tokenClient;
  }

  async function verifyAccount(token) {
    // The existing drive.file permission supports about.get. Only the account
    // email is remembered; Google tokens are never saved to localStorage.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
        headers: { Authorization: 'Bearer ' + token }, signal: controller.signal
      });
      if (!res.ok) throw new Error('Could not verify the Google account. Tap Sync now to retry.');
      const email = String((await res.json()).user?.emailAddress || '').trim().toLowerCase();
      const expected = accountHint().trim().toLowerCase();
      if (expected && email !== expected)
        throw new Error('This is a different Google account. Select ' + expected + ' to access your existing backup.');
      if (!expected && email) try { localStorage.setItem(accountKey(), email); } catch (e) {}
    } finally { clearTimeout(timeout); }
  }

  async function ensureToken(interactive) {
    await waitForGis();
    if (accessToken && Date.now() < tokenExpiresAt - 30000) return accessToken;
    if (!interactive && Date.now() < silentDeniedUntil)
      throw new Error('Google Drive is paused. Tap Sync now to reconnect. Your device data is safe.');
    // Dashboard backup and attendance can request a token at the same time.
    // They must share one request; replacing its callback strands the first caller.
    if (tokenPromise) return tokenPromise;
    const c = client();
    tokenPromise = new Promise((resolve, reject) => {
      let done = false;
      const finish = (error, token) => {
        if (done) return;
        done = true; clearTimeout(timer); rejectToken = null;
        if (error) {
          if (!interactive) silentDeniedUntil = Date.now() + 5 * 60 * 1000;
          reject(error);
        } else { silentDeniedUntil = 0; resolve(token); }
      };
      const timer = setTimeout(() => finish(new Error('Google sign-in did not respond. Tap Sync now to reconnect.')), 20000);
      rejectToken = error => finish(error);
      c.callback = async (resp) => {
        if (resp && resp.error) return finish(new Error(interactive ? 'Google Drive access was not granted. Tap Sync now to try again.' : 'Google needs your approval. Tap Sync now to reconnect.'));
        if (!resp?.access_token) return finish(new Error('Google sign-in did not return access. Tap Sync now.'));
        try {
          await verifyAccount(resp.access_token);
          accessToken = resp.access_token;
          tokenExpiresAt = Date.now() + (Number(resp.expires_in) || 3600) * 1000;
          finish(null, accessToken);
        } catch (e) { accessToken = ''; tokenExpiresAt = 0; finish(e); }
      };
      // Never force repeated consent. Automatic checks request no UI; the
      // manual button can show Google if the account needs interaction.
      try { c.requestAccessToken({ prompt: interactive ? '' : 'none', login_hint: accountHint() || undefined }); }
      catch (e) { finish(e); }
    }).finally(() => { tokenPromise = null; });
    return tokenPromise;
  }

  function authorize() { return ensureToken(true); }

  async function api(url, options, interactive) {
    options = options || {};
    const token = await ensureToken(!!interactive);
    const headers = Object.assign({}, options.headers, { Authorization: 'Bearer ' + token });
    async function request(h) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      try { return await fetch(url, Object.assign({}, options, { headers: h, signal: controller.signal, cache:'no-store' })); }
      catch (e) { if (e.name === 'AbortError') throw new Error('Google Drive took too long. Tap Sync now to retry.'); throw e; }
      finally { clearTimeout(timer); }
    }
    let res = await request(headers);
    if (res.status === 401 && !interactive) {
      accessToken = '';
      throw new Error('Google Drive sign-in expired. Tap Sync now to reconnect.');
    }
    return res;
  }

  function emptyBundle(mobile) { return { v: 1, mobile, dashboard: null, attendance: { buckets: {} } }; }

  async function findFile(mobile) {
    const q = encodeURIComponent("name='" + filename(mobile).replace(/'/g, "\\'") + "' and trashed=false");
    const res = await api('https://www.googleapis.com/drive/v3/files?q=' + q + '&spaces=drive&fields=files(id,version)', {}, true);
    if (!res.ok) throw new Error('Could not reach Google Drive. Check the internet and try again.');
    const j = await res.json();
    return (j.files && j.files[0]) || null;
  }

  async function createFile(mobile) {
    const boundary = 'gymdeskdrive';
    const body = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify({ name: filename(mobile) })
      + '\r\n--' + boundary + '\r\nContent-Type: application/json\r\n\r\n' + JSON.stringify(emptyBundle(mobile))
      + '\r\n--' + boundary + '--';
    const res = await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,version', {
      method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body
    }, true);
    if (!res.ok) throw new Error('Could not create the Google Drive backup file.');
    return res.json();
  }

  async function connect(mobile) {
    await ensureToken(true);
    let f = await findFile(mobile);
    if (!f) f = await createFile(mobile);
    fileId = f.id;
    try { localStorage.setItem(fileIdKey(), fileId); localStorage.setItem(connectedKey(), '1'); } catch (e) {}
    return fileId;
  }

  function disconnect() {
    accessToken = ''; tokenExpiresAt = 0; fileId = '';
    try { localStorage.removeItem(connectedKey()); localStorage.removeItem(fileIdKey()); localStorage.removeItem(accountKey()); } catch (e) {}
  }

  function ensureFileId() {
    // Resolve from the active customer every time, not a previous account's cached ID.
    try { fileId = localStorage.getItem(fileIdKey()) || ''; } catch (e) {}
    return fileId;
  }

  async function getVersion() {
    const id = ensureFileId();
    if (!id) throw new Error('Google Drive is not connected.');
    const res = await api('https://www.googleapis.com/drive/v3/files/' + id + '?fields=version');
    if (!res.ok) throw new Error('Could not reach Google Drive. Check the internet and try again.');
    return (await res.json()).version;
  }

  async function readBundle() {
    const id = ensureFileId();
    if (!id) throw new Error('Google Drive is not connected.');
    const res = await api('https://www.googleapis.com/drive/v3/files/' + id + '?alt=media');
    if (res.status === 404) throw new Error('The Google Drive backup file was not found. Reconnect Google Drive in Settings.');
    if (!res.ok) throw new Error('Could not reach Google Drive. Check the internet and try again.');
    let bundle;
    try { bundle = await res.json(); } catch (e) { throw new Error('The Google Drive backup file is unreadable.'); }
    if (!bundle || typeof bundle !== 'object'||bundle.v!==1||bundle.mobile!==LIC.mobile) throw new Error('Google Drive backup is invalid or belongs to another customer. No data was overwritten.');
    if (!bundle.attendance||!bundle.attendance.buckets||typeof bundle.attendance.buckets!=='object'||Array.isArray(bundle.attendance.buckets))throw new Error('Attendance backup is unreadable. Export and review before making changes.');
    return bundle;
  }

  async function writeBundle(bundle, expectedVersion) {
    const id = ensureFileId();
    if (!id) throw new Error('Google Drive is not connected.');
    if (expectedVersion == null) throw new Error('A Drive version is required for a safe write.');
    const token=await ensureToken(false);
    const mobile=LIC.mobile;
    if(bundle.mobile!==mobile||id!==ensureFileId()||!isConnected())throw new Error('Customer changed; write cancelled.');
    const res=await fetch(MANAGEMENT_WORKER_URL+'/api/drive/write',{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
      body:JSON.stringify({fileId:id,mobile,version:String(expectedVersion),bundle}),cache:'no-store',credentials:'omit'
    });
    const result=await res.json();
    if(res.status===409){const e=new Error('version-conflict');e.code='version-conflict';throw e}
    if(res.status===401){accessToken='';throw new Error('Google Drive sign-in expired. Tap Sync now to reconnect.')}
    if(!res.ok)throw new Error(result.error||'Could not save to Google Drive. Pending changes retained.');
    return result.version;

  }

  // Reads the freshest bundle, lets mutate() decide the new bundle and a
  // result to return, then writes it back only if nobody else wrote to the
  // file meanwhile. Retries a few times on a race before giving up.
  async function update(mutate) {
    const mobile=LIC.mobile,id=ensureFileId();
    for (let attempt = 0; attempt < 5; attempt++) {
      if(!isConnected()||LIC.mobile!==mobile||ensureFileId()!==id)throw new Error('Customer changed; write cancelled.');
      const version = await getVersion();
      const bundle = await readBundle();
      const outcome = await mutate(bundle);
      if(outcome.result?.conflict)return outcome.result;
      if(!isConnected()||LIC.mobile!==mobile||ensureFileId()!==id)throw new Error('Customer changed; write cancelled.');
      try { await writeBundle(outcome.bundle, version); return outcome.result; }
      catch (e) { if (e.code === 'version-conflict') continue; throw e; }
    }
    throw new Error('Another device saved changes at the same time. Try again.');
  }

  return { isConnected, connect, disconnect, authorize, readBundle, update, filename };
})();
