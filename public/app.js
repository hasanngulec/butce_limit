const state = {
  config: null,
  ganttMonth: null,
  pieMonth: null,
  barMonth: null,
  barPath: [],
  barExpanded: false,
  lookupRows: [],
  dashboard: null,
  piePath: [],
  realtimeClient: null,
  realtimeChannel: null,
};

const currencyFormatter = new Intl.NumberFormat("tr-TR", {
  style: "currency",
  currency: "TRY",
  maximumFractionDigits: 2,
});

const PIE_PALETTE = [
  "#17624d",
  "#b76a1d",
  "#3b7ea1",
  "#a94442",
  "#7a5ea6",
  "#c48f18",
  "#3b8f79",
  "#d47b64",
  "#4d648d",
  "#7f8c3a",
];

const monthMap = new Map([
  ["Oca", 0],
  ["Şub", 1],
  ["Mar", 2],
  ["Nis", 3],
  ["May", 4],
  ["Haz", 5],
  ["Tem", 6],
  ["Ağu", 7],
  ["Eyl", 8],
  ["Eki", 9],
  ["Kas", 10],
  ["Ara", 11],
]);

const elements = {
  configWarning: document.querySelector("#config-warning"),
  connectionStatus: document.querySelector("#connection-status"),
  importStatus: document.querySelector("#import-status"),
  refreshButton: document.querySelector("#refresh-button"),
  importButton: document.querySelector("#import-button"),
  rowSelect: document.querySelector("#row-select"),
  manualEntryForm: document.querySelector("#manual-entry-form"),
  submitEntryButton: document.querySelector("#submit-entry-button"),
  expenseAmount: document.querySelector("#expense-amount"),
  expenseDate: document.querySelector("#expense-date"),
  entryNote: document.querySelector("#entry-note"),
  formFeedback: document.querySelector("#form-feedback"),
  recentEntries: document.querySelector("#recent-entries"),
  recentAlerts: document.querySelector("#recent-alerts"),
  dashboardBody: document.querySelector("#dashboard-body"),
  ratioExplainer: document.querySelector("#ratio-explainer"),
  tabButtons: [...document.querySelectorAll("[data-tab-target]")],
  tabPanels: [...document.querySelectorAll("[data-tab-panel]")],
  ganttChart: document.querySelector("#gantt-chart"),
  pieDrilldown: document.querySelector("#pie-drilldown"),
  barDrilldown: document.querySelector("#bar-drilldown"),
};

function todayIso() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatCurrency(value) {
  return currencyFormatter.format(Number(value || 0));
}

function formatPercent(value) {
  return `${Number(value || 0).toFixed(1)}%`;
}

function formatSignedCurrency(value) {
  const numeric = Number(value || 0);
  const absoluteText = formatCurrency(Math.abs(numeric));
  if (numeric > 0) return `+${absoluteText}`;
  if (numeric < 0) return `-${absoluteText}`;
  return absoluteText;
}

function isWorkingDay(date) {
  return date.getDay() !== 0;
}

function formatDateLabel(isoDate) {
  return new Date(`${isoDate}T12:00:00`).toLocaleDateString("tr-TR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  });
}

function badgeClass(status) {
  if (status === "KIRMIZI") return "kirmizi";
  if (status === "SARI") return "sari";
  if (status === "YESIL") return "yesil";
  return "neutral";
}

function setConnectionStatus(label, type = "neutral") {
  elements.connectionStatus.textContent = label;
  elements.connectionStatus.className = `status-chip ${type}`;
}

function setActiveTab(tabName) {
  elements.tabButtons.forEach((button) => {
    const isActive = button.dataset.tabTarget === tabName;
    button.classList.toggle("active", isActive);
  });

  elements.tabPanels.forEach((panel) => {
    const isActive = panel.dataset.tabPanel === tabName;
    panel.classList.toggle("hidden", !isActive);
    panel.classList.toggle("active", isActive);
  });
}

function getErrorMessage(error, fallback = "Beklenmeyen bir hata oluştu.") {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

function formatMailReason(reason) {
  const labels = {
    sent: "tetiklendi",
    duplicate: "daha once gonderildi",
    not_red: "gonderilmedi",
    red_but_below_101: "101 esigi bekleniyor",
    no_recipients: "alici yok",
    skipped_no_recipients: "alici yok",
    skipped_missing_mail_config: "mail ayari eksik",
  };
  return labels[reason] || reason || "gonderilmedi";
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || "Beklenmeyen bir hata oluştu.");
  }
  return payload;
}

function renderConfigWarning() {
  const missing = state.config?.missingConfig || [];
  const missingMail = state.config?.missingMailConfig || [];
  if (missing.length === 0 && missingMail.length === 0) {
    elements.configWarning.classList.add("hidden");
    return;
  }

  elements.configWarning.classList.remove("hidden");
  const parts = [];
  if (missing.length > 0) {
    parts.push(`Supabase icin eksik alanlar: ${missing.join(", ")}.`);
  }
  if (missingMail.length > 0) {
    parts.push(`Mail icin eksik alanlar: ${missingMail.join(", ")}.`);
  }

  elements.configWarning.innerHTML = `<strong>Kurulum notu:</strong> ${parts.join(" ")}`;
}

async function loadConfig() {
  state.config = await fetchJson("/api/config");
  renderConfigWarning();
}

function hasDatabaseConfig() {
  const missing = state.config?.missingConfig || [];
  return !["SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"].some((key) =>
    missing.includes(key),
  );
}

function setInterfaceDisabled(disabled) {
  elements.refreshButton.disabled = disabled;
  elements.importButton.disabled = disabled;
  elements.rowSelect.disabled = disabled;
  elements.submitEntryButton.disabled = disabled;
  elements.expenseAmount.disabled = disabled;
  elements.expenseDate.disabled = disabled;
  elements.entryNote.disabled = disabled;
}

function optionLabel(row) {
  return `${row.label} | Bütçe: ${formatCurrency(row.butce)} | Excel Gider: ${formatCurrency(row.gider)}`;
}

function currentReportDate() {
  return todayIso();
}

function yesterdayIso() {
  const today = new Date(`${currentReportDate()}T12:00:00`);
  today.setDate(today.getDate() - 1);
  return today.toISOString().slice(0, 10);
}

function pickNearestWorkingDate(preferredValue, allowedDates) {
  if (!allowedDates.length) {
    return "";
  }
  if (preferredValue && allowedDates.includes(preferredValue)) {
    return preferredValue;
  }

  if (preferredValue) {
    const preferredDate = new Date(`${preferredValue}T12:00:00`);
    while (!Number.isNaN(preferredDate.getTime()) && preferredDate.getFullYear() === new Date(`${currentReportDate()}T12:00:00`).getFullYear()) {
      const isoDate = preferredDate.toISOString().slice(0, 10);
      if (allowedDates.includes(isoDate)) {
        return isoDate;
      }
      preferredDate.setDate(preferredDate.getDate() - 1);
    }
  }

  return allowedDates[allowedDates.length - 1];
}

function renderExpenseDateOptions(preferredValue = yesterdayIso()) {
  const reportDateBase = state.dashboard?.reportDate || currentReportDate();
  const today = new Date(`${reportDateBase}T12:00:00`);
  const year = today.getFullYear();
  const cursor = new Date(year, 0, 1, 12, 0, 0);
  const lastSelectable = new Date(`${reportDateBase}T12:00:00`);
  lastSelectable.setDate(lastSelectable.getDate() - 1);
  const allowedDates = [];

  while (cursor <= lastSelectable) {
    if (isWorkingDay(cursor)) {
      allowedDates.push(cursor.toISOString().slice(0, 10));
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  if (allowedDates.length === 0) {
    elements.expenseDate.innerHTML = `<option value="">Uygun belge tarihi yok</option>`;
    elements.expenseDate.disabled = true;
    return;
  }

  const selectedValue = pickNearestWorkingDate(preferredValue, allowedDates);
  elements.expenseDate.disabled = false;
  elements.expenseDate.innerHTML = allowedDates
    .map(
      (isoDate) =>
        `<option value="${isoDate}" ${isoDate === selectedValue ? "selected" : ""}>${formatDateLabel(isoDate)}</option>`,
    )
    .join("");
}

function renderLookupOptions() {
  const selectedExpenseDate = elements.expenseDate.value || yesterdayIso();
  const selectedMonth = new Date(`${selectedExpenseDate}T12:00:00`).getMonth();

  const matchingRows = state.lookupRows.filter((row) => monthMap.get(row.kisa_ay_adi) === selectedMonth);
  if (matchingRows.length === 0) {
    elements.rowSelect.innerHTML = `<option value="">Secilen tarih icin butce satiri yok</option>`;
    elements.rowSelect.disabled = true;
    elements.submitEntryButton.disabled = true;
    elements.expenseAmount.disabled = true;
    elements.entryNote.disabled = true;
    return;
  }

  elements.rowSelect.disabled = false;
  elements.submitEntryButton.disabled = false;
  elements.expenseAmount.disabled = false;
  elements.entryNote.disabled = false;
  elements.rowSelect.innerHTML = matchingRows
    .map((row) => `<option value="${row.import_row_id}">${optionLabel(row)}</option>`)
    .join("");
}

async function loadLookupRows() {
  const payload = await fetchJson("/api/lookup");
  state.lookupRows = payload.rows || [];
  renderExpenseDateOptions(elements.expenseDate.value || yesterdayIso());
  renderLookupOptions();
}

function renderSummary(dashboard) {
  elements.importStatus.textContent = dashboard.importInfo
    ? `${dashboard.importInfo.source_file} | ${dashboard.importInfo.sheet_name} | ${dashboard.importInfo.total_rows} satır`
    : "Henüz Supabase importu görünmüyor.";
}

function renderRatioExplainer(dashboard) {
  const ratioPercent = Number((dashboard.workdays.ratio || 0) * 100).toFixed(1);
  elements.ratioExplainer.innerHTML = `
    <strong>Oran nasıl hesaplanıyor?</strong>
    <div>${dashboard.formulaInfo?.ratioFormula || "Oran = Simüle Gider / İdeal Limit x 100"}</div>
    <div>${dashboard.formulaInfo?.idealLimitFormula || "İdeal Limit = Bütçe x (Geçen İş Günü / Toplam İş Günü)"}</div>
    <div class="table-note">
      Bu ekran için referans tarihi <strong>${dashboard.referenceDate || "-"}</strong>.
      Geçen iş günü <strong>${dashboard.workdays.passed}</strong>,
      toplam iş günü <strong>${dashboard.workdays.total}</strong>,
      zaman oranı <strong>%${ratioPercent}</strong>.
    </div>
  `;
}

function renderDashboardTable(rows) {
  if (!rows.length) {
    elements.dashboardBody.innerHTML = `
      <tr>
        <td colspan="9">Seçili rapor tarihi için gösterilecek satır bulunamadı. Excel importunu yaptıktan sonra veya rapor tarihini değiştirerek yeniden deneyin.</td>
      </tr>
    `;
    return;
  }

  elements.dashboardBody.innerHTML = rows
    .map(
      (row) => `
        <tr>
          <td>
            <strong class="table-title">${row.label}</strong>
            <span class="table-note">Excel satırı: ${row.excel_row_number}</span>
          </td>
          <td>${formatCurrency(row.butce)}</td>
          <td>${formatCurrency(row.simulated_actual)}</td>
          <td>${formatCurrency(row.ideal_limit)}</td>
          <td class="${Number(row.difference) > 0 ? "delta-positive" : "delta-negative"}">${formatSignedCurrency(row.difference)}</td>
          <td>${formatPercent(row.percentage)}</td>
          <td>${row.passed_workdays}/${row.total_workdays}</td>
          <td><span class="status-chip ${badgeClass(row.status)}">${row.status}</span></td>
          <td>${row.entry_count}</td>
        </tr>
      `,
    )
    .join("");
}

function renderActivityList(container, items, renderer) {
  if (!items.length) {
    container.innerHTML = `<div class="activity-item">Henüz kayıt yok.</div>`;
    return;
  }

  container.innerHTML = items.map(renderer).join("");
}

function renderActivities(dashboard) {
  renderActivityList(
    elements.recentEntries,
    dashboard.recentEntries || [],
    (entry) => `
      <div class="activity-item">
        <strong>${entry.label}</strong>
        <div>${formatCurrency(entry.expense_amount)} | Belge tarihi: ${entry.expense_date}</div>
        <div class="table-note">Giriş zamanı: ${new Date(entry.entered_at).toLocaleString("tr-TR")}</div>
      </div>
    `,
  );

  renderActivityList(
    elements.recentAlerts,
    dashboard.recentAlerts || [],
    (alert) => `
      <div class="activity-item">
        <strong>${alert.label}</strong>
        <div>${alert.alert_level} | ${Number(alert.ratio || 0).toFixed(1)}%</div>
        <div class="table-note">${alert.created_at ? new Date(alert.created_at).toLocaleString("tr-TR") : "-"}</div>
      </div>
    `,
  );
}

function buildPieGradient(segments) {
  const total = segments.reduce((sum, segment) => sum + Number(segment.total || 0), 0);
  if (!total) {
    return "conic-gradient(rgba(23, 98, 77, 0.16) 0deg 360deg)";
  }

  let cursor = 0;
  return `conic-gradient(${segments
    .map((segment, index) => {
      const ratio = Number(segment.total || 0) / total;
      const start = cursor;
      cursor += ratio * 360;
      return `${PIE_PALETTE[index % PIE_PALETTE.length]} ${start}deg ${cursor}deg`;
    })
    .join(", ")})`;
}

function createPieNode(id, label, depth) {
  return { id, label, depth, total: 0, children: [] };
}

function buildPieTreeFromLegacy(pies) {
  if (!Array.isArray(pies) || pies.length === 0) {
    return null;
  }

  const root = createPieNode("root", "Tum giderler", 0);
  const rootByPath = new Map([["", root]]);
  root.total = Number(pies[0]?.total || 0);

  for (const pie of pies) {
    for (const segment of pie.segments || []) {
      const parts = String(segment.label || "")
        .split(" > ")
        .map((part) => part.trim())
        .filter(Boolean);
      let pathKey = "";
      let parent = root;

      parts.forEach((part, index) => {
        pathKey = pathKey ? `${pathKey}>${part}` : part;
        if (!rootByPath.has(pathKey)) {
          const node = createPieNode(`legacy__${pathKey}`, part, index + 1);
          parent.children.push(node);
          rootByPath.set(pathKey, node);
        }
        parent = rootByPath.get(pathKey);
      });

      if (parent) {
        parent.total = Math.max(parent.total, Number(segment.value || 0));
      }
    }
  }

  return root;
}

function pieLevelName(depth) {
  if (depth === 0) return "Sutun A";
  if (depth === 1) return "Sutun B";
  if (depth === 2) return "Sutun C";
  return "Sutun D";
}

function getPieNodeByPath(root, path) {
  let current = root;
  const resolvedPath = [];

  for (const nodeId of path) {
    const next = current?.children?.find((child) => child.id === nodeId);
    if (!next) {
      break;
    }
    resolvedPath.push(nodeId);
    current = next;
  }

  return { node: current || root, resolvedPath };
}

function buildPieBreadcrumb(root, path) {
  const crumbs = [{ id: "root", label: root.label }];
  let current = root;
  for (const nodeId of path) {
    const next = current?.children?.find((child) => child.id === nodeId);
    if (!next) {
      break;
    }
    crumbs.push({ id: next.id, label: next.label });
    current = next;
  }
  return crumbs;
}

function renderGanttMonthDetail(timeline) {
  if (!timeline?.days?.length) {
    elements.ganttChart.innerHTML = `<div class="empty-state">Bu ay icin gorsellestirilecek gun bulunmadi.</div>`;
    return;
  }

  const legend = `
    <div class="gantt-legend">
      <span><i class="legend-dot yesil"></i> Yesil</span>
      <span><i class="legend-dot sari"></i> Sari</span>
      <span><i class="legend-dot kirmizi"></i> Kirmizi</span>
      <span><i class="legend-dot bos"></i> Veri yok</span>
    </div>
  `;

  const cells = timeline.days
    .map((day) => {
      const weekday = new Date(`${day.iso_date}T12:00:00`).toLocaleDateString("tr-TR", { weekday: "short" });
      const status = day.status?.label || "";
      const classes = ["gantt-day"];

      if (!day.is_working_day) {
        classes.push("offday");
      } else if (!day.has_entry) {
        classes.push("empty");
      } else {
        classes.push(status.toLowerCase());
      }

      const summary = day.has_entry
        ? `${formatCurrency(day.daily_amount)} | Kumulatif: ${formatCurrency(day.cumulative_actual)} | ${status} (%${Number(day.status?.percentage || 0).toFixed(1)})`
        : day.is_working_day
          ? "Bu gun veri girilmedi."
          : "Pazar";

      return `
        <div class="${classes.join(" ")}" title="${summary}">
          <div class="gantt-day-number">${day.day}</div>
          <div class="gantt-day-weekday">${weekday}</div>
          <div class="gantt-day-fill">${day.has_entry ? status : ""}</div>
        </div>
      `;
    })
    .join("");

  elements.ganttChart.innerHTML = `
    <div class="pie-breadcrumbs">
      <button type="button" class="pie-crumb" data-gantt-home>Tum aylar</button>
      <button type="button" class="pie-crumb active" disabled>${timeline.monthLabel}</button>
    </div>
    <div class="gantt-header">
      <strong>${timeline.monthLabel}</strong>
      <span class="table-note">${timeline.entryDayCount} gunde veri var.</span>
    </div>
    ${legend}
    <div class="gantt-grid">${cells}</div>
  `;

  elements.ganttChart.querySelector("[data-gantt-home]")?.addEventListener("click", () => {
    state.ganttMonth = null;
    state.piePath = [];
    state.barPath = [];
    renderGanttDrilldown(state.dashboard?.visualizations?.ganttDrilldown);
    renderPieDrilldown(normalizePieTree(getPieTree(state.dashboard)));
    renderBudgetBarDrilldown(normalizeBarTree(getBarTree(state.dashboard)));
  });
}

function renderGanttOverview(ganttDrilldown) {
  const months = ganttDrilldown?.overview || [];
  if (!months.length) {
    elements.ganttChart.innerHTML = `<div class="empty-state">Aylik gantt verisi bulunmadi.</div>`;
    return;
  }

  const currentMonthInfo = state.dashboard?.currentMonth;
  const currentMonthMessage =
    currentMonthInfo && !currentMonthInfo.hasRows
      ? `<div class="empty-state compact">${currentMonthInfo.monthLabel} ayina ait veri bulunamadi. Asagida mevcut aylarin genel gorunumu yer aliyor.</div>`
      : "";

  elements.ganttChart.innerHTML = `
    <div class="gantt-header">
      <strong>Aylik genel gorunum</strong>
      <span class="table-note">Bir aya tiklayarak gunluk detayina inebilirsiniz.</span>
    </div>
    ${currentMonthMessage}
    <div class="gantt-month-grid">
      ${months
        .map(
          (month) => `
            <button type="button" class="gantt-month-card" data-gantt-month="${month.monthKey}">
              <div class="gantt-month-top">
                <strong>${month.monthLabel}</strong>
                <span class="status-chip ${badgeClass(month.status)}">${month.status === "BOS" ? "VERI YOK" : month.status}</span>
              </div>
              <div class="gantt-month-metrics">
                <span>Aylik butce: ${formatCurrency(month.totalBudget)}</span>
                <span>Giren gider: ${formatCurrency(month.actualSpent)}</span>
                <span>Yesil gun: ${month.dailyCounts?.yesil || 0}</span>
                <span>Sari gun: ${month.dailyCounts?.sari || 0}</span>
                <span>Kirmizi gun: ${month.dailyCounts?.kirmizi || 0}</span>
              </div>
            </button>
          `,
        )
        .join("")}
    </div>
  `;

  elements.ganttChart.querySelectorAll("[data-gantt-month]").forEach((button) => {
    button.addEventListener("click", () => {
      state.ganttMonth = button.dataset.ganttMonth;
      state.pieMonth = state.ganttMonth;
      state.barMonth = state.ganttMonth;
      state.piePath = [];
      state.barPath = [];
      state.barExpanded = false;
      renderGanttDrilldown(ganttDrilldown);
      renderPieDrilldown(normalizePieTree(getPieTree(state.dashboard)));
      renderBudgetBarDrilldown(normalizeBarTree(getBarTree(state.dashboard)));
    });
  });
}

function renderGanttDrilldown(ganttDrilldown) {
  const selectedMonth = state.ganttMonth;
  if (!selectedMonth || !ganttDrilldown?.months?.[selectedMonth]) {
    state.ganttMonth = null;
    renderGanttOverview(ganttDrilldown);
    return;
  }

  renderGanttMonthDetail(ganttDrilldown.months[selectedMonth]);
}

function getGanttDrilldown(dashboard) {
  if (dashboard.visualizations?.ganttDrilldown) {
    return dashboard.visualizations.ganttDrilldown;
  }

  const timeline = dashboard.visualizations?.timeline;
  if (!timeline) {
    return null;
  }

  const monthKey = String(dashboard.reportDate || "").slice(0, 7);
  const status = Number(dashboard.totals?.kirmizi || 0) > 0 ? "KIRMIZI" : Number(dashboard.totals?.sari || 0) > 0 ? "SARI" : timeline.entryDayCount > 0 ? "YESIL" : "BOS";
  return {
    overview: [
      {
        monthKey,
        monthLabel: timeline.monthLabel,
        entryDayCount: timeline.entryDayCount,
        totalBudget: Number(dashboard.totals?.budget || 0),
        actualSpent: Number(dashboard.totals?.simulatedActual || 0),
        percentage: Number(dashboard.rows?.[0]?.percentage || 0),
        status,
      },
    ],
    months: {
      [monthKey]: {
        ...timeline,
        monthKey,
      },
    },
  };
}

function getPieMonthOptions(dashboard) {
  const byMonth = dashboard.visualizations?.pieDrilldownByMonth || null;
  const overview = dashboard.visualizations?.ganttDrilldown?.overview || [];

  return overview
    .map((month) => ({
      monthKey: month.monthKey,
      monthLabel: month.monthLabel,
      total: Number(byMonth?.[month.monthKey]?.total || 0),
    }))
    .filter((month) => month.total > 0);
}

function resolveActivePieMonth(dashboard, monthOptions = getPieMonthOptions(dashboard)) {
  const preferredKeys = [state.pieMonth, state.ganttMonth, dashboard.currentMonth?.monthKey].filter(Boolean);
  for (const monthKey of preferredKeys) {
    if (monthOptions.some((item) => item.monthKey === monthKey)) {
      return monthKey;
    }
  }
  return monthOptions[0]?.monthKey || null;
}

function getPieTree(dashboard) {
  const byMonth = dashboard.visualizations?.pieDrilldownByMonth || null;
  const monthOptions = getPieMonthOptions(dashboard);
  const selectedMonthKey = resolveActivePieMonth(dashboard, monthOptions);

  if (selectedMonthKey && byMonth?.[selectedMonthKey]) {
    state.pieMonth = selectedMonthKey;
    return byMonth[selectedMonthKey];
  }

  state.pieMonth = null;
  return dashboard.visualizations?.pieDrilldown || buildPieTreeFromLegacy(dashboard.visualizations?.pies);
}

function getBarMonthOptions(dashboard) {
  const overview = dashboard.visualizations?.ganttDrilldown?.overview || [];
  return overview.map((month) => ({
    monthKey: month.monthKey,
    monthLabel: month.monthLabel,
    budget: Number(month.totalBudget || 0),
    actual: Number(month.actualSpent || 0),
  }));
}

function resolveActiveBarMonth(dashboard, monthOptions = getBarMonthOptions(dashboard)) {
  const preferredKeys = [state.barMonth, state.ganttMonth, dashboard.currentMonth?.monthKey].filter(Boolean);
  for (const monthKey of preferredKeys) {
    if (monthOptions.some((item) => item.monthKey === monthKey)) {
      return monthKey;
    }
  }
  return monthOptions[0]?.monthKey || null;
}

function getBarTree(dashboard) {
  const byMonth = dashboard.visualizations?.barDrilldownByMonth || null;
  const monthOptions = getBarMonthOptions(dashboard);
  const selectedMonthKey = resolveActiveBarMonth(dashboard, monthOptions);

  if (selectedMonthKey && byMonth?.[selectedMonthKey]) {
    state.barMonth = selectedMonthKey;
    return byMonth[selectedMonthKey];
  }

  state.barMonth = null;
  return dashboard.visualizations?.barDrilldown || null;
}

function normalizePieTree(node) {
  if (!node) {
    return null;
  }
  return {
    ...node,
    total: Number(node.total || 0),
    children: (node.children || []).map((child) => normalizePieTree(child)),
  };
}

function normalizeBarTree(node) {
  if (!node) {
    return null;
  }

  return {
    ...node,
    budget: Number(node.budget || 0),
    actual: Number(node.actual || 0),
    children: (node.children || []).map((child) => normalizeBarTree(child)),
  };
}

function renderPieDrilldown(tree) {
  const monthOptions = getPieMonthOptions(state.dashboard);
  const selectedMonthKey = resolveActivePieMonth(state.dashboard, monthOptions);
  const selectedMonthLabel =
    state.dashboard?.visualizations?.ganttDrilldown?.months?.[selectedMonthKey]?.monthLabel ||
    monthOptions.find((item) => item.monthKey === selectedMonthKey)?.monthLabel ||
    state.dashboard?.currentMonth?.monthLabel;

  state.pieMonth = selectedMonthKey;

  const monthSelector =
    monthOptions.length > 0
      ? `
        <div class="pie-month-selector">
          ${monthOptions
            .map(
              (month) => `
                <button
                  type="button"
                  class="pie-month-chip ${month.monthKey === selectedMonthKey ? "active" : ""}"
                  data-pie-month="${month.monthKey}"
                >
                  ${month.monthLabel}
                </button>
              `,
            )
            .join("")}
        </div>
      `
      : "";

  if (!tree || Number(tree.total || 0) <= 0) {
    const emptyMessage = selectedMonthLabel
      ? `${selectedMonthLabel} ayina ait pie grafik verisi bulunamadi.`
      : "Pie grafik verisi bulunamadi.";
    elements.pieDrilldown.innerHTML = `${monthSelector}<div class="empty-state">${emptyMessage}</div>`;
    elements.pieDrilldown.querySelectorAll("[data-pie-month]").forEach((button) => {
      button.addEventListener("click", () => {
        state.pieMonth = button.dataset.pieMonth;
        state.piePath = [];
        renderPieDrilldown(normalizePieTree(getPieTree(state.dashboard)));
      });
    });
    return;
  }

  const { node, resolvedPath } = getPieNodeByPath(tree, state.piePath);
  state.piePath = resolvedPath;

  const children = node.children || [];
  const total = children.reduce((sum, child) => sum + Number(child.total || 0), 0);
  const gradient = buildPieGradient(children);
  const breadcrumbs = buildPieBreadcrumb(tree, resolvedPath);
  const levelTitle = `${pieLevelName(node.depth)} dagilimi`;
  const nextLevelName = pieLevelName(node.depth + 1);
  const hasDrilldown = children.some((child) => (child.children || []).length > 0);

  const legendItems =
    children.length > 0
      ? children
          .map((segment, index) => {
            const ratio = total > 0 ? (Number(segment.total || 0) / total) * 100 : 0;
            const canDrill = (segment.children || []).length > 0;
            const color = PIE_PALETTE[index % PIE_PALETTE.length];
            return `
              <button
                type="button"
                class="pie-legend-item ${canDrill ? "interactive" : ""}"
                data-pie-node-id="${segment.id}"
                ${canDrill ? "" : "disabled"}
              >
                <div>
                  <strong><i class="pie-swatch" style="background:${color}"></i>${segment.label}</strong>
                  <span>${formatPercent(ratio)}</span>
                </div>
                <span>${formatCurrency(segment.total)}</span>
              </button>
            `;
          })
          .join("")
      : `<div class="empty-state compact">Bu seviyede daha alt kirilim yok.</div>`;

  elements.pieDrilldown.innerHTML = `
    ${monthSelector}
    <div class="pie-breadcrumbs">
      ${breadcrumbs
        .map((crumb, index) => {
          const label = index === 0 ? "Tum giderler" : crumb.label;
          const buttonAttributes =
            index === breadcrumbs.length - 1
              ? 'type="button" class="pie-crumb active" disabled'
              : `type="button" class="pie-crumb" data-pie-crumb-index="${index}"`;
          return `<button ${buttonAttributes}>${label}</button>`;
        })
        .join("")}
    </div>
    <div class="pie-summary-line">
      <strong>${levelTitle}</strong>
      <span class="table-note">
        ${selectedMonthLabel ? `${selectedMonthLabel} verisi uzerinden gosteriliyor. ` : ""}${node.depth === 0 ? "Ilk gorunumde Sutun A unique degerleri listelenir." : `${node.label} secildi. ${children.length > 0 ? nextLevelName : "Alt seviye"} gorunumu acik.`}
      </span>
    </div>
    <div class="pie-layout single">
      <div class="pie-graphic large" style="background:${gradient}">
        <div class="pie-hole">
          <strong>${formatCurrency(node.depth === 0 ? tree.total : node.total)}</strong>
          <span>${node.depth === 0 ? "Toplam gider" : node.label}</span>
        </div>
      </div>
      <div class="pie-side">
        <div class="pie-guide">
          ${hasDrilldown ? `Bir kategoriye tiklayarak ${nextLevelName} seviyesine inebilirsiniz.` : "Bu seviye son kirilim. Breadcrumb ile ust seviyeye donebilirsiniz."}
        </div>
        <div class="pie-legend">${legendItems}</div>
      </div>
    </div>
  `;

  elements.pieDrilldown.querySelectorAll("[data-pie-node-id]").forEach((button) => {
    button.addEventListener("click", () => {
      state.piePath = [...resolvedPath, button.dataset.pieNodeId];
      renderPieDrilldown(tree);
    });
  });

  elements.pieDrilldown.querySelectorAll("[data-pie-month]").forEach((button) => {
    button.addEventListener("click", () => {
      state.pieMonth = button.dataset.pieMonth;
      state.piePath = [];
      renderPieDrilldown(normalizePieTree(getPieTree(state.dashboard)));
    });
  });

  elements.pieDrilldown.querySelectorAll("[data-pie-crumb-index]").forEach((button) => {
    button.addEventListener("click", () => {
      const index = Number(button.dataset.pieCrumbIndex || 0);
      state.piePath = resolvedPath.slice(0, Math.max(index, 0));
      renderPieDrilldown(tree);
    });
  });
}

function barStatus(actual, budget) {
  if (actual > budget) {
    return { label: "BUTCE ASILDI", chip: "kirmizi" };
  }
  if (actual > 0) {
    return { label: "Butce icinde", chip: "yesil" };
  }
  return { label: "Harcama yok", chip: "neutral" };
}

function axisTickValues(maxScale) {
  if (maxScale <= 0) {
    return [0, 0, 0, 0, 0];
  }
  return [0, 0.25, 0.5, 0.75, 1].map((ratio) => maxScale * ratio);
}

function barSeriesWidth(value, maxScale) {
  if (maxScale <= 0) {
    return 0;
  }
  return (value / maxScale) * 100;
}

function renderBudgetBarDrilldown(tree) {
  const monthOptions = getBarMonthOptions(state.dashboard);
  const selectedMonthKey = resolveActiveBarMonth(state.dashboard, monthOptions);
  const selectedMonthLabel =
    state.dashboard?.visualizations?.ganttDrilldown?.months?.[selectedMonthKey]?.monthLabel ||
    monthOptions.find((item) => item.monthKey === selectedMonthKey)?.monthLabel ||
    state.dashboard?.currentMonth?.monthLabel ||
    "Secili ay";

  state.barMonth = selectedMonthKey;

  const monthSelector =
    monthOptions.length > 0
      ? `
        <div class="pie-month-selector">
          ${monthOptions
            .map(
              (month) => `
                <button
                  type="button"
                  class="pie-month-chip ${month.monthKey === selectedMonthKey ? "active" : ""}"
                  data-bar-month="${month.monthKey}"
                >
                  ${month.monthLabel}
                </button>
              `,
            )
            .join("")}
        </div>
      `
      : "";

  if (!tree || Number(tree.budget || 0) <= 0) {
    elements.barDrilldown.innerHTML = `${monthSelector}<div class="empty-state">${selectedMonthLabel} icin butce / gider verisi bulunamadi.</div>`;
    elements.barDrilldown.querySelectorAll("[data-bar-month]").forEach((button) => {
      button.addEventListener("click", () => {
        state.barMonth = button.dataset.barMonth;
        state.barPath = [];
        state.barExpanded = false;
        renderBudgetBarDrilldown(normalizeBarTree(getBarTree(state.dashboard)));
      });
    });
    return;
  }

  const { node, resolvedPath } = getPieNodeByPath(tree, state.barPath);
  state.barPath = resolvedPath;

  const summaryBudget = Number(tree.budget || 0);
  const summaryActual = Number(tree.actual || 0);
  const summaryRatio = summaryBudget > 0 ? (summaryActual / summaryBudget) * 100 : 0;
  const children = node.children || [];
  const breadcrumbs = buildPieBreadcrumb(tree, resolvedPath);
  const nextLevelName = pieLevelName(node.depth + 1);
  const maxScale = Math.max(
    ...children.flatMap((child) => [Number(child.budget || 0), Number(child.actual || 0)]),
    0,
  );
  const ticks = axisTickValues(maxScale);

  const rowsMarkup =
    children.length > 0
      ? children
          .map((child) => {
            const childBudget = Number(child.budget || 0);
            const childActual = Number(child.actual || 0);
            const childRatio = childBudget > 0 ? (childActual / childBudget) * 100 : 0;
            const canDrill = (child.children || []).length > 0;
            const childStatus = barStatus(childActual, childBudget);
            const budgetHeight = barSeriesWidth(childBudget, maxScale);
            const actualHeight = barSeriesWidth(childActual, maxScale);
            return `
              <button
                type="button"
                class="column-chart-group ${canDrill ? "interactive" : ""}"
                data-bar-node-id="${child.id}"
                ${canDrill ? "" : "disabled"}
                title="${child.label} | Bütçe: ${formatCurrency(childBudget)} | Gider: ${formatCurrency(childActual)} | Oran: ${formatPercent(childRatio)}"
              >
                <div class="column-chart-bars">
                  <span class="column-bar budget" style="height:${budgetHeight}%;"></span>
                  <span class="column-bar actual ${childActual > childBudget ? "over-budget" : ""}" style="height:${actualHeight}%;"></span>
                </div>
                <div class="column-chart-label">
                  <strong>${child.label}</strong>
                </div>
                <div class="column-chart-values">
                  <span class="column-chart-value budget">${formatCurrency(childBudget)}</span>
                  <span class="column-chart-value actual">${formatCurrency(childActual)}</span>
                  <span class="status-chip ${childStatus.chip}">${formatPercent(childRatio)}</span>
                </div>
              </button>
            `;
          })
          .join("")
      : `<div class="empty-state compact">Bu seviyede daha alt kirilim yok.</div>`;

  elements.barDrilldown.innerHTML = `
    ${monthSelector}
    <div class="bar-summary-grid">
      <button type="button" class="bar-summary-box interactive" data-bar-toggle>
        <div class="bar-summary-box-title">Toplam Gerceklesen</div>
        <strong>${formatCurrency(summaryActual)}</strong>
        <span class="table-note">${selectedMonthLabel} | Grafiği aç</span>
      </button>
      <div class="bar-summary-box">
        <div class="bar-summary-box-title">Toplam Butce</div>
        <strong>${formatCurrency(summaryBudget)}</strong>
        <span class="table-note">Oran: ${formatPercent(summaryRatio)}</span>
      </div>
    </div>
    ${
      state.barExpanded
        ? `
          <div class="pie-breadcrumbs">
            ${breadcrumbs
              .map((crumb, index) => {
                const label = index === 0 ? "Tum giderler" : crumb.label;
                const buttonAttributes =
                  index === breadcrumbs.length - 1
                    ? 'type="button" class="pie-crumb active" disabled'
                    : `type="button" class="pie-crumb" data-bar-crumb-index="${index}"`;
                return `<button ${buttonAttributes}>${label}</button>`;
              })
              .join("")}
          </div>
          <div class="pie-summary-line">
            <strong>${pieLevelName(node.depth)} gruplari — Gerceklesen vs Butce (TL)</strong>
            <span class="table-note">
              ${node.depth === 0 ? "İlk görünümde Sütun A unique değerleri listelenir." : `${node.label} seçildi. ${children.length > 0 ? nextLevelName : "Alt seviye"} görünümü açık.`}
            </span>
          </div>
          <div class="column-chart-legend">
            <span><i class="column-chart-dot budget"></i>O unique için ayrılan bütçe</span>
            <span><i class="column-chart-dot actual"></i>O unique değer için gider</span>
          </div>
          <div class="column-chart-shell">
            <div class="column-chart-y-axis">
              <span>${formatCurrency(ticks[4])}</span>
              <span>${formatCurrency(ticks[3])}</span>
              <span>${formatCurrency(ticks[2])}</span>
              <span>${formatCurrency(ticks[1])}</span>
              <span>${formatCurrency(ticks[0])}</span>
            </div>
            <div class="column-chart-plot">
              <div class="column-chart-guides"></div>
              ${rowsMarkup}
            </div>
          </div>
        `
        : `<div class="bar-summary-note">Seçilen ay için toplam gerçekleşene tıklayarak alt kırılım grafiğini açabilirsiniz.</div>`
    }
  `;

  elements.barDrilldown.querySelector("[data-bar-toggle]")?.addEventListener("click", () => {
    state.barExpanded = !state.barExpanded;
    renderBudgetBarDrilldown(normalizeBarTree(getBarTree(state.dashboard)));
  });

  elements.barDrilldown.querySelectorAll("[data-bar-month]").forEach((button) => {
    button.addEventListener("click", () => {
      state.barMonth = button.dataset.barMonth;
      state.barPath = [];
      state.barExpanded = false;
      renderBudgetBarDrilldown(normalizeBarTree(getBarTree(state.dashboard)));
    });
  });

  elements.barDrilldown.querySelectorAll("[data-bar-node-id]").forEach((button) => {
    button.addEventListener("click", () => {
      state.barPath = [...resolvedPath, button.dataset.barNodeId];
      state.barExpanded = true;
      renderBudgetBarDrilldown(normalizeBarTree(getBarTree(state.dashboard)));
    });
  });

  elements.barDrilldown.querySelectorAll("[data-bar-crumb-index]").forEach((button) => {
    button.addEventListener("click", () => {
      const index = Number(button.dataset.barCrumbIndex || 0);
      state.barPath = resolvedPath.slice(0, Math.max(index, 0));
      state.barExpanded = true;
      renderBudgetBarDrilldown(normalizeBarTree(getBarTree(state.dashboard)));
    });
  });
}

function renderVisualizations(dashboard) {
  renderGanttDrilldown(getGanttDrilldown(dashboard));
  renderPieDrilldown(normalizePieTree(getPieTree(dashboard)));
  renderBudgetBarDrilldown(normalizeBarTree(getBarTree(dashboard)));
}

async function loadDashboard({ silent = false } = {}) {
  if (!silent) {
    setConnectionStatus("Dashboard yenileniyor", "neutral");
  }

  try {
    const dashboard = await fetchJson("/api/dashboard");
    state.dashboard = dashboard;
    renderExpenseDateOptions(elements.expenseDate.value || yesterdayIso());
    renderLookupOptions();
    renderSummary(dashboard);
    renderRatioExplainer(dashboard);
    renderDashboardTable(dashboard.rows || []);
    renderActivities(dashboard);
    renderVisualizations(dashboard);
    setConnectionStatus("Canlı bağlantı aktif", "yesil");
    return dashboard;
  } catch (error) {
    setConnectionStatus("Dashboard hatasi", "kirmizi");
    throw error;
  }
}

async function handleImportExcel() {
  elements.importButton.disabled = true;
  elements.importButton.textContent = "Aktarılıyor...";
  try {
    const result = await fetchJson("/api/import-excel", { method: "POST" });
    const totalRows = (result.sheets || []).reduce((sum, sheet) => sum + Number(sheet.rows_imported || 0), 0);
    elements.importStatus.textContent = `${result.file} | ${(result.sheets || []).length} sheet | ${totalRows} satır`;
    elements.formFeedback.textContent = `${result.file} Supabase'e aktarıldı.`;
    state.ganttMonth = null;
    state.pieMonth = null;
    state.barMonth = null;
    state.piePath = [];
    state.barPath = [];
    try {
      await loadLookupRows();
      await loadDashboard();
    } catch (error) {
      elements.formFeedback.textContent = `${result.file} Supabase'e aktarıldı fakat dashboard verisi okunamadı: ${getErrorMessage(error)}`;
    }
  } catch (error) {
    elements.formFeedback.textContent = getErrorMessage(error);
  } finally {
    elements.importButton.disabled = false;
    elements.importButton.textContent = "Excel'i Supabase'e aktar";
  }
}

async function handleManualEntry(event) {
  event.preventDefault();
  elements.formFeedback.textContent = "Kayıt gönderiliyor...";

  try {
    const payload = {
      importRowId: Number(elements.rowSelect.value),
      expenseAmount: Number(elements.expenseAmount.value),
      expenseDate: elements.expenseDate.value,
      notes: elements.entryNote.value.trim(),
    };

    const result = await fetchJson("/api/manual-entry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    elements.formFeedback.textContent = `${result.rowLabel} icin kayit olustu. Durum: ${result.evaluation.status} (%${result.evaluation.percentage.toFixed(1)}). Mail: ${formatMailReason(result.mail.reason)}`;
    elements.expenseAmount.value = "";
    elements.entryNote.value = "";
    renderExpenseDateOptions(elements.expenseDate.value);
    renderLookupOptions();
    try {
      await loadDashboard({ silent: true });
    } catch (error) {
      elements.formFeedback.textContent = `${elements.formFeedback.textContent} Dashboard yenilenemedi: ${getErrorMessage(error)}`;
    }
  } catch (error) {
    elements.formFeedback.textContent = getErrorMessage(error);
  }
}

async function setupRealtime() {
  if (!state.config?.supabaseUrl || !state.config?.supabaseAnonKey) {
    setConnectionStatus("Canlı bağlantı kapalı", "neutral");
    return;
  }

  try {
    const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2");
    state.realtimeClient = createClient(state.config.supabaseUrl, state.config.supabaseAnonKey);
    state.realtimeChannel = state.realtimeClient
      .channel("ews-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "manual_expense_entries" }, async () => {
        try {
          await loadDashboard({ silent: true });
        } catch {}
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "powerbi_import_batches" }, async () => {
        try {
          await loadLookupRows();
          await loadDashboard({ silent: true });
        } catch {}
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "alert_events" }, async () => {
        try {
          await loadDashboard({ silent: true });
        } catch {}
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setConnectionStatus("Canlı bağlantı aktif", "yesil");
        }
      });
  } catch (error) {
    setConnectionStatus("Canlı bağlantı kurulamadı", "sari");
  }
}

async function bootstrap() {
  renderExpenseDateOptions(yesterdayIso());
  setActiveTab("visuals");
  elements.refreshButton.addEventListener("click", async () => {
    try {
      await loadDashboard();
    } catch (error) {
      elements.formFeedback.textContent = `Dashboard verisi okunamadı: ${getErrorMessage(error)}`;
    }
  });
  elements.importButton.addEventListener("click", async () => {
    await handleImportExcel();
  });
  elements.expenseDate.addEventListener("change", () => {
    renderLookupOptions();
  });
  elements.manualEntryForm.addEventListener("submit", handleManualEntry);
  elements.tabButtons.forEach((button) => {
    button.addEventListener("click", () => {
      setActiveTab(button.dataset.tabTarget);
    });
  });

  await loadConfig();
  if (!hasDatabaseConfig()) {
    setInterfaceDisabled(true);
    setConnectionStatus("Supabase ayarlari bekleniyor", "neutral");
    return;
  }

  setInterfaceDisabled(false);
  await loadLookupRows();
  await loadDashboard();
  await setupRealtime();
}

bootstrap().catch((error) => {
  setConnectionStatus("Kurulum hatası", "kirmizi");
  elements.formFeedback.textContent = error.message;
});
