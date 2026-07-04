(() => {
  "use strict";

  const STORAGE_KEY = "shift-tracker:v1";
  const REMINDER_KEY = "shift-tracker:reminder-last-shown";

  const defaultData = () => ({
    settings: {
      holidayMultiplier: 150, // percent
      shiftTypes: [
        { id: "bay", name: "הדרכת שיעור קבוצתי (Bay)", rate: 50 },
        { id: "medic", name: "משמרת חובש", rate: 65 }
      ]
    },
    shifts: [],
    extraIncome: []
  });

  function loadData() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultData();
      const parsed = JSON.parse(raw);
      if (!parsed.settings || !parsed.shifts) return defaultData();
      if (!parsed.extraIncome) parsed.extraIncome = [];
      return parsed;
    } catch (e) {
      return defaultData();
    }
  }

  let data = loadData();

  function save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  // ---------- calculations ----------

  function hoursBetween(start, end) {
    const [sh, sm] = start.split(":").map(Number);
    const [eh, em] = end.split(":").map(Number);
    let startMin = sh * 60 + sm;
    let endMin = eh * 60 + em;
    if (endMin <= startMin) endMin += 24 * 60; // overnight shift
    return (endMin - startMin) / 60;
  }

  function shiftPay(shift) {
    const type = data.settings.shiftTypes.find(t => t.id === shift.typeId);
    const rate = type ? type.rate : 0;
    const hours = hoursBetween(shift.start, shift.end);
    const mult = shift.isHoliday ? data.settings.holidayMultiplier / 100 : 1;
    const basePay = hours * rate * mult;
    const tip = shift.tip || 0;
    return { hours, basePay, tip, total: basePay + tip };
  }

  function shiftEndDateTime(shift) {
    const base = new Date(shift.date + "T00:00:00");
    const [sh, sm] = shift.start.split(":").map(Number);
    const [eh, em] = shift.end.split(":").map(Number);
    const startMin = sh * 60 + sm;
    let endMin = eh * 60 + em;
    if (endMin <= startMin) endMin += 24 * 60; // overnight shift
    base.setMinutes(base.getMinutes() + endMin);
    return base;
  }

  function isFutureShift(shift) {
    return shiftEndDateTime(shift) > new Date();
  }

  function isFutureExtra(entry) {
    if ((entry.scope || "day") === "month") {
      return entry.date.slice(0, 7) > todayStr(0).slice(0, 7);
    }
    return entry.date > todayStr(0);
  }

  function extraInPeriod(entry, period, ref) {
    if ((entry.scope || "day") === "month") {
      if (period === "day" || period === "week") return false;
      const [y, m] = entry.date.split("-").map(Number);
      if (period === "month") return ref.getFullYear() === y && ref.getMonth() + 1 === m;
      if (period === "year") return ref.getFullYear() === y;
      return false;
    }
    return inPeriod(entry.date, period, ref);
  }

  function isSaturday(dateStr) {
    const d = new Date(dateStr + "T00:00:00");
    return d.getDay() === 6;
  }

  function fmtMoney(n) {
    return "₪" + n.toLocaleString("he-IL", { maximumFractionDigits: 0 });
  }

  function fmtHours(n) {
    const r = Math.round(n * 10) / 10;
    return r.toLocaleString("he-IL") + " שעות";
  }

  function fmtDateHe(dateStr) {
    if (!dateStr) return "";
    const d = new Date(dateStr + "T00:00:00");
    return d.toLocaleDateString("he-IL", { day: "numeric", month: "long", year: "numeric" });
  }

  function bindDateDisplay(input, display) {
    const update = () => { display.textContent = fmtDateHe(input.value) || "בחר תאריך"; };
    input.addEventListener("change", update);
    update();
    return update;
  }

  // ---------- navigation ----------

  const views = document.querySelectorAll(".view");
  const tabs = document.querySelectorAll(".tab");

  tabs.forEach(tab => {
    tab.addEventListener("click", () => {
      tabs.forEach(t => t.classList.remove("active"));
      tab.classList.add("active");
      const target = tab.dataset.view;
      views.forEach(v => v.classList.toggle("active", v.id === "view-" + target));
      if (target === "history") refreshHistory();
      if (target === "stats") renderStats();
      if (target === "settings") renderSettings();
    });
  });

  function toast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add("hidden"), 1800);
  }

  // ---------- add shift form ----------

  const form = document.getElementById("shift-form");
  const fDate = document.getElementById("f-date");
  const fType = document.getElementById("f-type");
  const fStart = document.getElementById("f-start");
  const fEnd = document.getElementById("f-end");
  const fHoliday = document.getElementById("f-holiday");
  const fTipToggle = document.getElementById("f-tip-toggle");
  const fTipRow = document.getElementById("tip-amount-row");
  const fTip = document.getElementById("f-tip");
  const preview = document.getElementById("f-preview");
  const updateFDateDisplay = bindDateDisplay(fDate, document.getElementById("f-date-display"));

  function todayStr(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    return d.toISOString().slice(0, 10);
  }

  function populateTypeSelect() {
    fType.innerHTML = "";
    data.settings.shiftTypes.forEach(t => {
      const opt = document.createElement("option");
      opt.value = t.id;
      opt.textContent = `${t.name} (${fmtMoney(t.rate)}/שעה)`;
      fType.appendChild(opt);
    });
  }

  function updateHolidayAuto() {
    if (fDate.value) fHoliday.checked = isSaturday(fDate.value);
  }

  fDate.addEventListener("change", () => { updateHolidayAuto(); updatePreview(); });
  [fType, fStart, fEnd, fHoliday, fTip].forEach(el => el.addEventListener("input", updatePreview));

  fTipToggle.addEventListener("change", () => {
    fTipRow.classList.toggle("hidden", !fTipToggle.checked);
    if (!fTipToggle.checked) fTip.value = "";
    updatePreview();
  });

  function updatePreview() {
    if (!fStart.value || !fEnd.value) {
      preview.innerHTML = "בחר שעות כדי לראות תחשיב";
      return;
    }
    const type = data.settings.shiftTypes.find(t => t.id === fType.value);
    if (!type) return;
    const hours = hoursBetween(fStart.value, fEnd.value);
    const mult = fHoliday.checked ? data.settings.holidayMultiplier / 100 : 1;
    const basePay = hours * type.rate * mult;
    const tip = fTipToggle.checked ? (Number(fTip.value) || 0) : 0;
    const total = basePay + tip;
    const future = fDate.value && isFutureShift({ date: fDate.value, start: fStart.value, end: fEnd.value });
    preview.innerHTML = `
      <div><b>${fmtHours(hours)}</b>${fHoliday.checked ? ` · תוספת ${data.settings.holidayMultiplier}%` : ""}</div>
      <div>שכר: <span class="pay">${fmtMoney(Math.round(basePay))}</span>${tip ? ` + טיפ ${fmtMoney(tip)}` : ""}</div>
      <div>סה"כ: <span class="pay">${fmtMoney(Math.round(total))}</span></div>
      ${future ? '<div class="future-note">📅 משמרת עתידית - הסכום צפוי ולא נחשב כהרווחה עד לסיום המשמרת</div>' : ""}
    `;
  }

  form.addEventListener("submit", e => {
    e.preventDefault();
    const shift = {
      id: uid(),
      date: fDate.value,
      typeId: fType.value,
      start: fStart.value,
      end: fEnd.value,
      isHoliday: fHoliday.checked,
      tip: fTipToggle.checked ? (Number(fTip.value) || 0) : 0
    };
    data.shifts.push(shift);
    save();
    toast("המשמרת נשמרה ✓");
    form.reset();
    fDate.value = todayStr(0);
    updateFDateDisplay();
    updateHolidayAuto();
    fTipRow.classList.add("hidden");
    updatePreview();
  });

  // ---------- extra income ----------

  const extraForm = document.getElementById("extra-form");
  const eDate = document.getElementById("e-date");
  const eMonth = document.getElementById("e-month");
  const eLabel = document.getElementById("e-label");
  const eAmount = document.getElementById("e-amount");
  const extraDayRow = document.getElementById("extra-day-row");
  const extraMonthRow = document.getElementById("extra-month-row");
  const extraScopeHint = document.getElementById("extra-scope-hint");
  const updateEDateDisplay = bindDateDisplay(eDate, document.getElementById("e-date-display"));

  let extraScope = "day";

  eDate.value = todayStr(0);
  updateEDateDisplay();
  eMonth.value = todayStr(0).slice(0, 7);

  document.querySelectorAll("#extra-scope-toggle .history-tab").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#extra-scope-toggle .history-tab").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      extraScope = btn.dataset.scope;
      extraDayRow.classList.toggle("hidden", extraScope !== "day");
      extraMonthRow.classList.toggle("hidden", extraScope !== "month");
      extraScopeHint.textContent = extraScope === "month"
        ? "הכנסה לחודש שלם תופיע רק בסיכום החודשי והשנתי, לא ביומי/שבועי."
        : "הכנסה ליום ספציפי תופיע גם בסיכום היומי והשבועי.";
    });
  });

  extraForm.addEventListener("submit", e => {
    e.preventDefault();
    const amount = Number(eAmount.value);
    if (!eLabel.value.trim() || !amount || amount <= 0) {
      toast("נא למלא תיאור וסכום תקין");
      return;
    }
    let entryDate;
    if (extraScope === "month") {
      if (!eMonth.value) {
        toast("נא לבחור חודש");
        return;
      }
      entryDate = eMonth.value + "-01";
    } else {
      if (!eDate.value) {
        toast("נא לבחור תאריך");
        return;
      }
      entryDate = eDate.value;
    }
    data.extraIncome.push({
      id: uid(),
      date: entryDate,
      label: eLabel.value.trim(),
      amount,
      scope: extraScope
    });
    save();
    toast("ההכנסה נוספה ✓");
    eAmount.value = "";
    eLabel.value = "החזר נסיעות";
    eDate.value = todayStr(0);
    updateEDateDisplay();
    eMonth.value = todayStr(0).slice(0, 7);
  });

  // ---------- history ----------

  let historyMode = "list";
  let calMonth = new Date();
  calMonth.setDate(1);
  let selectedCalDate = null;

  document.querySelectorAll(".history-tab").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".history-tab").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      historyMode = btn.dataset.mode;
      document.getElementById("history-list-wrap").classList.toggle("hidden", historyMode !== "list");
      document.getElementById("history-calendar-wrap").classList.toggle("hidden", historyMode !== "calendar");
      refreshHistory();
    });
  });

  function refreshHistory() {
    if (historyMode === "calendar") renderCalendar();
    else renderHistory();
  }

  document.getElementById("cal-prev").addEventListener("click", () => {
    calMonth.setMonth(calMonth.getMonth() - 1);
    selectedCalDate = null;
    renderCalendar();
  });
  document.getElementById("cal-next").addEventListener("click", () => {
    calMonth.setMonth(calMonth.getMonth() + 1);
    selectedCalDate = null;
    renderCalendar();
  });

  function dateKeyOf(year, month, day) {
    return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  function renderCalendar() {
    const year = calMonth.getFullYear();
    const month = calMonth.getMonth();
    document.getElementById("cal-month-label").textContent =
      calMonth.toLocaleDateString("he-IL", { month: "long", year: "numeric" });

    const byDate = {};
    data.shifts.forEach(s => {
      (byDate[s.date] = byDate[s.date] || []).push(s);
    });
    const extraByDate = {};
    data.extraIncome.forEach(x => {
      if ((x.scope || "day") === "month") return;
      (extraByDate[x.date] = extraByDate[x.date] || []).push(x);
    });

    const firstDay = new Date(year, month, 1);
    const startOffset = firstDay.getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const todayKey = todayStr(0);

    let html = "";
    for (let i = 0; i < startOffset; i++) {
      html += `<div class="cal-cell empty"></div>`;
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const key = dateKeyOf(year, month, day);
      const shifts = byDate[key] || [];
      const extras = extraByDate[key] || [];
      let totalPay = 0;
      let anyFuture = false;
      shifts.forEach(s => {
        totalPay += shiftPay(s).total;
        if (isFutureShift(s)) anyFuture = true;
      });
      extras.forEach(x => {
        totalPay += x.amount;
        if (isFutureExtra(x)) anyFuture = true;
      });
      const hasEntries = shifts.length || extras.length;
      const classes = ["cal-cell"];
      if (key === todayKey) classes.push("today");
      if (hasEntries) classes.push(anyFuture ? "has-future" : "has-shift");
      if (selectedCalDate === key) classes.push("selected");
      html += `
        <div class="${classes.join(" ")}" data-date="${key}">
          <span class="cal-day-num">${day}</span>
          ${hasEntries ? `<span class="cal-pay">${fmtMoney(Math.round(totalPay))}</span>` : ""}
        </div>
      `;
    }
    document.getElementById("cal-grid").innerHTML = html;

    document.querySelectorAll(".cal-cell[data-date]").forEach(cell => {
      cell.addEventListener("click", () => {
        const key = cell.dataset.date;
        selectedCalDate = selectedCalDate === key ? null : key;
        renderCalendar();
      });
    });

    renderCalDayDetail();
  }

  function renderCalDayDetail() {
    const wrap = document.getElementById("cal-day-detail");
    if (!selectedCalDate) {
      wrap.classList.add("hidden");
      wrap.innerHTML = "";
      return;
    }
    wrap.classList.remove("hidden");
    const shifts = data.shifts.filter(s => s.date === selectedCalDate);
    const extras = data.extraIncome.filter(x => x.date === selectedCalDate && (x.scope || "day") !== "month");
    const dateObj = new Date(selectedCalDate + "T00:00:00");
    const dateLabel = dateObj.toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "numeric" });

    if (!shifts.length && !extras.length) {
      wrap.innerHTML = `
        <div class="cal-empty-day">
          <div>אין משמרות ב-${dateLabel}</div>
          <button type="button" class="btn-secondary" id="cal-add-shift">+ הוסף משמרת לתאריך זה</button>
        </div>
      `;
      document.getElementById("cal-add-shift").addEventListener("click", () => {
        fDate.value = selectedCalDate;
        updateFDateDisplay();
        updateHolidayAuto();
        updatePreview();
        document.querySelector('.tab[data-view="add"]').click();
      });
      return;
    }

    wrap.innerHTML = `<h2>${dateLabel}</h2>` +
      shifts.map(shiftCardHtml).join("") +
      extras.map(extraIncomeCardHtml).join("");

    bindEntryActions(wrap, renderCalendar);
  }

  function shiftCardHtml(shift) {
    const type = data.settings.shiftTypes.find(t => t.id === shift.typeId);
    const { hours, total } = shiftPay(shift);
    const future = isFutureShift(shift);
    const dateObj = new Date(shift.date + "T00:00:00");
    const dateLabel = dateObj.toLocaleDateString("he-IL", { weekday: "short", day: "numeric", month: "numeric" });
    return `
      <div class="card shift-card${future ? " future" : ""}">
        <div class="left">
          <div class="date">${dateLabel} ${future ? '<span class="badge badge-future">עתידית</span>' : ""}${shift.isHoliday ? '<span class="badge">חג/שבת</span>' : ""}</div>
          <div class="meta">${type ? type.name : "?"} · ${shift.start}–${shift.end} · ${fmtHours(hours)}</div>
        </div>
        <div class="right">
          <div class="pay">${fmtMoney(Math.round(total))}</div>
          ${future ? '<div class="future-label">צפוי, טרם הורווח</div>' : ""}
          <div class="row-actions">
            <button class="edit-shift" data-id="${shift.id}">עריכה</button>
            <button class="del" data-id="${shift.id}">מחק</button>
          </div>
        </div>
      </div>
    `;
  }

  function extraIncomeCardHtml(entry) {
    const future = isFutureExtra(entry);
    const dateObj = new Date(entry.date + "T00:00:00");
    const dateLabel = (entry.scope || "day") === "month"
      ? dateObj.toLocaleDateString("he-IL", { month: "long", year: "numeric" })
      : dateObj.toLocaleDateString("he-IL", { weekday: "short", day: "numeric", month: "numeric" });
    return `
      <div class="card shift-card${future ? " future" : ""}">
        <div class="left">
          <div class="date">${dateLabel} ${future ? '<span class="badge badge-future">עתידית</span>' : ""}<span class="badge badge-extra">הכנסה נוספת</span></div>
          <div class="meta">${entry.label}</div>
        </div>
        <div class="right">
          <div class="pay">${fmtMoney(Math.round(entry.amount))}</div>
          ${future ? '<div class="future-label">צפוי, טרם הורווח</div>' : ""}
          <div class="row-actions">
            <button class="del-extra" data-id="${entry.id}">מחק</button>
          </div>
        </div>
      </div>
    `;
  }

  function bindEntryActions(container, onChange) {
    container.querySelectorAll(".del").forEach(btn => {
      btn.addEventListener("click", () => {
        data.shifts = data.shifts.filter(s => s.id !== btn.dataset.id);
        save();
        onChange();
        toast("נמחק");
      });
    });
    container.querySelectorAll(".edit-shift").forEach(btn => {
      btn.addEventListener("click", () => openShiftModal(btn.dataset.id));
    });
    container.querySelectorAll(".del-extra").forEach(btn => {
      btn.addEventListener("click", () => {
        data.extraIncome = data.extraIncome.filter(x => x.id !== btn.dataset.id);
        save();
        onChange();
        toast("נמחק");
      });
    });
  }

  function renderHistory() {
    const list = document.getElementById("history-list");
    const empty = document.getElementById("history-empty");
    const shiftEntries = data.shifts.map(s => ({ sortKey: s.date + (s.start || "00:00"), html: shiftCardHtml(s) }));
    const extraEntries = data.extraIncome.map(x => ({ sortKey: x.date + "00:00", html: extraIncomeCardHtml(x) }));
    const combined = [...shiftEntries, ...extraEntries].sort((a, b) => b.sortKey.localeCompare(a.sortKey));
    list.innerHTML = combined.map(e => e.html).join("");
    empty.classList.toggle("hidden", combined.length > 0);
    bindEntryActions(list, renderHistory);
  }

  function openShiftModal(shiftId) {
    const shift = data.shifts.find(s => s.id === shiftId);
    if (!shift) return;
    const typeOptions = data.settings.shiftTypes.map(t =>
      `<option value="${t.id}" ${t.id === shift.typeId ? "selected" : ""}>${t.name} (${fmtMoney(t.rate)}/שעה)</option>`
    ).join("");
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.innerHTML = `
      <div class="modal-sheet">
        <h3>עריכת משמרת</h3>
        <label>תאריך
          <div class="date-field-wrap">
            <input type="date" id="sm-date" value="${shift.date}">
            <div class="date-display" id="sm-date-display"></div>
          </div>
        </label>
        <label>סוג משמרת
          <select id="sm-type">${typeOptions}</select>
        </label>
        <div class="row2 time-row">
          <label>שעת התחלה
            <input type="time" id="sm-start" value="${shift.start}">
          </label>
          <label>שעת סיום
            <input type="time" id="sm-end" value="${shift.end}">
          </label>
        </div>
        <label class="checkbox-row">
          <input type="checkbox" id="sm-holiday" ${shift.isHoliday ? "checked" : ""}>
          <span>שבת / חג (${data.settings.holidayMultiplier}%)</span>
        </label>
        <label class="checkbox-row">
          <input type="checkbox" id="sm-tip-toggle" ${shift.tip ? "checked" : ""}>
          <span>הוסף טיפ</span>
        </label>
        <label id="sm-tip-row" class="${shift.tip ? "" : "hidden"}">טיפ (₪)
          <input type="number" id="sm-tip" min="0" step="1" value="${shift.tip || ""}">
        </label>
        <div class="modal-actions">
          <button type="button" class="btn-secondary" id="sm-cancel">ביטול</button>
          <button type="button" class="btn-primary" id="sm-save">שמירה</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    bindDateDisplay(backdrop.querySelector("#sm-date"), backdrop.querySelector("#sm-date-display"));
    const tipToggle = backdrop.querySelector("#sm-tip-toggle");
    const tipRow = backdrop.querySelector("#sm-tip-row");
    tipToggle.addEventListener("change", () => {
      tipRow.classList.toggle("hidden", !tipToggle.checked);
      if (!tipToggle.checked) backdrop.querySelector("#sm-tip").value = "";
    });
    backdrop.querySelector("#sm-cancel").addEventListener("click", () => backdrop.remove());
    backdrop.addEventListener("click", e => { if (e.target === backdrop) backdrop.remove(); });
    backdrop.querySelector("#sm-save").addEventListener("click", () => {
      const dateVal = backdrop.querySelector("#sm-date").value;
      const startVal = backdrop.querySelector("#sm-start").value;
      const endVal = backdrop.querySelector("#sm-end").value;
      if (!dateVal || !startVal || !endVal) {
        toast("נא למלא תאריך ושעות");
        return;
      }
      shift.date = dateVal;
      shift.typeId = backdrop.querySelector("#sm-type").value;
      shift.start = startVal;
      shift.end = endVal;
      shift.isHoliday = backdrop.querySelector("#sm-holiday").checked;
      shift.tip = tipToggle.checked ? (Number(backdrop.querySelector("#sm-tip").value) || 0) : 0;
      save();
      backdrop.remove();
      refreshHistory();
      toast("המשמרת עודכנה ✓");
    });
  }

  // ---------- stats ----------

  let currentPeriod = "day";
  let statsRef = new Date();

  document.querySelectorAll(".stat-tab").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".stat-tab").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      currentPeriod = btn.dataset.period;
      statsRef = new Date();
      renderStats();
    });
  });

  document.getElementById("stats-prev").addEventListener("click", () => {
    shiftStatsRef(-1);
  });
  document.getElementById("stats-next").addEventListener("click", () => {
    shiftStatsRef(1);
  });
  document.getElementById("stats-today").addEventListener("click", () => {
    statsRef = new Date();
    renderStats();
  });

  function shiftStatsRef(dir) {
    if (currentPeriod === "day") statsRef.setDate(statsRef.getDate() + dir);
    if (currentPeriod === "week") statsRef.setDate(statsRef.getDate() + dir * 7);
    if (currentPeriod === "month") statsRef.setMonth(statsRef.getMonth() + dir);
    if (currentPeriod === "year") statsRef.setFullYear(statsRef.getFullYear() + dir);
    renderStats();
  }

  function periodRangeLabel(period, ref) {
    if (period === "day") {
      return ref.toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    }
    if (period === "week") {
      const ws = getWeekStart(ref);
      const we = new Date(ws);
      we.setDate(we.getDate() + 6);
      return `<span dir="ltr">${ws.getDate()}/${ws.getMonth() + 1}–${we.getDate()}/${we.getMonth() + 1}</span>`;
    }
    if (period === "month") {
      return ref.toLocaleDateString("he-IL", { month: "long", year: "numeric" });
    }
    if (period === "year") {
      return String(ref.getFullYear());
    }
  }

  function getWeekStart(d) {
    const date = new Date(d);
    const day = date.getDay(); // 0=Sunday
    date.setDate(date.getDate() - day);
    date.setHours(0, 0, 0, 0);
    return date;
  }

  function inPeriod(shiftDate, period, ref) {
    const d = new Date(shiftDate + "T00:00:00");
    if (period === "day") {
      return d.toDateString() === ref.toDateString();
    }
    if (period === "week") {
      const ws = getWeekStart(ref);
      const we = new Date(ws); we.setDate(we.getDate() + 7);
      return d >= ws && d < we;
    }
    if (period === "month") {
      return d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth();
    }
    if (period === "year") {
      return d.getFullYear() === ref.getFullYear();
    }
  }

  function summarize(period, ref) {
    const relevant = data.shifts.filter(s => inPeriod(s.date, period, ref));
    let hours = 0, pay = 0, tips = 0, count = 0;
    let futureHours = 0, futurePay = 0, futureCount = 0;
    const byType = {};
    relevant.forEach(s => {
      const r = shiftPay(s);
      if (isFutureShift(s)) {
        futureHours += r.hours;
        futurePay += r.total;
        futureCount++;
        return;
      }
      hours += r.hours;
      pay += r.basePay;
      tips += r.tip;
      count++;
      byType[s.typeId] = (byType[s.typeId] || 0) + r.total;
    });
    const extra = data.extraIncome.filter(x => extraInPeriod(x, period, ref));
    let extraTotal = 0, extraFuturePay = 0, extraFutureCount = 0;
    extra.forEach(x => {
      if (isFutureExtra(x)) {
        extraFuturePay += x.amount;
        extraFutureCount++;
      } else {
        extraTotal += x.amount;
      }
    });
    return {
      hours, pay, tips, extraTotal, total: pay + tips + extraTotal, count, byType,
      futureHours, futurePay: futurePay + extraFuturePay, futureCount: futureCount + extraFutureCount,
      futureShiftCount: futureCount, extraFutureCount
    };
  }

  const periodLabels = { day: "היום", week: "השבוע", month: "החודש", year: "השנה" };

  function renderStats() {
    const ref = statsRef;
    document.getElementById("stats-range-label").innerHTML = periodRangeLabel(currentPeriod, ref);
    const cur = summarize(currentPeriod, ref);

    // previous period reference
    const prevRef = new Date(ref);
    if (currentPeriod === "day") prevRef.setDate(prevRef.getDate() - 1);
    if (currentPeriod === "week") prevRef.setDate(prevRef.getDate() - 7);
    if (currentPeriod === "month") prevRef.setMonth(prevRef.getMonth() - 1);
    if (currentPeriod === "year") prevRef.setFullYear(prevRef.getFullYear() - 1);
    const prev = summarize(currentPeriod, prevRef);

    let diffLabel = "";
    if (prev.total > 0) {
      const diff = Math.round(((cur.total - prev.total) / prev.total) * 100);
      diffLabel = diff === 0 ? "כמו התקופה הקודמת" : (diff > 0 ? `⬆ ${diff}% לעומת התקופה הקודמת` : `⬇ ${Math.abs(diff)}% לעומת התקופה הקודמת`);
    }

    const typeRows = Object.entries(cur.byType).map(([typeId, amount]) => {
      const type = data.settings.shiftTypes.find(t => t.id === typeId);
      return `<div class="stat-row"><span>${type ? type.name : "?"}</span><span class="n">${fmtMoney(Math.round(amount))}</span></div>`;
    }).join("");

    const showExtra = (currentPeriod === "month" || currentPeriod === "year") && cur.extraTotal > 0;

    document.getElementById("stats-content").innerHTML = `
      <div class="stat-card">
        <div class="label">הרווחת בפועל · ${periodLabels[currentPeriod]}</div>
        <div class="value pay">${fmtMoney(Math.round(cur.total))}</div>
        ${diffLabel ? `<div class="hint">${diffLabel}</div>` : ""}
      </div>
      <div class="stat-card">
        <div class="label">שעות עבודה</div>
        <div class="value">${fmtHours(cur.hours)}</div>
      </div>
      ${cur.tips > 0 ? `<div class="stat-card"><div class="label">טיפים</div><div class="value pay">${fmtMoney(Math.round(cur.tips))}</div></div>` : ""}
      ${typeRows ? `<div class="stat-card">${typeRows}</div>` : ""}
      ${cur.futureCount > 0 ? `
        <div class="stat-card future-card">
          <div class="label">💰 צפוי להתווסף${cur.futureShiftCount > 0 ? ` · ${cur.futureShiftCount} משמרות עתידיות` : ""}${cur.extraFutureCount > 0 ? ` · ${cur.extraFutureCount} הכנסות עתידיות` : ""}</div>
          <div class="value pay-future">${fmtMoney(Math.round(cur.futurePay))}</div>
          <div class="hint">${fmtHours(cur.futureHours)} עתידיות · טרם הורווח</div>
        </div>
        <div class="stat-grid">
          <div class="stat-card">
            <div class="label">סה"כ ₪ אם הכל יתבצע כמתוכנן</div>
            <div class="value pay">${fmtMoney(Math.round(cur.total + cur.futurePay))}</div>
          </div>
          <div class="stat-card">
            <div class="label">סה"כ שעות אם הכל יתבצע כמתוכנן</div>
            <div class="value">${fmtHours(cur.hours + cur.futureHours)}</div>
          </div>
        </div>
      ` : ""}
      ${showExtra ? `<div class="stat-card"><div class="label">הכנסות נוספות (נסיעות וכו')</div><div class="value pay">${fmtMoney(Math.round(cur.extraTotal))}</div></div>` : ""}
    `;
  }

  // ---------- settings ----------

  function renderSettings() {
    const list = document.getElementById("shift-types-list");
    list.innerHTML = "";
    data.settings.shiftTypes.forEach(t => {
      const row = document.createElement("div");
      row.className = "type-card";
      row.innerHTML = `
        <div>
          <div class="name">${t.name}</div>
          <div class="rate">${fmtMoney(t.rate)} לשעה</div>
        </div>
        <div>
          <button class="edit-type" data-id="${t.id}">עריכה</button>
          <button class="del-type" data-id="${t.id}">מחק</button>
        </div>
      `;
      list.appendChild(row);
    });
    list.querySelectorAll(".edit-type").forEach(btn => {
      btn.addEventListener("click", () => openTypeModal(btn.dataset.id));
    });
    list.querySelectorAll(".del-type").forEach(btn => {
      btn.addEventListener("click", () => {
        if (data.settings.shiftTypes.length <= 1) {
          toast("חייב להישאר לפחות סוג משמרת אחד");
          return;
        }
        data.settings.shiftTypes = data.settings.shiftTypes.filter(t => t.id !== btn.dataset.id);
        save();
        renderSettings();
        populateTypeSelect();
      });
    });
    document.getElementById("holiday-multiplier").value = data.settings.holidayMultiplier;
  }

  document.getElementById("holiday-multiplier").addEventListener("change", e => {
    const v = Number(e.target.value) || 100;
    data.settings.holidayMultiplier = v;
    save();
    updatePreview();
  });

  document.getElementById("add-shift-type").addEventListener("click", () => openTypeModal(null));

  function openTypeModal(typeId) {
    const existing = typeId ? data.settings.shiftTypes.find(t => t.id === typeId) : null;
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.innerHTML = `
      <div class="modal-sheet">
        <h3>${existing ? "עריכת סוג משמרת" : "סוג משמרת חדש"}</h3>
        <label>שם המשמרת
          <input type="text" id="m-name" value="${existing ? existing.name : ""}" placeholder="לדוגמה: משמרת ערב">
        </label>
        <label>תעריף לשעה (₪)
          <input type="number" id="m-rate" min="0" step="0.5" value="${existing ? existing.rate : ""}">
        </label>
        <div class="modal-actions">
          <button type="button" class="btn-secondary" id="m-cancel">ביטול</button>
          <button type="button" class="btn-primary" id="m-save">שמירה</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    backdrop.querySelector("#m-cancel").addEventListener("click", () => backdrop.remove());
    backdrop.addEventListener("click", e => { if (e.target === backdrop) backdrop.remove(); });
    backdrop.querySelector("#m-save").addEventListener("click", () => {
      const name = backdrop.querySelector("#m-name").value.trim();
      const rate = Number(backdrop.querySelector("#m-rate").value);
      if (!name || !rate || rate <= 0) {
        toast("נא למלא שם ותעריף תקין");
        return;
      }
      if (existing) {
        existing.name = name;
        existing.rate = rate;
      } else {
        data.settings.shiftTypes.push({ id: uid(), name, rate });
      }
      save();
      backdrop.remove();
      renderSettings();
      populateTypeSelect();
      updatePreview();
    });
  }

  document.getElementById("export-backup").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `גיבוי-משמרות-${todayStr(0)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById("import-backup").addEventListener("click", () => {
    document.getElementById("import-file").click();
  });

  document.getElementById("import-file").addEventListener("change", e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (!parsed.settings || !parsed.shifts) throw new Error("invalid");
        if (!parsed.extraIncome) parsed.extraIncome = [];
        data = parsed;
        save();
        populateTypeSelect();
        renderSettings();
        toast("הגיבוי יובא בהצלחה ✓");
      } catch (err) {
        toast("קובץ לא תקין");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  });

  // ---------- end-of-day reminder ----------

  function showAttendanceReminder() {
    const overlay = document.createElement("div");
    overlay.className = "reminder-overlay";
    overlay.innerHTML = `
      <button type="button" class="reminder-close" aria-label="סגור">✕</button>
      <div class="reminder-icon">
        <svg viewBox="0 0 24 24" width="42" height="42" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"></path>
          <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
          <circle cx="18.5" cy="5.5" r="3.5" fill="var(--amber)" stroke="var(--card)" stroke-width="1"></circle>
        </svg>
      </div>
      <div class="reminder-text">לא לשכוח למלא נוכחות<br>על משמרות</div>
    `;
    document.body.appendChild(overlay);
    overlay.querySelector(".reminder-close").addEventListener("click", () => overlay.remove());
  }

  function checkAttendanceReminder() {
    const forceTest = new URLSearchParams(location.search).has("testreminder");
    if (forceTest) {
      showAttendanceReminder();
      return;
    }
    const now = new Date();
    if (now.getHours() < 22) return;
    const todayKey = todayStr(0);
    if (localStorage.getItem(REMINDER_KEY) === todayKey) return;
    localStorage.setItem(REMINDER_KEY, todayKey);
    showAttendanceReminder();
  }

  // ---------- init ----------

  populateTypeSelect();
  fDate.value = todayStr(0);
  updateFDateDisplay();
  updateHolidayAuto();
  checkAttendanceReminder();

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    });
  }
})();
