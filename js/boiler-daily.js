/* Bilan journalier des chaudières vapeur et eau surchauffée. */
let boilerDailyRows = null;
let boilerDailyRequest = null;

function boilerDailyDateKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function boilerDailyOperatingDate(record, timestamp) {
    const date = new Date(timestamp);
    if (record.poste === "nuit" && date.getHours() < 6) date.setDate(date.getDate() - 1);
    return boilerDailyDateKey(date);
}

function boilerDailyNumber(value) {
    return new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(value);
}

function boilerDailyEscape(value) {
    return String(value).replace(/[&<>"']/g, (character) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
}

function boilerDailyEnsureDay(days, date) {
    if (!days.has(date)) {
        days.set(date, {
            date,
            surchauffee: { water: null, gas: null, states: {}, nightRecorded: false },
            vapeur: { water: null, gas: null, states: {}, nightRecorded: false }
        });
    }
    return days.get(date);
}

async function fetchBoilerDailyRows() {
    const records = [];
    const batchSize = 1000;
    let offset = 0;

    while (true) {
        const { data, error } = await window.db.from("measurements")
            .select("recorded_at, poste, utility_name, data")
            .in("utility_name", ["surchauffee", "vapeur"])
            .order("recorded_at", { ascending: true })
            .range(offset, offset + batchSize - 1);

        if (error) throw error;
        records.push(...(data || []));
        if (!data || data.length < batchSize) break;
        offset += batchSize;
    }

    const days = new Map();
    const previousIndexes = new Map();
    const equipmentFields = {
        surchauffee: ["ming_etat", "ici_etat"],
        vapeur: ["ming_etat", "alsthom_etat"]
    };

    for (const record of records) {
        const timestamp = new Date(record.recorded_at);
        if (Number.isNaN(timestamp.getTime())) continue;
        const dateKey = boilerDailyOperatingDate(record, timestamp);
        const day = boilerDailyEnsureDay(days, dateKey);
        const utility = day[record.utility_name];
        const values = record.data || {};

        if (record.poste === "nuit") utility.nightRecorded = true;

        for (const field of equipmentFields[record.utility_name]) {
            const state = values[field];
            if (state === "Active" || state === "Inactive") {
                const previous = utility.states[field];
                if (!previous || timestamp >= previous.timestamp) {
                    utility.states[field] = { state, timestamp };
                }
            }
        }

        for (const meter of ["cpt_osmosee", "cpt_adoucie", "cpt_gaz"]) {
            const raw = values[meter];
            if (raw === undefined || raw === null || raw === "") continue;
            const current = Number(raw);
            if (!Number.isFinite(current)) continue;

            const key = `${record.utility_name}:${meter}`;
            const previous = previousIndexes.get(key);
            if (previous !== undefined && current >= previous) {
                const delta = current - previous;
                if (meter === "cpt_gaz") utility.gas = (utility.gas ?? 0) + delta;
                else utility.water = (utility.water ?? 0) + delta;
            }
            previousIndexes.set(key, current);
        }
    }

    return [...days.values()].sort((a, b) => b.date.localeCompare(a.date));
}

function boilerDailyEquipmentCell(utility, fields, labels) {
    const active = fields.filter((field) => utility.states[field]?.state === "Active").map((field) => labels[field]);
    const known = fields.filter((field) => utility.states[field]?.state);
    const stateText = known.length === fields.length
        ? (active.length ? active.join(", ") : "Aucune active")
        : (active.length ? active.join(", ") + " (état partiel)" : "État non renseigné");
    const status = utility.nightRecorded ? "Poste nuit saisi" : "En attente du poste nuit";
    return `${boilerDailyEscape(stateText)}<small class="boiler-daily-status">${status}</small>`;
}

function boilerDailyRatio(utility) {
    if (utility.gas === null || utility.water === null || utility.water <= 0) return "—";
    return boilerDailyNumber(utility.gas / utility.water);
}

function renderBoilerDaily() {
    const body = document.getElementById("boiler-daily-body");
    const info = document.getElementById("boiler-daily-info");
    if (!body || !info || !boilerDailyRows) return;

    const from = document.getElementById("boiler-daily-from")?.value || "";
    const to = document.getElementById("boiler-daily-to")?.value || "";
    const rows = boilerDailyRows.filter((row) => (!from || row.date >= from) && (!to || row.date <= to));

    if (!rows.length) {
        body.innerHTML = '<tr><td colspan="9">Aucun relevé pour cette période.</td></tr>';
        info.textContent = "Aucun relevé trouvé pour la période sélectionnée.";
        return;
    }

    const labels = {
        surchauffee: { ming_etat: "Mingazzini", ici_etat: "ICI" },
        vapeur: { ming_etat: "Mingazzini", alsthom_etat: "Alsthom" }
    };
    body.innerHTML = rows.map((row) => {
        const hot = row.surchauffee;
        const steam = row.vapeur;
        return `<tr>
            <td style="white-space:nowrap"><strong>${new Date(row.date + "T12:00:00").toLocaleDateString("fr-FR")}</strong></td>
            <td>${boilerDailyEquipmentCell(hot, ["ming_etat", "ici_etat"], labels.surchauffee)}</td>
            <td>${hot.water === null ? "—" : boilerDailyNumber(hot.water)}</td>
            <td>${hot.gas === null ? "—" : boilerDailyNumber(hot.gas)}</td>
            <td><strong>${boilerDailyRatio(hot)}</strong></td>
            <td>${boilerDailyEquipmentCell(steam, ["ming_etat", "alsthom_etat"], labels.vapeur)}</td>
            <td>${steam.water === null ? "—" : boilerDailyNumber(steam.water)}</td>
            <td>${steam.gas === null ? "—" : boilerDailyNumber(steam.gas)}</td>
            <td><strong>${boilerDailyRatio(steam)}</strong></td>
        </tr>`;
    }).join("");

    const pending = rows.filter((row) => !row.surchauffee.nightRecorded || !row.vapeur.nightRecorded).length;
    info.textContent = `${rows.length} journée(s) affichée(s). ${pending ? pending + " journée(s) avec au moins un relevé nuit en attente." : "Tous les relevés nuit sont saisis."} Dernière actualisation : ${new Date().toLocaleString("fr-FR")}.`;
}

async function loadBoilerDaily(forceRefresh = false) {
    const body = document.getElementById("boiler-daily-body");
    const info = document.getElementById("boiler-daily-info");
    if (!body || !window.db) return;

    if (forceRefresh) {
        boilerDailyRows = null;
        boilerDailyRequest = null;
    }
    if (boilerDailyRows) {
        renderBoilerDaily();
        return;
    }

    body.innerHTML = '<tr><td colspan="9">Chargement des relevés...</td></tr>';
    info.textContent = "Récupération des index eau et gaz...";
    if (!boilerDailyRequest) boilerDailyRequest = fetchBoilerDailyRows();

    try {
        boilerDailyRows = await boilerDailyRequest;
        renderBoilerDaily();
    } catch (error) {
        boilerDailyRequest = null;
        body.innerHTML = `<tr><td colspan="9">Erreur : ${boilerDailyEscape(error.message || "chargement impossible")}</td></tr>`;
        info.textContent = "Impossible de charger le bilan journalier.";
    }
}

document.addEventListener("DOMContentLoaded", () => {
    document.getElementById("boiler-daily-from")?.addEventListener("change", renderBoilerDaily);
    document.getElementById("boiler-daily-to")?.addEventListener("change", renderBoilerDaily);
    document.getElementById("boiler-daily-refresh")?.addEventListener("click", () => loadBoilerDaily(true));
});

window.loadBoilerDaily = loadBoilerDaily;
