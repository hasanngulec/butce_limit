const MONTHS = [
  "Oca",
  "Şub",
  "Mar",
  "Nis",
  "May",
  "Haz",
  "Tem",
  "Ağu",
  "Eyl",
  "Eki",
  "Kas",
  "Ara",
];

const MONTH_LOOKUP = new Map([
  ["oca", 0],
  ["ocak", 0],
  ["şub", 1],
  ["sub", 1],
  ["şubat", 1],
  ["subat", 1],
  ["mar", 2],
  ["mart", 2],
  ["nis", 3],
  ["nisan", 3],
  ["may", 4],
  ["mayis", 4],
  ["mayıs", 4],
  ["haz", 5],
  ["haziran", 5],
  ["tem", 6],
  ["temmuz", 6],
  ["ağu", 7],
  ["agu", 7],
  ["ağustos", 7],
  ["agustos", 7],
  ["eyl", 8],
  ["eylul", 8],
  ["eylül", 8],
  ["eki", 9],
  ["ekim", 9],
  ["kas", 10],
  ["kasım", 10],
  ["kasim", 10],
  ["ara", 11],
  ["aralık", 11],
  ["aralik", 11],
]);

export function parseISODate(value) {
  if (!value) {
    return null;
  }

  const parsed = new Date(`${value}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed;
}

export function toISODate(date) {
  if (!date) {
    return null;
  }

  return date.toISOString().slice(0, 10);
}

export function isWorkingDay(date) {
  return Boolean(date) && date.getDay() !== 0;
}

export function getMonthIndex(value) {
  if (typeof value !== "string") {
    return null;
  }

  return MONTH_LOOKUP.get(value.trim().toLocaleLowerCase("tr-TR")) ?? null;
}

export function monthLabelFromDate(date) {
  return MONTHS[date.getMonth()];
}

export function rowMatchesReportMonth(rowMonthLabel, reportDate) {
  const rowMonthIndex = getMonthIndex(rowMonthLabel);
  if (rowMonthIndex === null || !reportDate) {
    return false;
  }

  return rowMonthIndex === reportDate.getMonth();
}

export function startOfMonth(date) {
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), 1, 12, 0, 0));
}

export function endOfMonth(date) {
  return new Date(Date.UTC(date.getFullYear(), date.getMonth() + 1, 0, 12, 0, 0));
}

export function previousWorkingDate(reportDate) {
  const cursor = new Date(Date.UTC(reportDate.getFullYear(), reportDate.getMonth(), reportDate.getDate(), 12, 0, 0));
  cursor.setUTCDate(cursor.getUTCDate() - 1);

  while (cursor.getUTCDay() === 0) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  if (cursor.getUTCMonth() !== reportDate.getMonth() || cursor.getUTCFullYear() !== reportDate.getFullYear()) {
    return null;
  }

  return cursor;
}

export function countWorkingDaysInMonth(date) {
  const lastDay = endOfMonth(date);
  let count = 0;

  for (let day = 1; day <= lastDay.getUTCDate(); day += 1) {
    const cursor = new Date(Date.UTC(date.getFullYear(), date.getMonth(), day, 12, 0, 0));
    if (cursor.getUTCDay() !== 0) {
      count += 1;
    }
  }

  return count;
}

export function countWorkingDaysUntil(referenceDate) {
  if (!referenceDate) {
    return 0;
  }

  let count = 0;
  for (let day = 1; day <= referenceDate.getUTCDate(); day += 1) {
    const cursor = new Date(
      Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), day, 12, 0, 0),
    );
    if (cursor.getUTCDay() !== 0) {
      count += 1;
    }
  }

  return count;
}

export function toNumber(value) {
  if (value === null || value === undefined || value === "") {
    return 0;
  }

  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

export function calculateBudgetStatus({ budget, actualSpent, reportDate }) {
  const referenceDate = reportDate ? previousWorkingDate(reportDate) : null;
  return calculateBudgetStatusByReferenceDate({
    budget,
    actualSpent,
    referenceDate,
    reportDate,
  });
}

export function calculateBudgetStatusByReferenceDate({ budget, actualSpent, referenceDate, reportDate = null }) {
  const numericBudget = toNumber(budget);
  const numericActual = toNumber(actualSpent);
  const workdayBase = referenceDate || reportDate;
  const totalWorkdays = workdayBase ? countWorkingDaysInMonth(workdayBase) : 0;
  const passedWorkdays = referenceDate ? countWorkingDaysUntil(referenceDate) : 0;
  const timeRatio = totalWorkdays > 0 ? passedWorkdays / totalWorkdays : 0;
  const idealLimit = numericBudget * timeRatio;
  const percentage = idealLimit > 0 ? (numericActual / idealLimit) * 100 : 0;
  const difference = numericActual - idealLimit;

  let label = "YESIL";
  if (percentage > 100) {
    label = "KIRMIZI";
  } else if (percentage >= 85) {
    label = "SARI";
  }

  return {
    referenceDate,
    totalWorkdays,
    passedWorkdays,
    timeRatio,
    idealLimit,
    actualSpent: numericActual,
    percentage,
    difference,
    label,
  };
}

export function buildRowLabel(row) {
  return [
    row.muhasebe_alt_grup_1,
    row.muhasebe_alt_grup_2,
    row.muhasebe_alt_grup_3,
    row.proje_aciklama,
    row.kisa_ay_adi,
  ]
    .filter(Boolean)
    .join(" / ");
}

export function formatCurrency(value) {
  return new Intl.NumberFormat("tr-TR", {
    style: "currency",
    currency: "TRY",
    maximumFractionDigits: 2,
  }).format(toNumber(value));
}
