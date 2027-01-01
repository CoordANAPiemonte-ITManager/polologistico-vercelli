/* ============================================================
   AUTOMEZZI – MOVIMENTAZIONI E SCHEDE UTILIZZO MEZZI
   Caricato nell'<head>: usa le variabili globali di index.html solo
   dentro le funzioni. Due strade per ogni movimento:
   - maschera nell'app, con stampa del modulo CAP / 1° RGPT compilato;
   - foglio bianco compilato a mano, poi "Importa scansioni".
   L'abbinamento al mezzo si fa sempre con la targa.
   ============================================================ */
const MODULI_MEZZI = {
  CAP:  { label:"CAP",     file:"moduli/scheda-mezzi-cap.pdf" },
  RGPT: { label:"1° RGPT", file:"moduli/scheda-mezzi-rgpt.pdf" }
};
const CARBURANTE_MEZZI = [
  ["riserva","Riserva"], ["1/4","¼"], ["1/2","½"], ["3/4","¾"], ["pieno","Pieno"]
];

function normTarga(s){ return String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, ""); }

// Trova il mezzo dalla targa scritta: uguale, oppure unico che la contiene (es. "GC437HZ" per "GRU GC437HZ")
function mezzoDaTarga(testo){
  const t = normTarga(testo);
  if (!t) return null;
  const uguale = _automezziCache.find(m => normTarga(m.targa) === t);
  if (uguale) return uguale;
  if (t.length < 5) return null;
  const simili = _automezziCache.filter(m => normTarga(m.targa).includes(t));
  return simili.length === 1 ? simili[0] : null;
}

function moduloPredefinito(m){ return m?.proprietario === "ANA" ? "RGPT" : "CAP"; }

function datalistTargheHtml(id){
  return `<datalist id="${id}">${_automezziCache.map(m =>
    `<option value="${escapeHtml(m.targa)}">${escapeHtml([m.marca, m.modello].filter(Boolean).join(" "))}</option>`).join("")}</datalist>`;
}

/* ---------- Maschera (usata da nuovo / modifica / importazione) ---------- */
function campiMovimentoHtml(v){
  const campo = (nome, label, extra = "", cl = "") =>
    `<div class="form-field ${cl}"><label>${label}</label><input name="${nome}" value="${escapeHtml(String(v[nome] ?? ""))}" ${extra}></div>`;
  const scelta = (nome, label, opzioni, valore) =>
    `<div class="form-field"><label>${label}</label><select name="${nome}">${opzioni.map(([k, l]) =>
      `<option value="${k}" ${String(valore ?? "") === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>`;
  const vuoto = ["", "—"];
  return `
    <div class="form-grid">
      ${scelta("modulo", "Modulo", Object.entries(MODULI_MEZZI).map(([k, x]) => [k, x.label]), v.modulo)}
      ${scelta("attivita", "Attività", [vuoto, ["ordinaria","Ordinaria"], ["emergenza","Emergenza"]], v.attivita)}
      ${campo("evento", "Evento (se emergenza)", "", "full")}
      ${campo("sezione", "Sezione", `list="mov-sezioni"`)}
      ${campo("autista", "Conducente")}
      ${campo("equipaggio", "Altri volontari sul mezzo", "", "full")}
      ${campo("rimorchio_targa", "Targa rimorchio", `list="mov-rimorchi" autocomplete="off"`, "full")}
      <div class="full mov-titolo">Partenza</div>
      ${campo("data_uscita", "Data *", `type="date" required`)}
      ${campo("luogo_partenza", "Luogo")}
      ${campo("km_partenza", "Km", `type="number" min="0" max="9999999"`)}
      ${scelta("carburante_partenza", "Carburante", [vuoto, ...CARBURANTE_MEZZI], v.carburante_partenza)}
      <div class="full mov-titolo">Rientro</div>
      ${campo("data_rientro", "Data", `type="date"`)}
      ${campo("luogo_rientro", "Luogo")}
      ${campo("km_arrivo", "Km", `type="number" min="0" max="9999999"`)}
      ${scelta("carburante_rientro", "Carburante", [vuoto, ...CARBURANTE_MEZZI], v.carburante_rientro)}
      <div class="full mov-titolo">Intervento</div>
      ${campo("destinazione", "Località", "", "full")}
      ${campo("motivo", "Descrizione", "", "full")}
      ${scelta("danni", "Danni o anomalie", [vuoto, ["false","Nessuno"], ["true","Sì"]], v.danni)}
      ${campo("danni_descrizione", "Descrizione danni")}
      <div class="form-field full"><label>Note</label><textarea name="note">${escapeHtml(v.note || "")}</textarea></div>
    </div>
    <datalist id="mov-sezioni">${SEZIONI_ANA.map(s => `<option value="${escapeHtml(s)}">`).join("")}</datalist>
    ${datalistTargheHtml("mov-rimorchi")}
  `;
}

// Legge la maschera; restituisce null se l'utente deve correggere qualcosa
function leggiCampiMovimento(form){
  const fd = new FormData(form);
  const testo = k => (fd.get(k) || "").trim() || null;
  const intero = k => testo(k) === null ? null : parseInt(testo(k), 10);
  const rim = testo("rimorchio_targa");
  const p = {
    modulo: testo("modulo"), attivita: testo("attivita"), evento: testo("evento"),
    sezione: testo("sezione"), autista: testo("autista"), equipaggio: testo("equipaggio"),
    rimorchio_targa: rim ? (mezzoDaTarga(rim)?.targa || rim.toUpperCase()) : null,
    data_uscita: testo("data_uscita"), data_rientro: testo("data_rientro"),
    luogo_partenza: testo("luogo_partenza"), luogo_rientro: testo("luogo_rientro"),
    km_partenza: intero("km_partenza"), km_arrivo: intero("km_arrivo"),
    carburante_partenza: testo("carburante_partenza"), carburante_rientro: testo("carburante_rientro"),
    destinazione: testo("destinazione"), motivo: testo("motivo"),
    danni: testo("danni") === null ? null : testo("danni") === "true",
    danni_descrizione: testo("danni_descrizione"), note: testo("note")
  };
  if (!p.data_uscita){ alert("Manca la data di partenza."); return null; }
  if (p.data_rientro && p.data_rientro < p.data_uscita){ alert("La data di rientro è prima della partenza: controlla."); return null; }
  if (p.km_partenza !== null && p.km_arrivo !== null && p.km_arrivo < p.km_partenza){
    alert("I km di rientro sono meno di quelli di partenza: controlla."); return null;
  }
  return p;
}

/* ---------- Tab Movimentazioni del mezzo ---------- */
function renderTabMovimentiMezzo(){
  const body = document.getElementById("modal-body");
  body.innerHTML = `
    <div class="storico-toolbar" style="gap:8px;flex-wrap:wrap;">
      <button class="btn-add-mini" id="btn-fogli-bianchi" style="background:var(--grigio-800);">🖨️ Stampa fogli bianchi</button>
      <button class="btn-add-mini" id="btn-nuovo-movimento">+ Nuova movimentazione</button>
    </div>
    <div id="movimenti-list"><div class="loading-spin">Caricamento…</div></div>
  `;
  document.getElementById("btn-nuovo-movimento").addEventListener("click", () => mostraFormMovimento(null));
  document.getElementById("btn-fogli-bianchi").addEventListener("click", () => apriStampaFogliMezzi(_modalMezzoCorrente));
  caricaMovimenti();
}

async function caricaMovimenti(){
  const m = _modalMezzoCorrente;
  const [propri, comeRimorchio] = await Promise.all([
    sb.from("movimenti_automezzi").select("*").eq("automezzo_id", m.id),
    sb.from("movimenti_automezzi").select("*").eq("rimorchio_targa", m.targa).neq("automezzo_id", m.id)
  ]);
  const wrap = document.getElementById("movimenti-list");
  if (!wrap || _modalMezzoCorrente !== m) return;
  const error = propri.error || comeRimorchio.error;
  if (error){ wrap.innerHTML = `<p>Errore: ${escapeHtml(error.message)}</p>`; return; }
  const data = [...propri.data, ...comeRimorchio.data]
    .sort((a, b) => String(b.data_uscita).localeCompare(String(a.data_uscita)) || b.id - a.id);
  if (data.length === 0){ wrap.innerHTML = `<div class="storico-empty">Nessuna movimentazione registrata.</div>`; return; }

  wrap.innerHTML = `
    <table class="storico-table">
      <thead><tr><th>Uscita</th><th>Rientro</th><th>Conducente</th><th>Località</th><th>Km</th><th>Descrizione</th><th></th></tr></thead>
      <tbody>
        ${data.map(r => {
          const altrui = r.automezzo_id !== m.id;
          const traino = altrui ? _automezziCache.find(x => x.id === r.automezzo_id)?.targa : null;
          const km = r.km_partenza != null && r.km_arrivo != null ? r.km_arrivo - r.km_partenza : null;
          return `
          <tr>
            <td>${formatDataIt(r.data_uscita)}</td>
            <td>${r.data_rientro ? formatDataIt(r.data_rientro) : "—"}</td>
            <td>${escapeHtml(r.autista || "—")}</td>
            <td>${escapeHtml(r.destinazione || "—")}</td>
            <td>${km ?? "—"}</td>
            <td>${escapeHtml(r.motivo || "—")}
              ${altrui ? `<div class="mov-nota">Rimorchio di ${escapeHtml(traino || "altro mezzo")}</div>` : ""}
              ${r.danni ? `<div class="mov-nota mov-danni">⚠️ Danni: ${escapeHtml(r.danni_descrizione || "da verificare")}</div>` : ""}</td>
            <td class="mov-azioni">
              ${r.scansione_path ? `<a href="#" role="button" data-apri-file="${escapeHtml(r.scansione_path)}" data-bucket="${STORAGE_BUCKET_DOC_MEZZI}">Apri scansione</a>` : ""}
              ${altrui ? "" : `
                <button class="row-del mov-blu" data-stampa="${r.id}">Stampa</button>
                <button class="row-del mov-blu" data-modifica="${r.id}">Modifica</button>
                <button class="row-del" data-elimina="${r.id}">Elimina</button>`}
            </td>
          </tr>`;
        }).join("")}
      </tbody>
    </table>
  `;
  attaccaListenerApriFile(wrap);
  const riga = id => data.find(r => r.id === parseInt(id, 10));
  wrap.querySelectorAll("[data-stampa]").forEach(b => b.addEventListener("click", () =>
    apriPdfMezzi(() => generaModuloMezzo(m, riga(b.dataset.stampa)))));
  wrap.querySelectorAll("[data-modifica]").forEach(b => b.addEventListener("click", () => mostraFormMovimento(riga(b.dataset.modifica))));
  wrap.querySelectorAll("[data-elimina]").forEach(b => b.addEventListener("click", async () => {
    const r = riga(b.dataset.elimina);
    if (!confirm("Eliminare questa movimentazione?" + (r.scansione_path ? "\n\nVerrà eliminata anche la scansione del modulo." : ""))) return;
    const { error } = await sb.from("movimenti_automezzi").delete().eq("id", r.id);
    if (error){ alert("Errore: " + error.message); return; }
    if (r.scansione_path){
      const { error: rmErr } = await sb.storage.from(STORAGE_BUCKET_DOC_MEZZI).remove([r.scansione_path]);
      if (rmErr) console.warn("File non rimosso dallo storage:", r.scansione_path, rmErr.message);
    }
    caricaMovimenti();
  }));
}

function mostraFormMovimento(r){
  const m = _modalMezzoCorrente;
  const wrap = document.getElementById("movimenti-list");
  document.getElementById("form-movimento")?.parentElement.remove();
  const form = document.createElement("div");
  form.className = "mini-form";
  const valori = r ? { ...r, modulo: r.modulo || moduloPredefinito(m) }
                   : { modulo: moduloPredefinito(m), data_uscita: new Date().toISOString().slice(0, 10) };
  form.innerHTML = `
    <form id="form-movimento">
      ${campiMovimentoHtml(valori)}
      <div class="form-actions">
        <button type="button" class="btn-cancel" id="btn-cancel-movimento">Annulla</button>
        <button type="submit" class="btn-save" data-stampa="1" style="background:var(--grigio-800);">Salva e stampa</button>
        <button type="submit" class="btn-save">Salva</button>
      </div>
    </form>
  `;
  wrap.prepend(form);
  form.scrollIntoView({ block: "start" });
  document.getElementById("btn-cancel-movimento").addEventListener("click", () => form.remove());
  document.getElementById("form-movimento").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = leggiCampiMovimento(e.target);
    if (!payload) return;
    const salva = async () => {
      const q = r ? sb.from("movimenti_automezzi").update(payload).eq("id", r.id)
                  : sb.from("movimenti_automezzi").insert({ ...payload, automezzo_id: m.id, created_by: state.user.id });
      const { data, error } = await q.select().single();
      if (error) throw error;
      form.remove();
      caricaMovimenti();
      return data;
    };
    const bottoni = e.target.querySelectorAll(".btn-save");
    bottoni.forEach(b => b.disabled = true);
    if (e.submitter?.dataset.stampa) await apriPdfMezzi(async () => generaModuloMezzo(m, await salva()));
    else {
      try { await salva(); } catch (err){ alert("Errore: " + err.message); }
    }
    bottoni.forEach(b => b.disabled = false);
  });
}

/* ---------- Generazione del modulo PDF ---------- */
// Coordinate in punti, origine in alto a sinistra: uguali nei due moduli
const _CARB_X = { "riserva":0, "1/4":1, "1/2":2, "3/4":3, "pieno":4 };

async function scriviModuloMezzo(doc, pagina, mezzo, r){
  const font = doc._fontScheda || (doc._fontScheda = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold));
  const H = pagina.getHeight(), colore = PDFLib.rgb(0.05, 0.15, 0.45);
  const pulito = s => testoSicuroPdf(String(s ?? "").replace(/\s+/g, " ").trim());
  const scrivi = (t, x, y, size) => pagina.drawText(t, { x, y: H - y, size, font, color: colore });
  const largo = (t, size) => font.widthOfTextAtSize(t, size);
  // Una riga: rimpicciolisce fino a 6 pt, poi taglia
  const riga = (s, x, y, x2) => {
    let t = pulito(s), size = 10.5;
    if (!t) return;
    while (size > 6 && largo(t, size) > x2 - x) size -= 0.5;
    if (largo(t, size) > x2 - x){
      while (t && largo(t + "…", size) > x2 - x) t = t.slice(0, -1);
      t += "…";
    }
    scrivi(t, x, y - 3, size);
  };
  // Due righe: la prima parte dopo l'etichetta, la seconda a tutta larghezza
  const dueRighe = (s, x, y1, y2) => {
    const parole = pulito(s).split(" ").filter(Boolean);
    for (let size = 10.5; ; size -= 0.5){
      let prima = "", i = 0;
      while (i < parole.length && largo((prima + " " + parole[i]).trim(), size) <= 557 - x) prima = (prima + " " + parole[i++]).trim();
      const resto = parole.slice(i).join(" ");
      if (size <= 6 || largo(resto, size) <= 519){
        if (prima) scrivi(prima, x, y1 - 3, size);
        if (resto) riga(resto, 38, y2, 557);
        return;
      }
    }
  };
  const caselle = (s, xs, fondo, size = 13) => [...pulito(s)].forEach((c, i) => {
    if (i < xs.length) scrivi(c, xs[i] + (16.5 - largo(c, size)) / 2, fondo - 5, size);
  });
  const passo = (x, n) => Array.from({ length: n }, (_, i) => x + i * 16.5);
  const targa = (t, fondo) => {
    const n = normTarga(t);
    if (n.length <= 7) caselle(n, passo(103.1, 7), fondo);
    else riga(t, 106, fondo - 2, 217);
  };
  const croce = (x, y) => {
    const o = { thickness: 1.6, color: colore };
    pagina.drawLine({ start:{ x: x + 2, y: H - y - 2 }, end:{ x: x + 9.2, y: H - y - 9.2 }, ...o });
    pagina.drawLine({ start:{ x: x + 9.2, y: H - y - 2 }, end:{ x: x + 2, y: H - y - 9.2 }, ...o });
  };

  if (mezzo){ targa(mezzo.targa, 308.6); riga(mezzo.id_colonna, 378, 308.2, 557); }
  if (!r) return;
  if (r.attivita === "ordinaria") croce(36.4, 151.9);
  if (r.attivita === "emergenza") croce(117.4, 151.9);
  riga(r.evento, 334, 162.7, 557);
  riga(r.sezione, 85, 211.5, 232);
  riga(r.autista, 309, 211.5, 557);
  dueRighe(r.equipaggio, 163, 235.5, 259.5);
  if (r.rimorchio_targa){
    targa(r.rimorchio_targa, 332.6);
    riga(mezzoDaTarga(r.rimorchio_targa)?.id_colonna, 378, 332.2, 557);
  }
  const viaggio = (luogo, data, km, carb, xl, xl2, xd, xc) => {
    riga(luogo, xl, 381, xl2);
    if (data){
      const [a, me, g] = data.split("-");
      caselle(g + me + a.slice(2), [xd, xd + 16.5, xd + 48, xd + 64.5, xd + 111.8, xd + 128.3], 405.4);
    }
    if (km != null){
      const s = String(km);
      // 6 caselle allineate a destra; oltre, scritto di seguito
      if (s.length <= 6) caselle(s, passo(xd, 6).slice(6 - s.length), 429.4);
      else riga(s, xd + 3, 427.4, xd + 97);
    }
    if (carb in _CARB_X) croce(xc[_CARB_X[carb]], 439.1);
  };
  viaggio(r.luogo_partenza, r.data_uscita, r.km_partenza, r.carburante_partenza, 106, 285, 103.1, [102.4, 140.6, 168.4, 196.9, 224.6]);
  viaggio(r.luogo_rientro, r.data_rientro, r.km_arrivo, r.carburante_rientro, 378, 557, 375.4, [374.6, 412.9, 440.6, 469.1, 496.9]);
  riga(r.destinazione, 84, 498.7, 557);
  riga(r.motivo, 103, 522.7, 557);
  if (r.danni === false) croce(36.4, 560.6);
  if (r.danni === true) croce(115.1, 560.6);
  dueRighe(r.danni_descrizione, 212, 571.5, 595.5);
}

async function caricaModuloMezzi(modulo){
  const resp = await fetch(MODULI_MEZZI[modulo].file);
  if (!resp.ok) throw new Error("modulo " + MODULI_MEZZI[modulo].label + " non trovato");
  return PDFLib.PDFDocument.load(await resp.arrayBuffer());
}

async function generaModuloMezzo(mezzo, r){
  const doc = await caricaModuloMezzi(r.modulo || moduloPredefinito(mezzo));
  await scriviModuloMezzo(doc, doc.getPage(0), mezzo, r);
  doc.setTitle("Scheda utilizzo " + mezzo.targa + " " + r.data_uscita);
  return doc.save();
}

// Fogli bianchi: con mezzo = targa e ID Colonna già scritti, senza = tutto a mano
async function generaFogliBianchi(modulo, copie, mezzo){
  const doc = await caricaModuloMezzi(modulo);
  if (mezzo) await scriviModuloMezzo(doc, doc.getPage(0), mezzo, null);
  const base = await PDFLib.PDFDocument.load(await doc.save());
  const out = await PDFLib.PDFDocument.create();
  (await out.copyPages(base, Array(copie).fill(0))).forEach(p => out.addPage(p));
  out.setTitle("Schede utilizzo mezzi " + MODULI_MEZZI[modulo].label);
  return out.save();
}

// La finestra si apre subito (altrimenti i telefoni la bloccano), il PDF arriva dopo
async function apriPdfMezzi(genera){
  const win = window.open("", "_blank");
  try {
    const url = URL.createObjectURL(new Blob([await genera()], { type: "application/pdf" }));
    if (win) win.location.href = url; else location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
    return true;
  } catch (err){
    if (win) win.close();
    alert("Errore: " + err.message);
    return false;
  }
}

function apriStampaFogliMezzi(mezzo){
  const ov = document.createElement("div");
  ov.className = "modal-overlay";
  ov.innerHTML = `
    <div class="modal-box" style="max-width:460px;">
      <div class="modal-head"><h3>Stampa fogli bianchi</h3><button class="modal-close" type="button">✕</button></div>
      <form class="modal-body">
        <div class="form-grid">
          <div class="form-field"><label>Modulo</label><select name="modulo">${Object.entries(MODULI_MEZZI).map(([k, x]) =>
            `<option value="${k}" ${k === moduloPredefinito(mezzo) ? "selected" : ""}>${x.label}</option>`).join("")}</select></div>
          <div class="form-field"><label>Copie</label><input name="copie" type="number" min="1" max="100" value="10" required></div>
          <div class="form-field full"><label>Targa già scritta (facoltativa)</label>
            <input name="targa" list="fogli-targhe" autocomplete="off" placeholder="Vuoto = si scrive a mano" value="${escapeHtml(mezzo?.targa || "")}"></div>
        </div>
        ${datalistTargheHtml("fogli-targhe")}
        <div class="form-actions"><button type="button" class="btn-cancel">Annulla</button><button type="submit" class="btn-save">Apri PDF</button></div>
      </form>
    </div>`;
  document.body.appendChild(ov);
  const f = ov.querySelector("form");
  ov.querySelector(".modal-close").addEventListener("click", () => ov.remove());
  ov.querySelector(".btn-cancel").addEventListener("click", () => ov.remove());
  f.elements.targa.addEventListener("change", () => {
    const m = mezzoDaTarga(f.elements.targa.value);
    if (m) f.elements.modulo.value = moduloPredefinito(m);
  });
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const scritta = f.elements.targa.value.trim();
    const m = scritta ? mezzoDaTarga(scritta) : null;
    if (scritta && !m){ alert("Nessun mezzo con questa targa."); return; }
    if (await apriPdfMezzi(() => generaFogliBianchi(f.elements.modulo.value, parseInt(f.elements.copie.value, 10), m))) ov.remove();
  });
}

/* ---------- Importazione scansioni ---------- */
let _impSchede = null; // { ov, pagine:[{ nome, tipo, pdfjs, pdflib, n, blob, rot, stato }], i, giro }

function scegliScansioniMezzi(){
  const inp = document.createElement("input");
  inp.type = "file"; inp.multiple = true; inp.accept = ".pdf,image/*,.heic,.heif";
  inp.addEventListener("change", () => { if (inp.files.length) apriImportaScansioni([...inp.files]); });
  inp.click();
}

async function apriImportaScansioni(files){
  const ov = document.createElement("div");
  ov.className = "modal-overlay";
  ov.innerHTML = `
    <div class="modal-box imp-box">
      <div class="modal-head"><h3>Importa scansioni</h3><button class="modal-close" type="button">✕</button></div>
      <div class="modal-body" data-corpo><div class="loading-spin">Lettura dei file…</div></div>
    </div>`;
  document.body.appendChild(ov);
  const imp = _impSchede = { ov, pagine: [], i: 0, giro: 0 };
  ov.querySelector(".modal-close").addEventListener("click", chiudiImportaScansioni);

  const errori = [];
  for (const file of files){
    try {
      if (/\.pdf$/i.test(file.name) || file.type === "application/pdf"){
        const buf = await file.arrayBuffer();
        const pdflib = await PDFLib.PDFDocument.load(buf.slice(0));
        const pdfjs = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
        for (let n = 1; n <= pdfjs.numPages; n++) imp.pagine.push({ nome: file.name, tipo: "pdf", pdfjs, pdflib, n, rot: 0 });
      } else {
        let blob = file;
        if (/\.(heic|heif)$/i.test(file.name) || /hei[cf]/.test(file.type)) blob = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.9 });
        (await createImageBitmap(blob)).close(); // prova che l'immagine si apre
        imp.pagine.push({ nome: file.name, tipo: "img", blob, rot: 0 });
      }
    } catch (err){ errori.push(file.name + ": " + err.message); }
  }
  if (_impSchede !== imp) return;
  if (errori.length) alert("File non letti:\n" + errori.join("\n"));
  if (!imp.pagine.length){ ov.remove(); _impSchede = null; return; }
  mostraPaginaScansione();
}

function chiudiImportaScansioni(){
  const imp = _impSchede;
  if (!imp) return;
  const mancano = imp.pagine.filter(p => !p.stato).length;
  if (mancano && !confirm(`Mancano ancora ${mancano} pagine da registrare: quelle non salvate andranno ricaricate.\n\nChiudere lo stesso?`)) return;
  imp.ov.remove();
  _impSchede = null;
  new Set(imp.pagine.map(p => p.pdfjs).filter(Boolean)).forEach(d => d.destroy());
}

function prossimaPaginaScansione(){
  const imp = _impSchede, n = imp.pagine.length;
  for (let k = 1; k <= n; k++){
    const j = (imp.i + k) % n;
    if (!imp.pagine[j].stato){ imp.i = j; mostraPaginaScansione(); return; }
  }
  const salvate = imp.pagine.filter(p => p.stato === "salvata").length;
  imp.ov.querySelector("[data-corpo]").innerHTML = `
    <div class="storico-empty"><h3>Finito</h3>
      <p>${salvate} ${salvate === 1 ? "scheda registrata" : "schede registrate"} · ${n - salvate} saltate</p>
      <button class="btn-save" type="button">Chiudi</button></div>`;
  imp.ov.querySelector("[data-corpo] .btn-save").addEventListener("click", chiudiImportaScansioni);
}

async function disegnaScansione(pag, larghezza){
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (pag.tipo === "pdf"){
    const p = await pag.pdfjs.getPage(pag.n);
    const rotation = (p.rotate + pag.rot) % 360;
    const vp = p.getViewport({ scale: larghezza / p.getViewport({ scale: 1, rotation }).width, rotation });
    canvas.width = vp.width; canvas.height = vp.height;
    await p.render({ canvasContext: ctx, viewport: vp }).promise;
  } else {
    const img = await createImageBitmap(pag.blob);
    const girata = pag.rot % 180 !== 0;
    const k = Math.min(1, larghezza / (girata ? img.height : img.width));
    const w = Math.round(img.width * k), h = Math.round(img.height * k);
    canvas.width = girata ? h : w; canvas.height = girata ? w : h;
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(pag.rot * Math.PI / 180);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    img.close();
  }
  return canvas;
}

// File da archiviare: una sola pagina, già girata dal verso giusto
async function fileScansione(pag){
  if (pag.tipo === "pdf"){
    const out = await PDFLib.PDFDocument.create();
    const [p] = await out.copyPages(pag.pdflib, [pag.n - 1]);
    p.setRotation(PDFLib.degrees((p.getRotation().angle + pag.rot) % 360));
    out.addPage(p);
    return { blob: new Blob([await out.save()], { type: "application/pdf" }), est: "pdf", tipo: "application/pdf" };
  }
  const canvas = await disegnaScansione(pag, 1800);
  const blob = await new Promise(ok => canvas.toBlob(ok, "image/jpeg", 0.85));
  if (!blob) throw new Error("immagine non convertita");
  return { blob, est: "jpg", tipo: "image/jpeg" };
}

function mostraPaginaScansione(){
  const imp = _impSchede, pag = imp.pagine[imp.i], n = imp.pagine.length;
  const giro = ++imp.giro; // scarta le risposte arrivate dopo un cambio pagina
  const corpo = imp.ov.querySelector("[data-corpo]");
  const salvate = imp.pagine.filter(p => p.stato === "salvata").length;
  corpo.innerHTML = `
    <div class="imp-barra">
      <button type="button" class="btn-cancel" data-az="indietro" ${imp.i === 0 ? "disabled" : ""}>‹</button>
      <b>Pagina ${imp.i + 1} di ${n}</b>
      <button type="button" class="btn-cancel" data-az="avanti" ${imp.i === n - 1 ? "disabled" : ""}>›</button>
      <span class="mov-nota">${salvate} registrate · ${escapeHtml(pag.nome)}${pag.tipo === "pdf" ? " (pag. " + pag.n + ")" : ""}</span>
      <span style="flex:1;"></span>
      <button type="button" class="btn-cancel" data-az="gira">↻ Gira</button>
      <button type="button" class="btn-cancel" data-az="zoom">🔍 Ingrandisci</button>
    </div>
    <div class="imp-griglia">
      <div class="imp-foglio"><div class="loading-spin">Apertura pagina…</div></div>
      <div class="imp-dati">${pag.stato === "salvata"
        ? `<div class="storico-empty">✅ Già registrata su <b>${escapeHtml(pag.targa)}</b>.<br><br><button type="button" class="btn-save" data-az="prossima">Prossima da registrare</button></div>`
        : `<form>
            <div class="form-field"><label>Targa *</label>
              <input name="targa" list="imp-targhe" autocomplete="off" required placeholder="Scrivi la targa che vedi sul foglio" style="text-transform:uppercase;font-weight:700;font-size:16px;"></div>
            ${datalistTargheHtml("imp-targhe")}
            <div class="mov-nota" data-esito></div>
            <div class="form-field" data-aggancio style="display:none;"><label>Movimento</label><select name="movimento"></select></div>
            <div data-campi>${campiMovimentoHtml({ modulo: "CAP" })}</div>
            <div class="form-actions">
              <button type="button" class="btn-cancel" data-az="salta">Salta pagina</button>
              <button type="submit" class="btn-save">Salva e vai avanti</button>
            </div>
          </form>`}
      </div>
    </div>`;

  const foglio = corpo.querySelector(".imp-foglio");
  const disegna = async () => {
    const rot = pag.rot;
    try {
      const c = await disegnaScansione(pag, 1400);
      if (_impSchede === imp && giro === imp.giro && rot === pag.rot) foglio.replaceChildren(c);
    } catch (err){ if (giro === imp.giro) foglio.textContent = "Pagina non leggibile: " + err.message; }
  };
  disegna();

  const form = corpo.querySelector("form");
  let toccato = false;
  const vai = passo => {
    if (toccato && !confirm("I dati scritti per questa pagina non sono salvati. Cambiare pagina?")) return;
    imp.i += passo; mostraPaginaScansione();
  };
  const azioni = {
    indietro: () => vai(-1),
    avanti: () => vai(1),
    gira: () => { pag.rot = (pag.rot + 90) % 360; disegna(); },
    zoom: () => foglio.classList.toggle("imp-zoom"),
    salta: () => { pag.stato = "saltata"; prossimaPaginaScansione(); },
    prossima: prossimaPaginaScansione
  };
  corpo.querySelectorAll("[data-az]").forEach(b => b.addEventListener("click", () => azioni[b.dataset.az]()));
  if (!form) return;

  let mezzo = null, aperti = [];
  const esito = form.querySelector("[data-esito]"), aggancio = form.querySelector("[data-aggancio]");
  const campi = form.querySelector("[data-campi]");

  const cercaMezzo = async () => {
    const trovato = mezzoDaTarga(form.elements.targa.value);
    if (trovato === mezzo && trovato) return;
    mezzo = trovato; aperti = [];
    aggancio.style.display = "none";
    form.elements.movimento.innerHTML = "";
    if (!mezzo){
      esito.textContent = normTarga(form.elements.targa.value).length >= 5 ? "❌ Nessun mezzo con questa targa" : "";
      return;
    }
    esito.textContent = "✅ " + [mezzo.targa, mezzo.marca, mezzo.modello].filter(Boolean).join(" · ") + (mezzo.stato_manuale === "dismesso" ? " (dismesso)" : "");
    form.elements.modulo.value = moduloPredefinito(mezzo);
    const cercato = mezzo;
    const { data, error } = await sb.from("movimenti_automezzi").select("*")
      .eq("automezzo_id", cercato.id).is("scansione_path", null).order("data_uscita", { ascending: false }).limit(30);
    if (giro !== imp.giro || mezzo !== cercato) return;
    if (error){ esito.textContent += " — movimenti non letti: " + error.message; return; }
    aperti = data;
    if (!aperti.length) return;
    form.elements.movimento.innerHTML = `<option value="">Nuovo movimento</option>` + aperti.map(r =>
      `<option value="${r.id}">Già in app: ${formatDataIt(r.data_uscita)} · ${escapeHtml(r.autista || "—")} · ${escapeHtml(r.destinazione || "—")}</option>`).join("");
    aggancio.style.display = "";
  };
  form.addEventListener("input", () => { toccato = true; });
  form.elements.targa.addEventListener("input", cercaMezzo);
  form.elements.movimento.addEventListener("change", () => {
    const r = aperti.find(x => String(x.id) === form.elements.movimento.value);
    campi.innerHTML = campiMovimentoHtml(r ? { ...r, modulo: r.modulo || moduloPredefinito(mezzo) } : { modulo: moduloPredefinito(mezzo) });
  });
  form.elements.targa.focus();

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!mezzo){ alert("Scegli la targa di un mezzo presente in elenco."); form.elements.targa.focus(); return; }
    const payload = leggiCampiMovimento(form);
    if (!payload) return;
    const scelto = mezzo, idEsistente = form.elements.movimento.value;
    const comandi = imp.ov.querySelectorAll("button");
    const stati = [...comandi].map(b => b.disabled);
    comandi.forEach(b => b.disabled = true);
    const btn = form.querySelector(".btn-save");
    btn.textContent = "Salvataggio…";
    let caricato = null;
    try {
      // Stesso mezzo, stessa partenza e stessi km già con scansione: probabile doppione
      let q = sb.from("movimenti_automezzi").select("id").eq("automezzo_id", scelto.id)
        .eq("data_uscita", payload.data_uscita).not("scansione_path", "is", null);
      q = payload.km_partenza === null ? q.is("km_partenza", null) : q.eq("km_partenza", payload.km_partenza);
      const { data: doppi, error: dErr } = await q;
      if (dErr) throw dErr;
      if (doppi.length && !confirm(`Per ${scelto.targa} c'è già una scheda importata con la stessa data e gli stessi km di partenza.\n\nRegistrarla lo stesso?`)) return;

      const f = await fileScansione(pag);
      const path = `${pulisciNomeFile(scelto.targa)}/schede/${payload.data_uscita}_${Date.now()}.${f.est}`;
      const { error: upErr } = await sb.storage.from(STORAGE_BUCKET_DOC_MEZZI).upload(path, f.blob, { contentType: f.tipo });
      if (upErr) throw upErr;
      caricato = path;
      const dati = { ...payload, scansione_path: path };
      const { error } = await (idEsistente
        ? sb.from("movimenti_automezzi").update(dati).eq("id", parseInt(idEsistente, 10)).is("scansione_path", null).select("id").single()
        : sb.from("movimenti_automezzi").insert({ ...dati, automezzo_id: scelto.id, created_by: state.user.id }).select("id").single());
      if (error) throw error;
      caricato = null;
      pag.stato = "salvata"; pag.targa = scelto.targa;
    } catch (err){
      alert("Scheda non salvata: " + err.message);
      if (caricato){
        const { error: rmErr } = await sb.storage.from(STORAGE_BUCKET_DOC_MEZZI).remove([caricato]);
        if (rmErr) console.warn("File non rimosso dallo storage:", caricato, rmErr.message);
      }
    } finally {
      comandi.forEach((b, k) => b.disabled = stati[k]);
      btn.textContent = "Salva e vai avanti";
    }
    if (pag.stato === "salvata") prossimaPaginaScansione();
  });
}
