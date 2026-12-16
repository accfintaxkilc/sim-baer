/**
 * =============================================================================
 * SIM-BAER — Backend Sinkronisasi Google Apps Script (Code.gs)
 * Sistem Informasi Berita Acara & Error Report
 * PT Kampung Inggris Language Center
 * =============================================================================
 *
 * ARSITEKTUR DATABASE DINAMIS (TANPA HARDCODE USERNAME):
 * 1. Sheet "Informasi_User" (Informasi Akun & Autentikasi Lintas Perangkat):
 *    ["Username", "Kata Sandi", "Nama Lengkap", "NIK", "Kategori / Posisi",
 *     "Peran", "Cakupan Cabang", "Status Akun", "Terakhir Sinkron"]
 * 2. Sheet "Log_Aktivitas" (Audit Trail & Riwayat Aktivitas):
 *    ["Waktu (WIB)", "Username", "Nama / Peran", "Aktivitas",
 *     "Detail / No. Dokumen", "Jumlah Data", "Keterangan / Perangkat"]
 * 3. Sheet Berita Acara Terpisah per User -> "BA_[username_aman]":
 *    Horizontal = Januari–Desember + Total (=SUM(D...:O...)), Freeze Row 1 & Col A-C.
 *    Vertikal   = [Info BA], [Akun Neraca], [Akun Laba/Rugi], [Analisa Cabang],
 *                 [Saran & Perbaikan], [Pengecualian & Revisi], [Dokumen Arsip].
 * 4. Sheet Error Report Terpisah per User -> "ER_[username_aman]":
 *    Pojok Kiri (Col A) = A1 "TOTAL ERROR REPORT", A2 "=COUNTA(C2:2)",
 *                         A3 "Kali Membuat Error Report".
 *    Vertikal (Col B)   = Baris 1 s.d. 13 label parameter Error Report.
 *    Horizontal (Col C+) = 1 kolom per dokumen Error Report (Upsert by ID/No. Dok).
 *    Freeze Row 1 & Col A-B.
 *
 * STANDAR ANTI-ERROR MULTI-DEVICE, MULTI-BROWSER, & MULTI-IP:
 * - LockService.getScriptLock() dengan waitLock(20000) pada doPost(e).
 * - Mendukung payload dari e.postData.contents maupun e.parameter.payload.
 * - Dilarang keras memakai clearContent() pada sheet mana pun.
 * - Seluruh doGet(e) & doPost(e) dibungkus try-catch dan selalu mengembalikan JSON valid.
 *
 * Cara Memasang:
 * 1. Buka Google Sheets -> Ekstensi -> Apps Script.
 * 2. Tempel seluruh kode ini ke Code.gs lalu simpan (Ctrl+S).
 * 3. Jalankan fungsi setupSystemSheets() 1x untuk inisialisasi awal sheet
 *    "Informasi_User" dan "Log_Aktivitas".
 * 4. Klik Deploy -> New deployment -> Web app:
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 5. Salin URL Web App (/exec) ke konstanta WEB_APP_URL di aplikasi SIM-BAER.
 */

const SYSTEM_SHEETS = {
  INFORMASI_USER: "Informasi_User",
  LOG_AKTIVITAS: "Log_Aktivitas",
};

const LEGACY_ACCOUNTS_SHEET = "Accounts";
const BA_PREFIX = "BA_";
const ER_PREFIX = "ER_";

const MONTH_NAMES_ID = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

const USER_HEADERS = [
  "Username",
  "Kata Sandi",
  "Nama Lengkap",
  "NIK",
  "Kategori / Posisi",
  "Peran",
  "Cakupan Cabang",
  "Status Akun",
  "Terakhir Sinkron",
];

const LOG_HEADERS = [
  "Waktu (WIB)",
  "Username",
  "Nama / Peran",
  "Aktivitas",
  "Detail / No. Dokumen",
  "Jumlah Data",
  "Keterangan / Perangkat",
];

const BA_HEADERS = [
  "Bagian / Kategori",
  "Cabang / Sub-Item",
  "Uraian / Nama Akun",
].concat(MONTH_NAMES_ID).concat(["Total / Ringkasan Tahunan"]);

const BA_SECTION_ORDER = [
  "[Info BA]",
  "[Akun Neraca]",
  "[Akun Laba/Rugi]",
  "[Analisa Cabang]",
  "[Saran & Perbaikan]",
  "[Pengecualian & Revisi]",
  "[Dokumen Arsip]",
];

const ER_ROW_LABELS = [
  "Tanggal Laporan",
  "No. Dokumen",
  "ID Sistem",
  "Type",
  "Data Source",
  "Lokasi / Cabang",
  "Deskripsi Kesalahan",
  "Rincian Kesalahan (ERROR)",
  "Rincian Koreksi (CORRECTION)",
  "Status Data",
  "Catatan Manajer (NOTES)",
  "Diverifikasi Oleh",
  "Tanggal Verifikasi",
];

// =============================================================================
// INISIALISASI SHEET SISTEM (TANPA HARDCODE USERNAME)
// =============================================================================

/**
 * Jalankan fungsi ini 1x di editor Google Apps Script untuk membuat sheet awal
 * "Informasi_User" dan "Log_Aktivitas" beserta header standar SIM-BAER.
 */
function setupSystemSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const userSheet = getOrCreateStyledSystemSheet_(ss, SYSTEM_SHEETS.INFORMASI_USER, USER_HEADERS);
  const logSheet = getOrCreateStyledSystemSheet_(ss, SYSTEM_SHEETS.LOG_AKTIVITAS, LOG_HEADERS);

  userSheet.setColumnWidth(1, 160);
  userSheet.setColumnWidth(2, 160);
  userSheet.setColumnWidth(3, 210);
  userSheet.setColumnWidth(4, 120);
  userSheet.setColumnWidth(5, 190);
  userSheet.setColumnWidth(6, 110);
  userSheet.setColumnWidth(7, 220);
  userSheet.setColumnWidth(8, 120);
  userSheet.setColumnWidth(9, 190);

  logSheet.setColumnWidth(1, 185);
  logSheet.setColumnWidth(2, 150);
  logSheet.setColumnWidth(3, 220);
  logSheet.setColumnWidth(4, 210);
  logSheet.setColumnWidth(5, 260);
  logSheet.setColumnWidth(6, 110);
  logSheet.setColumnWidth(7, 260);

  return {
    ok: true,
    sheets: [SYSTEM_SHEETS.INFORMASI_USER, SYSTEM_SHEETS.LOG_AKTIVITAS],
    message: "Sheet sistem Informasi_User dan Log_Aktivitas siap digunakan.",
  };
}

function sanitizeSheetName_(username) {
  var clean = String(username || "")
    .trim()
    .replace(/[\s\/\\?*\[\]:']+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!clean) clean = "user";
  // Batas panjang nama tab Google Sheets = 100 karakter (prefix 3 + maks 90 = 93)
  if (clean.length > 90) {
    clean = clean.slice(0, 90);
  }
  return clean;
}

function getBASheetName_(username) {
  return BA_PREFIX + sanitizeSheetName_(username);
}

function getERSheetName_(username) {
  return ER_PREFIX + sanitizeSheetName_(username);
}

function ensureUserSheets_(ss, username) {
  const uname = String(username || "").trim();
  if (!uname) return null;
  return {
    baSheet: getOrCreateUserBASheet_(ss, uname),
    erSheet: getOrCreateUserERSheet_(ss, uname),
  };
}

// =============================================================================
// ENDPOINT HTTP GET (?action=pull / status)
// =============================================================================

function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action).trim() : "status";
    if (action === "pull") {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const accounts = readAccountObjects_(ss);
      const usernameLookup = buildSanitizedUsernameMap_(accounts);
      const beritaAcara = [];
      const errorReports = [];
      const errorReportCountsByUser = {};

      const sheets = ss.getSheets();
      for (var i = 0; i < sheets.length; i++) {
        var sh = sheets[i];
        var sName = sh.getName();
        if (sName.indexOf(BA_PREFIX) === 0) {
          var baOwner = resolveUsernameFromSheet_(sName.slice(BA_PREFIX.length), usernameLookup);
          var baItems = readBeritaAcaraFromUserSheet_(sh, baOwner);
          for (var j = 0; j < baItems.length; j++) {
            beritaAcara.push(baItems[j]);
          }
        } else if (sName.indexOf(ER_PREFIX) === 0) {
          var erOwner = resolveUsernameFromSheet_(sName.slice(ER_PREFIX.length), usernameLookup);
          var erItems = readErrorReportsFromUserSheet_(sh, erOwner);
          errorReportCountsByUser[erOwner] = erItems.length;
          for (var k = 0; k < erItems.length; k++) {
            errorReports.push(erItems[k]);
          }
        }
      }

      const reportsByUser = groupReportsByUser_(errorReports, beritaAcara);
      const matrixBulanan = computeMatrixBulanan_(beritaAcara);

      return jsonResponse_({
        ok: true,
        syncedAt: new Date().toISOString(),
        syncedAtWIB: formatWIBTimestamp_(new Date()),
        accounts: accounts,
        beritaAcara: beritaAcara,
        errorReports: errorReports,
        reportsByUser: reportsByUser,
        errorReportCountsByUser: errorReportCountsByUser,
        matrixBulanan: matrixBulanan,
      });
    }

    return jsonResponse_({
      ok: true,
      service: "SIM-BAER Google Sheets Dynamic Sync API",
      mode: "dynamic-per-user-sheets",
      systemSheets: [SYSTEM_SHEETS.INFORMASI_USER, SYSTEM_SHEETS.LOG_AKTIVITAS],
      timestamp: new Date().toISOString(),
      timestampWIB: formatWIBTimestamp_(new Date()),
    });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: err && err.message ? err.message : String(err),
    });
  }
}

// =============================================================================
// ENDPOINT HTTP POST (registerUser, sync / upsert, deleteReport)
// =============================================================================

function doPost(e) {
  const lock = LockService.getScriptLock();
  var lockAcquired = false;
  try {
    lock.waitLock(20000);
    lockAcquired = true;

    const parsedRes = parseIncomingPayload_(e);
    if (!parsedRes.ok) {
      return jsonResponse_({ ok: false, error: parsedRes.error || "Payload tidak valid." });
    }
    const payload = parsedRes.payload;

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    getOrCreateStyledSystemSheet_(ss, SYSTEM_SHEETS.INFORMASI_USER, USER_HEADERS);
    getOrCreateStyledSystemSheet_(ss, SYSTEM_SHEETS.LOG_AKTIVITAS, LOG_HEADERS);

    const syncedAt = payload.syncedAt || new Date().toISOString();
    const requestedBy = String(payload.requestedBy || "").trim();
    const isManagerRequest = isManagerRoleFlag_(payload.isManager, payload.requestedRole);
    const deviceNote = extractDeviceNote_(payload, e);
    const rawAction = String(payload.action || payload.mode || "sync").trim();
    const action = rawAction === "upsert" ? "sync" : rawAction;
    const actorDisplay = resolveActorDisplay_(ss, requestedBy, payload.requestedName, isManagerRequest);

    // 1. Pendaftaran User Baru + Auto-create Sheet BA_[username_aman] & ER_[username_aman]
    if (action === "registerUser" || action === "register") {
      const regAccounts = collectIncomingAccounts_(payload);
      if (regAccounts.length === 0) {
        return jsonResponse_({ ok: false, error: "Data user baru kosong atau tidak memiliki Username." });
      }
      const regCount = upsertAccountsAndEnsureSheets_(ss, regAccounts, syncedAt);
      const createdTabs = regAccounts.map(function (acc) {
        return {
          username: acc.username,
          baSheet: getBASheetName_(acc.username),
          erSheet: getERSheetName_(acc.username),
        };
      });
      const detailUsers = createdTabs.map(function (t) {
        return t.username + " (" + t.baSheet + ", " + t.erSheet + ")";
      }).join("; ");

      appendActivityLog_(ss, {
        username: requestedBy || (regAccounts[0] && regAccounts[0].username) || "system",
        actorDisplay: actorDisplay,
        activity: "Registrasi User Baru",
        detail: detailUsers,
        count: regAccounts.length,
        deviceInfo: deviceNote,
      });

      return jsonResponse_({
        ok: true,
        action: "registerUser",
        syncedAt: syncedAt,
        registeredCount: regAccounts.length,
        totalAccounts: regCount,
        createdTabs: createdTabs,
      });
    }

    // 1b. Hapus Akun Pengguna dari Informasi_User (Khusus Manajer)
    if (action === "deleteUser") {
      if (!isManagerRequest) {
        return jsonResponse_({ ok: false, error: "Hanya Manajer Keuangan yang diizinkan menghapus akun." });
      }
      const targetUname = String(payload.targetUsername || "").trim();
      if (!targetUname || targetUname.toLowerCase() === requestedBy.toLowerCase() || targetUname.toLowerCase() === "manajer_fin") {
        return jsonResponse_({ ok: false, error: "Akun target tidak valid atau tidak dapat dihapus." });
      }
      const userSheet = getOrCreateStyledSystemSheet_(ss, SYSTEM_SHEETS.INFORMASI_USER, USER_HEADERS);
      const userMap = buildFirstColRowMap_(userSheet);
      var deletedUserRow = false;
      Object.keys(userMap).forEach(function (k) {
        if (k.toLowerCase() === targetUname.toLowerCase() && userMap[k].rowNumber > 1) {
          userSheet.deleteRow(userMap[k].rowNumber);
          deletedUserRow = true;
        }
      });
      appendActivityLog_(ss, {
        username: requestedBy || "manajer_fin",
        actorDisplay: actorDisplay,
        activity: deletedUserRow ? "Hapus Akun Pengguna" : "Hapus Akun Pengguna (Tidak Ditemukan)",
        detail: targetUname,
        count: deletedUserRow ? 1 : 0,
        deviceInfo: deviceNote,
      });
      return jsonResponse_({
        ok: true,
        action: "deleteUser",
        deleted: deletedUserRow,
        targetUsername: targetUname,
        syncedAt: syncedAt,
      });
    }

    // 2. Penghapusan 1 Dokumen Tertentu (tanpa menghapus isi sheet lain)
    if (action === "deleteReport") {
      const targetId = String(payload.reportId || "").trim();
      const targetKind = String(payload.kind || "").trim();
      const targetOwner = String(payload.owner || "").trim();
      const delRes = deleteReportByIdAcrossSheets_(
        ss,
        targetId,
        targetKind,
        targetOwner,
        requestedBy,
        isManagerRequest
      );
      const allBaAfterDel = readAllBeritaAcaraDynamic_(ss);

      appendActivityLog_(ss, {
        username: requestedBy || targetOwner || "system",
        actorDisplay: actorDisplay,
        activity: delRes.ok ? "Hapus Dokumen" : "Gagal Hapus Dokumen",
        detail: (delRes.docNumber || targetId || "-") + (targetKind ? " [" + targetKind + "]" : ""),
        count: delRes.deleted ? 1 : 0,
        deviceInfo: delRes.ok ? deviceNote : (deviceNote + " | " + (delRes.error || "Ditolak")),
      });

      return jsonResponse_({
        ok: delRes.ok,
        deleted: delRes.deleted,
        error: delRes.error || "",
        syncedAt: syncedAt,
        matrixBulanan: computeMatrixBulanan_(allBaAfterDel),
      });
    }

    // Cek apakah akun staf sedang dikunci di Informasi_User
    if (!isManagerRequest && requestedBy) {
      const existingUsers = readAccountObjects_(ss);
      const selfAcc = existingUsers.find(function (a) {
        return a.username && a.username.toLowerCase() === requestedBy.toLowerCase();
      });
      if (selfAcc && String(selfAcc.status || "").toLowerCase() === "terkunci") {
        return jsonResponse_({
          ok: false,
          error: "Akun Anda sedang dikunci oleh Manajer Keuangan.",
        });
      }
    }

    // 3. Sinkronisasi Simpan / Kirim / Verifikasi Manajer ("sync" / "upsert")
    const accounts = collectIncomingAccounts_(payload);
    const accCount = upsertAccountsAndEnsureSheets_(ss, accounts, syncedAt);
    const incomingReports = collectIncomingReports_(payload);

    const erList = [];
    const baList = [];
    incomingReports.forEach(function (rep) {
      if (!rep || !rep.id) return;
      const owner = String(rep.createdBy || requestedBy || "").trim();
      if (!isManagerRequest && requestedBy && owner && owner.toLowerCase() !== requestedBy.toLowerCase()) {
        return; // Staf hanya diizinkan menyinkronkan dokumen miliknya sendiri
      }
      if (!rep.createdBy && owner) {
        rep.createdBy = owner;
      }
      if (rep.kind === "ER") {
        erList.push(rep);
      } else if (rep.kind === "BA") {
        baList.push(rep);
      }
    });

    const baUpsert = upsertBeritaAcaraSheet_(ss, baList, requestedBy, isManagerRequest);
    const erUpsert = upsertErrorReportsSheet_(ss, erList, requestedBy, isManagerRequest);

    const activitySummary = classifySyncActivity_(incomingReports, isManagerRequest);
    const skippedTotal = baUpsert.skippedLocked + erUpsert.skippedLocked;
    const totalUpserted = baUpsert.upserted + erUpsert.upserted;
    const syncNote = skippedTotal > 0
      ? (deviceNote + " | Dokumen terkunci dilewati: " + skippedTotal)
      : deviceNote;

    appendActivityLog_(ss, {
      username: requestedBy || (accounts[0] && accounts[0].username) || "system",
      actorDisplay: actorDisplay,
      activity: activitySummary.activity,
      detail: activitySummary.detail || ("Akun: " + accounts.length + ", BA: " + baUpsert.upserted + ", ER: " + erUpsert.upserted),
      count: totalUpserted > 0 ? totalUpserted : accounts.length,
      deviceInfo: syncNote,
    });

    const allBa = readAllBeritaAcaraDynamic_(ss);
    const allEr = readAllErrorReportsDynamic_(ss);

    return jsonResponse_({
      ok: true,
      mode: "upsert",
      action: "sync",
      syncedAt: syncedAt,
      upsertedCount: totalUpserted,
      skippedLockedCount: skippedTotal,
      counts: {
        accounts: accCount,
        beritaAcara: allBa.length,
        errorReports: allEr.length,
      },
      matrixBulanan: computeMatrixBulanan_(allBa),
    });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: err && err.message ? err.message : String(err),
    });
  } finally {
    if (lockAcquired) {
      try {
        if (typeof lock.hasLock !== "function" || lock.hasLock()) {
          lock.releaseLock();
        }
      } catch (releaseErr) {
        // Abaikan error saat pelepasan lock agar respons JSON tetap bersih
      }
    }
  }
}

// =============================================================================
// PARSER PAYLOAD MULTI-BROWSER (JSON & FORM PARAMETER FALLBACK)
// =============================================================================

function parseIncomingPayload_(e) {
  if (!e) {
    return { ok: false, error: "Request kosong." };
  }

  // Prioritas 1: e.parameter.payload (kompatibilitas mobile Safari / form submission)
  if (e.parameter && e.parameter.payload !== undefined && e.parameter.payload !== null && String(e.parameter.payload).trim() !== "") {
    if (typeof e.parameter.payload === "object") {
      return { ok: true, payload: e.parameter.payload };
    }
    const paramParsed = safeJsonParse_(String(e.parameter.payload), null);
    if (paramParsed && typeof paramParsed === "object") {
      return { ok: true, payload: paramParsed };
    }
    return { ok: false, error: "Format JSON pada parameter payload tidak valid." };
  }

  // Prioritas 2: e.postData.contents (JSON murni atau URL-encoded "payload=...")
  if (e.postData && e.postData.contents) {
    const raw = String(e.postData.contents || "").trim();
    if (!raw) {
      return { ok: false, error: "Isi postData kosong." };
    }
    const direct = safeJsonParse_(raw, null);
    if (direct && typeof direct === "object") {
      return { ok: true, payload: direct };
    }
    if (raw.indexOf("payload=") === 0) {
      try {
        const decoded = decodeURIComponent(raw.slice(8).replace(/\+/g, " "));
        const formParsed = safeJsonParse_(decoded, null);
        if (formParsed && typeof formParsed === "object") {
          return { ok: true, payload: formParsed };
        }
      } catch (decErr) {
        return { ok: false, error: "Gagal mendekode parameter payload." };
      }
    }
    return { ok: false, error: "Format JSON pada body request tidak valid." };
  }

  return { ok: false, error: "Payload kosong (postData dan parameter.payload tidak ditemukan)." };
}

// =============================================================================
// HELPER AKUN ("Informasi_User") & AUDIT LOG ("Log_Aktivitas")
// =============================================================================

function collectIncomingAccounts_(payload) {
  const list = [];
  if (payload && payload.user && (payload.user.username || payload.user["Username"])) {
    list.push(payload.user);
  }
  if (payload && Array.isArray(payload.accounts)) {
    payload.accounts.forEach(function (a) {
      if (a && (a.username || a["Username"])) list.push(a);
    });
  }
  const seen = {};
  return list.filter(function (acc) {
    const u = String(acc.username || acc["Username"] || "").trim();
    if (!u) return false;
    const key = u.toLowerCase();
    if (seen[key]) return false;
    seen[key] = true;
    return true;
  });
}

function collectIncomingReports_(payload) {
  const list = [];
  if (Array.isArray(payload.reports)) {
    payload.reports.forEach(function (r) {
      if (r && r.id) list.push(r);
    });
  }
  if (payload.reportsByUser && typeof payload.reportsByUser === "object") {
    Object.keys(payload.reportsByUser).forEach(function (owner) {
      const items = Array.isArray(payload.reportsByUser[owner]) ? payload.reportsByUser[owner] : [];
      items.forEach(function (rep) {
        if (rep && rep.id) list.push(rep);
      });
    });
  }
  const seen = {};
  return list.filter(function (rep) {
    if (seen[rep.id]) return false;
    seen[rep.id] = true;
    return true;
  });
}

function upsertAccountsAndEnsureSheets_(ss, accounts, syncedAt) {
  const sheet = getOrCreateStyledSystemSheet_(ss, SYSTEM_SHEETS.INFORMASI_USER, USER_HEADERS);
  if (!Array.isArray(accounts) || accounts.length === 0) {
    return Math.max(0, sheet.getLastRow() - 1);
  }

  const existingRaw = buildFirstColRowMap_(sheet);
  const existingByLower = {};
  Object.keys(existingRaw).forEach(function (k) {
    existingByLower[k.toLowerCase()] = existingRaw[k];
  });

  const headerVals = sheet.getRange(1, 1, 1, Math.max(USER_HEADERS.length, sheet.getLastColumn())).getValues()[0];
  const pwdColIdx = headerVals.indexOf("Kata Sandi");
  const statusColIdx = headerVals.indexOf("Status Akun");
  const syncLabel = formatWIBTimestamp_(syncedAt);
  const toAppend = [];

  accounts.forEach(function (acc) {
    const uname = String(acc.username || acc["Username"] || "").trim();
    if (!uname) return;

    // Pastikan sheet BA_[username_aman] & ER_[username_aman] otomatis dibuat
    ensureUserSheets_(ss, uname);

    const match = existingByLower[uname.toLowerCase()];
    const existingPwd = (match && pwdColIdx >= 0 && match.rowValues) ? String(match.rowValues[pwdColIdx] || "") : "";
    const existingStatus = (match && statusColIdx >= 0 && match.rowValues) ? String(match.rowValues[statusColIdx] || "") : "";

    const rawIncomingPwd = acc.password !== undefined ? acc.password : acc["Kata Sandi"];
    const resolvedPwd = String(
      rawIncomingPwd !== undefined && rawIncomingPwd !== null && String(rawIncomingPwd) !== ""
        ? rawIncomingPwd
        : existingPwd
    );

    const roleRaw = String(acc.role || acc["Peran"] || "Staf").trim();
    const isMgr = roleRaw.toLowerCase() === "manajer" || roleRaw.toLowerCase() === "manager";
    const resolvedRole = isMgr ? "Manajer" : "Staf";
    const branchLabel = isMgr
      ? "Semua Cabang"
      : String(acc.branchAccessLabel || acc["Cakupan Cabang"] || (Array.isArray(acc.branches) ? acc.branches.join(", ") : "")).trim();
    const accountStatus = String(acc.status || acc["Status Akun"] || existingStatus || "Aktif").trim() || "Aktif";

    const row = [
      uname,
      resolvedPwd,
      String(acc.fullName || acc["Nama Lengkap"] || "").trim(),
      String(acc.nik || acc["NIK"] || "").trim(),
      String(acc.position || acc["Kategori / Posisi"] || "").trim(),
      resolvedRole,
      branchLabel,
      accountStatus,
      syncLabel,
    ];

    if (match) {
      sheet.getRange(match.rowNumber, 1, 1, USER_HEADERS.length).setValues([row]);
    } else {
      toAppend.push(row);
    }
  });

  if (toAppend.length > 0) {
    const startRow = Math.max(2, sheet.getLastRow() + 1);
    sheet.getRange(startRow, 1, toAppend.length, USER_HEADERS.length).setValues(toAppend);
  }
  return Math.max(0, sheet.getLastRow() - 1);
}

function readAccountObjects_(ss) {
  var sheet = ss.getSheetByName(SYSTEM_SHEETS.INFORMASI_USER);
  if ((!sheet || sheet.getLastRow() <= 1) && ss.getSheetByName(LEGACY_ACCOUNTS_SHEET)) {
    const legacy = ss.getSheetByName(LEGACY_ACCOUNTS_SHEET);
    if (legacy && legacy.getLastRow() > 1) {
      sheet = legacy;
    }
  }
  if (!sheet || sheet.getLastRow() <= 1) return [];

  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  return data.slice(1).map(function (row) {
    const obj = {};
    headers.forEach(function (h, idx) {
      obj[h] = row[idx];
    });
    const uname = String(obj["Username"] || obj["Nama Pengguna"] || "").trim();
    const branchLabel = String(obj["Cakupan Cabang"] || "").trim();
    const role = String(obj["Peran"] || "Staf").trim();
    const isMgr = role.toLowerCase() === "manajer" || role.toLowerCase() === "manager";
    const branches = (isMgr || branchLabel === "Semua Cabang")
      ? []
      : branchLabel.split(",").map(function (b) { return b.trim(); }).filter(Boolean);
    const statusAkun = String(obj["Status Akun"] || "Aktif").trim() || "Aktif";
    return {
      username: uname,
      password: String(obj["Kata Sandi"] || ""),
      fullName: String(obj["Nama Lengkap"] || "").trim(),
      nik: String(obj["NIK"] || "").trim(),
      position: String(obj["Kategori / Posisi"] || "Staf Keuangan Cabang").trim(),
      role: isMgr ? "Manajer" : "Staf",
      branchAccessLabel: branchLabel || branches.join(", "),
      branches: branches,
      status: statusAkun,
      lastSynced: formatCellTimestamp_(obj["Terakhir Sinkron"]),
    };
  }).filter(function (a) { return !!a.username; });
}

function buildSanitizedUsernameMap_(accounts) {
  const map = {};
  (accounts || []).forEach(function (acc) {
    if (acc && acc.username) {
      map[sanitizeSheetName_(acc.username)] = acc.username;
    }
  });
  return map;
}

function resolveUsernameFromSheet_(suffix, lookupMap) {
  if (lookupMap && lookupMap[suffix]) return lookupMap[suffix];
  return suffix;
}

function resolveActorDisplay_(ss, requestedBy, requestedName, isManagerRequest) {
  const uname = String(requestedBy || "").trim();
  var fullName = String(requestedName || "").trim();
  var roleLabel = isManagerRequest ? "Manajer" : "Staf";

  if (uname) {
    const accounts = readAccountObjects_(ss);
    for (var i = 0; i < accounts.length; i++) {
      if (accounts[i].username.toLowerCase() === uname.toLowerCase()) {
        if (!fullName) fullName = accounts[i].fullName || uname;
        roleLabel = accounts[i].role || roleLabel;
        break;
      }
    }
  }
  const baseName = fullName || uname || "System";
  return baseName + " (" + roleLabel + ")";
}

function extractDeviceNote_(payload, e) {
  const dev = String(
    (payload && (payload.deviceInfo || payload.clientInfo || payload.device || payload.userAgent)) ||
    (e && e.parameter && e.parameter.deviceInfo) ||
    ""
  ).trim();
  return dev || "Web App Multi-Perangkat";
}

function classifySyncActivity_(reports, isManagerRequest) {
  const docs = [];
  var hasMgrApprove = false;
  var hasMgrRevision = false;
  var hasSubmitted = false;

  (reports || []).forEach(function (rep) {
    if (!rep) return;
    const docLabel = String(rep.docNumber || rep.id || "").trim();
    if (docLabel) docs.push(docLabel);
    const st = String(rep.status || "").trim().toLowerCase();
    if (isManagerRequest) {
      if (st === "disetujui" || st === "selesai" || st === "approved" || st === "done" || rep.verifiedAt) {
        hasMgrApprove = true;
      } else if (st === "revisi" || st === "revision") {
        hasMgrRevision = true;
      }
    } else if (st === "terkirim" || st === "menunggu verifikasi" || st === "submitted") {
      hasSubmitted = true;
    }
  });

  var activity = "Simpan / Sinkronisasi Laporan";
  if (isManagerRequest && hasMgrApprove && hasMgrRevision) {
    activity = "Verifikasi / Approval & Revisi Manajer";
  } else if (isManagerRequest && hasMgrApprove) {
    activity = "Verifikasi / Approval Manajer";
  } else if (isManagerRequest && hasMgrRevision) {
    activity = "Pengembalian Revisi Manajer";
  } else if (hasSubmitted) {
    activity = "Kirim Laporan ke Manajer";
  } else if (!reports || reports.length === 0) {
    activity = "Sinkronisasi Akun & Data";
  }

  const uniqueDocs = [];
  const seen = {};
  docs.forEach(function (d) {
    if (!seen[d]) {
      seen[d] = true;
      uniqueDocs.push(d);
    }
  });

  return {
    activity: activity,
    detail: uniqueDocs.slice(0, 10).join(", ") + (uniqueDocs.length > 10 ? " (+" + (uniqueDocs.length - 10) + " lainnya)" : ""),
  };
}

function appendActivityLog_(ss, logEntry) {
  const sheet = getOrCreateStyledSystemSheet_(ss, SYSTEM_SHEETS.LOG_AKTIVITAS, LOG_HEADERS);
  const entry = logEntry || {};
  sheet.appendRow([
    formatWIBTimestamp_(new Date()),
    String(entry.username || "system"),
    String(entry.actorDisplay || "System"),
    String(entry.activity || "Sinkronisasi"),
    String(entry.detail || "-"),
    Number(entry.count || 0),
    String(entry.deviceInfo || "Web App Multi-Perangkat"),
  ]);
}

// =============================================================================
// SHEET BERITA ACARA PER USER ("BA_[username_aman]")
// HORIZONTAL = PERIODE BULAN (Jan–Des + Total) | VERTIKAL = BAGIAN & AKUN
// =============================================================================

function getOrCreateUserBASheet_(ss, username) {
  const name = getBASheetName_(username);
  var sheet = ss.getSheetByName(name);
  const isNew = !sheet;
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  const headerRange = sheet.getRange(1, 1, 1, BA_HEADERS.length);
  headerRange.setValues([BA_HEADERS]);
  headerRange
    .setBackground("#1E3A8A")
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setVerticalAlignment("middle");
  sheet.setFrozenRows(1);
  sheet.setFrozenColumns(3);

  if (isNew) {
    sheet.setColumnWidth(1, 185);
    sheet.setColumnWidth(2, 145);
    sheet.setColumnWidth(3, 240);
    for (var c = 4; c <= 15; c++) {
      sheet.setColumnWidth(c, 130);
    }
    sheet.setColumnWidth(16, 175);
  }
  return sheet;
}

function upsertBeritaAcaraSheet_(ss, baList, requestedBy, isManagerRequest) {
  if (!Array.isArray(baList) || baList.length === 0) {
    return { upserted: 0, skippedLocked: 0 };
  }

  var upserted = 0;
  var skippedLocked = 0;
  const touchedSheets = {};

  baList.forEach(function (r) {
    if (!r || !r.id) return;
    const owner = String(r.createdBy || requestedBy || "unknown").trim();
    const sheet = getOrCreateUserBASheet_(ss, owner);
    const branch = String(r.branch || "Pusat").trim();
    const period = formatCellPeriod_(r.accountingPeriod, r.dateReport);
    const monthCol = getMonthColumnFromPeriod_(period, r.dateReport); // D=4 .. O=15

    // Aturan penguncian server: Draft & Revisi tetap dapat diedit/hapus Staf;
    // Terkirim & Disetujui terkunci di sisi Staf.
    if (!isManagerRequest) {
      const existingStatusRow = findBARowNumber_(sheet, "[Info BA]", branch, "Status Approval");
      if (existingStatusRow > 0) {
        const existingStatus = sheet.getRange(existingStatusRow, monthCol).getValue();
        if (isLockedServerStatus_(existingStatus, "BA")) {
          skippedLocked += 1;
          return;
        }
      }
    }

    // 1. [Info BA]
    const infoPairs = [
      { label: "ID Sistem", value: r.id || "", preserveIfEmpty: false },
      { label: "No. Surat BA", value: r.docNumber || "", preserveIfEmpty: true },
      { label: "Tanggal Laporan", value: formatCellDate_(r.dateReport) || "", preserveIfEmpty: true },
      { label: "Periode Pembukuan", value: period, preserveIfEmpty: false },
      { label: "Status Approval", value: r.status || "Draft", preserveIfEmpty: false },
      { label: "Catatan Manajer", value: r.managerNotes || "", preserveIfEmpty: false },
      { label: "Verifikator", value: r.verifiedBy || "", preserveIfEmpty: false },
      { label: "Tanggal Verifikasi", value: r.verifiedAt || "", preserveIfEmpty: false },
      { label: "Dikirim Pada", value: r.submittedAt || "", preserveIfEmpty: true },
      { label: "Dibuat Oleh", value: r.createdByName || "", fallbackIfCellEmpty: owner, preserveIfEmpty: true },
      { label: "Posisi", value: r.createdByPosition || "", preserveIfEmpty: true },
      { label: "NIK Pembuat", value: r.createdByNik || "", preserveIfEmpty: true },
      { label: "Diperbarui Pada", value: r.updatedAt || new Date().toISOString(), preserveIfEmpty: false },
    ];
    infoPairs.forEach(function (pair) {
      upsertBAMatrixCell_(sheet, "[Info BA]", branch, pair.label, monthCol, pair.value, {
        isNumeric: false,
        wrapText: true,
        preserveIfEmpty: pair.preserveIfEmpty,
        fallbackIfCellEmpty: pair.fallbackIfCellEmpty || "",
      });
    });

    // 2. [Akun Neraca] & 3. [Akun Laba/Rugi]
    const accounts = Array.isArray(r.accounts) ? r.accounts : [];
    accounts.forEach(function (acc) {
      if (!acc) return;
      const accName = String(acc.codeName || acc.name || "").trim();
      if (!accName) return;
      const cat = normalizeBACategoryLabel_(acc.category);
      const amount = parseNumericAmount_(acc.amount);
      const finding = String(acc.finding || "").trim();
      const conformity = String(acc.conformity || "Sesuai").trim();
      const noteText = conformity && conformity !== "Sesuai"
        ? (finding ? finding + " [Status: " + conformity + "]" : "[Status: " + conformity + "]")
        : finding;
      upsertBAMatrixCell_(sheet, cat, branch, accName, monthCol, amount, {
        isNumeric: true,
        note: noteText,
      });
    });

    // 4. [Analisa Cabang]
    const analyses = Array.isArray(r.branchAnalyses) ? r.branchAnalyses : [];
    analyses.forEach(function (col, idx) {
      if (!col) return;
      const title = String(col.branch || col.title || ("Analisa #" + (idx + 1))).trim();
      var textBlock = "";
      if (col.revenue !== undefined || col.expense !== undefined || col.budget !== undefined || col.realization !== undefined || col.varianceNote !== undefined) {
        const rev = parseNumericAmount_(col.revenue);
        const exp = parseNumericAmount_(col.expense);
        const net = rev - exp;
        const netLabel = rev >= exp ? "Laba Bersih" : "Rugi Bersih";
        const netPctStr = rev > 0 ? ((net / rev) * 100).toFixed(1) + "%" : "-";
        const bud = parseNumericAmount_(col.budget);
        const real = parseNumericAmount_(col.realization);
        const variance = bud - real;
        const achStr = bud > 0 ? ((real / bud) * 100).toFixed(1) + "%" : "-";
        const vNote = String(col.varianceNote || "").trim();
        textBlock = "Pendapatan: " + formatIDRSimple_(rev) +
          "\nBeban: " + formatIDRSimple_(exp) +
          "\n" + netLabel + ": " + formatIDRSimple_(net) + " (" + netPctStr + ")" +
          "\nAnggaran: " + formatIDRSimple_(bud) +
          "\nRealisasi: " + formatIDRSimple_(real) +
          "\nVariansi: " + formatIDRSimple_(variance) +
          "\nKetercapaian: " + achStr +
          (vNote ? "\nCatatan: " + vNote : "");
      } else {
        textBlock = (Array.isArray(col.items) ? col.items : [])
          .map(function (it) { return String(it || "").trim(); })
          .filter(Boolean)
          .map(function (it, n) { return (n + 1) + ". " + it; })
          .join("\n");
      }
      upsertBAMatrixCell_(sheet, "[Analisa Cabang]", branch, title, monthCol, textBlock, { isNumeric: false, wrapText: true });
    });

    // 5. [Saran & Perbaikan]
    if (Array.isArray(r.recommendations)) {
      const recText = r.recommendations
        .map(function (it) { return String(it || "").trim(); })
        .filter(Boolean)
        .map(function (it, n) { return (n + 1) + ". " + it; })
        .join("\n");
      upsertBAMatrixCell_(sheet, "[Saran & Perbaikan]", branch, "Saran & Perbaikan", monthCol, recText, { isNumeric: false, wrapText: true });
    }

    // 6. [Pengecualian & Revisi]
    if (Array.isArray(r.exceptions)) {
      const excText = r.exceptions
        .filter(function (it) { return it && (it.item || it.reason || it.pic || it.title || it.note); })
        .map(function (it, n) {
          const itemName = String(it.item || it.title || "-").trim();
          const reasonStr = String(it.reason || it.note || "").trim();
          const picStr = String(it.pic || "").trim();
          return (n + 1) + ". " + itemName + (reasonStr ? " | " + reasonStr : "") + (picStr ? " | PIC: " + picStr : "");
        })
        .join("\n");
      upsertBAMatrixCell_(sheet, "[Pengecualian & Revisi]", branch, "Pengecualian & Revisi", monthCol, excText, { isNumeric: false, wrapText: true });
    }

    // 7. [Dokumen Arsip]
    if (Array.isArray(r.archivedDocs)) {
      const docText = r.archivedDocs
        .filter(function (it) { return it && (it.name || it.docNo || it.location || it.note || it.category); })
        .map(function (it, n) {
          const nm = String(it.name || "-").trim();
          const docNo = String(it.docNo || "").trim();
          const loc = String(it.location || it.note || "").trim();
          const st = String(it.status || it.category || "Fisik & Digital").trim();
          return (n + 1) + ". [" + st + "] " + nm + (docNo ? " | No: " + docNo : "") + (loc ? " | " + loc : "");
        })
        .join("\n");
      upsertBAMatrixCell_(sheet, "[Dokumen Arsip]", branch, "Dokumen yang Diarsipkan", monthCol, docText, { isNumeric: false, wrapText: true });
    }

    touchedSheets[sheet.getName()] = sheet;
    upserted += 1;
  });

  Object.keys(touchedSheets).forEach(function (sName) {
    refreshNumericBASumFormulas_(touchedSheets[sName]);
  });

  return { upserted: upserted, skippedLocked: skippedLocked };
}

function refreshNumericBASumFormulas_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return;
  const catCol = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < catCol.length; i++) {
    const cat = String(catCol[i][0] || "").trim();
    if (cat === "[Akun Neraca]" || cat === "[Akun Laba/Rugi]") {
      const rNum = i + 2;
      const expected = "=SUM(D" + rNum + ":O" + rNum + ")";
      const cellP = sheet.getRange(rNum, 16);
      if (cellP.getFormula() !== expected) {
        cellP.setFormula(expected);
        cellP.setNumberFormat("#,##0").setFontWeight("bold");
      }
    }
  }
}

function normalizeBACategoryLabel_(cat) {
  const s = String(cat || "").toLowerCase();
  if (s.indexOf("laba") >= 0 || s.indexOf("rugi") >= 0 || s.indexOf("p&l") >= 0 || s.indexOf("profit") >= 0) {
    return "[Akun Laba/Rugi]";
  }
  return "[Akun Neraca]";
}

function getMonthColumnFromPeriod_(periodStr, dateStr) {
  const p = String(periodStr || dateStr || "").trim();
  const m = /^\d{4}-(\d{2})/.exec(p);
  if (m) {
    const idx = parseInt(m[1], 10);
    if (idx >= 1 && idx <= 12) return 3 + idx; // D=4 .. O=15
  }
  return 4;
}

function findBARowNumber_(sheet, category, subItem, label) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return -1;
  const keys = sheet.getRange(2, 1, lastRow - 1, 3).getValues();
  for (var i = 0; i < keys.length; i++) {
    if (
      String(keys[i][0] || "").trim() === category &&
      String(keys[i][1] || "").trim() === subItem &&
      String(keys[i][2] || "").trim() === label
    ) {
      return i + 2;
    }
  }
  return -1;
}

function findBAInsertAnchorRow_(sheet, category) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return 1;
  const catCols = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  const targetRank = BA_SECTION_ORDER.indexOf(category);

  var lastSameSectionRow = -1;
  var lastPrecedingRow = 1;
  for (var i = 0; i < catCols.length; i++) {
    const rowCat = String(catCols[i][0] || "").trim();
    const rowNum = i + 2;
    if (rowCat === category) {
      lastSameSectionRow = rowNum;
    }
    const rank = BA_SECTION_ORDER.indexOf(rowCat);
    if (rank >= 0 && targetRank >= 0 && rank <= targetRank) {
      lastPrecedingRow = rowNum;
    }
  }
  return lastSameSectionRow > 0 ? lastSameSectionRow : lastPrecedingRow;
}

function upsertBAMatrixCell_(sheet, category, subItem, label, monthCol, value, opts) {
  const options = opts || {};
  var rowNum = findBARowNumber_(sheet, category, subItem, label);

  if (rowNum < 0) {
    const anchorRow = findBAInsertAnchorRow_(sheet, category);
    const currentLast = sheet.getLastRow();
    if (anchorRow < currentLast) {
      sheet.insertRowAfter(anchorRow);
      rowNum = anchorRow + 1;
    } else {
      rowNum = currentLast + 1;
    }
    const labelRange = sheet.getRange(rowNum, 1, 1, 3);
    labelRange.setValues([[category, subItem, label]]);
    labelRange.setFontWeight(category === "[Info BA]" ? "bold" : "normal");

    if (options.isNumeric) {
      const totalCell = sheet.getRange(rowNum, 16);
      totalCell.setFormula("=SUM(D" + rowNum + ":O" + rowNum + ")");
      totalCell.setNumberFormat("#,##0").setFontWeight("bold");
    }
  }

  const targetCell = sheet.getRange(rowNum, monthCol);
  if (options.isNumeric) {
    targetCell.setValue(parseNumericAmount_(value));
    targetCell.setNumberFormat("#,##0");
    if (options.note) {
      targetCell.setNote(options.note);
    } else if (typeof targetCell.clearNote === "function") {
      targetCell.clearNote();
    }
    const pCell = sheet.getRange(rowNum, 16);
    const expectedFormula = "=SUM(D" + rowNum + ":O" + rowNum + ")";
    if (pCell.getFormula() !== expectedFormula) {
      pCell.setFormula(expectedFormula);
      pCell.setNumberFormat("#,##0").setFontWeight("bold");
    }
  } else {
    const incomingStr = String(value !== undefined && value !== null ? value : "");
    const existingCellStr = String(targetCell.getValue() || "").trim();
    if (options.preserveIfEmpty && incomingStr.trim() === "") {
      if (!existingCellStr && options.fallbackIfCellEmpty) {
        targetCell.setValue(options.fallbackIfCellEmpty);
      }
    } else {
      targetCell.setValue(value);
    }
    if (options.wrapText) {
      targetCell.setWrap(true).setVerticalAlignment("top");
    }
  }
  return rowNum;
}

function readBeritaAcaraFromUserSheet_(sheet, ownerUsername) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];
  const colCount = Math.min(16, Math.max(15, sheet.getLastColumn()));
  const values = sheet.getRange(1, 1, lastRow, colCount).getValues();
  const notes = sheet.getRange(1, 1, lastRow, colCount).getNotes();

  const byBranch = {};
  for (var r = 1; r < values.length; r++) {
    const cat = String(values[r][0] || "").trim();
    const branch = String(values[r][1] || "Pusat").trim();
    const label = String(values[r][2] || "").trim();
    if (!cat && !label) continue;
    if (!byBranch[branch]) byBranch[branch] = [];
    byBranch[branch].push({ rowIndex: r, cat: cat, label: label, row: values[r], noteRow: notes[r] });
  }

  const results = [];
  Object.keys(byBranch).forEach(function (branch) {
    const branchRows = byBranch[branch];
    for (var m = 1; m <= 12; m++) {
      const colIdx = 2 + m; // 3 (D=Jan) .. 14 (O=Des)
      const infoMap = {};
      const accounts = [];
      const branchAnalyses = [];
      var recommendations = [];
      var exceptions = [];
      var archivedDocs = [];
      var hasAnyData = false;

      branchRows.forEach(function (item) {
        const rawVal = item.row[colIdx];
        const rawNote = item.noteRow ? String(item.noteRow[colIdx] || "").trim() : "";
        const hasVal = rawVal !== "" && rawVal !== null && rawVal !== undefined;
        if (hasVal) hasAnyData = true;

        if (item.cat === "[Info BA]") {
          infoMap[item.label] = rawVal;
        } else if (item.cat === "[Akun Neraca]" || item.cat === "[Akun Laba/Rugi]") {
          if (hasVal || rawNote) {
            var conformity = "Sesuai";
            var cleanNote = rawNote;
            const confMatch = /\s*\[Status:\s*([^\]]+)\]\s*$/.exec(rawNote);
            if (confMatch) {
              conformity = confMatch[1].trim();
              cleanNote = rawNote.replace(confMatch[0], "").trim();
            }
            accounts.push({
              id: "acc-" + item.rowIndex + "-" + m,
              category: item.cat === "[Akun Laba/Rugi]" ? "Laba/Rugi" : "Neraca",
              codeName: item.label,
              amount: parseNumericAmount_(rawVal),
              finding: cleanNote,
              conformity: conformity,
            });
          }
        } else if (item.cat === "[Analisa Cabang]") {
          if (hasVal) {
            const rawStr = String(rawVal);
            const revM = /Pendapatan:\s*([^\n]+)/i.exec(rawStr);
            const expM = /Beban:\s*([^\n]+)/i.exec(rawStr);
            const budM = /Anggaran:\s*([^\n]+)/i.exec(rawStr);
            const realM = /Realisasi:\s*([^\n]+)/i.exec(rawStr);
            const catM = /Catatan:\s*([\s\S]*)$/i.exec(rawStr);
            branchAnalyses.push({
              id: "ana-" + item.rowIndex + "-" + m,
              branch: item.label,
              revenue: revM ? parseNumericAmount_(revM[1]) : 0,
              expense: expM ? parseNumericAmount_(expM[1]) : 0,
              budget: budM ? parseNumericAmount_(budM[1]) : 0,
              realization: realM ? parseNumericAmount_(realM[1]) : 0,
              varianceNote: catM ? catM[1].trim() : "",
            });
          }
        } else if (item.cat === "[Saran & Perbaikan]") {
          if (hasVal) {
            recommendations = parseNumberedLines_(String(rawVal));
          }
        } else if (item.cat === "[Pengecualian & Revisi]") {
          if (hasVal) {
            exceptions = parseNumberedLines_(String(rawVal)).map(function (line, eIdx) {
              const parts = line.split(/\s*\|\s*/);
              const picPart = parts.find(function (p) { return /^PIC:/i.test(p); }) || "";
              const nonPic = parts.filter(function (p) { return !/^PIC:/i.test(p); });
              return {
                id: "exc-" + eIdx + "-" + m,
                item: nonPic[0] || line,
                reason: nonPic.slice(1).join(" | "),
                pic: picPart ? picPart.replace(/^PIC:\s*/i, "").trim() : "",
              };
            });
          }
        } else if (item.cat === "[Dokumen Arsip]") {
          if (hasVal) {
            archivedDocs = parseNumberedLines_(String(rawVal)).map(function (line, dIdx) {
              const mDoc = /^\[([^\]]+)\]\s*(.*)$/.exec(line);
              const statusStr = mDoc ? mDoc[1].trim() : "Fisik & Digital";
              const rest = mDoc ? mDoc[2] : line;
              const parts = rest.split(/\s*\|\s*/);
              const noPart = parts.find(function (p) { return /^No:/i.test(p); }) || "";
              const otherParts = parts.filter(function (p) { return !/^No:/i.test(p); });
              return {
                id: "doc-" + dIdx + "-" + m,
                name: otherParts[0] || rest,
                docNo: noPart ? noPart.replace(/^No:\s*/i, "").trim() : "",
                location: otherParts.slice(1).join(" | "),
                status: statusStr,
              };
            });
          }
        }
      });

      const hasCoreBA = Boolean(infoMap["ID Sistem"] || infoMap["No. Surat BA"] || infoMap["Tanggal Laporan"] || accounts.length > 0);
      if (!hasAnyData || !hasCoreBA) continue;

      const dateRep = formatCellDate_(infoMap["Tanggal Laporan"]);
      const yearFallback = dateRep ? dateRep.slice(0, 4) : String(new Date().getFullYear());
      const mm = (m < 10 ? "0" : "") + m;
      const period = formatCellPeriod_(infoMap["Periode Pembukuan"], dateRep) || (yearFallback + "-" + mm);
      const id = String(infoMap["ID Sistem"] || "").trim() ||
        ("sheet_ba_" + sanitizeSheetName_(ownerUsername) + "_" + sanitizeSheetName_(branch) + "_" + period);

      results.push({
        id: id,
        kind: "BA",
        docNumber: String(infoMap["No. Surat BA"] || "").trim(),
        branch: branch,
        accountingPeriod: period,
        dateReport: dateRep,
        createdByName: String(infoMap["Dibuat Oleh"] || ownerUsername).trim(),
        createdByPosition: String(infoMap["Posisi"] || "").trim(),
        createdByNik: String(infoMap["NIK Pembuat"] || "").trim(),
        status: String(infoMap["Status Approval"] || "Draft").trim(),
        submittedAt: formatCellTimestamp_(infoMap["Dikirim Pada"]),
        managerNotes: String(infoMap["Catatan Manajer"] || "").trim(),
        verifiedBy: String(infoMap["Verifikator"] || "").trim(),
        verifiedAt: formatCellTimestamp_(infoMap["Tanggal Verifikasi"]),
        createdBy: ownerUsername,
        updatedAt: formatCellTimestamp_(infoMap["Diperbarui Pada"]),
        accounts: accounts,
        branchAnalyses: branchAnalyses,
        recommendations: recommendations,
        exceptions: exceptions,
        archivedDocs: archivedDocs,
      });
    }
  });

  return results;
}

function parseNumberedLines_(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map(function (l) { return l.replace(/^\d+\.\s*/, "").trim(); })
    .filter(Boolean);
}

// =============================================================================
// SHEET ERROR REPORT PER USER ("ER_[username_aman]")
// POJOK KIRI (COL A) = TOTAL =COUNTA(C2:2) | COL B = 13 LABEL | COL C+ = PER DOKUMEN
// =============================================================================

function getOrCreateUserERSheet_(ss, username) {
  const name = getERSheetName_(username);
  var sheet = ss.getSheetByName(name);
  const isNew = !sheet;
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }

  // Pojok atas paling kiri (Kolom A)
  const cellA1 = sheet.getRange(1, 1);
  cellA1.setValue("TOTAL ERROR REPORT")
    .setBackground("#1E3A8A")
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setHorizontalAlignment("center")
    .setVerticalAlignment("middle");

  const cellA2 = sheet.getRange(2, 1);
  cellA2.setFormula("=COUNTA(C2:2)")
    .setBackground("#FEF2F2")
    .setFontColor("#991B1B")
    .setFontWeight("bold")
    .setFontSize(22)
    .setHorizontalAlignment("center")
    .setVerticalAlignment("middle")
    .setNumberFormat("#,##0");

  const cellA3 = sheet.getRange(3, 1);
  cellA3.setValue("Kali Membuat Error Report")
    .setBackground("#FEF2F2")
    .setFontColor("#991B1B")
    .setFontWeight("bold")
    .setFontSize(10)
    .setHorizontalAlignment("center")
    .setVerticalAlignment("middle")
    .setWrap(true);

  // Kolom B: 13 Label Parameter Vertikal (Baris 1..13)
  const labelRows = ER_ROW_LABELS.map(function (lbl) { return [lbl]; });
  sheet.getRange(1, 2, ER_ROW_LABELS.length, 1).setValues(labelRows);

  sheet.getRange(1, 2)
    .setBackground("#1E3A8A")
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setVerticalAlignment("middle");

  for (var r = 2; r <= ER_ROW_LABELS.length; r++) {
    var lblCell = sheet.getRange(r, 2);
    lblCell.setFontWeight("bold").setVerticalAlignment("top");
    if (r === 8) {
      lblCell.setBackground("#FEF2F2").setFontColor("#991B1B");
    } else if (r === 9) {
      lblCell.setBackground("#ECFDF5").setFontColor("#065F46");
    } else {
      lblCell.setBackground("#F8FAFC").setFontColor("#1E293B");
    }
  }

  sheet.setFrozenRows(1);
  sheet.setFrozenColumns(2);

  if (isNew) {
    sheet.setColumnWidth(1, 185);
    sheet.setColumnWidth(2, 240);
  }
  return sheet;
}

function upsertErrorReportsSheet_(ss, erList, requestedBy, isManagerRequest) {
  if (!Array.isArray(erList) || erList.length === 0) {
    return { upserted: 0, skippedLocked: 0 };
  }

  var upserted = 0;
  var skippedLocked = 0;

  erList.forEach(function (r) {
    if (!r || !r.id) return;
    const owner = String(r.createdBy || requestedBy || "unknown").trim();
    const sheet = getOrCreateUserERSheet_(ss, owner);
    const lastCol = Math.max(2, sheet.getLastColumn());

    var targetCol = -1;
    var existingStatus = "";
    var existingNoteMeta = {};

    if (lastCol >= 3) {
      const existingData = sheet.getRange(1, 3, ER_ROW_LABELS.length, lastCol - 2).getValues();
      const existingNotes = sheet.getRange(3, 3, 1, lastCol - 2).getNotes()[0];
      const rowDocIdx = 1;    // Baris 2: No. Dokumen
      const rowIdIdx = 2;     // Baris 3: ID Sistem
      const rowStatusIdx = 9; // Baris 10: Status Data

      for (var c = 0; c < existingData[0].length; c++) {
        const cellId = String(existingData[rowIdIdx][c] || "").trim();
        const cellDoc = String(existingData[rowDocIdx][c] || "").trim();
        if ((r.id && cellId === r.id) || (!cellId && r.docNumber && cellDoc === r.docNumber)) {
          targetCol = 3 + c;
          existingNoteMeta = safeJsonParse_(existingNotes ? existingNotes[c] : "", {});
          existingStatus = existingNoteMeta.workflowStatus || existingData[rowStatusIdx][c];
          break;
        }
      }
    }

    if (targetCol > 0 && !isManagerRequest && isLockedServerStatus_(existingStatus, "ER")) {
      skippedLocked += 1;
      return;
    }

    if (targetCol < 0) {
      targetCol = findNextEmptyERColumn_(sheet);
      sheet.setColumnWidth(targetCol, 310);
    }

    const errBlock = formatEREntriesBlock_(r.rows, "errorEntries");
    const corrBlock = formatEREntriesBlock_(r.rows, "correctionEntries");
    const dataSourcesStr = Array.isArray(r.dataSources) ? r.dataSources.join(", ") : String(r.dataSources || "");
    const workflowStatus = String(r.status || "Draft").trim();
    const dataStatusStr = String(r.dataStatus || "Proses").trim();

    const colValues = [
      [formatCellDate_(r.dateReport) || ""],
      [r.docNumber || ""],
      [r.id || ""],
      [r.type || "KOREKSI JURNAL"],
      [dataSourcesStr],
      [r.locationDetail || ""],
      [r.description || ""],
      [errBlock],
      [corrBlock],
      [dataStatusStr],
      [r.managerNotes || ""],
      [r.verifiedBy || ""],
      [r.verifiedAt || ""],
    ];

    sheet.getRange(1, targetCol, ER_ROW_LABELS.length, 1).setValues(colValues);

    sheet.getRange(1, targetCol)
      .setBackground("#1E3A8A")
      .setFontColor("#FFFFFF")
      .setFontWeight("bold")
      .setHorizontalAlignment("center")
      .setVerticalAlignment("middle");
    sheet.getRange(2, targetCol, 6, 1).setWrap(true).setVerticalAlignment("top");
    sheet.getRange(8, targetCol).setBackground("#FEF2F2").setWrap(true).setVerticalAlignment("top");
    sheet.getRange(9, targetCol).setBackground("#ECFDF5").setWrap(true).setVerticalAlignment("top");
    sheet.getRange(10, targetCol, 4, 1).setWrap(true).setVerticalAlignment("top");

    const metaNote = JSON.stringify({
      personInCharge: r.personInCharge || r.createdByName || existingNoteMeta.personInCharge || "",
      createdByPosition: r.createdByPosition || existingNoteMeta.createdByPosition || "",
      updatedAt: r.updatedAt || existingNoteMeta.updatedAt || "",
      submittedAt: r.submittedAt || existingNoteMeta.submittedAt || "",
      workflowStatus: workflowStatus,
      dataStatus: dataStatusStr,
      locationTypes: Array.isArray(r.locationTypes) && r.locationTypes.length
        ? r.locationTypes
        : (Array.isArray(existingNoteMeta.locationTypes) ? existingNoteMeta.locationTypes : []),
    });
    sheet.getRange(3, targetCol).setNote(metaNote);

    upserted += 1;
  });

  return { upserted: upserted, skippedLocked: skippedLocked };
}

function findNextEmptyERColumn_(sheet) {
  const lastCol = sheet.getLastColumn();
  if (lastCol < 3) return 3;
  const row1 = sheet.getRange(1, 3, 1, lastCol - 2).getValues()[0];
  const row2 = sheet.getRange(2, 3, 1, lastCol - 2).getValues()[0];
  const row3 = sheet.getRange(3, 3, 1, lastCol - 2).getValues()[0];
  var maxOccupied = 2;
  for (var i = 0; i < row1.length; i++) {
    if (String(row1[i] || "").trim() || String(row2[i] || "").trim() || String(row3[i] || "").trim()) {
      maxOccupied = 3 + i;
    }
  }
  return maxOccupied + 1;
}

function formatEREntriesBlock_(rows, sideKey) {
  if (!Array.isArray(rows) || rows.length === 0) return "";
  return rows.map(function (row, idx) {
    const dt = formatCellDate_(row.date) || "-";
    const tx = String(row.transaction || "-").trim();
    const entries = Array.isArray(row[sideKey]) ? row[sideKey] : [];
    const header = (idx + 1) + ". [" + dt + "] " + tx;
    if (entries.length === 0) return header;
    const lines = entries.map(function (e) {
      const pos = String(e.pos || "Debit").trim();
      const ent = String(e.entity || "-").trim();
      const acc = String(e.account || "-").trim();
      const amt = formatIDRSimple_(parseNumericAmount_(e.amount));
      return "   • [" + pos + "] " + ent + " | " + acc + " | " + amt;
    });
    return header + "\n" + lines.join("\n");
  }).join("\n");
}

function parseERBlocksToRows_(errText, corrText) {
  const errBlocks = parseSideBlocks_(errText);
  const corrBlocks = parseSideBlocks_(corrText);
  const count = Math.max(errBlocks.length, corrBlocks.length);
  const rows = [];
  for (var i = 0; i < count; i++) {
    const eb = errBlocks[i] || { date: "", transaction: "", entries: [] };
    const cb = corrBlocks[i] || { date: "", transaction: "", entries: [] };
    rows.push({
      date: eb.date || cb.date || "",
      transaction: eb.transaction || cb.transaction || "",
      errorEntries: eb.entries,
      correctionEntries: cb.entries,
    });
  }
  return rows;
}

function parseSideBlocks_(blockText) {
  const lines = String(blockText || "").split(/\r?\n/);
  const blocks = [];
  var current = null;
  for (var i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const headMatch = /^\d+\.\s*\[([^\]]*)\]\s*(.*)$/.exec(line.trim());
    if (headMatch) {
      current = {
        date: headMatch[1] === "-" ? "" : headMatch[1].trim(),
        transaction: headMatch[2] === "-" ? "" : headMatch[2].trim(),
        entries: [],
      };
      blocks.push(current);
    } else if (current) {
      const entryMatch = /^[•\-*]\s*\[([^\]]+)\]\s*([^|]*)\|\s*([^|]*)\|\s*(.*)$/.exec(line.trim());
      if (entryMatch) {
        current.entries.push({
          pos: entryMatch[1].trim(),
          entity: entryMatch[2].trim() === "-" ? "" : entryMatch[2].trim(),
          account: entryMatch[3].trim() === "-" ? "" : entryMatch[3].trim(),
          amount: parseNumericAmount_(entryMatch[4]),
        });
      }
    }
  }
  return blocks;
}

function readErrorReportsFromUserSheet_(sheet, ownerUsername) {
  const lastCol = sheet.getLastColumn();
  if (lastCol < 3) return [];
  const numRows = Math.min(ER_ROW_LABELS.length, Math.max(13, sheet.getLastRow()));
  const values = sheet.getRange(1, 3, numRows, lastCol - 2).getValues();
  const notes = sheet.getRange(1, 3, numRows, lastCol - 2).getNotes();
  const results = [];

  for (var c = 0; c < values[0].length; c++) {
    const dateReport = formatCellDate_(values[0][c]);
    const docNumber = String(values[1][c] || "").trim();
    const sysId = String(values[2][c] || "").trim();
    if (!dateReport && !docNumber && !sysId) continue;

    const noteObj = safeJsonParse_(notes[2] ? notes[2][c] : "", {});
    const dsRaw = String(values[4][c] || "").trim();
    const locDetail = String(values[5][c] || "").trim();
    const errText = String(values[7][c] || "").trim();
    const corrText = String(values[8][c] || "").trim();

    const locationTypes = Array.isArray(noteObj.locationTypes) && noteObj.locationTypes.length
      ? noteObj.locationTypes
      : [];
    if (locationTypes.length === 0) {
      if (locDetail.toLowerCase().indexOf("pare") >= 0) locationTypes.push("KANTOR PUSAT");
      if (locDetail && locDetail.toLowerCase() !== "pare") locationTypes.push("CABANG");
    }

    results.push({
      id: sysId || ("sheet_er_" + sanitizeSheetName_(ownerUsername) + "_" + (docNumber || ("col" + (3 + c)))),
      kind: "ER",
      docNumber: docNumber,
      dateReport: dateReport,
      type: String(values[3][c] || "KOREKSI JURNAL").trim(),
      personInCharge: String(noteObj.personInCharge || ownerUsername).trim(),
      createdByName: String(noteObj.personInCharge || ownerUsername).trim(),
      createdByPosition: String(noteObj.createdByPosition || "").trim(),
      dataSources: dsRaw ? dsRaw.split(",").map(function (s) { return s.trim(); }).filter(Boolean) : [],
      locationTypes: locationTypes,
      locationDetail: locDetail,
      description: String(values[6][c] || "").trim(),
      dataStatus: String(noteObj.dataStatus || values[9][c] || "Proses").trim(),
      status: String(noteObj.workflowStatus || values[9][c] || "Draft").trim(),
      submittedAt: formatCellTimestamp_(noteObj.submittedAt),
      managerNotes: String(values[10][c] || "").trim(),
      verifiedBy: String(values[11][c] || "").trim(),
      verifiedAt: formatCellTimestamp_(values[12][c]),
      createdBy: ownerUsername,
      updatedAt: formatCellTimestamp_(noteObj.updatedAt),
      rows: parseERBlocksToRows_(errText, corrText),
    });
  }
  return results;
}

// =============================================================================
// PEMBACAAN DINAMIS & PENGHAPUSAN DOKUMEN AMAN
// =============================================================================

function readAllBeritaAcaraDynamic_(ss) {
  const accounts = readAccountObjects_(ss);
  const lookup = buildSanitizedUsernameMap_(accounts);
  const all = [];
  ss.getSheets().forEach(function (sh) {
    const name = sh.getName();
    if (name.indexOf(BA_PREFIX) === 0) {
      const owner = resolveUsernameFromSheet_(name.slice(BA_PREFIX.length), lookup);
      readBeritaAcaraFromUserSheet_(sh, owner).forEach(function (item) {
        all.push(item);
      });
    }
  });
  return all;
}

function readAllErrorReportsDynamic_(ss) {
  const accounts = readAccountObjects_(ss);
  const lookup = buildSanitizedUsernameMap_(accounts);
  const all = [];
  ss.getSheets().forEach(function (sh) {
    const name = sh.getName();
    if (name.indexOf(ER_PREFIX) === 0) {
      const owner = resolveUsernameFromSheet_(name.slice(ER_PREFIX.length), lookup);
      readErrorReportsFromUserSheet_(sh, owner).forEach(function (item) {
        all.push(item);
      });
    }
  });
  return all;
}

function deleteReportByIdAcrossSheets_(ss, reportId, kind, ownerHint, requestedBy, isManagerRequest) {
  if (!reportId) return { ok: false, deleted: false, error: "ID laporan kosong." };
  const accounts = readAccountObjects_(ss);
  const lookup = buildSanitizedUsernameMap_(accounts);
  const prefix = kind === "ER" ? ER_PREFIX : BA_PREFIX;
  const candidateSheets = [];

  if (ownerHint) {
    const specific = ss.getSheetByName((kind === "ER" ? ER_PREFIX : BA_PREFIX) + sanitizeSheetName_(ownerHint));
    if (specific) candidateSheets.push(specific);
  }
  if (candidateSheets.length === 0) {
    ss.getSheets().forEach(function (sh) {
      if (sh.getName().indexOf(prefix) === 0) candidateSheets.push(sh);
    });
  }

  for (var i = 0; i < candidateSheets.length; i++) {
    const sh = candidateSheets[i];
    const sheetOwner = resolveUsernameFromSheet_(sh.getName().slice(prefix.length), lookup);

    if (kind === "ER") {
      const lastCol = sh.getLastColumn();
      if (lastCol < 3) continue;
      const docRow = sh.getRange(2, 3, 1, lastCol - 2).getValues()[0];
      const idRow = sh.getRange(3, 3, 1, lastCol - 2).getValues()[0];
      const idNotes = sh.getRange(3, 3, 1, lastCol - 2).getNotes()[0];
      const statusRow = sh.getRange(10, 3, 1, lastCol - 2).getValues()[0];
      for (var c = 0; c < idRow.length; c++) {
        const cellId = String(idRow[c] || "").trim();
        const cellDoc = String(docRow[c] || "").trim();
        if (cellId === reportId || (!cellId && cellDoc === reportId)) {
          const noteMeta = safeJsonParse_(idNotes ? idNotes[c] : "", {});
          const effectiveStatus = noteMeta.workflowStatus || statusRow[c];
          if (!isManagerRequest) {
            if (requestedBy && sheetOwner.toLowerCase() !== requestedBy.toLowerCase()) {
              return { ok: false, deleted: false, error: "Akses ditolak.", docNumber: cellDoc };
            }
            if (isLockedServerStatus_(effectiveStatus, "ER")) {
              return { ok: false, deleted: false, error: "Dokumen sudah dikirim/disetujui dan terkunci.", docNumber: cellDoc };
            }
          }
          sh.deleteColumn(3 + c);
          sh.getRange(2, 1).setFormula("=COUNTA(C2:2)");
          return { ok: true, deleted: true, docNumber: cellDoc || reportId };
        }
      }
    } else {
      const lastRow = sh.getLastRow();
      if (lastRow <= 1) continue;
      const vals = sh.getRange(1, 1, lastRow, Math.min(15, sh.getLastColumn())).getValues();
      var hitBranch = "";
      var hitCol = -1;
      for (var r = 1; r < vals.length; r++) {
        if (String(vals[r][0] || "").trim() === "[Info BA]" && String(vals[r][2] || "").trim() === "ID Sistem") {
          for (var mc = 3; mc <= 14; mc++) {
            if (String(vals[r][mc] || "").trim() === reportId) {
              hitBranch = String(vals[r][1] || "").trim();
              hitCol = mc + 1; // 1-based col (4..15)
              break;
            }
          }
        }
        if (hitCol > 0) break;
      }
      if (hitCol > 0) {
        const statusRowNum = findBARowNumber_(sh, "[Info BA]", hitBranch, "Status Approval");
        const docRowNum = findBARowNumber_(sh, "[Info BA]", hitBranch, "No. Surat BA");
        const statusVal = statusRowNum > 0 ? sh.getRange(statusRowNum, hitCol).getValue() : "";
        const docNoVal = docRowNum > 0 ? String(sh.getRange(docRowNum, hitCol).getValue() || "").trim() : "";
        if (!isManagerRequest) {
          if (requestedBy && sheetOwner.toLowerCase() !== requestedBy.toLowerCase()) {
            return { ok: false, deleted: false, error: "Akses ditolak.", docNumber: docNoVal };
          }
          if (isLockedServerStatus_(statusVal, "BA")) {
            return { ok: false, deleted: false, error: "Dokumen sudah dikirim/disetujui dan terkunci.", docNumber: docNoVal };
          }
        }
        // Kosongkan HANYA sel-sel milik cabang & bulan target (menjaga bulan & user lain utuh)
        for (var rr = 2; rr <= lastRow; rr++) {
          if (String(vals[rr - 1][1] || "").trim() === hitBranch) {
            const cRange = sh.getRange(rr, hitCol);
            cRange.setValue("");
            if (typeof cRange.clearNote === "function") cRange.clearNote();
          }
        }
        return { ok: true, deleted: true, docNumber: docNoVal || reportId };
      }
    }
  }

  return { ok: true, deleted: false };
}

// =============================================================================
// UTILITAS & REKAP MATRIKS BULANAN
// =============================================================================

function isManagerRoleFlag_(isMgrFlag, roleStr) {
  if (isMgrFlag === true || String(isMgrFlag || "").toLowerCase() === "true") return true;
  const r = String(roleStr || "").trim().toLowerCase();
  return r === "manajer" || r === "manager";
}

function isLockedServerStatus_(statusStr, kind) {
  const s = String(statusStr || "").trim().toLowerCase();
  if (!s || s === "draft" || s === "revisi" || s === "revision") return false;
  if (s === "terkirim" || s === "menunggu verifikasi" || s === "submitted") return true;
  if (kind === "BA") return s === "disetujui" || s === "approved";
  if (kind === "ER") return s === "disetujui" || s === "approved" || s === "selesai" || s === "done";
  return false;
}

function groupReportsByUser_(erList, baList) {
  const map = {};
  (erList || []).concat(baList || []).forEach(function (rep) {
    const owner = rep.createdBy || "unknown";
    if (!map[owner]) map[owner] = [];
    map[owner].push(rep);
  });
  return map;
}

function computeMatrixBulanan_(baList) {
  const grouped = {};
  (baList || []).forEach(function (ba) {
    const branch = String(ba.branch || "Pusat").trim();
    const period = String(ba.accountingPeriod || ba.dateReport || "").trim();
    const mMatch = /^(\d{4})-(\d{2})/.exec(period);
    if (!mMatch) return;
    const year = mMatch[1];
    const monthIdx = parseInt(mMatch[2], 10) - 1;
    if (monthIdx < 0 || monthIdx > 11) return;

    const accounts = Array.isArray(ba.accounts) ? ba.accounts : [];
    accounts.forEach(function (acc) {
      const codeName = String(acc.codeName || "").trim();
      if (!codeName) return;
      const category = String(acc.category || "Neraca").trim();
      const amount = parseNumericAmount_(acc.amount);
      const key = [year, branch, category, codeName].join("||");
      if (!grouped[key]) {
        grouped[key] = {
          year: year,
          branch: branch,
          category: category,
          codeName: codeName,
          months: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
          total: 0,
        };
      }
      grouped[key].months[monthIdx] += amount;
      grouped[key].total += amount;
    });
  });

  return Object.keys(grouped).map(function (k) {
    return grouped[k];
  });
}

function buildFirstColRowMap_(sheet) {
  const map = {};
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return map;
  const values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  for (var i = 0; i < values.length; i++) {
    const key = String(values[i][0] || "").trim();
    if (key) {
      map[key] = {
        rowNumber: i + 2,
        rowValues: values[i],
      };
    }
  }
  return map;
}

function getOrCreateStyledSystemSheet_(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  const headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange.setValues([headers]);
  headerRange
    .setBackground("#1E3A8A")
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setVerticalAlignment("middle");
  sheet.setFrozenRows(1);
  return sheet;
}

function parseNumericAmount_(val) {
  if (typeof val === "number" && !isNaN(val)) return val;
  const s = String(val || "").replace(/[^\d-]/g, "");
  const n = parseInt(s, 10);
  return isNaN(n) ? 0 : n;
}

function formatIDRSimple_(num) {
  const n = Number(num) || 0;
  const absStr = Math.abs(Math.round(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return (n < 0 ? "-Rp " : "Rp ") + absStr;
}

function formatWIBTimestamp_(val) {
  var dt = val instanceof Date ? val : new Date(val || Date.now());
  if (isNaN(dt.getTime())) dt = new Date();
  return Utilities.formatDate(dt, "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss") + " WIB";
}

function formatCellDate_(val) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, "Asia/Jakarta", "yyyy-MM-dd");
  }
  return String(val || "").trim();
}

function formatCellTimestamp_(val) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toISOString();
  }
  return String(val || "").trim();
}

function formatCellPeriod_(periodVal, dateVal) {
  if (periodVal instanceof Date && !isNaN(periodVal.getTime())) {
    return Utilities.formatDate(periodVal, "Asia/Jakarta", "yyyy-MM");
  }
  const s = String(periodVal || "").trim();
  if (/^\d{4}-\d{2}/.test(s)) return s.slice(0, 7);
  const d = formatCellDate_(dateVal);
  return d ? d.slice(0, 7) : "";
}

function safeJsonParse_(raw, fallback) {
  if (raw && typeof raw === "object") return raw;
  try {
    const parsed = JSON.parse(String(raw || ""));
    return parsed || fallback;
  } catch (e) {
    return fallback;
  }
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
