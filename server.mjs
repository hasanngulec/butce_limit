import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildRowLabel,
  calculateBudgetStatus,
  calculateBudgetStatusByReferenceDate,
  endOfMonth,
  formatCurrency,
  getMonthIndex,
  isWorkingDay,
  parseISODate,
  rowMatchesReportMonth,
  startOfMonth,
  toISODate,
  toNumber,
} from "./lib/ews.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

loadEnvFile(path.join(__dirname, ".env"));

const env = {
  appHost: process.env.APP_HOST || "127.0.0.1",
  appPort: Number(process.env.APP_PORT || 3000),
  appTimezone: process.env.APP_TIMEZONE || "Europe/Istanbul",
  supabaseUrl: process.env.SUPABASE_URL || "",
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY || "",
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
  resendApiKey: process.env.RESEND_API_KEY || "",
  alertFromEmail: process.env.ALERT_FROM_EMAIL || "",
  alertToEmails: process.env.ALERT_TO_EMAILS || "",
};

const PUBLIC_DIR = path.join(__dirname, "public");
const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function loadEnvFile(filePath) {
  if (!existsSync(filePath)) {
    return;
  }

  const content = readFileSync(filePath, "utf-8");
  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) {
      continue;
    }

    const separatorIndex = line.indexOf("=");
    const key = line.slice(0, separatorIndex).trim();
    const value = line.slice(separatorIndex + 1).trim().replace(/^['"]|['"]$/gu, "");
    if (key && !process.env[key]) {
      process.env[key] = value;
    }
  }
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf-8");
  return raw ? JSON.parse(raw) : {};
}

function json(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function text(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(payload);
}

function currentLocalISODate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getMissingConfig({ requireMail = false } = {}) {
  const missing = [];
  if (!env.supabaseUrl) {
    missing.push("SUPABASE_URL");
  }
  if (!env.supabaseAnonKey) {
    missing.push("SUPABASE_ANON_KEY");
  }
  if (!env.supabaseServiceRoleKey) {
    missing.push("SUPABASE_SERVICE_ROLE_KEY");
  }
  if (requireMail) {
    if (!env.resendApiKey) {
      missing.push("RESEND_API_KEY");
    }
    if (!env.alertFromEmail) {
      missing.push("ALERT_FROM_EMAIL");
    }
  }
  return missing;
}

function supabaseKey(useServiceRole = false) {
  return useServiceRole ? env.supabaseServiceRoleKey : env.supabaseAnonKey;
}

async function supabaseRest(resource, { method = "GET", useServiceRole = false, body, query = {} } = {}) {
  const key = supabaseKey(useServiceRole);
  if (!env.supabaseUrl || !key) {
    throw new Error("Supabase ortam degiskenleri eksik.");
  }

  const url = new URL(`${env.supabaseUrl.replace(/\/$/, "")}/rest/v1/${resource}`);
  for (const [param, value] of Object.entries(query)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        url.searchParams.append(param, item);
      }
    } else if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(param, value);
    }
  }

  const response = await fetch(url, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      Prefer: method === "GET" ? "count=exact" : "return=representation",
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const raw = await response.text();
  const payload = raw ? JSON.parse(raw) : null;
  if (!response.ok) {
    throw new Error(typeof payload === "object" ? JSON.stringify(payload) : raw);
  }
  return payload;
}

async function fetchBudgetRows() {
  return supabaseRest("powerbi_budget_rows", {
    useServiceRole: true,
    query: {
      select: [
        "import_row_id",
        "excel_row_number",
        "row_key",
        "muhasebe_alt_grup_1",
        "muhasebe_alt_grup_2",
        "muhasebe_alt_grup_3",
        "proje_aciklama",
        "gider",
        "butce",
        "belge_tarihi",
        "giris_tarihi_saati",
        "kisa_ay_adi",
        "ay_ici_sira",
        "kolon_10",
        "kolon_11",
        "kolon_12",
        "kolon_13",
        "kolon_14",
        "kolon_15",
        "kolon_16",
        "kolon_17",
        "kolon_18",
      ].join(","),
      order: "excel_row_number.asc",
    },
  });
}

async function fetchLatestBatch() {
  const rows = await supabaseRest("powerbi_current_batch", {
    useServiceRole: true,
    query: { select: "*" },
  });
  return rows[0] || null;
}

async function fetchManualEntries(monthStart, referenceDate) {
  if (!referenceDate) {
    return [];
  }

  return supabaseRest("manual_expense_entry_details", {
    useServiceRole: true,
    query: {
      select: "id,import_row_id,expense_amount,expense_date,entered_at,notes,excel_row_number,row_key,row_label",
      and: `(expense_date.gte.${monthStart},expense_date.lte.${referenceDate})`,
      order: "entered_at.desc",
    },
  });
}

async function fetchRecentAlerts(limit = 12) {
  return supabaseRest("alert_event_details", {
    useServiceRole: true,
    query: {
      select: "id,import_row_id,report_date,reference_date,alert_level,ratio,delivery_state,created_at,mail_subject,row_key,row_label",
      order: "created_at.desc",
      limit: String(limit),
    },
  });
}

async function fetchRecipients() {
  const fallbackRecipients = env.alertToEmails
    .split(",")
    .map((email) => email.trim())
    .filter(Boolean)
    .map((email) => ({ full_name: "Env Recipient", email }));

  let dbRecipients = [];
  try {
    dbRecipients = await supabaseRest("manager_recipients", {
      useServiceRole: true,
      query: {
        select: "full_name,email",
        active: "eq.true",
        order: "full_name.asc",
      },
    });
  } catch {
    dbRecipients = [];
  }

  if (dbRecipients.length > 0) {
    return dbRecipients;
  }

  return fallbackRecipients;
}

function mapByRowKey(entries) {
  const byId = new Map();
  for (const entry of entries) {
    const current = byId.get(entry.row_key) || [];
    current.push(entry);
    byId.set(entry.row_key, current);
  }
  return byId;
}

function normalizeHierarchyPart(value) {
  return String(value || "").trim() || "Belirsiz";
}

function buildMonthKey(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function buildAvailableMonthContexts({ reportDate, allRows }) {
  const year = reportDate.getUTCFullYear();
  const byMonth = new Map();

  for (const row of allRows) {
    const monthIndex = getMonthIndex(row.kisa_ay_adi);
    if (monthIndex === null) {
      continue;
    }

    const monthDate = new Date(Date.UTC(year, monthIndex, 1, 12, 0, 0));
    const monthKey = buildMonthKey(monthDate);
    const current = byMonth.get(monthKey) || {
      monthKey,
      monthDate,
      monthLabel: monthDate.toLocaleDateString("tr-TR", {
        month: "long",
        year: "numeric",
      }),
      rows: [],
    };
    current.rows.push(row);
    byMonth.set(monthKey, current);
  }

  return [...byMonth.values()].sort((left, right) => left.monthDate - right.monthDate);
}

function buildMonthlyTimeline({ reportDate, activeRows, monthEntries }) {
  const budgetTotal = activeRows.reduce((sum, row) => sum + toNumber(row.butce), 0);
  const amountByDay = new Map();
  const countByDay = new Map();
  let cumulativeActual = 0;

  for (const entry of monthEntries) {
    const currentAmount = amountByDay.get(entry.expense_date) || 0;
    const currentCount = countByDay.get(entry.expense_date) || 0;
    amountByDay.set(entry.expense_date, currentAmount + toNumber(entry.expense_amount));
    countByDay.set(entry.expense_date, currentCount + 1);
  }

  const days = [];
  const totalDays = endOfMonth(reportDate).getUTCDate();
  for (let day = 1; day <= totalDays; day += 1) {
    const date = new Date(Date.UTC(reportDate.getUTCFullYear(), reportDate.getUTCMonth(), day, 12, 0, 0));
    const isoDate = toISODate(date);
    const hasEntry = amountByDay.has(isoDate);
    const dailyAmount = toNumber(amountByDay.get(isoDate));

    if (hasEntry) {
      cumulativeActual += dailyAmount;
    }

    let dailyStatus = null;
    if (hasEntry) {
      const status = calculateBudgetStatusByReferenceDate({
        budget: budgetTotal,
        actualSpent: cumulativeActual,
        referenceDate: date,
        reportDate,
      });

      dailyStatus = {
        label: status.label,
        percentage: Number(status.percentage.toFixed(2)),
        idealLimit: Number(status.idealLimit.toFixed(2)),
        difference: Number(status.difference.toFixed(2)),
      };
    }

    days.push({
      iso_date: isoDate,
      day,
      is_working_day: isWorkingDay(date),
      has_entry: hasEntry,
      entry_count: countByDay.get(isoDate) || 0,
      daily_amount: Number(dailyAmount.toFixed(2)),
      cumulative_actual: Number(cumulativeActual.toFixed(2)),
      status: dailyStatus,
    });
  }

  return {
    monthLabel: reportDate.toLocaleDateString("tr-TR", {
      month: "long",
      year: "numeric",
    }),
    totalBudget: Number(budgetTotal.toFixed(2)),
    entryDayCount: days.filter((item) => item.has_entry).length,
    days,
  };
}

function buildGanttDrilldown({ reportDate, allRows, allEntries }) {
  const monthContexts = buildAvailableMonthContexts({ reportDate, allRows });
  const months = {};
  const overview = [];

  for (const context of monthContexts) {
    const monthStart = toISODate(context.monthDate);
    const monthEnd = toISODate(endOfMonth(context.monthDate));
    const rowKeys = new Set(context.rows.map((row) => row.row_key));
    const monthEntries = allEntries.filter(
      (entry) => rowKeys.has(entry.row_key) && entry.expense_date >= monthStart && entry.expense_date <= monthEnd,
    );
    const timeline = buildMonthlyTimeline({
      reportDate: context.monthDate,
      activeRows: context.rows,
      monthEntries,
    });
    const actualSpent = monthEntries.reduce((sum, entry) => sum + toNumber(entry.expense_amount), 0);
    const budgetTotal = context.rows.reduce((sum, row) => sum + toNumber(row.butce), 0);
    const monthStatus = calculateBudgetStatusByReferenceDate({
      budget: budgetTotal,
      actualSpent,
      referenceDate: endOfMonth(context.monthDate),
      reportDate: context.monthDate,
    });
    const dailyCounts = timeline.days.reduce(
      (accumulator, day) => {
        if (!day.has_entry || !day.status?.label) {
          return accumulator;
        }
        accumulator[day.status.label.toLowerCase()] += 1;
        return accumulator;
      },
      { yesil: 0, sari: 0, kirmizi: 0 },
    );

    months[context.monthKey] = {
      ...timeline,
      monthKey: context.monthKey,
    };

    overview.push({
      monthKey: context.monthKey,
      monthLabel: context.monthLabel,
      entryDayCount: timeline.entryDayCount,
      totalBudget: Number(budgetTotal.toFixed(2)),
      actualSpent: Number(actualSpent.toFixed(2)),
      percentage: Number(monthStatus.percentage.toFixed(2)),
      status: monthEntries.length > 0 ? monthStatus.label : "BOS",
      dailyCounts,
    });
  }

  return {
    overview,
    months,
  };
}

function sortSegmentsDescending(items) {
  return items.sort((left, right) => right.total - left.total || left.label.localeCompare(right.label, "tr"));
}

function serializePieNode(node) {
  return {
    id: node.id,
    label: node.label,
    depth: node.depth,
    total: Number(node.total.toFixed(2)),
    children: sortSegmentsDescending(
      [...node.children.values()].map((child) => serializePieNode(child)),
    ),
  };
}

function serializeBudgetBarNode(node) {
  return {
    id: node.id,
    label: node.label,
    depth: node.depth,
    budget: Number(node.budget.toFixed(2)),
    actual: Number(node.actual.toFixed(2)),
    children: [...node.children.values()]
      .map((child) => serializeBudgetBarNode(child))
      .sort((left, right) => right.budget - left.budget || right.actual - left.actual || left.label.localeCompare(right.label, "tr")),
  };
}

function buildPieDrilldown(activeRows, monthEntries) {
  const rowByKey = new Map(activeRows.map((row) => [row.row_key, row]));
  const root = {
    id: "root",
    label: "Tum giderler",
    depth: 0,
    total: 0,
    children: new Map(),
  };

  for (const entry of monthEntries) {
    const row = rowByKey.get(entry.row_key);
    if (!row) {
      continue;
    }

    const amount = toNumber(entry.expense_amount);
    const hierarchy = [
      normalizeHierarchyPart(row.muhasebe_alt_grup_1),
      normalizeHierarchyPart(row.muhasebe_alt_grup_2),
      normalizeHierarchyPart(row.muhasebe_alt_grup_3),
      normalizeHierarchyPart(row.proje_aciklama),
    ];

    root.total += amount;
    let current = root;

    hierarchy.forEach((part, index) => {
      const childId = `${current.id}__${part}`;
      if (!current.children.has(part)) {
        current.children.set(part, {
          id: childId,
          label: part,
          depth: index + 1,
          total: 0,
          children: new Map(),
        });
      }

      const child = current.children.get(part);
      child.total += amount;
      current = child;
    });
  }

  return serializePieNode(root);
}

function buildBudgetBarDrilldown(activeRows, monthEntries) {
  const actualByRowKey = new Map();
  for (const entry of monthEntries) {
    const currentActual = actualByRowKey.get(entry.row_key) || 0;
    actualByRowKey.set(entry.row_key, currentActual + toNumber(entry.expense_amount));
  }

  const root = {
    id: "root",
    label: "Tum giderler",
    depth: 0,
    budget: 0,
    actual: 0,
    children: new Map(),
  };

  for (const row of activeRows) {
    const rowBudget = toNumber(row.butce);
    const rowActual = toNumber(actualByRowKey.get(row.row_key));
    const hierarchy = [
      normalizeHierarchyPart(row.muhasebe_alt_grup_1),
      normalizeHierarchyPart(row.muhasebe_alt_grup_2),
      normalizeHierarchyPart(row.muhasebe_alt_grup_3),
      normalizeHierarchyPart(row.proje_aciklama),
    ];

    root.budget += rowBudget;
    root.actual += rowActual;
    let current = root;

    hierarchy.forEach((part, index) => {
      const childId = `${current.id}__${part}`;
      if (!current.children.has(part)) {
        current.children.set(part, {
          id: childId,
          label: part,
          depth: index + 1,
          budget: 0,
          actual: 0,
          children: new Map(),
        });
      }

      const child = current.children.get(part);
      child.budget += rowBudget;
      child.actual += rowActual;
      current = child;
    });
  }

  return serializeBudgetBarNode(root);
}

function buildPieDrilldownByMonth({ reportDate, allRows, allEntries }) {
  const monthContexts = buildAvailableMonthContexts({ reportDate, allRows });
  const byMonth = {};

  for (const context of monthContexts) {
    const monthStart = toISODate(context.monthDate);
    const monthEnd = toISODate(endOfMonth(context.monthDate));
    const rowKeys = new Set(context.rows.map((row) => row.row_key));
    const monthEntries = allEntries.filter(
      (entry) => rowKeys.has(entry.row_key) && entry.expense_date >= monthStart && entry.expense_date <= monthEnd,
    );
    byMonth[context.monthKey] = buildPieDrilldown(context.rows, monthEntries);
  }

  return byMonth;
}

function buildBudgetBarDrilldownByMonth({ reportDate, allRows, allEntries }) {
  const monthContexts = buildAvailableMonthContexts({ reportDate, allRows });
  const byMonth = {};

  for (const context of monthContexts) {
    const monthStart = toISODate(context.monthDate);
    const monthEnd = toISODate(endOfMonth(context.monthDate));
    const rowKeys = new Set(context.rows.map((row) => row.row_key));
    const monthEntries = allEntries.filter(
      (entry) => rowKeys.has(entry.row_key) && entry.expense_date >= monthStart && entry.expense_date <= monthEnd,
    );
    byMonth[context.monthKey] = buildBudgetBarDrilldown(context.rows, monthEntries);
  }

  return byMonth;
}

function buildMonthlyVisualizations({ reportDate, activeRows, monthEntries }) {
  return {
    timeline: buildMonthlyTimeline({ reportDate, activeRows, monthEntries }),
    pieDrilldown: buildPieDrilldown(activeRows, monthEntries),
    barDrilldown: buildBudgetBarDrilldown(activeRows, monthEntries),
  };
}

async function buildDashboard(reportDateInput) {
  const reportDate = parseISODate(reportDateInput) || new Date();
  const monthStart = toISODate(startOfMonth(reportDate));
  const monthEnd = toISODate(endOfMonth(reportDate));
  const yearStart = `${reportDate.getUTCFullYear()}-01-01`;
  const yearEnd = `${reportDate.getUTCFullYear()}-12-31`;
  const allRows = await fetchBudgetRows();
  const activeRows = allRows.filter((row) => rowMatchesReportMonth(row.kisa_ay_adi, reportDate));
  const statusProbe = calculateBudgetStatus({ budget: 0, actualSpent: 0, reportDate });
  const referenceDate = toISODate(statusProbe.referenceDate);
  const allYearEntries = await fetchManualEntries(yearStart, yearEnd);
  const rowKeys = new Set(activeRows.map((row) => row.row_key));
  const monthEntries = allYearEntries.filter(
    (entry) => rowKeys.has(entry.row_key) && entry.expense_date >= monthStart && entry.expense_date <= monthEnd,
  );
  const snapshotEntries = referenceDate ? monthEntries.filter((entry) => entry.expense_date <= referenceDate) : [];
  const entriesByRow = mapByRowKey(snapshotEntries);
  const recentAlerts = await fetchRecentAlerts();
  const latestBatch = await fetchLatestBatch();

  const rows = activeRows.map((row) => {
    const rowEntries = entriesByRow.get(row.row_key) || [];
    const simulatedActual = rowEntries.reduce((sum, entry) => sum + toNumber(entry.expense_amount), 0);
    const status = calculateBudgetStatus({
      budget: row.butce,
      actualSpent: simulatedActual,
      reportDate,
    });

    return {
      ...row,
      label: buildRowLabel(row),
      simulated_actual: simulatedActual,
      ideal_limit: status.idealLimit,
      percentage: status.percentage,
      difference: status.difference,
      status: status.label,
      total_workdays: status.totalWorkdays,
      passed_workdays: status.passedWorkdays,
      time_ratio: status.timeRatio,
      reference_date: toISODate(status.referenceDate),
      entry_count: rowEntries.length,
    };
  });

  rows.sort((left, right) => {
    const severityOrder = { KIRMIZI: 3, SARI: 2, YESIL: 1 };
    const severityDiff = severityOrder[right.status] - severityOrder[left.status];
    if (severityDiff !== 0) {
      return severityDiff;
    }
    return right.percentage - left.percentage;
  });

  const totals = rows.reduce(
    (accumulator, row) => {
      accumulator.budget += toNumber(row.butce);
      accumulator.simulatedActual += toNumber(row.simulated_actual);
      accumulator.idealLimit += toNumber(row.ideal_limit);
      accumulator[row.status.toLowerCase()] += 1;
      return accumulator;
    },
    { budget: 0, simulatedActual: 0, idealLimit: 0, yesil: 0, sari: 0, kirmizi: 0 },
  );

  const recentEntries = snapshotEntries.slice(0, 12).map((entry) => ({
    ...entry,
    label: entry.row_label || `Satir #${entry.excel_row_number || entry.import_row_id}`,
  }));
  const alertFeed = recentAlerts.map((alert) => ({
    ...alert,
    label: alert.row_label || `Satir #${alert.import_row_id}`,
  }));
  const visualizations = buildMonthlyVisualizations({
    reportDate,
    activeRows,
    monthEntries,
  });
  visualizations.ganttDrilldown = buildGanttDrilldown({
    reportDate,
    allRows,
    allEntries: allYearEntries,
  });
  visualizations.pieDrilldownByMonth = buildPieDrilldownByMonth({
    reportDate,
    allRows,
    allEntries: allYearEntries,
  });
  visualizations.barDrilldownByMonth = buildBudgetBarDrilldownByMonth({
    reportDate,
    allRows,
    allEntries: allYearEntries,
  });

  return {
    reportDate: toISODate(reportDate),
    referenceDate,
    workdays: {
      total: statusProbe.totalWorkdays,
      passed: statusProbe.passedWorkdays,
      ratio: statusProbe.timeRatio,
    },
    formulaInfo: {
      ratioFormula: "Oran = Simule Gider / Ideal Limit x 100",
      idealLimitFormula: "Ideal Limit = Butce x (Gecen Is Gunu / Toplam Is Gunu)",
    },
    importInfo: latestBatch,
    totals,
    rows,
    recentEntries,
    recentAlerts: alertFeed,
    visualizations,
    currentMonth: {
      monthKey: buildMonthKey(reportDate),
      monthLabel: reportDate.toLocaleDateString("tr-TR", {
        month: "long",
        year: "numeric",
      }),
      hasRows: activeRows.length > 0,
      hasEntries: monthEntries.length > 0,
    },
    hasRows: allRows.length > 0,
  };
}

async function fetchImportRow(importRowId) {
  const rows = await supabaseRest("powerbi_budget_rows", {
    useServiceRole: true,
    query: {
      select: "*",
      import_row_id: `eq.${importRowId}`,
      limit: "1",
    },
  });
  return rows[0] || null;
}

async function evaluateRow(importRowId, referenceDateInput) {
  const row = await fetchImportRow(importRowId);
  if (!row) {
    throw new Error("Secilen satir bulunamadi.");
  }

  const referenceDate = parseISODate(referenceDateInput);
  if (!referenceDate) {
    throw new Error("Gecerli bir belge tarihi gonderilmedi.");
  }

  const monthStart = toISODate(startOfMonth(referenceDate));
  const referenceDateIso = toISODate(referenceDate);
  const entries = await fetchManualEntries(monthStart, referenceDateIso);
  const relatedEntries = entries.filter((entry) => entry.row_key === row.row_key);
  const actualSpent = relatedEntries.reduce((sum, entry) => sum + toNumber(entry.expense_amount), 0);
  const status = calculateBudgetStatusByReferenceDate({
    budget: row.butce,
    actualSpent,
    referenceDate,
    reportDate: referenceDate,
  });

  return {
    row,
    status,
    actualSpent,
  };
}

function buildAlertMessage({ row, status, reportDate }) {
  const ratioText = status.percentage.toFixed(1);
  const referenceDate = status.referenceDate ? toISODate(status.referenceDate) : "-";
  const rowLabel = buildRowLabel(row);
  const amountText = formatCurrency(status.actualSpent);
  const limitText = formatCurrency(status.idealLimit);
  const differenceText = formatCurrency(Math.max(status.difference, 0));
  const reportText = toISODate(reportDate);

  if (status.label === "KIRMIZI") {
    return {
      subject: `Kritik Bütçe Aşımı | ${row.proje_aciklama || rowLabel}`,
      text: [
        "KRITIK BUTCE ASIMI BILDIRIMI",
        "",
        `Ilgili Departman / Satir: ${rowLabel}`,
        `Rapor Tarihi: ${reportText}`,
        `Referans Tarihi: ${referenceDate}`,
        `Durum: KIRMIZI (%${ratioText})`,
        "",
        `Gerceklesen Toplam Harcama: ${amountText}`,
        `O Gune Kadar Tanimlanan Limit: ${limitText}`,
        `Asim Miktari: ${differenceText}`,
        "",
        "Analiz: Departman butcesi, referans tarihine kadar olan ideal butce payini asmisti. Acil aksiyon alinmasi veya ek butce onayi gerekebilir.",
      ].join("\n"),
      html: `
        <h2>KRITIK BUTCE ASIMI BILDIRIMI</h2>
        <p><strong>Ilgili Departman / Satir:</strong> ${rowLabel}</p>
        <p><strong>Rapor Tarihi:</strong> ${reportText}</p>
        <p><strong>Referans Tarihi:</strong> ${referenceDate}</p>
        <p><strong>Durum:</strong> KIRMIZI (%${ratioText})</p>
        <hr />
        <p><strong>Gerceklesen Toplam Harcama:</strong> ${amountText}</p>
        <p><strong>O Gune Kadar Tanimlanan Limit:</strong> ${limitText}</p>
        <p><strong>Asim Miktari:</strong> ${differenceText}</p>
        <p><strong>Analiz:</strong> Departman butcesi, referans tarihine kadar olan ideal butce payini asmisti. Acil aksiyon alinmasi veya ek butce onayi gerekebilir.</p>
      `,
    };
  }

  return {
    subject: `Bütçe Uyarısı | ${row.proje_aciklama || rowLabel}`,
    text: [
      "BUTCE UYARISI: Limit Yakinligi",
      "",
      `Ilgili Departman / Satir: ${rowLabel}`,
      `Rapor Tarihi: ${reportText}`,
      `Referans Tarihi: ${referenceDate}`,
      `Durum: SARI (%${ratioText})`,
      "",
      `Gerceklesen Harcama: ${amountText}`,
      `O Gune Kadar Tanimlanan Limit: ${limitText}`,
      "",
      "Analiz: Harcama hizi, ayin bu evresi icin belirlenen ideal sinirin ustune cikmak uzere. Lutfen bekleyen faturalarin ve onumuzdeki gunlerin harcama planini gozden gecirin.",
    ].join("\n"),
    html: `
      <h2>BUTCE UYARISI: Limit Yakinligi</h2>
      <p><strong>Ilgili Departman / Satir:</strong> ${rowLabel}</p>
      <p><strong>Rapor Tarihi:</strong> ${reportText}</p>
      <p><strong>Referans Tarihi:</strong> ${referenceDate}</p>
      <p><strong>Durum:</strong> SARI (%${ratioText})</p>
      <hr />
      <p><strong>Gerceklesen Harcama:</strong> ${amountText}</p>
      <p><strong>O Gune Kadar Tanimlanan Limit:</strong> ${limitText}</p>
      <p><strong>Analiz:</strong> Harcama hizi, ayin bu evresi icin belirlenen ideal sinirin ustune cikmak uzere. Lutfen bekleyen faturalarin ve onumuzdeki gunlerin harcama planini gozden gecirin.</p>
    `,
  };
}

async function sendEmail({ recipients, message }) {
  if (!env.resendApiKey || !env.alertFromEmail) {
    return { sent: false, deliveryState: "skipped_missing_mail_config" };
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: env.alertFromEmail,
      to: recipients,
      subject: message.subject,
      html: message.html,
      text: message.text,
    }),
  });

  const payload = await response.json();
  if (!response.ok) {
    const errorMessage = payload?.message || "Resend mail gonderimi basarisiz oldu.";
    if (response.status === 403 && /domain is not verified/i.test(errorMessage)) {
      throw new Error(
        "Resend gonderici domainini dogrulamamis. `ALERT_FROM_EMAIL` alaninda hotmail/gmail gibi bir adres degil, Resend'de verify ettiginiz bir domain kullanmalisiniz. Ornek: bildirim@send.sirketiniz.com. Gecici test icin `onboarding@resend.dev` kullanabilirsiniz; ancak bu adreste de sadece Resend hesabinizdaki kendi mail adresinize gonderim yapabilirsiniz.",
      );
    }
    if (response.status === 403) {
      throw new Error(`Resend 403 hatasi: ${errorMessage}`);
    }
    throw new Error(errorMessage);
  }

  return { sent: true, deliveryState: "sent", payload };
}

async function logAlertEvent({ importRowId, reportDate, status, recipients, message, deliveryState }) {
  return supabaseRest("alert_events", {
    method: "POST",
    useServiceRole: true,
    body: [
      {
        import_row_id: importRowId,
        report_date: reportDate,
        reference_date: toISODate(status.referenceDate),
        alert_level: status.label,
        ratio: Number(status.percentage.toFixed(2)),
        actual_total: Number(status.actualSpent.toFixed(2)),
        ideal_limit: Number(status.idealLimit.toFixed(2)),
        recipients,
        delivery_state: deliveryState,
        mail_subject: message.subject,
        mail_preview: message.text.split("\n").slice(0, 4).join(" "),
      },
    ],
  });
}

async function maybeSendAlert({ importRowId, reportDate, row, status }) {
  if (status.label !== "KIRMIZI") {
    return { sent: false, reason: "not_red" };
  }

  if (status.percentage < 101) {
    return { sent: false, reason: "red_but_below_101" };
  }

  const existing = await supabaseRest("alert_event_details", {
    useServiceRole: true,
    query: {
      select: "id",
      row_key: `eq.${row.row_key}`,
      report_date: `eq.${reportDate}`,
      alert_level: `eq.${status.label}`,
      limit: "1",
    },
  });

  if (existing.length > 0) {
    return { sent: false, reason: "duplicate" };
  }

  const recipients = await fetchRecipients();
  const recipientEmails = recipients.map((item) => item.email);
  const message = buildAlertMessage({ row, status, reportDate: parseISODate(reportDate) });

  if (recipientEmails.length === 0) {
    await logAlertEvent({
      importRowId,
      reportDate,
      status,
      recipients: [],
      message,
      deliveryState: "skipped_no_recipients",
    });
    return { sent: false, reason: "no_recipients" };
  }

  try {
    const mailResponse = await sendEmail({ recipients: recipientEmails, message });
    await logAlertEvent({
      importRowId,
      reportDate,
      status,
      recipients: recipientEmails,
      message,
      deliveryState: mailResponse.deliveryState,
    });
    return { sent: mailResponse.sent, reason: mailResponse.deliveryState };
  } catch (error) {
    await logAlertEvent({
      importRowId,
      reportDate,
      status,
      recipients: recipientEmails,
      message,
      deliveryState: "failed",
    });
    return { sent: false, reason: error.message };
  }
}

async function handleManualEntry(body) {
  const importRowId = Number(body.importRowId);
  const expenseAmount = Number(body.expenseAmount);
  const expenseDate = body.expenseDate;
  const notes = body.notes || "";

  if (!Number.isInteger(importRowId) || importRowId <= 0) {
    throw new Error("Gecerli bir satir secimi yapin.");
  }
  if (!Number.isFinite(expenseAmount) || expenseAmount < 0) {
    throw new Error("Gecerli bir gider tutari girin.");
  }
  if (!parseISODate(expenseDate)) {
    throw new Error("Gecerli bir belge tarihi girin.");
  }

  const row = await fetchImportRow(importRowId);
  if (!row) {
    throw new Error("Secilen satir bulunamadi.");
  }

  const expenseDateObject = parseISODate(expenseDate);
  const currentDateIso = currentLocalISODate();
  const currentDateObject = parseISODate(currentDateIso);
  if (!isWorkingDay(expenseDateObject)) {
    throw new Error("Belge tarihinda Pazar secilemez. Sadece calisma gunleri kullanilabilir.");
  }
  if (expenseDateObject.getFullYear() !== currentDateObject.getFullYear()) {
    throw new Error("Belge tarihi sadece icinde bulundugumuz yil icinden secilebilir.");
  }
  if (expenseDate >= currentDateIso) {
    throw new Error("Belge tarihi bugunden onceki bir calisma gunu olmali.");
  }
  if (!rowMatchesReportMonth(row.kisa_ay_adi, expenseDateObject)) {
    throw new Error("Belge tarihi, secilen Excel satirindaki ay ile uyusmuyor.");
  }

  await supabaseRest("manual_expense_entries", {
    method: "POST",
    useServiceRole: true,
    body: [
      {
        import_row_id: importRowId,
        expense_amount: Number(expenseAmount.toFixed(2)),
        expense_date: expenseDate,
        notes,
      },
    ],
  });

  const evaluation = await evaluateRow(importRowId, expenseDate);
  const mail = await maybeSendAlert({
    importRowId,
    reportDate: expenseDate,
    row: evaluation.row,
    status: {
      ...evaluation.status,
      actualSpent: evaluation.actualSpent,
    },
  });

  return {
    ok: true,
    rowLabel: buildRowLabel(row),
    evaluation: {
      status: evaluation.status.label,
      percentage: Number(evaluation.status.percentage.toFixed(2)),
      actualSpent: Number(evaluation.actualSpent.toFixed(2)),
      idealLimit: Number(evaluation.status.idealLimit.toFixed(2)),
      difference: Number(evaluation.status.difference.toFixed(2)),
      referenceDate: toISODate(evaluation.status.referenceDate),
    },
    mail,
  };
}

async function handleImportExcel() {
  return new Promise((resolve, reject) => {
    const child = spawn("python3", ["scripts/import_excel.py", "data.xlsx"], {
      cwd: __dirname,
      env: process.env,
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf-8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf-8");
    });
    child.on("close", (code) => {
      if (code === 0) {
        try {
          resolve(JSON.parse(stdout));
        } catch {
          resolve({ ok: true, raw: stdout });
        }
      } else {
        reject(new Error(stderr || stdout || "Excel import basarisiz oldu."));
      }
    });
  });
}

async function serveStatic(req, res) {
  const requestedPath = req.url === "/" ? "/index.html" : req.url;
  const resolved = path.join(PUBLIC_DIR, requestedPath);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    text(res, 403, "Forbidden");
    return;
  }

  try {
    const fileStats = await stat(resolved);
    if (!fileStats.isFile()) {
      text(res, 404, "Not found");
      return;
    }
    const fileBuffer = await readFile(resolved);
    const extension = path.extname(resolved);
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[extension] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(fileBuffer);
  } catch {
    text(res, 404, "Not found");
  }
}

function safeConfig() {
  const missingDatabaseConfig = getMissingConfig();
  const missingMailConfig = [];
  if (!env.resendApiKey) {
    missingMailConfig.push("RESEND_API_KEY");
  }
  if (!env.alertFromEmail) {
    missingMailConfig.push("ALERT_FROM_EMAIL");
  }

  return {
    supabaseUrl: env.supabaseUrl,
    supabaseAnonKey: env.supabaseAnonKey,
    appTimezone: env.appTimezone,
    mailConfigured: Boolean(env.resendApiKey && env.alertFromEmail),
    missingConfig: missingDatabaseConfig,
    missingMailConfig,
  };
}

export function createAppServer() {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);

      if (req.method === "GET" && url.pathname === "/api/config") {
        json(res, 200, safeConfig());
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/health") {
        json(res, 200, {
          ok: true,
          missingConfig: getMissingConfig(),
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/lookup") {
        const rows = await fetchBudgetRows();
        json(res, 200, {
          rows: rows.map((row) => ({
            import_row_id: row.import_row_id,
            excel_row_number: row.excel_row_number,
            kisa_ay_adi: row.kisa_ay_adi,
            label: buildRowLabel(row),
            butce: row.butce,
            gider: row.gider,
          })),
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/dashboard") {
        const reportDate = url.searchParams.get("reportDate") || currentLocalISODate();
        const dashboard = await buildDashboard(reportDate);
        json(res, 200, dashboard);
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/import-excel") {
        const missing = getMissingConfig();
        if (missing.length > 0) {
          json(res, 400, { ok: false, error: `Eksik ortam degiskenleri: ${missing.join(", ")}` });
          return;
        }

        const result = await handleImportExcel();
        json(res, 200, result);
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/manual-entry") {
        const missing = getMissingConfig();
        if (missing.length > 0) {
          json(res, 400, { ok: false, error: `Eksik ortam degiskenleri: ${missing.join(", ")}` });
          return;
        }

        const body = await readBody(req);
        const result = await handleManualEntry(body);
        json(res, 200, result);
        return;
      }

      await serveStatic(req, res);
    } catch (error) {
      json(res, 500, {
        ok: false,
        error: error instanceof Error ? error.message : "Bilinmeyen sunucu hatasi",
      });
    }
  });
}

if (process.argv[1] === __filename) {
  const server = createAppServer();
  server.listen(env.appPort, env.appHost, () => {
    console.log(`Dashboard hazir: http://${env.appHost}:${env.appPort}`);
  });
}
