import { apply } from "./vendor/datastar.js";
import { datePickerMarkup, initDatePickers, wireDatePickerDismissal } from "./datepicker.js";

apply();

const tauri = globalThis.__TAURI__;
const invoke = tauri?.core?.invoke;

/**
 * The dev server is the single source of truth while developing: if the page
 * was not loaded from it, the window is showing the frontend embedded in the
 * binary (old build) and edits will never appear.
 */
const DEV_URL = "http://127.0.0.1:1420";
if (location.origin !== DEV_URL && location.protocol !== "file:") {
  // Embedded copy (tauri://localhost): explain instead of showing stale UI.
  const banner = document.createElement("p");
  banner.className = "status error";
  banner.textContent =
    "Interface embarquée dans le binaire (ancienne version). Lancez « make dev » pour le rechargement à chaud.";
  document.addEventListener("DOMContentLoaded", () => document.body.prepend(banner));
}

/**
 * Datastar owns the signals inside the DOM. Rust replies reach it through the
 * `datastar-sse` event, so plain JavaScript uses the same channel: `type` is
 * the event name, `argsRaw` holds the `datastar-*` keys.
 */
function setSignals(signals) {
  document.dispatchEvent(
    new CustomEvent("datastar-sse", {
      detail: { type: "datastar-merge-signals", argsRaw: { signals: JSON.stringify(signals) } },
    }),
  );
}

function status(kind, message) {
  setSignals({ kind, status: message });
}

/** Last generated PDF, restored after a reload too. */
let outputPath = "";
/** Values edited in the interface, keyed by field id. */
const edits = new Map();
/** Template defaults (empty values), used to avoid storing no-op edits. */
const editDefaults = new Map();
/** True once the delegated listeners have been attached to the container. */
let listenersBound = false;
/** Preview request timers, keyed by field id. */
const previewTimers = new Map();
/** Last preview request id per field, to ignore stale async replies. */
const previewRequests = new Map();

/** Image boxes of the PDF template (inner margins removed), used for preview aspect ratios. */
const IMAGE_SLOTS = {
  image_electrophorogram: { width: 472.0, height: 234.85 },
  image_sequence: { width: 472.0, height: 235.9 },
  image_primer: { width: 472.0, height: 212.5 },
};

function currentFields() {
  const container = document.querySelector("[data-dev-persist]");
  if (!container) return [];
  return [
    ...container.querySelectorAll(
      "input[data-field], select[data-field], [data-derived][data-field]",
    ),
  ].map((element) => ({
    id: element.dataset.field,
    value: element.dataset.derived ? (element.dataset.value ?? "") : element.value,
  }));
}

function rememberState() {
  const fields = currentFields();
  try {
    sessionStorage.setItem(
      "rapport-sanger-state",
      JSON.stringify({ output: outputPath, fields }),
    );
  } catch {
    /* sessionStorage unavailable */
  }
}

/** Records one edited value; empty input clears the override. */
function setField(id, value) {
  if (value === editDefaults.get(id)) {
    edits.delete(id);
  } else {
    edits.set(id, value);
  }
  rememberState();
}

/** Applies saved edits on freshly loaded fields. */
function applyEdits(fields) {
  return fields.map((field) =>
    edits.has(field.id) ? { ...field, value: edits.get(field.id) } : field,
  );
}

/** Escapes text inserted into generated HTML. */
function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Groups fields by section, keeping template order. */
function groupFields(fields) {
  const groups = [];
  for (const field of fields) {
    let group = groups.find((entry) => entry.name === field.group);
    if (!group) {
      group = { name: field.group, fields: [] };
      groups.push(group);
    }
    group.fields.push(field);
  }
  return groups;
}

function fieldControl(field) {
  const id = esc(field.id);
  if (field.kind === "choice") {
    const options = (field.options ?? [])
      .filter((choice) => choice !== "")
      .map(
        (choice) =>
          `<option value="${esc(choice)}"${choice === field.value ? " selected" : ""}>${esc(choice)}</option>`,
      )
      .join("");
    return `
      <select id="field-${id}" data-field="${id}" class="input">
        <option value=""${field.value ? "" : " selected"}>— Choisir —</option>
        ${options}
      </select>`;
  }
  if (field.kind === "date") {
    // shadcn-style picker: button trigger + calendar popover. The value stays
    // day-first (`15-10-2026`) in a hidden input named `data-field`.
    return datePickerMarkup(field.id, field.value);
  }
  if (field.kind === "image") {
    const slot = IMAGE_SLOTS[field.id] ?? { width: 4, height: 3 };
    return `
      <div class="image-field">
        <button type="button" class="image-preview" data-image-preview
          data-pick-image="${id}" title="Choisir une image"
          style="aspect-ratio: ${slot.width} / ${slot.height}">
          <img alt="" hidden />
          <span class="image-preview-empty">Cliquer pour choisir une image (PNG ou JPEG)</span>
        </button>
        <input type="hidden" value="${esc(field.value)}" data-field="${id}" />
      </div>`;
  }
  return `
    <input id="field-${id}" class="input" type="text" value="${esc(field.value)}" data-field="${id}" />`;
}

/** Refreshes one image preview from the path stored in its input. */
async function refreshImagePreview(input) {
  const fieldId = input.dataset.field;
  if (!fieldId) return;
  const wrapper = input.closest(".image-field")?.querySelector("[data-image-preview]");
  if (!wrapper) return;
  const img = wrapper.querySelector("img");
  const empty = wrapper.querySelector(".image-preview-empty");
  const path = input.value.trim();
  const requestId = (previewRequests.get(fieldId) ?? 0) + 1;
  previewRequests.set(fieldId, requestId);

  if (!path) {
    img.hidden = true;
    img.removeAttribute("src");
    empty.hidden = false;
    empty.textContent = "Cliquer pour choisir une image (PNG ou JPEG)";
    wrapper.classList.remove("has-image", "has-error");
    wrapper.removeAttribute("title");
    return;
  }
  if (!invoke) {
    img.hidden = true;
    img.removeAttribute("src");
    empty.hidden = false;
    empty.textContent = "Aperçu indisponible";
    wrapper.classList.remove("has-image");
    wrapper.classList.add("has-error");
    return;
  }
  try {
    const dataUrl = await invoke("preview_image", { path });
    if (previewRequests.get(fieldId) !== requestId) return;
    img.onerror = () => {
      if (previewRequests.get(fieldId) !== requestId) return;
      img.hidden = true;
      img.removeAttribute("src");
      empty.hidden = false;
      empty.textContent = "Aperçu indisponible";
      wrapper.classList.remove("has-image");
      wrapper.classList.add("has-error");
      wrapper.title = path;
    };
    img.src = dataUrl;
    img.hidden = false;
    empty.hidden = true;
    wrapper.classList.add("has-image");
    wrapper.classList.remove("has-error");
    wrapper.removeAttribute("title");
  } catch (error) {
    if (previewRequests.get(fieldId) !== requestId) return;
    img.hidden = true;
    img.removeAttribute("src");
    empty.hidden = false;
    empty.textContent = "Image introuvable ou format invalide";
    wrapper.classList.remove("has-image");
    wrapper.classList.add("has-error");
    wrapper.title = String(error);
  }
}

function scheduleImagePreview(input) {
  const fieldId = input.dataset.field;
  if (!fieldId) return;
  clearTimeout(previewTimers.get(fieldId));
  previewTimers.set(
    fieldId,
    setTimeout(() => {
      previewTimers.delete(fieldId);
      refreshImagePreview(input);
    }, 300),
  );
}

/** Removes a leading `c.` so RÉSULTAT/CONCLUSION values follow their own prefix. */
function stripCVariant(value) {
  return String(value ?? "")
    .trim()
    .replace(/^c\.\s*/i, "");
}

/**
 * Live copies from VARIANT(S) CIBLE(S) (and sample type) into the RÉSULTAT and
 * CONCLUSION fields. The copied inputs stay editable until the source changes.
 */
const TARGET_COPIES = {
  variant_target_name: (value) => ({ variant_target_name: value.trim() }),
  variant_target_nm: (value) => ({ result_nm: value.trim() }),
  variant_target_c: (value) => {
    const trimmed = value.trim();
    const body = stripCVariant(trimmed);
    return {
      result_variant: trimmed,
      result_c: body,
      conclusion_c: body,
    };
  },
};

/**
 * Updates every RÉSULTAT/CONCLUSION label carrying this id (plain text,
 * updated live). The same value can be shown twice, e.g. `:c.` in RÉSULTAT
 * and `La mutation c` in CONCLUSION.
 */
function setLabel(id, value) {
  const labels = document.querySelectorAll(`[data-derived="${CSS.escape(id)}"]`);
  if (labels.length === 0) return false;
  for (const label of labels) {
    label.dataset.value = value;
    label.textContent = value || "………";
    label.classList.toggle("is-empty", !value);
  }
  return true;
}

/** Writes a value into every RÉSULTAT/CONCLUSION input bound to this id. */
function setInput(id, value) {
  const inputs = document.querySelectorAll(`input[data-field="${CSS.escape(id)}"]`);
  if (inputs.length === 0) return false;
  for (const input of inputs) {
    input.value = value;
    resizeAnalysisInput(input);
  }
  return true;
}

/** Copies one edited source field into its derived RÉSULTAT/CONCLUSION fields. */
function syncDerivedFromTarget(sourceId, sourceValue) {
  const mapper = TARGET_COPIES[sourceId];
  if (!mapper) return;
  for (const [id, value] of Object.entries(mapper(sourceValue))) {
    if (!setLabel(id, value)) setInput(id, value);
    setField(id, value);
  }
}

/** On first render, fills derived fields from the values already loaded. */
function seedDerivedFromTargets(container) {
  for (const [sourceId, mapper] of Object.entries(TARGET_COPIES)) {
    const source = container.querySelector(
      `input[data-field="${CSS.escape(sourceId)}"]`,
    );
    if (!source || !source.value.trim()) continue;
    for (const [id, value] of Object.entries(mapper(source.value))) {
      const label = container.querySelector(`[data-derived="${CSS.escape(id)}"]`);
      if (label) {
        if (!label.dataset.value) setLabel(id, value);
        continue;
      }
      const inputs = container.querySelectorAll(`input[data-field="${CSS.escape(id)}"]`);
      for (const input of inputs) {
        if (!input.value.trim()) input.value = value;
      }
    }
  }
}

/** Builds an inline input used by the PDF-like ANALYSE section. */
function analysisInput(field, className = "", idSuffix = "") {
  const id = esc(field.id);
  const domId = `field-${id}${idSuffix ? `-${idSuffix}` : ""}`;
  return `<input id="${domId}" class="input analysis-input ${className}" type="text"
    value="${esc(field.value)}" data-field="${id}" placeholder="………"
    aria-label="${esc(field.label)}" title="${esc(field.label)}" autocomplete="off" />`;
}

/** Offscreen canvas context used to measure inline ANALYSE input widths. */
let measureContext = null;

/** Resizes an inline ANALYSE input to fit its content (PDF-like blanks). */
function resizeAnalysisInput(element) {
  if (!element.classList?.contains("analysis-input")) return;
  if (element.classList.contains("analysis-fill")) return;
  if (!element.isConnected) return;
  measureContext ??= document.createElement("canvas").getContext("2d");
  if (!measureContext) return;
  const style = getComputedStyle(element);
  measureContext.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const text = element.value || element.placeholder || "";
  const textWidth = measureContext.measureText(text).width;
  const padding =
    (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  const border =
    (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.borderRightWidth) || 0);
  const minWidth = parseFloat(style.minWidth) || 44;
  const width = Math.max(Math.ceil(textWidth + padding + border + 4), minWidth);
  element.style.width = `${width}px`;
}

/** Generic grid field markup, used outside the ANALYSE section. */
function fieldMarkup(field) {
  const label = `
    <span class="field-label">
      ${esc(field.label)}
      ${field.used_in_report ? "" : '<em class="tag">info</em>'}
    </span>`;
  if (field.kind === "image") {
    return `
      <div class="field field-image">
        ${label}
        ${fieldControl(field)}
      </div>`;
  }
  return `
    <label class="field" for="field-${esc(field.id)}">
      ${label}
      ${fieldControl(field)}
    </label>`;
}

/** Renders the ANALYSE group like the PDF template: table then sentences. */
function analysisMarkup(group) {
  const fields = new Map(group.fields.map((field) => [field.id, field]));
  const used = new Set();
  const input = (id, className = "", idSuffix = "") => {
    const field = fields.get(id);
    if (!field) return "";
    used.add(id);
    return analysisInput(field, className, idSuffix);
  };
  const derived = (id) => {
    const field = fields.get(id);
    if (!field) return "";
    used.add(id);
    const value = String(field.value ?? "").trim();
    return `<span class="analysis-value${value ? "" : " is-empty"}"
      data-derived="${esc(id)}" data-field="${esc(id)}" data-value="${esc(value)}"
      aria-label="${esc(field.label)}" title="${esc(field.label)}">${esc(value || "………")}</span>`;
  };

  const table = `
    <div class="analysis-table">
      <div class="analysis-cell analysis-cell-label">TYPE DE PRÉLÉVEMENT :</div>
      <div class="analysis-cell analysis-cell-value">${input("sample_type", "analysis-fill")}</div>
      <div class="analysis-cell analysis-cell-label">INDICATION :</div>
      <div class="analysis-cell analysis-cell-value">${input("indication", "analysis-fill")}</div>
      <div class="analysis-cell analysis-cell-label">VARIANT(S) CIBLE(S) :</div>
      <div class="analysis-cell analysis-cell-value analysis-cell-variant">
        <div class="analysis-line">
          ${input("variant_target_name")}
          <span class="analysis-part">
            <span class="analysis-text">(NM_</span>
            ${input("variant_target_nm")}
            <span class="analysis-text">) :</span>
          </span>
        </div>
        <div class="analysis-line analysis-line-indent">
          <span class="analysis-part">
            <span class="analysis-bullet">•</span>
            <span class="analysis-text">C.</span>
            ${input("variant_target_c")}
          </span>
        </div>
      </div>
    </div>`;

  const result = `
    <div class="analysis-block">
      <h3 class="analysis-heading">RÉSULTAT :</h3>
      <p class="analysis-sentence">
        <span class="analysis-part">
          <span class="analysis-text">Le Variant</span>
          ${derived("variant_target_name")}
        </span>
        <span class="analysis-part">
          <span class="analysis-text">(NM_</span>
          ${derived("result_nm")}
          <span class="analysis-text">) :c.</span>${derived("conclusion_c")}
        </span>
        ${input("result_note")}
        <span class="analysis-text">détectée dans l’échantillon analysé</span>
        ${input("result_sample")}
      </p>
    </div>`;

  const conclusion = `
    <div class="analysis-block">
      <h3 class="analysis-heading">CONCLUSION :</h3>
      <p class="analysis-sentence analysis-sentence-bold">
        <span class="analysis-part">
          <span class="analysis-text">La mutation c</span>
          ${derived("conclusion_c")}
        </span>
        <span class="analysis-part">
          <span class="analysis-text">du gène</span>
          ${derived("variant_target_name")}
          ${input("conclusion_sample")}
        </span>
        <span class="analysis-text">dans le prélèvement analysée.</span>
      </p>
    </div>`;

  const extras = group.fields.filter((field) => !used.has(field.id));
  const extraMarkup =
    extras.length === 0
      ? ""
      : `<div class="grid analysis-extra">${extras.map(fieldMarkup).join("")}</div>`;

  return `<div class="analysis-sheet">${table}${result}${conclusion}${extraMarkup}</div>`;
}

function renderFields(fields) {
  const container = document.querySelector("[data-dev-persist]");
  if (!container) return;
  const groups = groupFields(fields);
  container.innerHTML = groups
    .map((group) => {
      const body =
        group.name === "Analyse"
          ? analysisMarkup(group)
          : `<div class="grid">${group.fields.map(fieldMarkup).join("")}</div>`;
      return `
      <section class="group">
        <h2 class="group-title">${esc(group.name)}</h2>
        ${body}
      </section>`;
    })
    .join("");
  initDatePickers(container);
  seedDerivedFromTargets(container);
  for (const input of container.querySelectorAll(".analysis-input")) {
    resizeAnalysisInput(input);
  }
  for (const input of container.querySelectorAll(".image-field input[data-field]")) {
    refreshImagePreview(input);
  }
  if (!listenersBound) {
    listenersBound = true;
    container.addEventListener("input", onFieldInput);
    container.addEventListener("change", onFieldInput);
    container.addEventListener("click", onContainerClick);
  }
  return groups;
}

function onFieldInput(event) {
  const element = event.target;
  if (!element || !element.dataset || !element.dataset.field) return;
  setField(element.dataset.field, element.value);
  resizeAnalysisInput(element);
  syncDerivedFromTarget(element.dataset.field, element.value);
  if (element.closest(".image-field")) scheduleImagePreview(element);
}

async function onContainerClick(event) {
  const button = event.target.closest?.("[data-pick-image]");
  if (!button) return;
  if (!invoke) {
    status("error", "API Tauri indisponible.");
    return;
  }
  try {
    const path = await invoke("pick_image");
    if (!path) return;
    const id = button.dataset.pickImage;
    const input = document.querySelector(`input[data-field="${CSS.escape(id)}"]`);
    if (input) {
      clearTimeout(previewTimers.get(id));
      previewTimers.delete(id);
      input.value = path;
      setField(id, path);
      refreshImagePreview(input);
    }
  } catch (error) {
    status("error", String(error));
  }
}

async function loadTemplate() {
  if (!invoke) {
    status("error", "API Tauri indisponible.");
    return;
  }
  setSignals({ busy: true, output: "", outputName: "" });
  status("busy", "Chargement du modèle…");
  try {
    const data = await invoke("load_template");
    editDefaults.clear();
    for (const field of data.fields) {
      editDefaults.set(field.id, field.value);
    }
    const fields = applyEdits(data.fields);
    const groups = groupFields(fields);
    renderFields(fields);
    setSignals({
      templateName: data.name,
      fields,
      groups: groups.map((group) => group.name),
    });
    rememberState();
    status("ok", `Modèle chargé : ${data.name} (${data.fields.length} champs).`);
  } catch (error) {
    status("error", String(error));
  } finally {
    setSignals({ busy: false });
  }
}

function resetFields() {
  edits.clear();
  outputPath = "";
  setSignals({ output: "", outputName: "" });
  loadTemplate();
}

async function generate() {
  if (!invoke) {
    status("error", "API Tauri indisponible.");
    return;
  }
  const fields = currentFields();
  if (fields.length === 0) {
    status("error", "Le modèle n'est pas encore chargé.");
    return;
  }
  setSignals({ busy: true, output: "", outputName: "" });
  status("busy", "Génération du rapport PDF…");
  try {
    // Arguments are grouped into one `args` object (see GenerateArgs in lib.rs).
    const result = await invoke("generate_report", { args: { values: fields } });
    if (!result) {
      status("", "Génération annulée.");
      return;
    }
    outputPath = result.output;
    setSignals({ output: result.output, outputName: result.name });
    rememberState();
    status("ok", `Rapport généré : ${result.name}`);
  } catch (error) {
    status("error", String(error));
  } finally {
    setSignals({ busy: false });
  }
}

async function openOutput() {
  if (!invoke) return;
  try {
    if (!outputPath) return;
    await invoke("open_path", { path: outputPath });
  } catch (error) {
    status("error", String(error));
  }
}

window.resetFields = resetFields;
window.generate = generate;
window.openOutput = openOutput;
window.loadTemplate = loadTemplate;

wireDatePickerDismissal();

// Restore edited values saved before a reload, if any.
try {
  const saved = sessionStorage.getItem("rapport-sanger-state");
  if (saved) {
    const state = JSON.parse(saved);
    if (state && typeof state === "object") {
      outputPath = state.output ?? "";
      for (const field of state.fields ?? []) {
        if (typeof field?.id === "string" && typeof field?.value === "string" && field.value !== "") {
          edits.set(field.id, field.value);
        }
      }
      if (outputPath) {
        setSignals({ output: outputPath });
      }
    }
  }
} catch {
  /* sessionStorage unavailable: start clean */
}

loadTemplate();
