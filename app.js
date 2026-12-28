(() => {
  "use strict";

  const STORAGE_KEY = "overtime_ledger_v1";
  const MIN_FORM_ROWS = 12;
  const WORK_CONTENT_OPTIONS = [
    "회원지원 및 프로그램 진행",
    "회원지원 및 시설관리",
    "회원지원 및 기타행정업무",
  ];

  function buildWorkSelectOptions(selectedValue) {
    const val = String(selectedValue || "").trim();
    let html = `<option value="">업무내용 선택</option>`;
    for (const opt of WORK_CONTENT_OPTIONS) {
      html += `<option value="${escapeHtml(opt)}"${val === opt ? " selected" : ""}>${escapeHtml(opt)}</option>`;
    }
    if (val && !WORK_CONTENT_OPTIONS.includes(val)) {
      html += `<option value="${escapeHtml(val)}" selected>${escapeHtml(val)}</option>`;
    }
    return html;
  }

  function uid() {
    return "r_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
  }

  function createDefaultState() {
    return {
      year: 2026,
      month: 1,
      mode: "edit", // "edit" | "sheet"
      roundingUnit: 30, // 1 | 15 | 30 | 60 minutes
      timeFormat: "hm", // "hm" | "decimal"
      directorName: "오혜석",
      activeEmployeeId: "emp_1",
      employees: [
        { id: "emp_1", role: "생활복지사", name: "김상수" },
        { id: "emp_2", role: "시설장", name: "오혜석" },
      ],
      // Key format: `${year}-${String(month).padStart(2,"0")}-${empId}`
      records: {},
    };
  }

  let state = loadState();

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      return Object.assign(createDefaultState(), parsed);
    } catch {
      return createDefaultState();
    }
  }

  let syncTimer = null;

  function saveState(silent = false) {
    try {
      state.updatedAt = new Date().toISOString();
      const user = window.GoogleDriveSync && window.GoogleDriveSync.getCurrentUser();
      if (user) state.updatedBy = user.email;

      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      const el = document.getElementById("saveIndicator");
      if (el) {
        const now = new Date();
        const hh = String(now.getHours()).padStart(2, "0");
        const mm = String(now.getMinutes()).padStart(2, "0");
        const ss = String(now.getSeconds()).padStart(2, "0");
        el.textContent = `자동 저장됨 (${hh}:${mm}:${ss})`;
      }
      if (!silent) renderMonthTabs();

      // Debounced auto-sync to Google Drive when signed in
      if (!silent && window.GoogleDriveSync && window.GoogleDriveSync.isSignedIn()) {
        const cfg = window.GoogleDriveSync.loadConfig();
        if (cfg.autoSync) {
          clearTimeout(syncTimer);
          setSyncStatus("구글 드라이브 자동 저장 대기 중...", "warn");
          syncTimer = setTimeout(() => {
            pushToDrive({ silent: true });
          }, 1800);
        }
      }
    } catch {
      showToast("저장 공간이 부족하여 저장하지 못했습니다.");
    }
  }

  function setSyncStatus(text, tone = "") {
    const el = document.getElementById("syncStatusText");
    if (!el) return;
    el.textContent = text;
    el.className = "sync-status" + (tone ? " " + tone : "");
  }

  function setGateStatus(text, tone = "") {
    const el = document.getElementById("gateStatus");
    if (!el) return;
    el.textContent = text;
    el.className = "gate-status" + (tone ? " " + tone : "");
  }

  function renderAuthBar() {
    if (!window.GoogleDriveSync) return;
    const user = window.GoogleDriveSync.getCurrentUser();
    const gate = document.getElementById("loginGate");
    const shell = document.getElementById("appShell");
    const btnIn = document.getElementById("btnGoogleSignIn");
    const chip = document.getElementById("userChip");
    const btnPull = document.getElementById("btnDrivePull");
    const btnPush = document.getElementById("btnDrivePush");

    if (user) {
      if (gate) gate.classList.add("hidden");
      if (shell) shell.classList.remove("hidden");
      btnIn.classList.add("hidden");
      chip.classList.remove("hidden");
      btnPull.classList.remove("hidden");
      btnPush.classList.remove("hidden");
      document.getElementById("userEmailLabel").textContent = user.email;
      const avatar = document.getElementById("userAvatar");
      if (user.picture) {
        avatar.src = user.picture;
        avatar.style.display = "block";
      } else {
        avatar.style.display = "none";
      }
      setGateStatus("");
    } else {
      if (gate) gate.classList.remove("hidden");
      if (shell) shell.classList.add("hidden");
      btnIn.classList.remove("hidden");
      chip.classList.add("hidden");
      btnPull.classList.add("hidden");
      btnPush.classList.add("hidden");
      if (window.GoogleDriveSync.isFileProtocol()) {
        const msg = "구글 로그인은 start-app.cmd로 http://localhost:8080 에서 실행해야 합니다.";
        setSyncStatus(msg, "warn");
        setGateStatus(msg);
      } else {
        const cfg = window.GoogleDriveSync.loadConfig();
        if (!cfg.clientId) {
          const msg = "먼저 아래 '드라이브 / 클라이언트 ID 설정'에서 OAuth 클라이언트 ID를 입력해 주세요.";
          setSyncStatus(msg, "warn");
          setGateStatus(msg, "info");
        } else {
          setSyncStatus("구글 드라이브 미연결", "");
          setGateStatus("");
        }
      }
    }
  }

  async function pullFromDrive(options = {}) {
    try {
      setSyncStatus("구글 드라이브에서 불러오는 중...", "warn");
      const res = await window.GoogleDriveSync.readFromDrive();
      if (res.notFound) {
        setSyncStatus("드라이브에 공유 파일이 없습니다. '드라이브 저장'을 눌러 새로 생성하세요.", "warn");
        if (!options.silent) showToast("공유 파일이 없어 현재 내용으로 생성할 수 있습니다.");
        return;
      }
      if (res.data && res.data.employees && res.data.records) {
        state = Object.assign(createDefaultState(), res.data);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        renderAll();
        const modTime = res.meta && res.meta.modifiedTime
          ? new Date(res.meta.modifiedTime).toLocaleString("ko-KR")
          : "";
        setSyncStatus(`드라이브 동기화 완료${modTime ? " · " + modTime : ""}`, "ok");
        if (!options.silent) showToast("구글 드라이브에서 최신 데이터를 불러왔습니다.");
      }
    } catch (err) {
      setSyncStatus(err.message || "드라이브 불러오기 실패", "warn");
      if (!options.silent) showToast(err.message || "드라이브 불러오기에 실패했습니다.");
    }
  }

  async function pushToDrive(options = {}) {
    try {
      setSyncStatus("구글 드라이브에 저장 중...", "warn");
      const res = await window.GoogleDriveSync.saveToDrive(state, !!options.force);
      if (res.conflict) {
        setSyncStatus(`다른 직원(${res.modifiedBy})이 먼저 수정함 — 불러오기 확인 필요`, "warn");
        const overwrite = confirm(
          `다른 직원(${res.modifiedBy})이 구글 드라이브 파일을 먼저 수정했습니다.\n\n` +
          `[확인] 현재 화면 내용으로 덮어쓰기\n` +
          `[취소] 덮어쓰지 않고 유지 (이후 '불러오기' 권장)`
        );
        if (overwrite) {
          return pushToDrive(Object.assign({}, options, { force: true }));
        }
        return;
      }
      const modTime = res.meta && res.meta.modifiedTime
        ? new Date(res.meta.modifiedTime).toLocaleTimeString("ko-KR")
        : "";
      setSyncStatus(`구글 드라이브 저장 완료 (${modTime})`, "ok");
      if (!options.silent) {
        showToast(res.created ? "공유 드라이브 파일을 새로 생성하고 저장했습니다." : "구글 드라이브에 저장했습니다.");
      }
    } catch (err) {
      setSyncStatus(err.message || "드라이브 저장 실패", "warn");
      if (!options.silent) showToast(err.message || "드라이브 저장에 실패했습니다.");
    }
  }

  function bucketKey(year, month, empId) {
    return `${year}-${String(month).padStart(2, "0")}-${empId}`;
  }

  function getRecords(year, month, empId) {
    const key = bucketKey(year, month, empId);
    if (!Array.isArray(state.records[key])) {
      state.records[key] = [];
    }
    return state.records[key];
  }

  function getMonthRecordCount(year, month) {
    let count = 0;
    for (const emp of state.employees) {
      count += (state.records[bucketKey(year, month, emp.id)] || []).length;
    }
    return count;
  }

  // Time parsing & formatting
  function parseSingleTime(str) {
    if (!str) return null;
    const cleaned = str.trim().replace(/[^0-9:]/g, "");
    let h = 0;
    let m = 0;
    if (cleaned.includes(":")) {
      const parts = cleaned.split(":");
      h = parseInt(parts[0], 10);
      m = parseInt(parts[1] || "0", 10);
    } else if (cleaned.length === 4) {
      h = parseInt(cleaned.slice(0, 2), 10);
      m = parseInt(cleaned.slice(2, 4), 10);
    } else if (cleaned.length === 3) {
      h = parseInt(cleaned.slice(0, 1), 10);
      m = parseInt(cleaned.slice(1, 3), 10);
    } else if (cleaned.length <= 2) {
      h = parseInt(cleaned, 10);
      m = 0;
    } else {
      return null;
    }
    if (Number.isNaN(h) || Number.isNaN(m) || h < 0 || h > 29 || m < 0 || m > 59) return null;
    return h * 60 + m;
  }

  function calcMinutesFromRange(rangeStr, unit = state.roundingUnit) {
    if (!rangeStr) return 0;
    const parts = rangeStr.split(/[~–—\-]/);
    if (parts.length < 2) return 0;
    const start = parseSingleTime(parts[0]);
    const end = parseSingleTime(parts[1]);
    if (start == null || end == null) return 0;
    let diff = end - start;
    if (diff < 0) diff += 24 * 60; // overnight support
    if (diff <= 0) return 0;
    const step = Number(unit) || 1;
    return Math.floor(diff / step) * step;
  }

  function parseRecognizedTextToMinutes(text) {
    if (!text) return 0;
    const s = String(text).trim();
    if (!s) return 0;
    // e.g. "2시간 30분"
    const hmMatch = s.match(/(\d+)\s*시간\s*(\d+)?\s*분?/);
    if (hmMatch) {
      const h = parseInt(hmMatch[1], 10) || 0;
      const m = parseInt(hmMatch[2] || "0", 10) || 0;
      return h * 60 + m;
    }
    // e.g. "90분"
    const mMatch = s.match(/^(\d+)\s*분$/);
    if (mMatch) return parseInt(mMatch[1], 10) || 0;
    // e.g. "2.5" or "2.5시간"
    const num = parseFloat(s.replace(/[^0-9.]/g, ""));
    if (!Number.isNaN(num)) return Math.round(num * 60);
    return 0;
  }

  function formatMinutes(totalMins) {
    const mins = Math.max(0, Math.round(Number(totalMins) || 0));
    if (state.timeFormat === "decimal") {
      const dec = Math.round((mins / 60) * 100) / 100;
      return `${dec}시간`;
    }
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h === 0 && m === 0) return "0시간";
    if (m === 0) return `${h}시간`;
    if (h === 0) return `${m}분`;
    return `${h}시간 ${m}분`;
  }

  function isoToShortDate(iso) {
    if (!iso) return "";
    const parts = iso.split("-");
    if (parts.length !== 3) return iso;
    return `${parseInt(parts[1], 10)}/${parseInt(parts[2], 10)}`;
  }

  function shortDateToIso(shortStr, year, month) {
    if (!shortStr) return "";
    const m = String(shortStr).trim().match(/^(\d{1,2})\s*[/.\-]\s*(\d{1,2})$/);
    if (!m) return "";
    const mm = String(parseInt(m[1], 10)).padStart(2, "0");
    const dd = String(parseInt(m[2], 10)).padStart(2, "0");
    return `${year}-${mm}-${dd}`;
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showToast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove("show"), 2400);
  }

  function getActiveEmployee() {
    let emp = state.employees.find((e) => e.id === state.activeEmployeeId);
    if (!emp && state.employees.length > 0) {
      emp = state.employees[0];
      state.activeEmployeeId = emp.id;
    }
    return emp;
  }

  // Rendering
  function renderAll() {
    document.getElementById("currentYearLabel").textContent = `${state.year}년`;
    document.getElementById("roundingSelect").value = String(state.roundingUnit);

    const isEdit = state.mode === "edit";
    document.getElementById("btnModeEdit").classList.toggle("active", isEdit);
    document.getElementById("btnModeSheet").classList.toggle("active", !isEdit);
    document.getElementById("editModePanel").classList.toggle("hidden", !isEdit);
    document.getElementById("sheetModePanel").classList.toggle("active", !isEdit);

    renderMonthTabs();
    renderSummary();
    renderEmployeeTabs();
    renderEditTable();
    renderPrintSheets();
  }

  function renderMonthTabs() {
    const container = document.getElementById("monthTabs");
    container.innerHTML = "";
    for (let m = 1; m <= 12; m++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "month-tab" + (m === state.month ? " active" : "") + (getMonthRecordCount(state.year, m) > 0 ? " has-data" : "");
      btn.textContent = `${m}월`;
      btn.addEventListener("click", () => {
        state.month = m;
        saveState(true);
        renderAll();
      });
      container.appendChild(btn);
    }
  }

  function renderSummary() {
    let totalMins = 0;
    let totalCount = 0;
    let approvedCount = 0;
    let noteCount = 0;

    for (const emp of state.employees) {
      const list = getRecords(state.year, state.month, emp.id);
      for (const r of list) {
        totalCount++;
        totalMins += r.recognizedMinutes || 0;
        if (r.actualStaffOk && r.actualDirOk) approvedCount++;
        if (r.note && r.note.trim()) noteCount++;
      }
    }

    document.getElementById("statTotalHours").textContent = formatMinutes(totalMins);
    document.getElementById("statTotalCount").textContent = `${totalCount}건`;
    document.getElementById("statApprovedCount").textContent = `${approvedCount} / ${totalCount}`;
    document.getElementById("statNoteCount").textContent = `${noteCount}건`;
  }

  function renderEmployeeTabs() {
    const container = document.getElementById("employeeTabs");
    container.innerHTML = "";
    const active = getActiveEmployee();
    for (const emp of state.employees) {
      const count = getRecords(state.year, state.month, emp.id).length;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "emp-tab" + (active && emp.id === active.id ? " active" : "");
      btn.innerHTML = `<span class="emp-role">${escapeHtml(emp.role)}</span><span>${escapeHtml(emp.name)}</span>${count > 0 ? `<span style="opacity:.8;font-size:11px">(${count})</span>` : ""}`;
      btn.addEventListener("click", () => {
        state.activeEmployeeId = emp.id;
        saveState(true);
        renderEmployeeTabs();
        renderEditTable();
      });
      container.appendChild(btn);
    }
  }

  function renderEditTable() {
    const emp = getActiveEmployee();
    if (!emp) return;
    const records = getRecords(state.year, state.month, emp.id);

    document.getElementById("activeEmpRole").textContent = emp.role;
    document.getElementById("activeEmpName").textContent = emp.name;

    const tbody = document.getElementById("editTableBody");
    tbody.innerHTML = "";

    const totalRows = Math.max(MIN_FORM_ROWS, records.length);
    let totalMins = 0;

    for (let i = 0; i < totalRows; i++) {
      const rec = records[i];
      if (rec) totalMins += rec.recognizedMinutes || 0;

      const tr = document.createElement("tr");
      if (!rec) {
        tr.innerHTML = `
          <td style="color:#94a3b8;font-size:11.5px">${i + 1}</td>
          <td><input class="cell-input" data-idx="${i}" data-field="applyDateShort" placeholder="" /></td>
          <td><select class="cell-input align-left" data-idx="${i}" data-field="workContent">${buildWorkSelectOptions("")}</select></td>
          <td><input class="cell-input" data-idx="${i}" data-field="applyTime" placeholder="18:00~20:00" /></td>
          <td>
            <div class="sign-pair">
              <button type="button" class="stamp-btn" data-idx="${i}" data-stamp="applyStaffOk" title="신청 담당 결재">담당</button>
              <button type="button" class="stamp-btn" data-idx="${i}" data-stamp="applyDirOk" title="신청 시설장 결재">시설장</button>
            </div>
          </td>
          <td><input class="cell-input" data-idx="${i}" data-field="actualDateShort" placeholder="" /></td>
          <td><input class="cell-input" data-idx="${i}" data-field="actualTime" placeholder="18:00~20:00" /></td>
          <td><input class="cell-input" data-idx="${i}" data-field="recognizedText" placeholder="자동" /></td>
          <td>
            <div class="sign-pair">
              <button type="button" class="stamp-btn" data-idx="${i}" data-stamp="actualStaffOk" title="확인 담당 결재">담당</button>
              <button type="button" class="stamp-btn" data-idx="${i}" data-stamp="actualDirOk" title="확인 시설장 결재">시설장</button>
            </div>
          </td>
          <td><button type="button" class="row-icon-btn" data-idx="${i}" data-action="copy" title="신청 내용을 실근무에 복사">→</button></td>
          <td><input class="cell-input" data-idx="${i}" data-field="note" placeholder="대체휴무 등" /></td>
          <td></td>
        `;
      } else {
        const recDisplay = rec.recognizedMinutes > 0 ? formatMinutes(rec.recognizedMinutes) : (rec.recognizedText || "");
        tr.innerHTML = `
          <td style="color:#64748b;font-size:11.5px;font-weight:600">${i + 1}</td>
          <td><input class="cell-input" data-id="${rec.id}" data-field="applyDateShort" value="${escapeHtml(rec.applyDateShort || "")}" placeholder="" /></td>
          <td><select class="cell-input align-left" data-id="${rec.id}" data-field="workContent">${buildWorkSelectOptions(rec.workContent)}</select></td>
          <td><input class="cell-input" data-id="${rec.id}" data-field="applyTime" value="${escapeHtml(rec.applyTime || "")}" placeholder="18:00~20:00" /></td>
          <td>
            <div class="sign-pair">
              <button type="button" class="stamp-btn ${rec.applyStaffOk ? "approved" : ""}" data-id="${rec.id}" data-stamp="applyStaffOk" title="신청 담당 결재">${rec.applyStaffOk ? escapeHtml(shortStamp(emp.name)) : "담당"}</button>
              <button type="button" class="stamp-btn ${rec.applyDirOk ? "approved" : ""}" data-id="${rec.id}" data-stamp="applyDirOk" title="신청 시설장 결재">${rec.applyDirOk ? escapeHtml(shortStamp(state.directorName)) : "시설장"}</button>
            </div>
          </td>
          <td><input class="cell-input" data-id="${rec.id}" data-field="actualDateShort" value="${escapeHtml(rec.actualDateShort || "")}" placeholder="" /></td>
          <td><input class="cell-input" data-id="${rec.id}" data-field="actualTime" value="${escapeHtml(rec.actualTime || "")}" placeholder="18:00~20:00" /></td>
          <td><input class="cell-input" data-id="${rec.id}" data-field="recognizedText" value="${escapeHtml(recDisplay)}" placeholder="자동" style="font-weight:600;color:#1d4ed8" /></td>
          <td>
            <div class="sign-pair">
              <button type="button" class="stamp-btn ${rec.actualStaffOk ? "approved" : ""}" data-id="${rec.id}" data-stamp="actualStaffOk" title="확인 담당 결재">${rec.actualStaffOk ? escapeHtml(shortStamp(emp.name)) : "담당"}</button>
              <button type="button" class="stamp-btn ${rec.actualDirOk ? "approved" : ""}" data-id="${rec.id}" data-stamp="actualDirOk" title="확인 시설장 결재">${rec.actualDirOk ? escapeHtml(shortStamp(state.directorName)) : "시설장"}</button>
            </div>
          </td>
          <td><button type="button" class="row-icon-btn" data-id="${rec.id}" data-action="copy" title="신청 내용을 실근무에 복사">→</button></td>
          <td><input class="cell-input" data-id="${rec.id}" data-field="note" value="${escapeHtml(rec.note || "")}" placeholder="대체휴무 등" /></td>
          <td>
            <button type="button" class="row-icon-btn" data-id="${rec.id}" data-action="edit" title="상세 수정">✎</button>
            <button type="button" class="row-icon-btn danger" data-id="${rec.id}" data-action="delete" title="삭제">×</button>
          </td>
        `;
      }
      tbody.appendChild(tr);
    }

    const dec = (Math.round((totalMins / 60) * 100) / 100).toFixed(1);
    document.getElementById("editSumHours").textContent = formatMinutes(totalMins);
    document.getElementById("editSumDecimal").textContent = `(${dec}시간 · 총 ${records.length}건)`;
    document.getElementById("activeEmpSummary").textContent = `${state.year}년 ${state.month}월 · 총 ${formatMinutes(totalMins)}`;

    bindEditTableEvents(tbody);
  }

  function shortStamp(name) {
    const s = String(name || "").trim();
    return s.length > 3 ? s.slice(0, 3) : s || "인";
  }

  function ensureRecordAtIndex(emp, idx) {
    const list = getRecords(state.year, state.month, emp.id);
    while (list.length <= idx) {
      list.push({
        id: uid(),
        applyDateShort: "",
        workContent: "",
        applyTime: "",
        applyStaffOk: false,
        applyDirOk: false,
        actualDateShort: "",
        actualTime: "",
        recognizedMinutes: 0,
        recognizedText: "",
        actualStaffOk: false,
        actualDirOk: false,
        note: "",
      });
    }
    return list[idx];
  }

  function bindEditTableEvents(tbody) {
    const emp = getActiveEmployee();
    if (!emp) return;

    tbody.querySelectorAll(".cell-input").forEach((input) => {
      input.addEventListener("change", (e) => {
        const el = e.target;
        const field = el.dataset.field;
        const val = el.value.trim();
        const list = getRecords(state.year, state.month, emp.id);
        let rec = el.dataset.id ? list.find((r) => r.id === el.dataset.id) : null;
        if (!rec) {
          if (!val) return;
          rec = ensureRecordAtIndex(emp, parseInt(el.dataset.idx, 10));
        }

        rec[field] = val;

        if (field === "actualTime") {
          const mins = calcMinutesFromRange(val, state.roundingUnit);
          rec.recognizedMinutes = mins;
          rec.recognizedText = mins > 0 ? formatMinutes(mins) : "";
        } else if (field === "recognizedText") {
          const mins = parseRecognizedTextToMinutes(val);
          rec.recognizedMinutes = mins;
          rec.recognizedText = val;
        }

        saveState();
        renderSummary();
        renderEditTable();
        renderPrintSheets();
      });
    });

    tbody.querySelectorAll("button.stamp-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const stampKey = btn.dataset.stamp;
        const list = getRecords(state.year, state.month, emp.id);
        let rec = btn.dataset.id ? list.find((r) => r.id === btn.dataset.id) : null;
        if (!rec) {
          rec = ensureRecordAtIndex(emp, parseInt(btn.dataset.idx, 10));
        }
        rec[stampKey] = !rec[stampKey];
        saveState();
        renderSummary();
        renderEditTable();
        renderPrintSheets();
      });
    });

    tbody.querySelectorAll("button.row-icon-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const action = btn.dataset.action;
        const list = getRecords(state.year, state.month, emp.id);
        if (action === "copy") {
          const rec = btn.dataset.id
            ? list.find((r) => r.id === btn.dataset.id)
            : null;
          if (!rec) return;
          rec.actualDateShort = rec.applyDateShort;
          rec.actualTime = rec.applyTime;
          const mins = calcMinutesFromRange(rec.actualTime, state.roundingUnit);
          rec.recognizedMinutes = mins;
          rec.recognizedText = mins > 0 ? formatMinutes(mins) : "";
          saveState();
          renderSummary();
          renderEditTable();
          renderPrintSheets();
          showToast("신청 내역을 실근무에 복사했습니다.");
        } else if (action === "edit") {
          const rec = list.find((r) => r.id === btn.dataset.id);
          if (rec) openRecordModal(rec);
        } else if (action === "delete") {
          const idx = list.findIndex((r) => r.id === btn.dataset.id);
          if (idx >= 0) {
            list.splice(idx, 1);
            saveState();
            renderSummary();
            renderEmployeeTabs();
            renderEditTable();
            renderPrintSheets();
            showToast("기록을 삭제했습니다.");
          }
        }
      });
    });
  }

  // Render exact A4 sheet layout (2 employee blocks per A4 page)
  function renderPrintSheets() {
    const container = document.getElementById("printSheetsContainer");
    container.innerHTML = "";

    const emps = state.employees;
    for (let i = 0; i < emps.length; i += 2) {
      const page = document.createElement("div");
      page.className = "a4-page";

      const pair = emps.slice(i, i + 2);
      for (const emp of pair) {
        page.appendChild(createFormBlock(emp));
      }

      container.appendChild(page);
    }
  }

  function createFormBlock(emp) {
    const records = getRecords(state.year, state.month, emp.id);
    const rowCount = Math.max(MIN_FORM_ROWS, records.length);
    let totalMins = 0;

    let bodyRowsHtml = "";
    for (let i = 0; i < rowCount; i++) {
      const r = records[i];
      if (r) {
        totalMins += r.recognizedMinutes || 0;
        const recText = r.recognizedMinutes > 0 ? formatMinutes(r.recognizedMinutes) : (r.recognizedText || "");
        bodyRowsHtml += `
          <tr>
            <td>${escapeHtml(r.applyDateShort || "")}</td>
            <td class="work-cell">${escapeHtml(r.workContent || "")}</td>
            <td>${escapeHtml(r.applyTime || "")}</td>
            <td>${r.applyStaffOk ? `<span class="paper-stamp">${escapeHtml(shortStamp(emp.name))}</span>` : ""}</td>
            <td>${r.applyDirOk ? `<span class="paper-stamp">${escapeHtml(shortStamp(state.directorName))}</span>` : ""}</td>
            <td>${escapeHtml(r.actualDateShort || "")}</td>
            <td>${escapeHtml(r.actualTime || "")}</td>
            <td>${escapeHtml(recText)}</td>
            <td>${r.actualStaffOk ? `<span class="paper-stamp">${escapeHtml(shortStamp(emp.name))}</span>` : ""}</td>
            <td>${r.actualDirOk ? `<span class="paper-stamp">${escapeHtml(shortStamp(state.directorName))}</span>` : ""}</td>
            <td class="note-cell">${escapeHtml(r.note || "")}</td>
          </tr>
        `;
      } else {
        bodyRowsHtml += `<tr>${"<td></td>".repeat(11)}</tr>`;
      }
    }

    const totalText = totalMins > 0 ? `총&nbsp;&nbsp;&nbsp;&nbsp;${escapeHtml(formatMinutes(totalMins))}` : `총&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;시간`;
    const sumCell = totalMins > 0 ? escapeHtml(formatMinutes(totalMins)) : "";

    const block = document.createElement("div");
    block.className = "form-block";
    block.innerHTML = `
      <h2 class="form-title">${state.year}년 ${state.month}월 시간외 근무 및 명령부</h2>
      <div class="form-employee-line">
        직책 : ${escapeHtml(emp.role)}<span class="spacer"></span>성명 : ${escapeHtml(emp.name)}&nbsp;&nbsp;(인)
      </div>
      <table class="ledger-table">
        <colgroup>
          <col style="width:7.5%">
          <col style="width:14%">
          <col style="width:12%">
          <col style="width:6.2%">
          <col style="width:6.2%">
          <col style="width:7.5%">
          <col style="width:12%">
          <col style="width:9.5%">
          <col style="width:6.2%">
          <col style="width:6.2%">
          <col style="width:12.7%">
        </colgroup>
        <thead>
          <tr>
            <th rowspan="2">월 / 일</th>
            <th rowspan="2">업무내용</th>
            <th rowspan="2">신청 및 명령시간</th>
            <th colspan="2">결재</th>
            <th rowspan="2">월 / 일</th>
            <th rowspan="2">실근무시간</th>
            <th rowspan="2">해당인정시간</th>
            <th colspan="2">결재</th>
            <th rowspan="2">비고(대체휴무등)</th>
          </tr>
          <tr>
            <th>담당</th>
            <th>시설장</th>
            <th>담당</th>
            <th>시설장</th>
          </tr>
        </thead>
        <tbody>
          ${bodyRowsHtml}
          <tr class="sum-row-sheet">
            <td colspan="7">계</td>
            <td>${sumCell}</td>
            <td></td>
            <td></td>
            <td></td>
          </tr>
          <tr class="total-row-sheet">
            <td colspan="11">${totalText}</td>
          </tr>
        </tbody>
      </table>
    `;
    return block;
  }

  // Modals
  function openModal(id) {
    document.getElementById(id).classList.remove("hidden");
  }
  function closeModal(id) {
    document.getElementById(id).classList.add("hidden");
  }

  function openRecordModal(existing = null) {
    const todayIso = `${state.year}-${String(state.month).padStart(2, "0")}-${String(Math.min(new Date().getDate(), 28)).padStart(2, "0")}`;
    document.getElementById("recordModalTitle").textContent = existing ? "시간외 근무 기록 수정" : "시간외 근무 기록 추가";
    document.getElementById("recId").value = existing ? existing.id : "";

    if (existing) {
      document.getElementById("recApplyDate").value = shortDateToIso(existing.applyDateShort, state.year, state.month) || todayIso;
      const workSel = document.getElementById("recWorkContent");
      workSel.innerHTML = buildWorkSelectOptions(existing.workContent || "");
      workSel.value = existing.workContent || "";
      const [as, ae] = splitRange(existing.applyTime);
      document.getElementById("recApplyStart").value = as;
      document.getElementById("recApplyEnd").value = ae;
      document.getElementById("recActualDate").value = shortDateToIso(existing.actualDateShort, state.year, state.month) || "";
      const [cs, ce] = splitRange(existing.actualTime);
      document.getElementById("recActualStart").value = cs;
      document.getElementById("recActualEnd").value = ce;
      document.getElementById("recRecognizedDisplay").value = existing.recognizedMinutes > 0 ? formatMinutes(existing.recognizedMinutes) : (existing.recognizedText || "");
      document.getElementById("recNote").value = existing.note || "";
      document.getElementById("recApplyStaffOk").checked = !!existing.applyStaffOk;
      document.getElementById("recApplyDirOk").checked = !!existing.applyDirOk;
      document.getElementById("recActualStaffOk").checked = !!existing.actualStaffOk;
      document.getElementById("recActualDirOk").checked = !!existing.actualDirOk;
    } else {
      document.getElementById("recApplyDate").value = todayIso;
      const workSel = document.getElementById("recWorkContent");
      workSel.innerHTML = buildWorkSelectOptions("");
      workSel.value = "";
      document.getElementById("recApplyStart").value = "18:00";
      document.getElementById("recApplyEnd").value = "20:00";
      document.getElementById("recActualDate").value = "";
      document.getElementById("recActualStart").value = "";
      document.getElementById("recActualEnd").value = "";
      document.getElementById("recRecognizedDisplay").value = "";
      document.getElementById("recNote").value = "";
      document.getElementById("recApplyStaffOk").checked = false;
      document.getElementById("recApplyDirOk").checked = false;
      document.getElementById("recActualStaffOk").checked = false;
      document.getElementById("recActualDirOk").checked = false;
    }

    openModal("recordModal");
  }

  function splitRange(rangeStr) {
    if (!rangeStr) return ["", ""];
    const parts = rangeStr.split(/[~–—\-]/);
    return [(parts[0] || "").trim(), (parts[1] || "").trim()];
  }

  function updateModalRecognizedPreview() {
    const s = document.getElementById("recActualStart").value;
    const e = document.getElementById("recActualEnd").value;
    if (s && e) {
      const mins = calcMinutesFromRange(`${s}~${e}`, state.roundingUnit);
      document.getElementById("recRecognizedDisplay").value = mins > 0 ? formatMinutes(mins) : "";
    }
  }

  function renderEmployeeModal() {
    const listEl = document.getElementById("employeeListContainer");
    listEl.innerHTML = "";
    state.employees.forEach((emp, idx) => {
      const item = document.createElement("div");
      item.className = "employee-item";
      item.innerHTML = `
        <div class="employee-item-inputs">
          <input type="text" data-emp-idx="${idx}" data-key="role" value="${escapeHtml(emp.role)}" placeholder="직책" />
          <input type="text" data-emp-idx="${idx}" data-key="name" value="${escapeHtml(emp.name)}" placeholder="성명" />
        </div>
        <button type="button" class="row-icon-btn danger" data-del-emp="${idx}" title="삭제" ${state.employees.length <= 1 ? "disabled" : ""}>×</button>
      `;
      listEl.appendChild(item);
    });

    listEl.querySelectorAll("input").forEach((input) => {
      input.addEventListener("change", (e) => {
        const idx = parseInt(e.target.dataset.empIdx, 10);
        const key = e.target.dataset.key;
        state.employees[idx][key] = e.target.value.trim();
        saveState();
        renderAll();
      });
    });

    listEl.querySelectorAll("button[data-del-emp]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (state.employees.length <= 1) return;
        const idx = parseInt(btn.dataset.delEmp, 10);
        const removed = state.employees.splice(idx, 1)[0];
        if (state.activeEmployeeId === removed.id) {
          state.activeEmployeeId = state.employees[0].id;
        }
        saveState();
        renderEmployeeModal();
        renderAll();
      });
    });

    document.getElementById("settingDirectorName").value = state.directorName || "";
    document.getElementById("settingTimeFormat").value = state.timeFormat || "hm";
  }

  // Event wiring
  function initEvents() {
    document.getElementById("btnPrevYear").addEventListener("click", () => {
      state.year -= 1;
      saveState(true);
      renderAll();
    });
    document.getElementById("btnNextYear").addEventListener("click", () => {
      state.year += 1;
      saveState(true);
      renderAll();
    });

    document.getElementById("btnModeEdit").addEventListener("click", () => {
      state.mode = "edit";
      saveState(true);
      renderAll();
    });
    document.getElementById("btnModeSheet").addEventListener("click", () => {
      state.mode = "sheet";
      saveState(true);
      renderAll();
    });

    document.getElementById("roundingSelect").addEventListener("change", (e) => {
      state.roundingUnit = parseInt(e.target.value, 10) || 30;
      // Recalculate records that have actualTime
      for (const key of Object.keys(state.records)) {
        for (const r of state.records[key]) {
          if (r.actualTime) {
            const mins = calcMinutesFromRange(r.actualTime, state.roundingUnit);
            r.recognizedMinutes = mins;
            r.recognizedText = mins > 0 ? formatMinutes(mins) : "";
          }
        }
      }
      saveState();
      renderAll();
      showToast(`인정시간 계산 단위를 ${state.roundingUnit}분으로 변경했습니다.`);
    });

    document.getElementById("btnAddRow").addEventListener("click", () => openRecordModal(null));

    document.getElementById("btnQuickApproveAll").addEventListener("click", () => {
      const emp = getActiveEmployee();
      if (!emp) return;
      const list = getRecords(state.year, state.month, emp.id);
      if (list.length === 0) {
        showToast("결재할 근무 기록이 없습니다.");
        return;
      }
      for (const r of list) {
        r.applyStaffOk = true;
        r.applyDirOk = true;
        r.actualStaffOk = true;
        r.actualDirOk = true;
      }
      saveState();
      renderAll();
      showToast(`${emp.name}님의 ${state.month}월 기록을 일괄 결재했습니다.`);
    });

    // Record modal events
    document.getElementById("btnCopyApplyToActual").addEventListener("click", () => {
      document.getElementById("recActualDate").value = document.getElementById("recApplyDate").value;
      document.getElementById("recActualStart").value = document.getElementById("recApplyStart").value;
      document.getElementById("recActualEnd").value = document.getElementById("recApplyEnd").value;
      updateModalRecognizedPreview();
    });

    document.getElementById("recActualStart").addEventListener("change", updateModalRecognizedPreview);
    document.getElementById("recActualEnd").addEventListener("change", updateModalRecognizedPreview);

    document.querySelectorAll(".chip[data-note]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const input = document.getElementById("recNote");
        const tag = chip.dataset.note;
        if (!input.value.includes(tag)) {
          input.value = input.value.trim() ? `${input.value.trim()}, ${tag}` : tag;
        }
      });
    });

    document.getElementById("recordForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const emp = getActiveEmployee();
      if (!emp) return;
      const list = getRecords(state.year, state.month, emp.id);
      const id = document.getElementById("recId").value;

      const applyStart = document.getElementById("recApplyStart").value;
      const applyEnd = document.getElementById("recApplyEnd").value;
      const actualStart = document.getElementById("recActualStart").value;
      const actualEnd = document.getElementById("recActualEnd").value;
      const applyTime = applyStart && applyEnd ? `${applyStart}~${applyEnd}` : "";
      const actualTime = actualStart && actualEnd ? `${actualStart}~${actualEnd}` : "";
      const manualRecText = document.getElementById("recRecognizedDisplay").value.trim();

      let recMinutes = 0;
      if (manualRecText) {
        recMinutes = parseRecognizedTextToMinutes(manualRecText);
      } else if (actualTime) {
        recMinutes = calcMinutesFromRange(actualTime, state.roundingUnit);
      }

      const payload = {
        id: id || uid(),
        applyDateShort: isoToShortDate(document.getElementById("recApplyDate").value),
        workContent: document.getElementById("recWorkContent").value.trim(),
        applyTime,
        applyStaffOk: document.getElementById("recApplyStaffOk").checked,
        applyDirOk: document.getElementById("recApplyDirOk").checked,
        actualDateShort: isoToShortDate(document.getElementById("recActualDate").value),
        actualTime,
        recognizedMinutes: recMinutes,
        recognizedText: manualRecText || (recMinutes > 0 ? formatMinutes(recMinutes) : ""),
        actualStaffOk: document.getElementById("recActualStaffOk").checked,
        actualDirOk: document.getElementById("recActualDirOk").checked,
        note: document.getElementById("recNote").value.trim(),
      };

      const existingIdx = id ? list.findIndex((r) => r.id === id) : -1;
      if (existingIdx >= 0) {
        list[existingIdx] = payload;
      } else {
        list.push(payload);
      }

      saveState();
      closeModal("recordModal");
      renderAll();
      showToast(existingIdx >= 0 ? "기록을 수정했습니다." : "근무 기록을 추가했습니다.");
    });

    // Employee modal
    document.getElementById("btnManageEmployees").addEventListener("click", () => {
      renderEmployeeModal();
      openModal("employeeModal");
    });

    document.getElementById("addEmployeeForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const role = document.getElementById("newEmpRole").value.trim();
      const name = document.getElementById("newEmpName").value.trim();
      if (!role || !name) return;
      state.employees.push({ id: "emp_" + uid(), role, name });
      document.getElementById("newEmpRole").value = "";
      document.getElementById("newEmpName").value = "";
      saveState();
      renderEmployeeModal();
      renderAll();
      showToast(`${role} ${name}님을 추가했습니다.`);
    });

    document.getElementById("btnSaveEmployeeSettings").addEventListener("click", () => {
      state.directorName = document.getElementById("settingDirectorName").value.trim() || "시설장";
      state.timeFormat = document.getElementById("settingTimeFormat").value;
      saveState();
      closeModal("employeeModal");
      renderAll();
      showToast("설정을 저장했습니다.");
    });

    // Backup modal
    document.getElementById("btnBackupMenu").addEventListener("click", () => openModal("backupModal"));

    document.getElementById("btnDownloadJson").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
      triggerDownload(blob, `시간외근무대장_백업_${state.year}.json`);
      showToast("JSON 백업 파일을 다운로드했습니다.");
    });

    document.getElementById("inputRestoreJson").addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (!parsed.employees || !parsed.records) throw new Error("invalid");
          state = Object.assign(createDefaultState(), parsed);
          saveState();
          closeModal("backupModal");
          renderAll();
          showToast("백업 데이터를 복원했습니다.");
        } catch {
          showToast("올바른 JSON 백업 파일이 아닙니다.");
        }
        e.target.value = "";
      };
      reader.readAsText(file, "utf-8");
    });

    document.getElementById("btnLoadSampleData").addEventListener("click", () => {
      const emp1 = state.employees[0];
      const emp2 = state.employees[1];
      if (emp1) {
        state.records[bucketKey(state.year, state.month, emp1.id)] = [
          {
            id: uid(),
            applyDateShort: `${state.month}/5`,
            workContent: "회원지원 및 프로그램 진행",
            applyTime: "18:00~20:00",
            applyStaffOk: true,
            applyDirOk: true,
            actualDateShort: `${state.month}/5`,
            actualTime: "18:00~20:30",
            recognizedMinutes: 150,
            recognizedText: "2시간 30분",
            actualStaffOk: true,
            actualDirOk: true,
            note: "야간근무",
          },
          {
            id: uid(),
            applyDateShort: `${state.month}/12`,
            workContent: "회원지원 및 기타행정업무",
            applyTime: "18:00~21:00",
            applyStaffOk: true,
            applyDirOk: true,
            actualDateShort: `${state.month}/12`,
            actualTime: "18:00~21:00",
            recognizedMinutes: 180,
            recognizedText: "3시간",
            actualStaffOk: true,
            actualDirOk: false,
            note: "대체휴무",
          },
        ];
      }
      if (emp2) {
        state.records[bucketKey(state.year, state.month, emp2.id)] = [
          {
            id: uid(),
            applyDateShort: `${state.month}/8`,
            workContent: "회원지원 및 시설관리",
            applyTime: "18:00~20:00",
            applyStaffOk: true,
            applyDirOk: true,
            actualDateShort: `${state.month}/8`,
            actualTime: "18:00~20:00",
            recognizedMinutes: 120,
            recognizedText: "2시간",
            actualStaffOk: true,
            actualDirOk: true,
            note: "",
          },
        ];
      }
      saveState();
      closeModal("backupModal");
      renderAll();
      showToast(`${state.month}월 예시 데이터를 채웠습니다.`);
    });

    document.getElementById("btnResetMonth").addEventListener("click", () => {
      for (const emp of state.employees) {
        state.records[bucketKey(state.year, state.month, emp.id)] = [];
      }
      saveState();
      closeModal("backupModal");
      renderAll();
      showToast(`${state.year}년 ${state.month}월 데이터를 비웠습니다.`);
    });

    // Export Excel (.xlsx)
    document.getElementById("btnExportXlsx").addEventListener("click", () => {
      try {
        const bytes = window.OvertimeXlsx.buildOvertimeXlsx({
          year: state.year,
          employees: state.employees,
          getRecords,
          directorName: state.directorName,
          formatMinutes,
        });
        const blob = new Blob([bytes], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        });
        triggerDownload(blob, `${state.year}년_시간외근무대장.xlsx`);
        showToast(`${state.year}년 1월~12월 엑셀(.xlsx) 파일을 저장했습니다.`);
      } catch (err) {
        console.error(err);
        showToast("엑셀 파일 생성 중 오류가 발생했습니다.");
      }
    });

    // Print
    document.getElementById("btnPrint").addEventListener("click", () => {
      renderPrintSheets();
      window.print();
    });

    // Google Auth & Drive Sync events
    const openDriveSettings = () => {
      const cfg = window.GoogleDriveSync.loadConfig();
      document.getElementById("cfgClientId").value = cfg.clientId || "";
      document.getElementById("cfgFolderPath").value = cfg.folderPath || window.GoogleDriveSync.DEFAULT_FOLDER_PATH;
      document.getElementById("cfgFileId").value = cfg.fileId || "";
      document.getElementById("cfgFileName").value = cfg.fileName || window.GoogleDriveSync.DEFAULT_FILE_NAME;
      document.getElementById("cfgAutoSync").checked = cfg.autoSync !== false;
      openModal("driveModal");
    };

    const handleGoogleSignIn = async () => {
      try {
        setGateStatus("Google 계정 확인 중...", "info");
        const user = await window.GoogleDriveSync.signIn();
        renderAuthBar();
        showToast(`${user.email} 계정으로 로그인했습니다.`);
        await pullFromDrive({ silent: false });
      } catch (err) {
        setSyncStatus(err.message, "warn");
        setGateStatus(err.message);
        showToast(err.message);
        if (err.message && err.message.includes("Client ID")) {
          openDriveSettings();
        }
      }
    };

    document.getElementById("btnDriveSettings").addEventListener("click", openDriveSettings);
    const btnGateSettings = document.getElementById("btnGateSettings");
    if (btnGateSettings) btnGateSettings.addEventListener("click", openDriveSettings);

    document.getElementById("driveSettingsForm").addEventListener("submit", (e) => {
      e.preventDefault();
      window.GoogleDriveSync.saveConfig({
        clientId: document.getElementById("cfgClientId").value.trim(),
        folderPath: document.getElementById("cfgFolderPath").value.trim() || window.GoogleDriveSync.DEFAULT_FOLDER_PATH,
        fileId: document.getElementById("cfgFileId").value.trim(),
        fileName: document.getElementById("cfgFileName").value.trim() || window.GoogleDriveSync.DEFAULT_FILE_NAME,
        autoSync: document.getElementById("cfgAutoSync").checked,
      });
      closeModal("driveModal");
      renderAuthBar();
      showToast("구글 드라이브 연동 설정을 저장했습니다.");
    });

    document.getElementById("btnGoogleSignIn").addEventListener("click", handleGoogleSignIn);
    const btnGateSignIn = document.getElementById("btnGateSignIn");
    if (btnGateSignIn) btnGateSignIn.addEventListener("click", handleGoogleSignIn);

    document.getElementById("btnGoogleSignOut").addEventListener("click", () => {
      window.GoogleDriveSync.signOut();
      renderAuthBar();
      showToast("로그아웃했습니다.");
    });

    document.getElementById("btnDrivePull").addEventListener("click", () => pullFromDrive({ silent: false }));
    document.getElementById("btnDrivePush").addEventListener("click", () => pushToDrive({ silent: false }));

    // Modal close buttons
    document.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) backdrop.classList.add("hidden");
      });
    });
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 100);
  }

  initEvents();
  renderAuthBar();
  renderAll();
})();
