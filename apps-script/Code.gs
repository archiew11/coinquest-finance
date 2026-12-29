/**
 * CoinQuest Live Sync Endpoint for My_Finance_Tracker
 *
 * Setup (2 minutes):
 * 1. Open My_Finance_Tracker in Google Sheets -> Extensions -> Apps Script.
 * 2. Paste this entire file into Code.gs and change SECRET_TOKEN below.
 * 3. Click Deploy -> New deployment -> Web app:
 *      - Execute as: Me
 *      - Who has access: Anyone (protected by SECRET_TOKEN below)
 * 4. Copy the Web App URL and paste it + your token into CoinQuest -> Data & Sync!
 */

const SECRET_TOKEN = 'CHANGE_ME_TO_A_PRIVATE_PASSPHRASE';
const TZ = 'Asia/Hong_Kong';

function doGet(e) {
  const token = (e && e.parameter && e.parameter.token) || '';
  if (!SECRET_TOKEN || SECRET_TOKEN === 'CHANGE_ME_TO_A_PRIVATE_PASSPHRASE') {
    return jsonResponse({ error: 'Please set SECRET_TOKEN in Apps Script Code.gs before deploying.' });
  }
  if (token !== SECRET_TOKEN) {
    return jsonResponse({ error: 'Invalid token' });
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const transactions = readTransactions(ss.getSheetByName('Sheet1'));
  const budgets = readBudgets(ss.getSheetByName('Budgets'));

  return jsonResponse({
    version: 1,
    source: ss.getName(),
    exportedAt: new Date().toISOString(),
    transactions: transactions,
    budgets: budgets,
  });
}

function readTransactions(sheet) {
  if (!sheet) return [];
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];

  const headers = values[0].map((h) => String(h).trim());
  const idx = (name) => headers.indexOf(name);

  const iDate = idx('Date');
  const iVendor = idx('Vendor');
  const iPayType = idx('Payment Type');
  const iAccount = idx('Card / Account Used');
  const iCategory = idx('Category');
  const iAmount = idx('Total Amount (HKD)');
  const iFx = idx('Foreign Currency Amount');
  const iItems = idx('Items Summary');
  const iLink = idx('Source / Link');

  const out = [];
  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const dateStr = formatDateCell(row[iDate], 'yyyy-MM-dd');
    if (!dateStr) continue;

    out.push({
      id: r,
      date: dateStr,
      vendor: String(row[iVendor] || '').trim(),
      paymentType: String(row[iPayType] || '').trim(),
      account: String(row[iAccount] || '').trim(),
      category: String(row[iCategory] || '').trim(),
      amount: Number(row[iAmount]) || 0,
      foreignCurrency: String(row[iFx] || '').trim(),
      itemsSummary: String(row[iItems] || '').trim(),
      sourceLink: String(row[iLink] || '').trim(),
    });
  }
  return out;
}

function readBudgets(sheet) {
  if (!sheet) return [];
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];

  const headers = values[0].map((h) => String(h).trim());
  const idx = (name) => headers.indexOf(name);

  const iMonth = idx('Month');
  const iCategory = idx('Category');
  const iGroup = idx('Category Group');
  const iType = idx('Expense Type');
  const iBudget = idx('Budget (HKD)');

  const out = [];
  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const monthStr = formatDateCell(row[iMonth], 'yyyy-MM');
    const category = String(row[iCategory] || '').trim();
    const budget = Number(row[iBudget]) || 0;
    if (!monthStr || !category || !budget) continue;

    out.push({
      month: monthStr,
      category: category,
      group: String(row[iGroup] || '').trim(),
      expenseType: String(row[iType] || '').trim(),
      budget: budget,
    });
  }
  return out;
}

function formatDateCell(val, pattern) {
  if (!val) return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, TZ, pattern);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return pattern === 'yyyy-MM' ? s.slice(0, 7) : s.slice(0, 10);
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  return '';
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
