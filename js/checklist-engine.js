/* ============================================
   MOTEUR DE CHECK-LISTS
   ============================================ */

const CHECKLISTS = {}; // registre rempli par js/checklists.js
let activeChecklist = null;
let checklistSaveInProgress = false;

function registerChecklist(id, config) {
    CHECKLISTS[id] = config;
}


/* ---------- POSTE ACTUEL ---------- */

function getPosteFromDate(date = new Date()) {
    const h = new Date(date).getHours();
    if (h >= 6 && h < 14) return "matin";
    if (h >= 14 && h < 20) return "apres-midi";
    return "nuit";
}

function currentPoste() {
    return getPosteFromDate(new Date());
}


/* ---------- AFFICHER LE DASHBOARD ---------- */

function showDashboard() {
    if (!canLeaveChecklist()) return;
    activeChecklist = null;
    rememberDashboardView("dashboard");

    document.getElementById("dashboard").style.display = "block";

    const zone = document.getElementById("checklist-zone");
    zone.style.display = "none";
   
   const hz = document.getElementById("history-zone");
    if (hz) hz.style.display = "none";
    const historyV2Zone = document.getElementById("history-v2-zone");
    if (historyV2Zone) historyV2Zone.style.display = "none";
    const maintenanceZone = document.getElementById("maintenance-zone");
    if (maintenanceZone) maintenanceZone.style.display = "none";
    const waterConsumptionZone = document.getElementById("water-consumption-zone");
    if (waterConsumptionZone) waterConsumptionZone.style.display = "none";
    const surchauffeeConsumptionZone = document.getElementById("surchauffee-consumption-zone");
    if (surchauffeeConsumptionZone) surchauffeeConsumptionZone.style.display = "none";
    const boilerDailyZone = document.getElementById("boiler-daily-zone");
    if (boilerDailyZone) boilerDailyZone.style.display = "none";

    zone.innerHTML = "";

    document.querySelectorAll(".menu-item").forEach(mi => mi.classList.remove("active"));
    const first = document.querySelector(".sidebar .menu-item");
    if (first) first.classList.add("active");
    if (window.refreshDashboardChecklistStatuses) {
        window.refreshDashboardChecklistStatuses();
    }
}

function cancelChecklist() {
    if (activeChecklist) {
        saveChecklistDraft();
    }
    activeChecklist = null;
    showDashboard();
}

function rememberDashboardView(view) {
    sessionStorage.setItem("dashboard-view", view);
}


/* ---------- GESTION DES BROUILLONS (LOCALSTORAGE) ---------- */

const DRAFT_PREFIX = "indus_draft_";
let draftSaveTimer = null;

function getDraftStorageKey(utilityId, poste, recordId = null) {
    const session = typeof getSession === "function" ? getSession() : null;
    const technicianId = session?.id ? String(session.id) : "guest";
    if (recordId) {
        return `${DRAFT_PREFIX}edit_${technicianId}_${recordId}`;
    }
    return `${DRAFT_PREFIX}${technicianId}_${utilityId}_${poste}`;
}

function extractChecklistFormData() {
    if (!activeChecklist || !activeChecklist.id) return null;
    const cfg = CHECKLISTS[activeChecklist.id];
    if (!cfg) return null;

    const values = { ...(activeChecklist.data || {}) };

    for (const section of cfg.sections) {
        if (section.night && activeChecklist.poste !== "nuit") continue;
        for (const f of section.fields) {
            if (f.night && activeChecklist.poste !== "nuit") continue;
            if (f.type === "checkbox-group") {
                values[f.id] = Array.from(document.querySelectorAll('input[name="' + f.id + '"]:checked'))
                    .map((input) => input.value);
                continue;
            }

            const el = document.getElementById(f.id);
            if (!el) {
                if (activeChecklist.data && activeChecklist.data[f.id] !== undefined) {
                    values[f.id] = activeChecklist.data[f.id];
                }
                continue;
            }

            if (f.type === "radio") {
                const checked = document.querySelector('input[name="' + f.id + '"]:checked');
                if (checked) {
                    values[f.id] = checked.value;
                } else if (activeChecklist.recordId && activeChecklist.data && activeChecklist.data[f.id] !== undefined) {
                    values[f.id] = activeChecklist.data[f.id];
                } else {
                    values[f.id] = "";
                }
            } else if (f.type === "checkbox") {
                values[f.id] = el.checked ? f.label2 : "";
            } else {
                values[f.id] = el.value;
            }
        }
    }

    return values;
}

function updateDraftIndicator(statusText) {
    const indicator = document.getElementById("draft-status-indicator");
    if (indicator) {
        indicator.textContent = statusText;
    }
}

function saveChecklistDraft() {
    if (!activeChecklist || !activeChecklist.id) return;
    const values = extractChecklistFormData();
    if (!values) return;

    const hasAnyContent = Object.entries(values).some(([key, val]) => {
        if (key === "_modifications") return false;
        if (Array.isArray(val)) return val.length > 0;
        return val !== "" && val !== null && val !== undefined;
    });

    const key = getDraftStorageKey(activeChecklist.id, activeChecklist.poste, activeChecklist.recordId);

    if (!hasAnyContent) {
        try { localStorage.removeItem(key); } catch {}
        updateDraftIndicator("");
        return;
    }

    const session = typeof getSession === "function" ? getSession() : null;
    const technicianId = session?.id ? String(session.id) : "guest";

    const payload = {
        technicianId,
        utilityId: activeChecklist.id,
        poste: activeChecklist.poste,
        openedAt: activeChecklist.openedAt ? activeChecklist.openedAt.toISOString() : new Date().toISOString(),
        recordId: activeChecklist.recordId,
        savedAt: new Date().toISOString(),
        data: values
    };

    try {
        localStorage.setItem(key, JSON.stringify(payload));
        const timeStr = new Date().toLocaleTimeString("fr-FR");
        updateDraftIndicator("💾 Brouillon auto-enregistré (" + timeStr + ")");
    } catch (e) {
        console.warn("Erreur sauvegarde brouillon :", e);
    }
}

function scheduleDraftSave() {
    if (draftSaveTimer) clearTimeout(draftSaveTimer);
    draftSaveTimer = setTimeout(() => {
        saveChecklistDraft();
    }, 350);
}

function loadChecklistDraft(utilityId, poste, recordId = null, promptIfExpired = true) {
    const key = getDraftStorageKey(utilityId, poste, recordId);
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !parsed.data || typeof parsed.data !== "object") return null;

        if (parsed.savedAt && promptIfExpired) {
            const ageMs = Date.now() - new Date(parsed.savedAt).getTime();
            if (ageMs > 24 * 3600 * 1000) {
                const savedDateStr = new Date(parsed.savedAt).toLocaleString("fr-FR");
                const shouldKeep = window.confirm(
                    `Un ancien brouillon de plus de 24 heures existe pour cette check-list (sauvegardé le ${savedDateStr}).\n\n` +
                    `Voulez-vous restaurer ces données ?\n` +
                    `• OK : Restaurer ce brouillon\n` +
                    `• Annuler : Supprimer ce brouillon et repartir d'un formulaire vierge`
                );
                if (!shouldKeep) {
                    clearChecklistDraft(utilityId, poste, recordId);
                    return null;
                }
            }
        }
        return parsed;
    } catch {
        return null;
    }
}

function clearChecklistDraft(utilityId, poste, recordId = null) {
    const key = getDraftStorageKey(utilityId, poste, recordId);
    try {
        localStorage.removeItem(key);
    } catch {}
}

function hasChecklistDraft(utilityId, poste, recordId = null) {
    const key = getDraftStorageKey(utilityId, poste, recordId);
    try {
        const raw = localStorage.getItem(key);
        return Boolean(raw);
    } catch {
        return false;
    }
}

function discardCurrentDraft() {
    if (!activeChecklist) return;
    const ok = window.confirm("Voulez-vous vraiment effacer ce brouillon et réinitialiser tous les champs ?");
    if (!ok) return;

    clearChecklistDraft(activeChecklist.id, activeChecklist.poste, activeChecklist.recordId);
    if (activeChecklist.recordId) {
        editChecklistRecord(activeChecklist.recordId);
    } else {
        openChecklist(activeChecklist.id);
    }
}

window.loadChecklistDraft = loadChecklistDraft;
window.hasChecklistDraft = hasChecklistDraft;
window.clearChecklistDraft = clearChecklistDraft;
window.saveChecklistDraft = saveChecklistDraft;
window.discardCurrentDraft = discardCurrentDraft;


/* ---------- OUVRIR UNE CHECK-LIST ----------
   Navigation libre : appelée à chaque clic dans la sidebar,
   même si une autre check-list est déjà ouverte.
   Le formulaire est toujours reconstruit à neuf. ---------- */

async function openChecklist(id, record = null) {
    const cfg = CHECKLISTS[id];
    if (!cfg) { alert("Check-list introuvable : " + id); return; }
    if (!canLeaveChecklist()) return;

    const currentShift = record ? record.poste : currentPoste();

    // Vérifier si un brouillon existe
    let draft = loadChecklistDraft(id, currentShift, record ? record.id : null, true);

    // Ajustement 2 : Conserver le poste et openedAt du brouillon
    const poste = (draft && draft.poste) ? draft.poste : currentShift;
    const openedAt = (draft && draft.openedAt) ? new Date(draft.openedAt) : new Date();

    if (!record) {
        const interval = getPosteInterval(poste, openedAt);
        const { data, error } = await db.from("measurements")
            .select("id")
            .eq("utility_name", id)
            .eq("poste", poste)
            .gte("recorded_at", interval.start.toISOString())
            .lt("recorded_at", interval.end.toISOString())
            .limit(1);

        if (error) {
            alert("Impossible de vérifier cette check-list : " + error.message);
            return;
        }
        if (data && data.length) {
            alert("Cette check-list a déjà été remplie pour le poste " + poste + ". Elle sera disponible au prochain poste.");
            return;
        }
    }

    // Masquer le dashboard, afficher la zone check-list
    document.getElementById("dashboard").style.display = "none";

    const zone = document.getElementById("checklist-zone");
    zone.style.display = "block";
    const hz = document.getElementById("history-zone");
    if (hz) hz.style.display = "none";
    const historyV2Zone = document.getElementById("history-v2-zone");
    if (historyV2Zone) historyV2Zone.style.display = "none";
    const maintenanceZone = document.getElementById("maintenance-zone");
    if (maintenanceZone) maintenanceZone.style.display = "none";
    const waterConsumptionZone = document.getElementById("water-consumption-zone");
    if (waterConsumptionZone) waterConsumptionZone.style.display = "none";
    const surchauffeeConsumptionZone = document.getElementById("surchauffee-consumption-zone");
    if (surchauffeeConsumptionZone) surchauffeeConsumptionZone.style.display = "none";
    const boilerDailyZone = document.getElementById("boiler-daily-zone");
    if (boilerDailyZone) boilerDailyZone.style.display = "none";

    // Construire TOUT le contenu, y compris le titre (écrase l'ancien)
    let html = '<div class="page-header"><h1>' + cfg.icon + " " + cfg.title + '</h1></div>';

    if (draft && draft.data) {
        const savedTime = new Date(draft.savedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
        html += `
        <div id="checklist-draft-banner" class="card" style="background: rgba(140, 92, 255, 0.12); border: 1px solid var(--primary); border-radius: 12px; padding: 12px 18px; margin-bottom: 20px; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;">
            <div style="font-size: 13px; color: var(--foreground);">
                📝 <strong>Brouillon restauré :</strong> Une saisie non enregistrée pour le poste <strong>${poste}</strong> a été récupérée (sauvegardée à ${savedTime}).
            </div>
            <button type="button" class="btn btn-secondary" style="padding: 6px 12px; font-size: 12px;" onclick="discardCurrentDraft()">🗑️ Effacer le brouillon</button>
        </div>`;
    }

    for (const section of cfg.sections) {
        const hidden = section.night && poste !== "nuit" ? " hidden" : "";
        html += '<div class="section' + (section.night ? " night-only" : "") + hidden + '">';
        html += '<div class="section-header">' + section.title + '</div>';
        html += '<div class="section-body"><div class="form-grid">';

        for (const field of section.fields) {
            if (field.night && poste !== "nuit") continue;
            html += renderField(field, section);
        }
        html += '</div></div></div>';
    }

    html += `
    <div class="actions" style="display:flex; justify-content:flex-end; align-items:center; gap:12px; margin:25px 0;">
        <span id="draft-status-indicator" style="font-size:12px; color:var(--muted); margin-right:auto;"></span>
        <button class="btn btn-secondary" onclick="cancelChecklist()">Annuler</button>
        <button class="btn btn-success" id="checklist-save-button" onclick="saveChecklist('${id}')">💾 ${record ? "Enregistrer les modifications" : "Enregistrer"}</button>
    </div>`;

    zone.innerHTML = html;

    let initialData = record && record.data && typeof record.data === "object" ? { ...record.data } : {};
    if (draft && draft.data) {
        initialData = { ...initialData, ...draft.data };
    }

    activeChecklist = {
        id,
        recordId: record ? record.id : null,
        poste,
        openedAt,
        data: initialData
    };
    rememberDashboardView("dashboard");

    for (const section of cfg.sections) {
        for (const field of section.fields) {
            if (field.night && poste !== "nuit") continue;
            const value = activeChecklist.data[field.id];
            if (value === undefined) continue;
            if (field.type === "radio") {
                const option = Array.from(document.querySelectorAll('input[name="' + field.id + '"]'))
                    .find((input) => input.value === String(value));
                if (option) option.checked = true;
            } else if (field.type === "checkbox-group") {
                const selectedValues = Array.isArray(value) ? value : [value];
                document.querySelectorAll('input[name="' + field.id + '"]').forEach((input) => {
                    input.checked = selectedValues.includes(input.value);
                });
            } else if (field.type === "checkbox") {
                const input = document.getElementById(field.id);
                if (input) input.checked = value === field.label2;
            } else {
                const input = document.getElementById(field.id);
                if (input) input.value = value;
            }
            if (field.min !== undefined && field.max !== undefined && value !== "") {
                checkRange(field.id, field.min, field.max, "status_" + field.id);
            }
        }
    }
    attachChecklistValidation();

    // Surligner l'item du menu cliqué
    document.querySelectorAll(".menu-item").forEach(mi => mi.classList.remove("active"));
    document.querySelectorAll(".sidebar .menu-item").forEach(mi => {
        const oc = mi.getAttribute("onclick");
        if (oc && oc.includes("'" + id + "'")) {
            mi.classList.add("active");
        }
    });

    window.scrollTo(0, 0);
    return true;
}

const POSTE_INTERVALS = {
    matin: { startHour: 6, endHour: 14, nextDay: false },
    "apres-midi": { startHour: 14, endHour: 20, nextDay: false },
    nuit: { startHour: 20, endHour: 6, nextDay: true }
};

function getPosteInterval(poste, anchorDate = new Date()) {
    const now = new Date(anchorDate);
    const resolvedPoste = (poste && POSTE_INTERVALS[poste])
        ? poste
        : getPosteFromDate(now);
    const config = POSTE_INTERVALS[resolvedPoste];

    const start = new Date(now);
    if (now.getHours() < config.startHour) {
        start.setDate(start.getDate() - 1);
    }
    start.setHours(config.startHour, 0, 0, 0);

    const end = new Date(start);
    if (config.nextDay) {
        end.setDate(end.getDate() + 1);
    }
    end.setHours(config.endHour, 0, 0, 0);

    return { start, end };
}

window.POSTE_INTERVALS = POSTE_INTERVALS;
window.getPosteInterval = getPosteInterval;
window.getPosteFromDate = getPosteFromDate;
window.currentPoste = currentPoste;


function getChecklistRadioValue(fieldId) {
    const selected = document.querySelector('input[name="' + fieldId + '"]:checked');
    if (selected) return selected.value;
    if (activeChecklist?.recordId && activeChecklist.data?.[fieldId] !== undefined) {
        return String(activeChecklist.data[fieldId]);
    }
    return null;
}

function isChecklistFieldRequired(field, section = null) {
    if (field.required === false || field.id === "commentaire" || field.id === "dosage_info") return false;

    if (field.requiredWhen) {
        const condition = field.requiredWhen;
        if (getChecklistRadioValue(condition.field) !== condition.value) return false;
    }

    if (section?.activeField && field.id !== section.activeField) {
        const state = getChecklistRadioValue(section.activeField);
        if (state === "Inactive") return false;
    }
    return true;
}

function checklistMissingFields() {
    if (!activeChecklist) return [];
    const cfg = CHECKLISTS[activeChecklist.id];
    const missing = [];

    for (const section of cfg.sections) {
        if (section.night && activeChecklist.poste !== "nuit") continue;
        for (const field of section.fields) {
            if (field.night && activeChecklist.poste !== "nuit") continue;
            if (!isChecklistFieldRequired(field, section)) continue;
            let hasValue = false;
            if (field.type === "radio") {
                hasValue = Boolean(getChecklistRadioValue(field.id));
            } else if (field.type === "checkbox-group") {
                hasValue = Boolean(document.querySelector('input[name="' + field.id + '"]:checked'));
            } else if (field.type === "checkbox") {
                hasValue = Boolean(document.getElementById(field.id)?.checked);
            } else {
                hasValue = Boolean(document.getElementById(field.id)?.value.trim());
            }
            if (!hasValue) missing.push(field);
        }
    }
    return missing;
}

function showChecklistErrors(missing) {
    document.querySelectorAll("#checklist-zone .field-error").forEach((message) => {
        message.hidden = true;
    });
    document.querySelectorAll("#checklist-zone [aria-invalid='true']").forEach((input) => {
        input.removeAttribute("aria-invalid");
    });

    for (const field of missing) {
        const message = document.getElementById("error_" + field.id);
        if (message) message.hidden = false;

        const inputs = field.type === "radio" || field.type === "checkbox-group"
            ? document.querySelectorAll('input[name="' + field.id + '"]')
            : [document.getElementById(field.id)];
        inputs.forEach((input) => input?.setAttribute("aria-invalid", "true"));
    }
}

async function validateCounterInput(fieldId) {
    if (!activeChecklist || !activeChecklist.id) return;
    const field = Object.values(CHECKLISTS)
        .flatMap((checklist) => checklist.sections)
        .flatMap((section) => section.fields)
        .find((candidate) => candidate.id === fieldId);

    const input = document.getElementById(fieldId);
    const error = document.getElementById("counter_error_" + fieldId);
    if (!field || !input || !error) return;

    const raw = input.value.trim();
    if (!raw) {
        error.hidden = true;
        input.removeAttribute("aria-invalid");
        return;
    }

    const currentValue = Number(raw);
    if (Number.isNaN(currentValue)) {
        error.hidden = true;
        input.removeAttribute("aria-invalid");
        return;
    }

    let previousValue;
    try {
        previousValue = await getPreviousCounterValue(activeChecklist.id, fieldId, activeChecklist.recordId || null);
    } catch (requestError) {
        error.textContent = "Impossible de vérifier le compteur précédent : " + requestError.message;
        error.hidden = false;
        input.setAttribute("aria-invalid", "true");
        return;
    }

    if (previousValue !== null && currentValue < previousValue) {
        error.textContent = `Le compteur ${field.label} ne peut pas être inférieur à l'ancien compteur. L'ancien compteur est : ${previousValue}.`;
        error.hidden = false;
        input.setAttribute("aria-invalid", "true");
        return;
    }

    error.hidden = true;
    input.removeAttribute("aria-invalid");
}

function attachChecklistValidation() {
    const cfg = CHECKLISTS[activeChecklist.id];
    for (const section of cfg.sections) {
        if (section.night && activeChecklist.poste !== "nuit") continue;
        for (const field of section.fields) {
            if (field.night && activeChecklist.poste !== "nuit") continue;
            const inputs = field.type === "radio" || field.type === "checkbox-group"
                ? document.querySelectorAll('input[name="' + field.id + '"]')
                : [document.getElementById(field.id)];
            inputs.forEach((input) => {
                if (!input) return;
                if (isChecklistFieldRequired(field, section)) {
                    input.setAttribute("aria-describedby", "error_" + field.id);
                }
                const clearError = () => {
                    if (!checklistMissingFields().some((missing) => missing.id === field.id)) {
                        const message = document.getElementById("error_" + field.id);
                        if (message) message.hidden = true;
                        inputs.forEach((fieldInput) => fieldInput?.removeAttribute("aria-invalid"));
                    }
                };
                input.addEventListener("input", () => {
                    clearError();
                    scheduleDraftSave();
                    if (field.id.startsWith("cpt_")) {
                        validateCounterInput(field.id);
                    }
                });
                input.addEventListener("change", () => {
                    if (activeChecklist) {
                        if (field.type === "radio") {
                            const checked = document.querySelector('input[name="' + field.id + '"]:checked');
                            activeChecklist.data[field.id] = checked ? checked.value : "";
                        } else if (field.type === "checkbox-group") {
                            activeChecklist.data[field.id] = Array.from(document.querySelectorAll('input[name="' + field.id + '"]:checked')).map((item) => item.value);
                        } else if (field.type === "checkbox") {
                            activeChecklist.data[field.id] = input.checked ? field.label2 : "";
                        } else {
                            activeChecklist.data[field.id] = input.value;
                        }
                    }
                    clearError();
                    scheduleDraftSave();
                    if (field.id.startsWith("cpt_")) {
                        validateCounterInput(field.id);
                    }
                });
            });
        }

        if (section.activeField) {
            document.querySelectorAll('input[name="' + section.activeField + '"]').forEach((input) => {
                input.addEventListener("change", () => {
                    scheduleDraftSave();
                    const state = document.querySelector('input[name="' + section.activeField + '"]:checked')?.value;
                    if (state !== "Inactive") return;
                    for (const field of section.fields) {
                        if (field.id === section.activeField) continue;
                        const message = document.getElementById("error_" + field.id);
                        if (message) message.hidden = true;
                        const fieldInputs = field.type === "radio" || field.type === "checkbox-group"
                            ? document.querySelectorAll('input[name="' + field.id + '"]')
                            : [document.getElementById(field.id)];
                        fieldInputs.forEach((fieldInput) => fieldInput?.removeAttribute("aria-invalid"));
                    }
                });
            });
        }
    }
}

function canLeaveChecklist() {
    if (!activeChecklist) return true;
    const missing = checklistMissingFields();
    if (!missing.length) return true;

    showChecklistErrors(missing);
    saveChecklistDraft();

    const shouldDiscard = window.confirm(
        "Certains champs obligatoires ne sont pas remplis.\n\n" +
        "Vos saisies actuelles sont enregistrées en brouillon sur cet appareil.\n\n" +
        "OK pour quitter (brouillon conservé), Annuler pour rester sur la page."
    );

    if (!shouldDiscard) {
        const field = missing[0];
        const input = field.type === "radio" || field.type === "checkbox-group"
            ? document.querySelector('input[name="' + field.id + '"]')
            : document.getElementById(field.id);
        input?.scrollIntoView({ behavior: "smooth", block: "center" });
        input?.focus();
        return false;
    }

    return true;
}

async function editChecklistRecord(recordId) {
    const session = getSession();
    if (!session) {
        alert("Session technicien introuvable.");
        return;
    }

    let query = db.from("measurements")
        .select("*")
        .eq("id", recordId);
    if (session.role !== "admin") query = query.eq("technician_id", session.id);
    const { data, error } = await query.maybeSingle();

    if (error || !data) {
        alert(error ? "Erreur : " + error.message : session.role === "admin"
            ? "Ce relevé est introuvable."
            : "Vous pouvez uniquement modifier vos propres saisies.");
        return;
    }
    await openChecklist(data.utility_name, data);
}

window.addEventListener("beforeunload", (event) => {
    if (activeChecklist) {
        saveChecklistDraft();
        if (checklistMissingFields().length) {
            event.preventDefault();
            event.returnValue = "";
        }
    }
});


/* ---------- RENDU D'UN CHAMP ---------- */

function renderField(f, section = null) {

    let info = "";
    if (f.min !== undefined || f.max !== undefined) {
        const limits = [
            f.min !== undefined ? "Min : " + f.min : "",
            f.max !== undefined ? "Max : " + f.max : ""
        ].filter(Boolean).join(" / ");
        info = '<div class="range-info">' + limits + (f.unit || "") + '</div>';
    } else if (f.hint) {
        info = '<div class="range-info">' + f.hint + '</div>';
    }

    const hasRange = f.min !== undefined || f.max !== undefined;
    const statusDiv = hasRange
        ? '<div id="status_' + f.id + '" class="status" aria-live="polite"></div>'
        : "";
    const readonly = f.id === "dosage_info" ? " readonly" : "";
    const conditionallyRequired = Boolean(f.requiredWhen || (section?.activeField && f.id !== section.activeField));
    const error = (isChecklistFieldRequired(f, section) || conditionallyRequired)
        ? '<div class="field-error" id="error_' + f.id + '" hidden>Ce champ est obligatoire pour enregistrer.</div>'
        : "";
    const counterError = String(f.id).startsWith("cpt_")
        ? '<div class="field-error" id="counter_error_' + f.id + '" hidden></div>'
        : "";

    let input = "";

    if (f.type === "number") {
        const oninput = hasRange
            ? ' oninput="checkRange(\'' + f.id + '\',' + (f.min !== undefined ? f.min : "null") + ',' + (f.max !== undefined ? f.max : "null") + ',\'status_' + f.id + '\')"'
            : "";
        const counterMin = String(f.id).startsWith("cpt_") && f.min === undefined ? ' min="0"' : "";
        const minAttr = f.min !== undefined ? ' min="' + f.min + '"' : "";
        const maxAttr = f.max !== undefined ? ' max="' + f.max + '"' : "";
        input = '<input type="number" step="any" id="' + f.id + '"' + counterMin + minAttr + maxAttr + oninput + readonly + '>';
    }
    else if (f.type === "text") {
        input = '<input type="text" id="' + f.id + '"' + readonly + '>';
    }
    else if (f.type === "select") {
        input = '<select id="' + f.id + '"><option value="">Sélectionner</option>';
        for (const opt of f.options) {
            input += '<option>' + opt + '</option>';
        }
        input += '</select>';
    }
    else if (f.type === "radio") {
        input = '<div class="radio-group">';
        f.options.forEach((opt, i) => {
            const oid = f.id + "_" + i;
            input += '<div class="radio-option">'
                  + '<input type="radio" name="' + f.id + '" id="' + oid + '" value="' + opt + '">'
                  + '<label for="' + oid + '">' + opt + '</label>'
                  + '</div>';
        });
        input += '</div>';
    }
    else if (f.type === "checkbox-group") {
        input = '<div class="radio-group">';
        f.options.forEach((opt, i) => {
            const oid = f.id + "_" + i;
            input += '<div class="radio-option">'
                  + '<input type="checkbox" name="' + f.id + '" id="' + oid + '" value="' + opt + '">'
                  + '<label for="' + oid + '">' + opt + '</label>'
                  + '</div>';
        });
        input += '</div>';
    }
    else if (f.type === "checkbox") {
        input = '<div class="radio-group"><div class="radio-option">'
              + '<input type="checkbox" id="' + f.id + '">'
              + '<label for="' + f.id + '">' + f.label2 + '</label>'
              + '</div></div>';
    }
    else if (f.type === "textarea") {
        input = '<textarea rows="4" id="' + f.id + '" placeholder="Commentaire..."' + readonly + '></textarea>';
    }

    return '<div class="form-group"><label>' + f.label + '</label>' + input + error + counterError + info + statusDiv + '</div>';
}


/* ---------- CONTRÔLE MIN / MAX ---------- */

function checkRange(id, min, max, statusId) {
    const input = document.getElementById(id);
    const status = document.getElementById(statusId);
    if (!input || !status) return true;

    const raw = input.value.trim();
    if (!raw) {
        status.textContent = "";
        status.className = "status";
        input.removeAttribute("aria-invalid");
        return true;
    }

    const value = Number(raw);
    const valid = Number.isFinite(value)
        && (min === null || value >= min)
        && (max === null || value <= max);

    status.textContent = valid ? "🟢 Conforme" : "🔴 Hors limite";
    status.className = valid ? "status ok" : "status error";
    if (valid) input.removeAttribute("aria-invalid");
    else input.setAttribute("aria-invalid", "true");
    return valid;
}

function checklistRangeViolations() {
    if (!activeChecklist) return [];
    const cfg = CHECKLISTS[activeChecklist.id];
    const invalid = [];

    for (const section of cfg.sections) {
        if (section.night && activeChecklist.poste !== "nuit") continue;
        if (section.activeField && getChecklistRadioValue(section.activeField) === "Inactive") continue;

        for (const field of section.fields) {
            if (field.night && activeChecklist.poste !== "nuit") continue;
            if (field.type !== "number" || (field.min === undefined && field.max === undefined)) continue;

            const input = document.getElementById(field.id);
            const raw = input?.value.trim();
            if (!raw) continue;

            const value = Number(raw);
            if (!Number.isFinite(value)
                || (field.min !== undefined && value < field.min)
                || (field.max !== undefined && value > field.max)) {
                invalid.push({ field, value });
            }
        }
    }
    return invalid;
}

async function getPreviousCounterValue(utilityName, fieldId, currentRecordId = null) {
    let query = db.from("measurements")
        .select("data")
        .eq("utility_name", utilityName)
        .order("recorded_at", { ascending: false });

    if (currentRecordId) {
        query = query.neq("id", currentRecordId);
    }

    const { data, error } = await query;
    if (error) {
        throw new Error(error.message);
    }
    if (!Array.isArray(data)) {
        throw new Error("La réponse de la base de données est invalide.");
    }

    for (const row of data) {
        const value = row?.data?.[fieldId];
        if (value === undefined || value === null || value === "") continue;
        const numeric = Number(value);
        if (!Number.isNaN(numeric)) return numeric;
    }

    return null;
}

async function validateCounterFields(id) {
    const cfg = CHECKLISTS[id];
    if (!cfg) return null;

    for (const section of cfg.sections) {
        if (section.night && activeChecklist?.poste !== "nuit") continue;
        for (const field of section.fields) {
            if (!field.id || !String(field.id).startsWith("cpt_") || field.type !== "number") continue;

            const input = document.getElementById(field.id);
            if (!input) continue;

            const raw = input.value.trim();
            if (!raw) continue;

            const currentValue = Number(raw);
            if (Number.isNaN(currentValue)) continue;

            let previousValue;
            try {
                previousValue = await getPreviousCounterValue(id, field.id, activeChecklist?.recordId || null);
            } catch (requestError) {
                return {
                    message: `Impossible de vérifier le compteur ${field.label} : ${requestError.message}`,
                    blocking: true
                };
            }
            if (previousValue !== null && currentValue < previousValue) {
                return {
                    message: `Le compteur ${field.label} ne peut pas être inférieur à l'ancien compteur. L'ancien compteur est : ${previousValue}.`,
                    blocking: false
                };
            }
        }
    }

    return null;
}


/* ---------- ENREGISTREMENT VERS SUPABASE ---------- */

async function saveChecklist(id) {
    const cfg = CHECKLISTS[id];
    if (!activeChecklist || activeChecklist.id !== id || checklistSaveInProgress) return;

    checklistSaveInProgress = true;
    const saveButton = document.getElementById("checklist-save-button");
    const saveButtonLabel = saveButton?.textContent;
    if (saveButton) {
        saveButton.disabled = true;
        saveButton.textContent = "Enregistrement...";
    }

    try {
    const missing = checklistMissingFields();
    if (missing.length) {
        canLeaveChecklist();
        return;
    }

    const rangeErrors = checklistRangeViolations();
    if (rangeErrors.length) {
        const first = rangeErrors[0];
        alert("Enregistrement impossible : certaines valeurs sont hors limites.\n\n"
            + rangeErrors.slice(0, 8).map(item => item.field.label + " : " + item.value).join("\n")
            + (rangeErrors.length > 8 ? "\n… et " + (rangeErrors.length - 8) + " autre(s)." : ""));
        const firstInput = document.getElementById(first.field.id);
        firstInput?.scrollIntoView({ behavior: "smooth", block: "center" });
        firstInput?.focus();
        return;
    }

    const counterWarning = await validateCounterFields(id);
    if (counterWarning) {
        alert(counterWarning.message);
        if (counterWarning.blocking) return;
    }

    // Sauvegarde préventive du brouillon avant appel réseau
    saveChecklistDraft();
    const values = extractChecklistFormData();

    const session = getSession();
    let result = { error: null };
    if (activeChecklist.recordId) {
        const { data, error } = await db.functions.invoke("update-measurement", {
            body: {
                recordId: activeChecklist.recordId,
                technicianId: session.id,
                matricule: session.matricule,
                data: values
            }
        });
        if (error || !data?.success) {
            let message = data?.error || error?.message || "Impossible de modifier ce relevé.";
            if (error?.context && typeof error.context.json === "function") {
                try {
                    const response = await error.context.json();
                    message = response.error || message;
                } catch {
                    // Le message initial reste affiché si la réponse n'est pas JSON.
                }
            }
            alert("Erreur : " + message + "\n\n⚠️ Vos saisies restent en sécurité dans le brouillon local sur cet appareil.");
            return;
        }
    } else {
        const interval = getPosteInterval(activeChecklist.poste, activeChecklist.openedAt || new Date());
        const { data: existing, error: checkError } = await db.from("measurements")
            .select("id")
            .eq("utility_name", id)
            .eq("poste", activeChecklist.poste)
            .gte("recorded_at", interval.start.toISOString())
            .lt("recorded_at", interval.end.toISOString())
            .limit(1);
        if (checkError) {
            alert("Impossible de vérifier cette check-list : " + checkError.message);
            return;
        }
        if (existing && existing.length) {
            alert("Cette check-list a déjà été remplie pour ce poste.");
            showDashboard();
            return;
        }

        result = await db.from("measurements")
            .insert({
                technician_id: session.id,
                value: 0,
                data: values,
                poste: activeChecklist.poste,
                utility_name: id,
                recorded_at: new Date().toISOString()
            })
            .select("id")
            .single();
    }

    if (result.error || (!activeChecklist.recordId && !result.data?.id)) {
        alert("Erreur : " + (result.error?.message || "L'enregistrement n'a pas pu être confirmé dans la base de données.") + "\n\n⚠️ Vos saisies restent en sécurité dans le brouillon local sur cet appareil.");
        return;
    }

    // Suppression du brouillon uniquement après confirmation du succès Supabase
    clearChecklistDraft(id, activeChecklist.poste, activeChecklist.recordId);
    alert(activeChecklist.recordId ? "✅ Modifications enregistrées avec succès !" : "✅ Check-list enregistrée avec succès !");
    activeChecklist = null;
    showDashboard();
    } finally {
        checklistSaveInProgress = false;
        if (saveButton && activeChecklist?.id === id) {
            saveButton.disabled = false;
            saveButton.textContent = saveButtonLabel;
        }
    }
}
