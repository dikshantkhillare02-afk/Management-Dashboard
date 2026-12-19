/* Google Drive-backed storage for the whole dashboard (members, plans, bills
   and attendance). Replaces the old Google Sheets / Apps Script backend.
   One private JSON file per customer lives in that customer's own Google
   Drive ("GymDashboard-<mobile>.json"), visible to them (drive.file scope).
   Customer storage (localStorage) stays the source of truth on this device;
   this module only mirrors it to Drive and reads it back on another device. */
const DriveSync = (() => {
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  let tokenClient = null, accessToken = '', tokenExpiresAt = 0, gisReady = null;
  let fileId = '';

  function clientId() { return typeof DRIVE_CLIENT_ID !== 'undefined' ? DRIVE_CLIENT_ID : ''; }
  function fileIdKey() { return customerSetting('drive-file-id'); }
  function connectedKey() { return customerSetting('drive-connected'); }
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
    tokenClient = google.accounts.oauth2.initTokenClient({ client_id: clientId(), scope: SCOPE, callback: () => {} });
    return tokenClient;
  }

  async function ensureToken(interactive) {
    await waitForGis();
    if (accessToken && Date.now() < tokenExpiresAt - 30000) return accessToken;
    const c = client();
    return new Promise((resolve, reject) => {
      c.callback = (resp) => {
        if (resp && resp.error) return reject(new Error(resp.error === 'access_denied' ? 'Google Drive access was not granted.' : 'Google sign-in failed. Try again.'));
        accessToken = resp.access_token;
        tokenExpiresAt = Date.now() + (Number(resp.expires_in) || 3600) * 1000;
        resolve(accessToken);
      };
      try { c.requestAccessToken({ prompt: interactive ? 'consent' : '' }); }
      catch (e) { reject(e); }
    });
  }

  async function api(url, options, interactive) {
    options = options || {};
    const token = await ensureToken(!!interactive);
    const headers = Object.assign({}, options.headers, { Authorization: 'Bearer ' + token });
    let res = await fetch(url, Object.assign({}, options, { headers }));
    if (res.status === 401 && !interactive) {
      accessToken = '';
      const token2 = await ensureToken(true);
      res = await fetch(url, Object.assign({}, options, { headers: Object.assign({}, options.headers, { Authorization: 'Bearer ' + token2 }) }));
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
    try { localStorage.removeItem(connectedKey()); localStorage.removeItem(fileIdKey()); } catch (e) {}
  }

  function ensureFileId() {
    if (fileId) return fileId;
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
    if (!bundle || typeof bundle !== 'object') bundle = emptyBundle(LIC.mobile);
    if (!bundle.attendance || typeof bundle.attendance !== 'object') bundle.attendance = { buckets: {} };
    if (!bundle.attendance.buckets || typeof bundle.attendance.buckets !== 'object') bundle.attendance.buckets = {};
    return bundle;
  }

  async function writeBundle(bundle, expectedVersion) {
    const id = ensureFileId();
    if (!id) throw new Error('Google Drive is not connected.');
    if (expectedVersion != null) {
      const current = await getVersion();
      if (String(current) !== String(expectedVersion)) { const e = new Error('version-conflict'); e.code = 'version-conflict'; throw e; }
    }
    const res = await api('https://www.googleapis.com/upload/drive/v3/files/' + id + '?uploadType=media&fields=version', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bundle)
    });
    if (!res.ok) throw new Error('Could not save to Google Drive. Check the internet and try again.');
    return (await res.json()).version;
  }

  // Reads the freshest bundle, lets mutate() decide the new bundle and a
  // result to return, then writes it back only if nobody else wrote to the
  // file meanwhile. Retries a few times on a race before giving up.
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

  return { isConnected, connect, disconnect, readBundle, update, filename };
})();
