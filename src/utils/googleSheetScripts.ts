export const GOOGLE_APPS_SCRIPT_CODE_GS = `/**
 * VitiForce — "Grape Monitoring" Google Sheet Auto-Sync & Live Map Script (Code.gs)
 *
 * HOW TO USE:
 * 1. Open your "Grape Monitoring" Google Sheet -> Extensions -> Apps Script.
 * 2. Paste this entire code into Code.gs.
 * 3. Click the "+" button next to Files -> HTML -> name it exactly: MapDialog
 *    (Paste the MapDialog.html code into MapDialog.html).
 * 4. Click Deploy -> New deployment -> Select type: Web app
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 5. Copy the Web App URL (https://script.google.com/macros/s/.../exec)
 *    and paste it into the gear settings modal in the VitiForce app.
 *
 * NOTE: The "Users" tab is read-only from the app — manage Name, Phone Number,
 * Password, and Role directly inside Google Sheets and VitiForce will stay in sync.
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
    'Status'
  ],
  Farmers_Plots: [
    'Farmer ID',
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
    'Visit ID',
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
    'Status'
  ],
  GPS_Route_Log: [
    'Timestamp',
    'Officer Name',
    'Checkpoint Label',
    'Latitude',
    'Longitude'
  ]
};

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('🍇 VitiForce Monitoring')
    .addItem('Open Live Route & Plot Map', 'openMonitoringMap')
    .addItem('Initialize / Verify Sheet Tabs', 'ensureAllTabsAndHeaders')
    .addSeparator()
    .addItem('Clear Operational Data (Keep Headers & Users)', 'clearOperationalData')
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

function ensureAllTabsAndHeaders() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(TAB_HEADERS).forEach(function(tabName) {
    let sheet = findSheetCaseInsensitive(ss, tabName);
    if (!sheet) {
      sheet = ss.insertSheet(tabName);
    }
    const headers = TAB_HEADERS[tabName];
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.getRange(1, 1, 1, headers.length)
        .setFontWeight('bold')
        .setBackground('#ecfdf5')
        .setFontColor('#065f46');
      sheet.setFrozenRows(1);
    }
  });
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
  const emailIdx = colIndex(['email', 'email address']);
  const zoneIdx = colIndex(['zone', 'cluster', 'region']);
  const activeIdx = colIndex(['active', 'status']);

  const users = [];
  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const name = String(nameIdx !== -1 ? row[nameIdx] : row[0] || '').trim();
    const phone = String(phoneIdx !== -1 ? row[phoneIdx] : row[1] || '').trim();
    const password = String(pwIdx !== -1 ? row[pwIdx] : row[2] || '').trim();
    const roleRaw = String(roleIdx !== -1 ? row[roleIdx] : row[3] || '').trim();
    const email = emailIdx !== -1 ? String(row[emailIdx] || '').trim() : '';
    const zone = zoneIdx !== -1 ? String(row[zoneIdx] || '').trim() : '';
    const activeRaw = activeIdx !== -1 ? String(row[activeIdx] || '').trim().toLowerCase() : 'yes';

    if (!name && !phone && !email) continue;
    if (!password) continue;
    if (activeRaw === 'no' || activeRaw === 'false' || activeRaw === 'inactive' || activeRaw === '0') continue;

    users.push({
      name: name || phone || email,
      mobile: phone,
      password: password,
      role: roleRaw.toLowerCase().indexOf('admin') !== -1 ? 'Admin' : 'Field Executive',
      email: email,
      zone: zone || (roleRaw.toLowerCase().indexOf('admin') !== -1 ? 'All Zones' : 'Nashik Field Cluster')
    });
  }
  return users;
}

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const action = String(params.action || 'users').toLowerCase();
    if (action === 'users') {
      const users = readUsersFromSheet();
      return ContentService.createTextOutput(JSON.stringify({ ok: true, users: users, fetchedAt: new Date().toISOString() }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true, status: 'VitiForce Apps Script active' }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function clearOperationalData() {
  ensureAllTabsAndHeaders();
  ['Shifts_Odometer', 'Farmers_Plots', 'Plot_Visits', 'Field_Expenses', 'GPS_Route_Log'].forEach(function(tabName) {
    writeTableRows(tabName, []);
  });
  SpreadsheetApp.getUi().alert('All operational data has been cleared. Headers and the Users sheet were preserved.');
}

function saveDataUrlToDrive(dataUrl, fileNamePrefix) {
  if (!dataUrl || typeof dataUrl !== 'string') return '';
  if (dataUrl.indexOf('http') === 0) return dataUrl;
  try {
    const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (!match) return 'Photo Attached (Inline)';
    const contentType = match[1];
    const base64Data = match[2];
    const folders = DriveApp.getFoldersByName(PHOTO_FOLDER_NAME);
    const folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(PHOTO_FOLDER_NAME);
    const ext = contentType.indexOf('png') !== -1 ? 'png' : 'jpg';
    const blob = Utilities.newBlob(
      Utilities.base64Decode(base64Data),
      contentType,
      fileNamePrefix + '_' + new Date().getTime() + '.' + ext
    );
    const file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return file.getUrl();
  } catch (err) {
    return 'Photo Logged';
  }
}

function writeTableRows(tabName, rows) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(tabName);
  const headers = TAB_HEADERS[tabName];
  if (!sheet) {
    sheet = ss.insertSheet(tabName);
  }
  sheet.clearContents();
  const allRows = [headers].concat(rows || []);
  sheet.getRange(1, 1, allRows.length, headers.length).setValues(allRows);
  sheet.getRange(1, 1, 1, headers.length)
    .setFontWeight('bold')
    .setBackground('#ecfdf5')
    .setFontColor('#065f46');
  sheet.setFrozenRows(1);
}

function doPost(e) {
  try {
    ensureAllTabsAndHeaders();
    const payload = JSON.parse(e.postData.contents);

    // Read-only Users lookup fallback via POST if requested
    if (payload.action === 'getUsers') {
      const users = readUsersFromSheet();
      return ContentService.createTextOutput(JSON.stringify({ ok: true, users: users, fetchedAt: new Date().toISOString() }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    const ws = payload.workspace;
    if (!ws) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'Missing workspace' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    const officerName = (ws.profile && ws.profile.name) || 'Field Executive';

    // NOTE: The "Users" tab is maintained directly in Google Sheets and is NOT overwritten here.

    // 1. Shifts_Odometer
    const shiftRows = (ws.shifts || []).map(function(s) {
      const startPhotoLink = s.startPhotoDataUrl
        ? saveDataUrlToDrive(s.startPhotoDataUrl, 'StartKM_' + s.id)
        : '';
      const endPhotoLink = s.endPhotoDataUrl
        ? saveDataUrlToDrive(s.endPhotoDataUrl, 'EndKM_' + s.id)
        : '';
      return [
        s.id,
        s.officerName || officerName,
        s.date,
        s.startTime,
        s.endTime || '',
        s.startKm,
        s.endKm !== null && s.endKm !== undefined ? s.endKm : '',
        s.distanceKm !== null && s.distanceKm !== undefined ? s.distanceKm : '',
        startPhotoLink,
        endPhotoLink,
        s.status
      ];
    });
    writeTableRows('Shifts_Odometer', shiftRows);

    // 2. Farmers_Plots
    const farmerPlotRows = [];
    (ws.farmers || []).forEach(function(f) {
      (f.plots || []).forEach(function(p) {
        farmerPlotRows.push([
          f.id,
          f.farmerName,
          f.mobile,
          f.village,
          f.taluka,
          f.district,
          f.soilType,
          p.plotCode,
          p.plotName,
          p.varietyName,
          p.acreage,
          p.numberOfPlants || 0,
          p.plantationAgeYears,
          p.dateOfPruning,
          p.maturityDays || '',
          p.dateOfHarvest,
          p.stage || '',
          p.expectedYieldPerAcreMt && p.expectedYieldPerAcreMt > 0
            ? p.expectedYieldPerAcreMt
            : p.acreage > 0 && p.expectedYieldMt > 0
              ? Number((p.expectedYieldMt / p.acreage).toFixed(1))
              : '',
          p.procuredQtyKg || 0,
          p.brixLevel > 0 ? p.brixLevel : '',
          p.exportGrade,
          f.gpsLocation ? f.gpsLocation.lat : '',
          f.gpsLocation ? f.gpsLocation.lng : ''
        ]);
      });
    });
    writeTableRows('Farmers_Plots', farmerPlotRows);

    // 3. Plot_Visits
    const visitRows = [];
    (ws.visits || []).forEach(function(v) {
      const visitPhotoLink = v.photoDataUrl
        ? saveDataUrlToDrive(v.photoDataUrl, 'Visit_' + v.id)
        : '';
      (v.plotsInspected || []).forEach(function(p) {
        visitRows.push([
          v.id,
          v.officerName || officerName,
          v.checkInTime,
          v.checkOutTime || '',
          v.status || (v.checkOutTime ? 'Completed' : 'In Progress'),
          v.farmerName,
          v.farmerMobile,
          v.village,
          v.visitType,
          p.plotCode,
          p.plotName,
          p.varietyName,
          p.dateOfPruning,
          p.maturityDays || '',
          p.dateOfHarvest,
          p.stage || '',
          p.expectedHarvestYieldMt > 0 ? p.expectedHarvestYieldMt : '',
          p.brixLevel > 0 ? p.brixLevel : '',
          p.exportGrade,
          v.gpsLocation ? v.gpsLocation.lat : '',
          v.gpsLocation ? v.gpsLocation.lng : '',
          v.notes || '',
          visitPhotoLink
        ]);
      });
    });
    writeTableRows('Plot_Visits', visitRows);

    // 4. Field_Expenses
    const expenseRows = (ws.expenses || []).map(function(exp) {
      const billLink = exp.billPhotoDataUrl
        ? saveDataUrlToDrive(exp.billPhotoDataUrl, 'Bill_' + exp.id)
        : '';
      return [
        exp.id,
        exp.officerName || officerName,
        exp.date,
        exp.category,
        exp.amountInr,
        exp.distanceKm !== undefined ? exp.distanceKm : '',
        exp.ratePerKm !== undefined ? exp.ratePerKm : '',
        billLink,
        exp.notes || '',
        exp.status
      ];
    });
    writeTableRows('Field_Expenses', expenseRows);

    // 5. GPS_Route_Log
    const routeRows = ((ws.profile && ws.profile.routeTrail) || []).map(function(pt) {
      return [
        pt.timestamp,
        officerName,
        pt.label || 'Checkpoint',
        pt.lat,
        pt.lng
      ];
    });
    writeTableRows('GPS_Route_Log', routeRows);

    return ContentService.createTextOutput(JSON.stringify({ ok: true, syncedAt: new Date().toISOString() }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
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
    const s = ss.getSheetByName(tabName);
    if (!s || s.getLastRow() < 2) return [];
    const values = s.getDataRange().getValues();
    const headers = values[0];
    return values.slice(1).map(function(row) {
      const obj = {};
      headers.forEach(function(h, idx) { obj[h] = row[idx]; });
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
    <title>VitiForce Live Route & Vineyard Plot Map</title>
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
    <div id="map"></div>
    <script>
      const map = L.map('map').setView([20.145, 73.98], 11);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 18,
        attribution: '&copy; OpenStreetMap'
      }).addTo(map);

      google.script.run.withSuccessHandler(function(data) {
        const bounds = [];

        // Plot markers
        (data.plots || []).forEach(function(p) {
          const lat = Number(p['GPS Lat']);
          const lng = Number(p['GPS Lng']);
          if (!lat || !lng) return;
          bounds.push([lat, lng]);
          L.circleMarker([lat, lng], {
            radius: 8,
            fillColor: '#059669',
            color: '#ffffff',
            weight: 2,
            fillOpacity: 0.9
          }).addTo(map).bindPopup(
            '<b>' + p['Plot Code'] + ' · ' + p['Plot Name'] + '</b><br/>' +
            'Farmer: ' + p['Farmer Name'] + ' (' + p['Village'] + ')<br/>' +
            'Variety: ' + p['Grape Variety'] + ' · Plants: ' + (p['Number of Plants'] || '—') + ' · Age: ' + p['Plantation Age (Yrs)'] + ' yrs<br/>' +
            'Soil: ' + p['Soil Type'] + '<br/>' +
            'Pruning: ' + p['Date of Pruning'] + ' · Maturity: ' + (p['Maturity Days'] ? p['Maturity Days'] + 'd' : '—') + ' · Harvest: ' + p['Date of Harvest'] + '<br/>' +
            'Exp. Yield / Acre: ' + (p['Exp. Yield / Acre (MT)'] ? p['Exp. Yield / Acre (MT)'] + ' MT' : '—') + ' · Brix: ' + (p['Brix Level'] ? p['Brix Level'] + '°' : '—')
          );
        });

        // Route polyline & checkpoints
        const routeLatLngs = [];
        (data.routes || []).forEach(function(r, idx) {
          const lat = Number(r['Latitude']);
          const lng = Number(r['Longitude']);
          if (!lat || !lng) return;
          routeLatLngs.push([lat, lng]);
          bounds.push([lat, lng]);
          L.circleMarker([lat, lng], {
            radius: 6,
            fillColor: '#2563eb',
            color: '#ffffff',
            weight: 2,
            fillOpacity: 0.95
          }).addTo(map).bindPopup(
            '<b>#' + (idx + 1) + ' ' + r['Checkpoint Label'] + '</b><br/>' +
            'Officer: ' + r['Officer Name'] + '<br/>' +
            'Time: ' + r['Timestamp']
          );
        });

        if (routeLatLngs.length > 1) {
          L.polyline(routeLatLngs, { color: '#2563eb', weight: 3, dashArray: '6, 6' }).addTo(map);
        }

        if (bounds.length > 0) {
          map.fitBounds(bounds, { padding: [30, 30] });
        }
      }).getMonitoringMapData();
    </script>
  </body>
</html>`;
