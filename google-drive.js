/**
 * Google Workspace (@mirezium.com) OAuth + Google Drive v3 Shared Sync Module
 *
 * Uses Google Identity Services (GIS) in the browser with no backend server required.
 * Enforces login restricted strictly to the allowed domain (default: mirezium.com).
 * Stores/syncs the shared ledger state as a single JSON file in Google Drive.
 */
(function (global) {
  "use strict";

  const ALLOWED_DOMAIN = "mirezium.com";
  const DEFAULT_FILE_NAME = "시간외근무대장_공유데이터.json";
  const DRIVE_SCOPE = "openid email profile https://www.googleapis.com/auth/drive";
  const CONFIG_KEY = "overtime_gdrive_config_v1";

  function loadConfig() {
    try {
      const raw = localStorage.getItem(CONFIG_KEY);
      if (!raw) {
        return {
          clientId: "",
          fileId: "",
          fileName: DEFAULT_FILE_NAME,
          autoSync: true,
          allowedDomain: ALLOWED_DOMAIN,
        };
      }
      return Object.assign(
        {
          clientId: "",
          fileId: "",
          fileName: DEFAULT_FILE_NAME,
          autoSync: true,
          allowedDomain: ALLOWED_DOMAIN,
        },
        JSON.parse(raw),
        { allowedDomain: ALLOWED_DOMAIN } // always locked to mirezium.com
      );
    } catch {
      return {
        clientId: "",
        fileId: "",
        fileName: DEFAULT_FILE_NAME,
        autoSync: true,
        allowedDomain: ALLOWED_DOMAIN,
      };
    }
  }

  function saveConfig(cfg) {
    const merged = Object.assign(loadConfig(), cfg, { allowedDomain: ALLOWED_DOMAIN });
    localStorage.setItem(CONFIG_KEY, JSON.stringify(merged));
    return merged;
  }

  let accessToken = null;
  let tokenExpiresAt = 0;
  let currentUser = null;
  let tokenClient = null;
  let lastKnownRemoteModified = null;

  function isFileProtocol() {
    return window.location.protocol === "file:";
  }

  function isGisReady() {
    return !!(window.google && window.google.accounts && window.google.accounts.oauth2);
  }

  function isSignedIn() {
    return !!accessToken && !!currentUser && Date.now() < tokenExpiresAt - 15000;
  }

  function getCurrentUser() {
    return isSignedIn() ? currentUser : null;
  }

  function getAllowedDomain() {
    return ALLOWED_DOMAIN;
  }

  function signOut() {
    if (accessToken && window.google && window.google.accounts && window.google.accounts.oauth2) {
      try {
        window.google.accounts.oauth2.revoke(accessToken, () => {});
      } catch {
        // ignore revoke failures
      }
    }
    accessToken = null;
    tokenExpiresAt = 0;
    currentUser = null;
    lastKnownRemoteModified = null;
  }

  async function fetchUserInfo(token) {
    const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error("구글 계정 정보를 불러오지 못했습니다.");
    }
    return res.json();
  }

  function verifyAllowedDomain(user) {
    const email = String(user.email || "").toLowerCase();
    const hd = String(user.hd || "").toLowerCase();
    const expected = ALLOWED_DOMAIN.toLowerCase();
    return email.endsWith("@" + expected) && (!hd || hd === expected);
  }

  /**
   * Launches Google OAuth popup with hosted-domain hint `mirezium.com`.
   * Rejects any account whose email is not `@mirezium.com`.
   */
  function signIn() {
    return new Promise((resolve, reject) => {
      if (isFileProtocol()) {
        reject(new Error("구글 로그인은 file:/// 주소에서 동작하지 않습니다. start-app.cmd로 http://localhost:8080 에서 실행해 주세요."));
        return;
      }

      const cfg = loadConfig();
      if (!cfg.clientId || !cfg.clientId.trim()) {
        reject(new Error("Google OAuth Client ID가 설정되지 않았습니다. '드라이브 설정'에서 입력해 주세요."));
        return;
      }

      if (!isGisReady()) {
        reject(new Error("Google 로그인 스크립트를 불러오지 못했습니다. 인터넷 연결을 확인 후 새로고침해 주세요."));
        return;
      }

      tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: cfg.clientId.trim(),
        scope: DRIVE_SCOPE,
        hosted_domain: ALLOWED_DOMAIN,
        prompt: "select_account",
        callback: async (resp) => {
          if (resp.error) {
            reject(new Error(resp.error_description || resp.error || "구글 로그인이 취소되었습니다."));
            return;
          }
          try {
            const grantedScope = String(resp.scope || "");
            const hasDriveScope =
              grantedScope.includes("https://www.googleapis.com/auth/drive") ||
              (window.google &&
                window.google.accounts &&
                window.google.accounts.oauth2 &&
                typeof window.google.accounts.oauth2.hasGrantedAllScopes === "function" &&
                window.google.accounts.oauth2.hasGrantedAllScopes(resp, "https://www.googleapis.com/auth/drive"));
            if (!hasDriveScope) {
              try {
                window.google.accounts.oauth2.revoke(resp.access_token, () => {});
              } catch {
                // ignore
              }
              accessToken = null;
              currentUser = null;
              reject(new Error("Google Drive 권한이 체크되지 않았습니다. 다시 로그인하면서 권한 동의 화면의 'Google Drive' 체크박스를 꼭 선택해 주세요."));
              return;
            }
            const user = await fetchUserInfo(resp.access_token);
            if (!verifyAllowedDomain(user)) {
              try {
                window.google.accounts.oauth2.revoke(resp.access_token, () => {});
              } catch {
                // ignore
              }
              accessToken = null;
              currentUser = null;
              reject(new Error(`@${ALLOWED_DOMAIN} 계정으로만 로그인할 수 있습니다. (선택된 계정: ${user.email || "알 수 없음"})`));
              return;
            }
            accessToken = resp.access_token;
            tokenExpiresAt = Date.now() + (Number(resp.expires_in) || 3500) * 1000;
            currentUser = {
              email: user.email,
              name: user.name || user.email.split("@")[0],
              picture: user.picture || "",
              hd: user.hd || ALLOWED_DOMAIN,
            };
            resolve(currentUser);
          } catch (err) {
            reject(err);
          }
        },
      });

      tokenClient.requestAccessToken({ prompt: "select_account" });
    });
  }

  async function driveFetch(url, options = {}) {
    if (!isSignedIn()) {
      throw new Error("구글 로그인이 필요합니다.");
    }
    const headers = Object.assign(
      { Authorization: `Bearer ${accessToken}` },
      options.headers || {}
    );
    const res = await fetch(url, Object.assign({}, options, { headers }));
    if (!res.ok) {
      let detail = "";
      try {
        const j = await res.json();
        detail = j.error && j.error.message ? j.error.message : "";
      } catch {
        detail = await res.text().catch(() => "");
      }
      throw new Error(`Google Drive 오류 (${res.status}): ${detail || "요청 실패"}`);
    }
    return res;
  }

  async function getFileMeta(fileId) {
    const url =
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}` +
      `?fields=id,name,modifiedTime,lastModifyingUser&supportsAllDrives=true`;
    const res = await driveFetch(url);
    return res.json();
  }

  async function findSharedFileByName(name) {
    const safeName = name.replace(/'/g, "\\'");
    const q = encodeURIComponent(`name = '${safeName}' and trashed = false`);
    const url =
      `https://www.googleapis.com/drive/v3/files?q=${q}` +
      `&fields=files(id,name,modifiedTime,lastModifyingUser)` +
      `&supportsAllDrives=true&includeItemsFromAllDrives=true&orderBy=modifiedTime desc&pageSize=10`;
    const res = await driveFetch(url);
    const data = await res.json();
    return data.files || [];
  }

  async function createSharedFile(name, jsonObj) {
    const boundary = "overtime_boundary_" + Date.now();
    const metadata = {
      name: name || DEFAULT_FILE_NAME,
      mimeType: "application/json",
    };
    const body =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify(metadata) +
      `\r\n--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify(jsonObj, null, 2) +
      `\r\n--${boundary}--`;

    const res = await driveFetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime&supportsAllDrives=true",
      {
        method: "POST",
        headers: {
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body,
      }
    );
    const created = await res.json();
    lastKnownRemoteModified = created.modifiedTime || null;
    saveConfig({ fileId: created.id, fileName: created.name });
    return created;
  }

  async function ensureFileId(initialData) {
    const cfg = loadConfig();
    if (cfg.fileId && cfg.fileId.trim()) {
      return cfg.fileId.trim();
    }
    const found = await findSharedFileByName(cfg.fileName || DEFAULT_FILE_NAME);
    if (found.length > 0) {
      saveConfig({ fileId: found[0].id, fileName: found[0].name });
      return found[0].id;
    }
    const created = await createSharedFile(cfg.fileName || DEFAULT_FILE_NAME, initialData);
    return created.id;
  }

  async function readFromDrive(fileId) {
    const cfg = loadConfig();
    let id = (fileId || cfg.fileId || "").trim();
    if (!id) {
      const found = await findSharedFileByName(cfg.fileName || DEFAULT_FILE_NAME);
      if (found.length === 0) {
        return { notFound: true, data: null, meta: null };
      }
      id = found[0].id;
      saveConfig({ fileId: id, fileName: found[0].name });
    }
    const meta = await getFileMeta(id);
    const res = await driveFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`
    );
    const data = await res.json();
    lastKnownRemoteModified = meta.modifiedTime || null;
    return { notFound: false, data, meta };
  }

  async function saveToDrive(stateObj, force = false) {
    const cfg = loadConfig();
    let id = (cfg.fileId || "").trim();
    if (!id) {
      const found = await findSharedFileByName(cfg.fileName || DEFAULT_FILE_NAME);
      if (found.length > 0) {
        id = found[0].id;
        saveConfig({ fileId: id, fileName: found[0].name });
      } else {
        const created = await createSharedFile(cfg.fileName || DEFAULT_FILE_NAME, stateObj);
        return { created: true, meta: created };
      }
    }

    if (!force && lastKnownRemoteModified) {
      const meta = await getFileMeta(id);
      if (meta.modifiedTime && meta.modifiedTime !== lastKnownRemoteModified) {
        const who = meta.lastModifyingUser && meta.lastModifyingUser.displayName
          ? meta.lastModifyingUser.displayName
          : "다른 직원";
        return { conflict: true, meta, modifiedBy: who };
      }
    }

    const res = await driveFetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(id)}?uploadType=media&fields=id,name,modifiedTime&supportsAllDrives=true`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json; charset=UTF-8" },
        body: JSON.stringify(stateObj, null, 2),
      }
    );
    const updated = await res.json();
    lastKnownRemoteModified = updated.modifiedTime || null;
    return { conflict: false, meta: updated };
  }

  global.GoogleDriveSync = {
    ALLOWED_DOMAIN,
    DEFAULT_FILE_NAME,
    loadConfig,
    saveConfig,
    isFileProtocol,
    isSignedIn,
    getCurrentUser,
    getAllowedDomain,
    signIn,
    signOut,
    readFromDrive,
    saveToDrive,
    ensureFileId,
  };
})(typeof window !== "undefined" ? window : globalThis);
