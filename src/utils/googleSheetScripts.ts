export const GOOGLE_APPS_SCRIPT_CODE_GS = `/**
 * VitiForce — Secure Google Sheet Sync & Live Map Script (Code.gs)
 *
 * SECURITY SETUP (REQUIRED):
 * 1. Open your Google Sheet -> Extensions -> Apps Script.
 * 2. Paste this entire file into Code.gs.
 * 3. Click "+" next to Files -> HTML -> name it exactly: MapDialog
 *    and paste MapDialog.html into it.
 * 4. Click Project Settings (gear icon) -> Script Properties -> Add script property:
 *      Property: SHEET_SYNC_SECRET
 *      Value:    <same secret stored in VitiForce server Secrets>
 *    (Never paste this secret into Code.gs, URLs, or browser code.)
 * 5. Deploy -> New deployment -> Web app:
 *      - Execute as: Me
 *      - Who has access: Anyone
 *    Copy the URL (https://script.google.com/macros/s/.../exec) into VitiForce Admin settings.
 */

const PHOTO_FOLDER_NAME = 'VitiForce_Photos';

const TAB_HEADERS = {
  Users: [
    'Name',
    'Phone Number',
    'Password',
    'Role'
  ],
  Shifts_Odometer: [
    'Shift ID',
    'Officer Name',
    'Date',
    'Start Time',
    'End Time',
    'Start KM',
    'End KM',
    'Distance (KM)',
    'Start Odometer Photo',
    'End Odometer Photo',
    'Status',
    'Reading Flag'
  ],
  Farmers_Plots: [
    'Record Key',
    'Farmer ID',
    'Plot ID',
    'Farmer Name',
    'Mobile',
    'Village',
    'Taluka',
    'District',
    'Soil Type',
    'Plot Code',
    'Plot Name',
    'Grape Variety',
    'Acreage',
    'Number of Plants',
    'Plantation Age (Yrs)',
    'Date of Pruning',
    'Maturity Days',
    'Date of Harvest',
    'Growth Stage',
    'Exp. Yield / Acre (MT)',
    'Procured Record (kg)',
    'Brix Level',
    'Export Grade',
    'GPS Lat',
    'GPS Lng'
  ],
  Plot_Visits: [
    'Record Key',
    'Visit ID',
    'Plot ID',
    'Officer Name',
    'Punch In Time',
    'Punch Out Time',
    'Visit Status',
    'Farmer Name',
    'Farmer Mobile',
    'Village',
    'Visit Focus',
    'Plot Code',
    'Plot Name',
    'Grape Variety',
    'Date of Pruning',
    'Maturity Days',
    'Date of Harvest',
    'Stage',
    'Expected Harvest Yield (MT)',
    'Brix Level',
    'Export Grade',
    'GPS Lat',
    'GPS Lng',
    'Notes',
    'Visit Photo Link'
  ],
  Field_Expenses: [
    'Expense ID',
    'Officer Name',
    'Date',
    'Category',
    'Amount (INR)',
    'Distance (KM)',
    'Rate per KM',
    'Bill Photo Link',
    'Notes',
    'Status',
    'Decision Reason',
    'Decided By',
    'Decided At'
  ],
  GPS_Route_Log: [
    'Point ID',
    'Timestamp',
    'Officer Name',
    'Checkpoint Label',
    'Latitude',
    'Longitude'
  ]
};

const INDIA_TIME_ZONE = 'Asia/Kolkata';
const TIME_FORMAT = 'dd-mm-yyyy hh:mm am/pm';
const TIME_COLUMNS = {
  Shifts_Odometer: ['Start Time', 'End Time'],
  Plot_Visits: ['Punch In Time', 'Punch Out Time'],
  Field_Expenses: ['Decided At'],
  GPS_Route_Log: ['Timestamp']
};

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// Constant-time string comparison to avoid timing leaks on secret check
function secretsMatch(provided, expected) {
  const a = String(provided || '');
  const b = String(expected || '');
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

// Neutralize spreadsheet formula injection for text starting with =, +, -, @, tab, CR
function safeCell(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  const s = String(val);
  if (/^[=+\\-@\\t\\r]/.test(s)) {
    return "'" + s;
  }
  return s;
}

// The app sends times in UTC (2026-12-24T07:28:37.521Z). A real date value lets the
// Sheet show Indian time and still sort and filter by it.
function toSheetTime(val) {
  if (typeof val !== 'string' || !/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}/.test(val)) return val;
  const date = new Date(val);
  return isNaN(date.getTime()) ? val : date;
}

function timeColumnNumbers(tabName) {
  return (TIME_COLUMNS[tabName] || []).map(function(header) {
    return TAB_HEADERS[tabName].indexOf(header) + 1;
  });
}

function useIndianTimeZone(ss) {
  if (ss.getSpreadsheetTimeZone() !== INDIA_TIME_ZONE) {
    ss.setSpreadsheetTimeZone(INDIA_TIME_ZONE);
  }
}

// Runs once: changes the UTC times already in the Sheet to Indian time
function convertOldTimesOnce() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('TIMES_CONVERTED') === 'yes') return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  useIndianTimeZone(ss);
  Object.keys(TIME_COLUMNS).forEach(function(tabName) {
    const sheet = findSheetCaseInsensitive(ss, tabName);
    if (!sheet || sheet.getLastRow() < 2 || !hasHeaders(sheet, TAB_HEADERS[tabName])) return;
    timeColumnNumbers(tabName).forEach(function(col) {
      const range = sheet.getRange(2, col, sheet.getLastRow() - 1, 1);
      range.setValues(range.getValues().map(function(row) {
        return [toSheetTime(row[0])];
      }));
      range.setNumberFormat(TIME_FORMAT);
    });
  });
  props.setProperty('TIMES_CONVERTED', 'yes');
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('VitiForce Monitoring')
    .addItem('Open Live Route & Plot Map', 'openMonitoringMap')
    .addItem('Initialize / Verify Sheet Tabs', 'ensureAllTabsAndHeaders')
    .addToUi();
}

function findSheetCaseInsensitive(ss, targetName) {
  const exact = ss.getSheetByName(targetName);
  if (exact) return exact;
  const targetLower = String(targetName).toLowerCase();
  const sheets = ss.getSheets();
  for (let i = 0; i < sheets.length; i++) {
    if (sheets[i].getName().toLowerCase() === targetLower) return sheets[i];
  }
  return null;
}

function hasHeaders(sheet, headers) {
  if (sheet.getLastColumn() < headers.length) return false;
  const firstRow = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  return headers.every(function(h, i) {
    return String(firstRow[i] || '').trim() === h;
  });
}

function ensureSheet(tabName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = findSheetCaseInsensitive(ss, tabName);
  const headers = TAB_HEADERS[tabName];
  // A record tab with other headings is kept under a new name and started fresh.
  // The Users tab is maintained by hand, so it is never renamed.
  if (sheet && tabName !== 'Users' && sheet.getLastRow() > 0 && !hasHeaders(sheet, headers)) {
    const stamp = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH.mm.ss');
    sheet.setName(tabName + '_old ' + stamp);
    sheet = null;
  }
  if (!sheet) {
    sheet = ss.insertSheet(tabName);
  }
  if (headers && sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length)
      .setFontWeight('bold')
      .setBackground('#ecfdf5')
      .setFontColor('#065f46');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function ensureAllTabsAndHeaders() {
  useIndianTimeZone(SpreadsheetApp.getActiveSpreadsheet());
  Object.keys(TAB_HEADERS).forEach(function(tabName) {
    ensureSheet(tabName);
  });
}

// Public GET exposes NO user data or sheet data ever
function doGet() {
  return jsonResponse({ ok: true });
}

function readUsersFromSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = findSheetCaseInsensitive(ss, 'Users');
  if (!sheet || sheet.getLastRow() < 2) return [];
  const values = sheet.getDataRange().getDisplayValues();
  const rawHeaders = values[0].map(function(h) {
    return String(h || '').trim().toLowerCase();
  });

  function colIndex(candidates) {
    for (let i = 0; i < candidates.length; i++) {
      const idx = rawHeaders.indexOf(candidates[i]);
      if (idx !== -1) return idx;
    }
    return -1;
  }

  const nameIdx = colIndex(['name', 'user name', 'username', 'full name']);
  const phoneIdx = colIndex(['phone number', 'phone', 'mobile', 'mobile number', 'contact']);
  const pwIdx = colIndex(['password', 'passcode', 'pin']);
  const roleIdx = colIndex(['role', 'user role', 'access']);
  const activeIdx = colIndex(['active', 'status']);

  const users = [];
  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const name = String(nameIdx !== -1 ? row[nameIdx] : row[0] || '').trim();
    const phone = String(phoneIdx !== -1 ? row[phoneIdx] : row[1] || '').trim();
    const password = String(pwIdx !== -1 ? row[pwIdx] : row[2] || '').trim();
    const roleRaw = String(roleIdx !== -1 ? row[roleIdx] : row[3] || '').trim();
    const activeRaw = activeIdx !== -1 ? String(row[activeIdx] || '').trim().toLowerCase() : 'yes';

    if (!name && !phone) continue;
    if (!password) continue;

    users.push({
      name: name || phone,
      mobile: phone,
      password: password,
      role: roleRaw.toLowerCase().indexOf('admin') !== -1 ? 'Admin' : 'Field Executive',
      active: activeRaw
    });
  }
  return users;
}

// Uploads a photo to Drive ONCE and keeps it private (NOT public link)
function savePrivatePhotoToDriveOnce(dataUrl, existingLink, fileNamePrefix, cacheMap, cacheKey) {
  if (existingLink && typeof existingLink === 'string' && existingLink.indexOf('https://') === 0) {
    return existingLink;
  }
  if (!dataUrl || typeof dataUrl !== 'string') return '';
  if (dataUrl.indexOf('https://') === 0) return dataUrl;

  try {
    const match = dataUrl.match(/^data:(image\\/(?:jpeg|jpg|png|webp));base64,(.+)$/);
    if (!match) return '';
    const contentType = match[1];
    const base64Data = match[2];
    const folders = DriveApp.getFoldersByName(PHOTO_FOLDER_NAME);
    const folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(PHOTO_FOLDER_NAME);
    const ext = contentType.indexOf('png') !== -1 ? 'png' : contentType.indexOf('webp') !== -1 ? 'webp' : 'jpg';
    const fileName = fileNamePrefix + '.' + ext;

    // Reuse existing file with same key name if already created earlier
    const existingFiles = folder.getFilesByName(fileName);
    if (existingFiles.hasNext()) {
      const url = existingFiles.next().getUrl();
      cacheMap[cacheKey] = url;
      return url;
    }

    const blob = Utilities.newBlob(
      Utilities.base64Decode(base64Data),
      contentType,
      fileName
    );
    const file = folder.createFile(blob);
    // Keep Drive photo PRIVATE (owner / explicitly shared Google accounts only)
    const url = file.getUrl();
    cacheMap[cacheKey] = url;
    return url;
  } catch (err) {
    return '';
  }
}

// Incremental upsert by key in column 1 (never clears or wipes the sheet)
function upsertRowsByKey(tabName, incomingRows) {
  if (!incomingRows || incomingRows.length === 0) return 0;
  const sheet = ensureSheet(tabName);
  const headers = TAB_HEADERS[tabName];
  const timeCols = timeColumnNumbers(tabName);
  const lastRow = sheet.getLastRow();
  const keyToRowNum = {};

  if (lastRow >= 2) {
    const keys = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < keys.length; i++) {
      const k = String(keys[i][0] || '').trim();
      if (k) keyToRowNum[k] = i + 2;
    }
  }

  const toAppend = [];
  let changed = 0;

  for (let i = 0; i < incomingRows.length; i++) {
    const row = incomingRows[i];
    const key = String(row[0] || '').trim();
    if (!key) continue;

    // Normalize row width to header count and escape formula-injection characters
    const normalized = new Array(headers.length);
    for (let c = 0; c < headers.length; c++) {
      const value = c < row.length ? row[c] : '';
      const time = timeCols.indexOf(c + 1) !== -1 ? toSheetTime(value) : value;
      normalized[c] = time instanceof Date ? time : safeCell(value);
    }

    if (keyToRowNum[key]) {
      const rowNum = keyToRowNum[key];
      sheet.getRange(rowNum, 1, 1, headers.length).setValues([normalized]);
    } else {
      toAppend.push(normalized);
      keyToRowNum[key] = lastRow + toAppend.length;
    }
    changed++;
  }

  if (toAppend.length > 0) {
    const startRow = sheet.getLastRow() + 1;
    // A new Sheet tab has 1000 rows, so add more before writing past the end
    const missingRows = startRow + toAppend.length - 1 - sheet.getMaxRows();
    if (missingRows > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missingRows);
    sheet.getRange(startRow, 1, toAppend.length, headers.length).setValues(toAppend);
    timeCols.forEach(function(col) {
      sheet.getRange(startRow, col, toAppend.length, 1).setNumberFormat(TIME_FORMAT);
    });
  }
  return changed;
}

function markExpensesDeleted(expenseIds) {
  if (!expenseIds || expenseIds.length === 0) return;
  const sheet = ensureSheet('Field_Expenses');
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  const idCol = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  const statusColIndex = TAB_HEADERS.Field_Expenses.indexOf('Status') + 1;
  if (statusColIndex < 1) return;

  const delSet = {};
  for (let i = 0; i < expenseIds.length; i++) {
    delSet[String(expenseIds[i]).trim()] = true;
  }
  for (let r = 0; r < idCol.length; r++) {
    const rowId = String(idCol[r][0] || '').trim();
    if (rowId && delSet[rowId]) {
      sheet.getRange(r + 2, statusColIndex).setValue('Deleted');
    }
  }
}

function doPost(e) {
  let lock = null;
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ ok: false, error: 'Empty request body.' });
    }

    const expectedSecret = PropertiesService.getScriptProperties().getProperty('SHEET_SYNC_SECRET');
    if (!expectedSecret) {
      return jsonResponse({ ok: false, error: 'SHEET_SYNC_SECRET is not set in Apps Script Properties.' });
    }

    const payload = JSON.parse(e.postData.contents);
    if (!secretsMatch(payload.secret, expectedSecret)) {
      return jsonResponse({ ok: false, error: 'Unauthorized request.' });
    }

    lock = LockService.getScriptLock();
    lock.waitLock(20000);
    convertOldTimesOnce();

    if (payload.action === 'getUsers') {
      const users = readUsersFromSheet();
      return jsonResponse({ ok: true, users: users });
    }

    if (payload.action !== 'syncRecords') {
      return jsonResponse({ ok: false, error: 'Unknown action.' });
    }

    const rec = payload.records;
    if (!rec || typeof rec !== 'object') {
      return jsonResponse({ ok: false, error: 'Missing records payload.' });
    }

    const shifts = Array.isArray(rec.shifts) ? rec.shifts : [];
    const farmers = Array.isArray(rec.farmers) ? rec.farmers : [];
    const visits = Array.isArray(rec.visits) ? rec.visits : [];
    const expenses = Array.isArray(rec.expenses) ? rec.expenses : [];
    const routePoints = Array.isArray(rec.routePoints) ? rec.routePoints : [];
    const deletedExpenseIds = Array.isArray(rec.deletedExpenseIds) ? rec.deletedExpenseIds : [];

    // Empty request must change nothing
    if (
      shifts.length === 0 &&
      farmers.length === 0 &&
      visits.length === 0 &&
      expenses.length === 0 &&
      routePoints.length === 0 &&
      deletedExpenseIds.length === 0
    ) {
      return jsonResponse({ ok: true, changed: 0, photoLinks: {} });
    }

    ensureAllTabsAndHeaders();
    const photoLinks = {};

    // 1. Shifts_Odometer
    const shiftRows = shifts.map(function(s) {
      const startLink = savePrivatePhotoToDriveOnce(
        s.startPhotoDataUrl,
        s.startPhotoDriveLink,
        'StartKM_' + s.id,
        photoLinks,
        'shift_start:' + s.id
      );
      const endLink = savePrivatePhotoToDriveOnce(
        s.endPhotoDataUrl,
        s.endPhotoDriveLink,
        'EndKM_' + s.id,
        photoLinks,
        'shift_end:' + s.id
      );
      return [
        s.id,
        s.officerName || '',
        s.date || '',
        s.startTime || '',
        s.endTime || '',
        s.startKm !== undefined && s.startKm !== null ? s.startKm : '',
        s.endKm !== undefined && s.endKm !== null ? s.endKm : '',
        s.distanceKm !== undefined && s.distanceKm !== null ? s.distanceKm : '',
        startLink,
        endLink,
        s.status || '',
        s.needsReadingCheck ? 'Check reading' : ''
      ];
    });
    upsertRowsByKey('Shifts_Odometer', shiftRows);

    // 2. Farmers_Plots (keyed by Farmer ID + Plot ID)
    const farmerRows = [];
    farmers.forEach(function(f) {
      const lat = f.gpsLocation && f.gpsLocation.lat !== undefined ? f.gpsLocation.lat : '';
      const lng = f.gpsLocation && f.gpsLocation.lng !== undefined ? f.gpsLocation.lng : '';
      (f.plots || []).forEach(function(p) {
        const key = String(f.id) + '__' + String(p.id);
        farmerRows.push([
          key,
          f.id,
          p.id,
          f.farmerName || '',
          f.mobile || '',
          f.village || '',
          f.taluka || '',
          f.district || '',
          f.soilType || '',
          p.plotCode || '',
          p.plotName || '',
          p.varietyName || '',
          p.acreage || '',
          p.numberOfPlants || 0,
          p.plantationAgeYears || '',
          p.dateOfPruning || '',
          p.maturityDays || '',
          p.dateOfHarvest || '',
          p.stage || '',
          p.expectedYieldPerAcreMt || '',
          p.procuredQtyKg || 0,
          p.brixLevel > 0 ? p.brixLevel : '',
          p.exportGrade || '',
          lat,
          lng
        ]);
      });
    });
    upsertRowsByKey('Farmers_Plots', farmerRows);

    // 3. Plot_Visits (keyed by Visit ID + Plot ID)
    const visitRows = [];
    visits.forEach(function(v) {
      const visitLink = savePrivatePhotoToDriveOnce(
        v.photoDataUrl,
        v.photoDriveLink,
        'Visit_' + v.id,
        photoLinks,
        'visit:' + v.id
      );
      const lat = v.gpsLocation && v.gpsLocation.lat !== undefined ? v.gpsLocation.lat : '';
      const lng = v.gpsLocation && v.gpsLocation.lng !== undefined ? v.gpsLocation.lng : '';
      const inspectedPlots = Array.isArray(v.plotsInspected) ? v.plotsInspected : [];
      if (inspectedPlots.length === 0) {
        visitRows.push([
          String(v.id) + '__visit',
          v.id,
          '',
          v.officerName || '',
          v.checkInTime || '',
          v.checkOutTime || '',
          v.status || (v.checkOutTime ? 'Completed' : 'In Progress'),
          v.farmerName || '',
          v.farmerMobile || '',
          v.village || '',
          v.visitType || '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          lat,
          lng,
          v.notes || '',
          visitLink
        ]);
      } else {
        inspectedPlots.forEach(function(p) {
          const key = String(v.id) + '__' + String(p.plotId);
          visitRows.push([
            key,
            v.id,
            p.plotId,
            v.officerName || '',
            v.checkInTime || '',
            v.checkOutTime || '',
            v.status || (v.checkOutTime ? 'Completed' : 'In Progress'),
            v.farmerName || '',
            v.farmerMobile || '',
            v.village || '',
            v.visitType || '',
            p.plotCode || '',
            p.plotName || '',
            p.varietyName || '',
            p.dateOfPruning || '',
            p.maturityDays || '',
            p.dateOfHarvest || '',
            p.stage || '',
            p.expectedHarvestYieldMt > 0 ? p.expectedHarvestYieldMt : '',
            p.brixLevel > 0 ? p.brixLevel : '',
            p.exportGrade || '',
            lat,
            lng,
            v.notes || '',
            visitLink
          ]);
        });
      }
    });
    upsertRowsByKey('Plot_Visits', visitRows);

    // 4. Field_Expenses
    const expenseRows = expenses.map(function(exp) {
      const billLink = savePrivatePhotoToDriveOnce(
        exp.billPhotoDataUrl,
        exp.billDriveLink,
        'Bill_' + exp.id,
        photoLinks,
        'expense:' + exp.id
      );
      return [
        exp.id,
        exp.officerName || '',
        exp.date || '',
        exp.category || '',
        exp.amountInr !== undefined ? exp.amountInr : '',
        exp.distanceKm !== undefined ? exp.distanceKm : '',
        exp.ratePerKm !== undefined ? exp.ratePerKm : '',
        billLink,
        exp.notes || '',
        exp.status || 'Submitted',
        exp.decisionReason || '',
        exp.decidedByName || '',
        exp.decidedAt || ''
      ];
    });
    upsertRowsByKey('Field_Expenses', expenseRows);

    // Mark deleted expenses as "Deleted" instead of wiping the sheet
    markExpensesDeleted(deletedExpenseIds);

    // 5. GPS_Route_Log (records officer name and skips empty coordinates)
    const routeRows = routePoints
      .filter(function(pt) {
        return typeof pt.lat === 'number' && typeof pt.lng === 'number' && (pt.lat !== 0 || pt.lng !== 0);
      })
      .map(function(pt) {
        return [
          pt.id || (pt.timestamp + '_' + pt.lat + '_' + pt.lng),
          pt.timestamp || '',
          pt.officerName || '',
          pt.label || 'Checkpoint',
          pt.lat,
          pt.lng
        ];
      });
    upsertRowsByKey('GPS_Route_Log', routeRows);

    return jsonResponse({ ok: true, photoLinks: photoLinks });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (ignore) {}
    }
  }
}

function openMonitoringMap() {
  ensureAllTabsAndHeaders();
  const html = HtmlService.createHtmlOutputFromFile('MapDialog')
    .setWidth(1040)
    .setHeight(680)
    .setTitle('VitiForce — Live Route & Vineyard Plot Monitoring Map');
  SpreadsheetApp.getUi().showModalDialog(html, 'VitiForce — Live Route & Vineyard Plot Map');
}

function getMonitoringMapData() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  function readObjects(tabName) {
    const s = findSheetCaseInsensitive(ss, tabName);
    if (!s || s.getLastRow() < 2) return [];
    const range = s.getDataRange();
    const values = range.getValues();
    const shown = range.getDisplayValues();
    const headers = values[0];
    return values.slice(1).map(function(row, r) {
      const obj = {};
      // Date values can't be passed to the map window, so send them as shown in the Sheet
      headers.forEach(function(h, idx) {
        obj[h] = row[idx] instanceof Date ? shown[r + 1][idx] : row[idx];
      });
      return obj;
    });
  }
  return {
    plots: readObjects('Farmers_Plots'),
    visits: readObjects('Plot_Visits'),
    routes: readObjects('GPS_Route_Log')
  };
}
`;

export const GOOGLE_SHEET_MAP_DIALOG_HTML = `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>VitiForce Live Route &amp; Vineyard Plot Map</title>
    <link
      rel="stylesheet"
      href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"
    />
    <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
    <style>
      body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; }
      .topbar { display: flex; align-items: center; justify-content: space-between; padding: 10px 16px; background: #ffffff; border-bottom: 1px solid #e2e8f0; font-size: 13px; }
      .legend { display: flex; gap: 16px; align-items: center; }
      .dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 5px; }
      #empty-msg { display: none; padding: 28px; text-align: center; font-size: 13px; color: #475569; }
      #map { width: 100%; height: 620px; }
    </style>
  </head>
  <body>
    <div class="topbar">
      <div><strong>VitiForce Back-Office Monitoring</strong> · Plots, Visits &amp; Officer Route</div>
      <div class="legend">
        <span><i class="dot" style="background:#059669"></i>Vineyard Plot</span>
        <span><i class="dot" style="background:#2563eb"></i>Route Checkpoint</span>
      </div>
    </div>
    <div id="empty-msg">No GPS locations have been captured yet. Records saved without GPS are skipped on the map.</div>
    <div id="map"></div>
    <script>
      function esc(val) {
        return String(val === null || val === undefined ? '' : val)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      function validCoord(latRaw, lngRaw) {
        if (latRaw === '' || latRaw === null || latRaw === undefined) return null;
        if (lngRaw === '' || lngRaw === null || lngRaw === undefined) return null;
        const lat = Number(latRaw);
        const lng = Number(lngRaw);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
        if (lat === 0 && lng === 0) return null;
        return [lat, lng];
      }

      const map = L.map('map').setView([20.5937, 78.9629], 5);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 18,
        attribution: '&copy; OpenStreetMap'
      }).addTo(map);

      google.script.run.withSuccessHandler(function(data) {
        const bounds = [];

        // Vineyard plot markers (skip rows with empty/missing GPS)
        (data.plots || []).forEach(function(p) {
          const coord = validCoord(p['GPS Lat'], p['GPS Lng']);
          if (!coord) return;
          bounds.push(coord);
          L.circleMarker(coord, {
            radius: 8,
            fillColor: '#059669',
            color: '#ffffff',
            weight: 2,
            fillOpacity: 0.9
          }).addTo(map).bindPopup(
            '<b>' + esc(p['Plot Code']) + ' · ' + esc(p['Plot Name']) + '</b><br/>' +
            'Farmer: ' + esc(p['Farmer Name']) + ' (' + esc(p['Village']) + ')<br/>' +
            'Variety: ' + esc(p['Grape Variety']) + ' · Plants: ' + esc(p['Number of Plants'] || '—') + '<br/>' +
            'Soil: ' + esc(p['Soil Type']) + '<br/>' +
            'Pruning: ' + esc(p['Date of Pruning']) + ' · Maturity: ' + (p['Maturity Days'] ? esc(p['Maturity Days']) + 'd' : '—') + ' · Harvest: ' + esc(p['Date of Harvest']) + '<br/>' +
            'Exp. Yield / Acre: ' + (p['Exp. Yield / Acre (MT)'] ? esc(p['Exp. Yield / Acre (MT)']) + ' MT' : '—')
          );
        });

        // Route checkpoints grouped by officer (skip rows with empty/missing GPS)
        const byOfficer = {};
        (data.routes || []).forEach(function(r) {
          const coord = validCoord(r['Latitude'], r['Longitude']);
          if (!coord) return;
          const officer = String(r['Officer Name'] || 'Officer');
          if (!byOfficer[officer]) byOfficer[officer] = [];
          byOfficer[officer].push({ coord: coord, row: r });
          bounds.push(coord);
          L.circleMarker(coord, {
            radius: 6,
            fillColor: '#2563eb',
            color: '#ffffff',
            weight: 2,
            fillOpacity: 0.95
          }).addTo(map).bindPopup(
            '<b>' + esc(r['Checkpoint Label']) + '</b><br/>' +
            'Officer: ' + esc(officer) + '<br/>' +
            'Time: ' + esc(r['Timestamp'])
          );
        });

        Object.keys(byOfficer).forEach(function(officer) {
          const pts = byOfficer[officer].map(function(item) { return item.coord; });
          if (pts.length > 1) {
            L.polyline(pts, { color: '#2563eb', weight: 3, dashArray: '6, 6' }).addTo(map);
          }
        });

        if (bounds.length > 0) {
          map.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 });
        } else {
          document.getElementById('empty-msg').style.display = 'block';
        }
      }).getMonitoringMapData();
    </script>
  </body>
</html>`;
