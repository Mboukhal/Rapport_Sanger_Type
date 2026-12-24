/**
 * Date picker in the style of shadcn's "Date of Birth" example: a button
 * trigger showing the selected date (or "Sélectionner une date"), a calendar
 * popover with month and year dropdowns, and click-outside / Escape closing.
 *
 * The selected value is kept day-first (`15-10-2026`) in a hidden input named
 * `data-field`, so the rest of the app (edits map, generate payload) is
 * unchanged. Pure DOM, no dependencies.
 */

const MONTHS = [
  "Janvier",
  "Février",
  "Mars",
  "Avril",
  "Mai",
  "Juin",
  "Juillet",
  "Août",
  "Septembre",
  "Octobre",
  "Novembre",
  "Décembre",
];

const WEEKDAYS = ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"];

/** Element whose calendar is currently open, if any. */
let openPicker = null;

/** Builds the markup of one date picker. */
export function datePickerMarkup(id, value) {
  const iso = toIso(value);
  return `
    <div class="datepicker" data-datepicker data-value="${esc(iso)}">
      <button
        type="button"
        class="input datepicker-trigger"
        data-datepicker-trigger
        aria-haspopup="dialog"
        aria-expanded="false"
      >
        <span class="datepicker-value" data-empty="${iso ? "false" : "true"}">${esc(value || "Sélectionner une date")}</span>
        <svg class="icon datepicker-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M8 2v3m8-3v3M3.5 9h17M5 5h14a1.5 1.5 0 0 1 1.5 1.5v12A1.5 1.5 0 0 1 19 20H5a1.5 1.5 0 0 1-1.5-1.5v-12A1.5 1.5 0 0 1 5 5z" />
        </svg>
      </button>
      <div class="datepicker-popover" data-datepicker-popover hidden></div>
      <input type="hidden" data-field="${esc(id)}" value="${esc(value)}" />
    </div>`;
}

/** Wires every picker inside `root` (call after a re-render). */
export function initDatePickers(root) {
  for (const picker of root.querySelectorAll("[data-datepicker]")) {
    if (picker.dataset.bound === "true") continue;
    picker.dataset.bound = "true";
    picker.querySelector("[data-datepicker-trigger]").addEventListener("click", (event) => {
      event.stopPropagation();
      togglePicker(picker);
    });
  }
}

/** Overrides the value of a picker (used when edits are restored). */
export function setPickerValue(picker, value) {
  const iso = toIso(value);
  picker.dataset.value = iso;
  const label = picker.querySelector(".datepicker-value");
  label.textContent = value || "Sélectionner une date";
  label.dataset.empty = iso ? "false" : "true";
  const input = picker.querySelector("input[data-field]");
  input.value = value;
}

function togglePicker(picker) {
  if (openPicker === picker) {
    closePicker();
    return;
  }
  closePicker();
  openPicker = picker;
  const iso = picker.dataset.value;
  const view = iso ? new Date(`${iso}T00:00:00`) : new Date();
  renderCalendar(picker, view.getFullYear(), view.getMonth());
  picker.querySelector("[data-datepicker-popover]").hidden = false;
  picker.querySelector("[data-datepicker-trigger]").setAttribute("aria-expanded", "true");
}

function closePicker() {
  if (!openPicker) return;
  openPicker.querySelector("[data-datepicker-popover]").hidden = true;
  openPicker.querySelector("[data-datepicker-trigger]").setAttribute("aria-expanded", "false");
  openPicker = null;
}

function renderCalendar(picker, year, month) {
  const popover = picker.querySelector("[data-datepicker-popover]");
  const selected = picker.dataset.value;
  const selectedDate = selected ? new Date(`${selected}T00:00:00`) : null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const firstOfMonth = new Date(year, month, 1);
  // Monday-first grid, like the French calendar convention.
  const offset = (firstOfMonth.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const daysInPrev = new Date(year, month, 0).getDate();

  const years = [];
  for (let y = today.getFullYear() + 5; y >= 1900; y -= 1) {
    years.push(y);
  }

  const cells = [];
  for (let i = offset - 1; i >= 0; i -= 1) {
    cells.push({ day: daysInPrev - i, outside: true });
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({ day, month, year, outside: false });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ day: cells.length - offset - daysInMonth + 1, outside: true });
  }

  popover.innerHTML = `
    <div class="calendar" role="dialog" aria-label="Calendrier">
      <div class="calendar-caption">
        <select class="calendar-select" data-calendar-month aria-label="Mois">
          ${MONTHS.map(
            (name, index) =>
              `<option value="${index}"${index === month ? " selected" : ""}>${name}</option>`,
          ).join("")}
        </select>
        <select class="calendar-select" data-calendar-year aria-label="Année">
          ${years
            .map((value) => `<option value="${value}"${value === year ? " selected" : ""}>${value}</option>`)
            .join("")}
        </select>
      </div>
      <div class="calendar-weekdays">
        ${WEEKDAYS.map((name) => `<span>${name}</span>`).join("")}
      </div>
      <div class="calendar-grid">
        ${cells
          .map((cell) => {
            if (cell.outside) {
              return `<span class="calendar-day is-outside">${cell.day}</span>`;
            }
            const iso = `${cell.year}-${String(cell.month + 1).padStart(2, "0")}-${String(cell.day).padStart(2, "0")}`;
            const isSelected = selected === iso;
            const isToday = today.toISOString().slice(0, 10) === iso;
            return `<button type="button" class="calendar-day${isSelected ? " is-selected" : ""}${isToday ? " is-today" : ""}"
              data-day="${iso}" aria-pressed="${isSelected}">${cell.day}</button>`;
          })
          .join("")}
      </div>
      <div class="calendar-footer">
        <button type="button" class="button calendar-action" data-calendar-today>Aujourd'hui</button>
        <button type="button" class="button calendar-action" data-calendar-clear>Effacer</button>
      </div>
    </div>`;

  // Month / year switching keeps the calendar open.
  popover.querySelector("[data-calendar-month]").addEventListener("change", (event) => {
    const nextYear = Number(popover.querySelector("[data-calendar-year]").value);
    renderCalendar(picker, nextYear, Number(event.target.value));
  });
  popover.querySelector("[data-calendar-year]").addEventListener("change", (event) => {
    const nextMonth = Number(popover.querySelector("[data-calendar-month]").value);
    renderCalendar(picker, Number(event.target.value), nextMonth);
  });

  // A day click selects and closes, like the shadcn Date of Birth example.
  for (const button of popover.querySelectorAll("[data-day]")) {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      chooseDate(picker, fromIso(button.dataset.day));
    });
  }
  popover.querySelector("[data-calendar-today]").addEventListener("click", (event) => {
    event.stopPropagation();
    const now = new Date();
    const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    chooseDate(picker, fromIso(iso));
  });
  popover.querySelector("[data-calendar-clear]").addEventListener("click", (event) => {
    event.stopPropagation();
    chooseDate(picker, "");
  });
}

function chooseDate(picker, value) {
  setPickerValue(picker, value);
  // Notify app.js the same way a normal input change would.
  const input = picker.querySelector("input[data-field]");
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  closePicker();
}

/** Closes the open picker on outside click or Escape. */
export function wireDatePickerDismissal() {
  document.addEventListener("click", (event) => {
    if (!openPicker) return;
    if (openPicker.contains(event.target)) return;
    closePicker();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && openPicker) {
      closePicker();
    }
  });
}

// --- date helpers (kept local so the picker is self-contained) -------------

export function toIso(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const parts = text.split(/[-/.]/);
  if (parts.length !== 3) return "";
  const [a, b, c] = parts;
  if (a.length === 4) return `${a}-${b.padStart(2, "0")}-${c.padStart(2, "0")}`;
  if (c.length !== 4) return "";
  return `${c}-${b.padStart(2, "0")}-${a.padStart(2, "0")}`;
}

export function fromIso(value) {
  const text = String(value ?? "").trim();
  const parts = text.split("-");
  if (parts.length !== 3 || parts[0].length !== 4) return text;
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
