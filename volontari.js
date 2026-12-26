/* =====================================================================
   MODULO VOLONTARI – anagrafica 1° RGPT (dal PIA ANA), corsi e abilitazioni
   ---------------------------------------------------------------------
   Caricato da index.html: usa le funzioni comuni definite lì (sb, state,
   escapeHtml, chiudiModal, livelloPermesso, caricaTutteLeRighe, cfValido,
   formatDataIt, attaccaListenerApriFile, STORAGE_BUCKET_DOC_VOLONTARI).
   Tabelle: vol_sezioni, vol_volontari (vista vol_volontari_v con la Regione),
   vol_requisiti, vol_eventi_requisito (storico BASE / AGGIORNAMENTO, mai
   cancellato: si annulla con vol_annulla_evento), vista vol_stato_requisiti
   (VALIDO / IN_SCADENZA / DA_AGGIORNARE / SCADUTO / ANOMALIA; nessuna riga =
   MANCANTE), RPC vol_eventi_f (storico con gli eventi della Scuola),
   vol_import_log; import tramite RPC vol_importa.
   SQL: sql/volontari_schema.sql + sql/volontari_v2.sql … v5.
   Capisquadra (v5): vol_capisquadra (incarico aperto = caposquadra, mai
   cancellato: si chiude con vol_caposquadra_chiudi) e vol_requisiti.
   solo_capisquadra (corso obbligatorio solo per loro: volReqVale).
   Richieste alle Sezioni e validazione: volontari-sezioni.js.
   L'anagrafica è in sola lettura: cambia solo con "Importa da PIA".
   I dati si caricano una volta; filtri, ordinamento e riepilogo sono locali.
   ===================================================================== */

const VOL_REGIONI = ["PIEMONTE", "LIGURIA", "VALLE D'AOSTA"];
const VOL_AMBITI = [
  { k:"CAP",  label:"CAP",     sub:"Piemonte",                     regioni:["PIEMONTE"] },
  { k:"CAL",  label:"CAL",     sub:"Liguria",                      regioni:["LIGURIA"] },
  { k:"RGPT", label:"1° RGPT", sub:"Piemonte, Liguria, Valle d'Aosta", regioni:VOL_REGIONI },
];
const VOL_STATI = { ATTIVO:"Attivo", NON_IN_PIA:"Non in PIA", DIMESSO:"Dimesso" };
// stato di un requisito (vista vol_stato_requisiti); nessuna riga = MANCANTE.
// DATA_IGNOTA esiste solo nell'app (volApplicaDeduzioni)
const VOL_STATI_REQ = {
  VALIDO:"Valido", IN_SCADENZA:"In scadenza", DA_AGGIORNARE:"Da aggiornare",
  SCADUTO:"Scaduto", ANOMALIA:"Anomalia (aggiornamento senza base)", DATA_IGNOTA:"Fatto, data da verificare", MANCANTE:"Mancante"
};
const VOL_MOTIVI_NOTA = { DIMESSO:"Dimesso", DECEDUTO:"Deceduto", TRASFERITO:"Trasferito", SOSPESO:"Sospeso", NON_IDONEO:"Non idoneo", ALTRO:"Altro" };
const VOL_ORIGINI = { MANUALE:"Manuale", SCUOLA:"Scuola di Formazione", SEZIONE_LINK:"Sezione (link)", SEZIONE_EXCEL:"Sezione (Excel)" };
const VOL_COLONNE_STATO = "volontario_id, requisito_id, data_base, ultimo_aggiornamento, data, data_scadenza, origine, origine_base, origine_aggiornamento, stato, documento_path, edizione";
const VOL_COLONNE_SELECT = "id, cf, cognome, nome, data_nascita, sesso, sezione, regione, ordine_sezione, gruppo, squadra, matricola_gisa, matricola_vola, stato, da_verificare, ultimo_import";
const VOL_INTESTAZIONE_PIA = ["SEZIONE","MAT_GISA","MAT_VOLA","COGNOME_NOME","CF","GRUPPO","SQUADRA","OBSOLETO"];
const VOL_CAMPI_IMPORT = [
  { k:"SEZIONE",      label:"Sezione",                    re:/^SEZ/ },
  { k:"MAT_GISA",     label:"Matricola GISA",             re:/GISA/ },
  { k:"MAT_VOLA",     label:"Matricola VOLA",             re:/VOLA/ },
  { k:"COGNOME_NOME", label:"Cognome e nome (insieme)",   re:/COGNOME_?NOME|NOMINATIVO/ },
  { k:"COGNOME",      label:"Cognome (da solo)",          re:/^COGNOME$/ },
  { k:"NOME",         label:"Nome (da solo)",             re:/^NOME$/ },
  { k:"CF",           label:"Codice fiscale",             re:/^CF$|^C_F$|CODICE_?FISCALE/ },
  { k:"GRUPPO",       label:"Gruppo",                     re:/GRUPPO/ },
  { k:"SQUADRA",      label:"Squadra",                    re:/SQUADRA/ },
  { k:"OBSOLETO",     label:"Obsoleto (SI = dimesso)",    re:/OBSOLET|DIMESS/ },
];
// Bookmarklet "Copia da PIA" (da non modificare: legge la tabella Schede Volontari del PIA)
const VOL_BOOKMARKLET = String.raw`javascript:(()=>{const g=document.getElementById('gvCustomers');if(!g){alert('Apri PIA > Schede Volontari');return}if(document.querySelector('a[href*="Page$"]')&&!confirm('Ci sono altre pagine: imposta Righe = TUTTE e premi Filtra. Copiare comunque solo questa pagina?'))return;const out=['SEZIONE\tMAT_GISA\tMAT_VOLA\tCOGNOME_NOME\tCF\tGRUPPO\tSQUADRA\tOBSOLETO'];let n=0;[...g.rows].slice(1).forEach(r=>{if(r.cells.length<9)return;const c=[...r.cells].slice(1,9).map(x=>x.innerText.replace(/\s+/g,' ').trim());if(!/^[A-Z0-9]{16}$/i.test(c[4]))return;out.push(c.join('\t'));n++});navigator.clipboard.writeText(out.join('\n')).then(()=>alert(n+' volontari copiati. Incollali in Polo Logistico > Volontari > Importa da PIA'))})();`;

let _vol = { volontari:[], perId:new Map(), sezioni:[], requisiti:[], stato:new Map(), note:new Map(), esclusi:new Map(),
  capi:new Map(), capiStorico:new Map(), capiDisponibili:false, vista:"cruscotto", cruGiorni:90 };
let _volFiltro = volFiltroIniziale();
let _volOrdine = { col:"cognome", dir:1 };
let _volImport = null;
let _volCatalogoCorsi = null;
let _volListenerDocumento = false;

function volFiltroIniziale(){
  return { regioni:[...VOL_REGIONI], sezioni:[], etaDa:"", etaA:"", stato:"ATTIVO", daVerificare:false, esclusi:false, soloCapi:false, q:"", req:{}, cru:"" };
}

/* ---------- Permessi (solo interfaccia: il vero controllo è la RLS) ---------- */
function volPuoModificare(){ return livelloPermesso("volontari") === "completo"; }
function volGestore(){
  if (state.profile.ruolo === "it_admin") return true;
  return volPuoModificare() && !Array.isArray(state.profile.permessi?.volontari_sezioni);
}

/* ---------- Utility ---------- */
function volNorm(s){
  return String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
}
function volEta(dataIso){
  if (!dataIso) return null;
  const [a, m, g] = dataIso.split("-").map(Number);
  const oggi = new Date();
  let eta = oggi.getFullYear() - a;
  if (oggi.getMonth() + 1 < m || (oggi.getMonth() + 1 === m && oggi.getDate() < g)) eta--;
  return eta;
}
function volChiave(vid, rid){ return vid + "|" + rid; }
function volRequisitiAttivi(){ return _vol.requisiti.filter(r => r.attivo); }
function volStatoReq(vid, rid){ const s = _vol.stato.get(volChiave(vid, rid)); return s ? s.stato : "MANCANTE"; }
function volCaposquadra(vid){ return _vol.capi.has(vid); }
// segno accanto al nome del corso: * = obbligatorio per tutti, (CS) = obbligatorio per i capisquadra
function volSegnoObbl(r){ return r.solo_capisquadra ? " (CS)" : r.obbligatorio ? " *" : ""; }
function volTitoloObbl(r){ return r.solo_capisquadra ? " (obbligatorio per i capisquadra)" : r.obbligatorio ? " (obbligatorio)" : ""; }
// il corso conta per quel volontario? (i corsi "solo capisquadra" valgono solo per i capisquadra)
function volReqVale(v, r){ return !r.solo_capisquadra || volCaposquadra(v.id); }

// Carica a blocchi di 1000 righe una query già ordinata (per le viste senza colonna id)
async function volCaricaPaginato(creaQuery){
  const BLOCCO = 1000;
  let tutte = [];
  for (let da = 0; ; da += BLOCCO){
    const { data, error } = await creaQuery().range(da, da + BLOCCO - 1);
    if (error) return { data:null, error };
    tutte = tutte.concat(data || []);
    if (!data || data.length < BLOCCO) break;
  }
  return { data:tutte, error:null };
}

/* ---------- Codice fiscale: separazione cognome / nome ---------- */
function volLettere(s){ return volNorm(s).replace(/[^A-Z]/g, ""); }
function volCodiceCognome(s){
  const l = volLettere(s);
  const cons = l.replace(/[AEIOU]/g, ""), voc = l.replace(/[^AEIOU]/g, "");
  return (cons + voc + "XXX").slice(0, 3);
}
function volCodiceNome(s){
  const l = volLettere(s);
  const cons = l.replace(/[AEIOU]/g, ""), voc = l.replace(/[^AEIOU]/g, "");
  if (cons.length >= 4) return cons[0] + cons[2] + cons[3];
  return (cons + voc + "XXX").slice(0, 3);
}
// "DE LUCA MARIO ANTONIO" + CF → { cognome:"DE LUCA", nome:"MARIO ANTONIO", certo:true }
function volSeparaNome(completo, cf){
  const parole = volNorm(completo).replace(/[’`]/g, "'").split(" ").filter(Boolean);
  if (parole.length < 2) return { cognome: parole.join(" "), nome:"", certo:false };
  const obiettivo = String(cf || "").toUpperCase().slice(0, 6);
  const trovate = [];
  for (let i = 1; i < parole.length; i++){
    const cognome = parole.slice(0, i).join(" "), nome = parole.slice(i).join(" ");
    if (volCodiceCognome(cognome) + volCodiceNome(nome) === obiettivo) trovate.push({ cognome, nome });
  }
  if (trovate.length === 1) return { ...trovate[0], certo:true };
  if (trovate.length > 1) return { ...trovate[0], certo:false }; // più separazioni possibili
  return { cognome: parole[0], nome: parole.slice(1).join(" "), certo:false };
}

/* =====================================================================
   PAGINA
   ===================================================================== */
async function renderVolontari(){
  const content = document.getElementById("page-content");
  const errore = await volCaricaDati();
  if (errore){
    content.innerHTML = `<div class="placeholder-page"><h3>Errore</h3><p>${escapeHtml(errore)}</p></div>`;
    return;
  }
  volDisegnaPagina();
}

async function volCaricaDati(){
  const [rv, rs, rr, rst, rn, rc] = await Promise.all([
    caricaTutteLeRighe(() => sb.from("vol_volontari_v").select(VOL_COLONNE_SELECT)),
    sb.from("vol_sezioni").select("sezione, regione, ordine").order("ordine"),
    sb.from("vol_requisiti").select("*").order("ordine").order("id"),
    volCaricaPaginato(() => sb.from("vol_stato_requisiti")
      .select(VOL_COLONNE_STATO)
      .order("volontario_id").order("requisito_id")),
    sb.rpc("vol_note_f", { p_volontario: null }),
    volCaricaCapisquadra(),
    _volCatalogoCorsi ? null : sb.from("catalogo_corsi").select("id, codice, descrizione").order("codice")
      .then(r => { if (!r.error) _volCatalogoCorsi = r.data || []; })
  ]);
  const err = rv.error || rs.error || rr.error || rst.error;
  if (err) return err.message;
  _vol.volontari = (rv.data || []).map(volPreparaVolontario);
  _vol.perId = new Map(_vol.volontari.map(v => [v.id, v]));
  _vol.sezioni = rs.data || [];
  _vol.requisiti = rr.data || [];
  _vol.stato = new Map((rst.data || []).map(s => [volChiave(s.volontario_id, s.requisito_id), s]));
  volApplicaDeduzioni();
  // note: se la funzione non c'è ancora (SQL v4 non eseguito) la pagina funziona lo stesso, senza note
  if (rn.error) console.warn("Note volontari non disponibili:", rn.error.message);
  volImpostaNote(rn.error ? [] : (rn.data || []));
  // capisquadra: idem (SQL v5 non eseguito = nessun caposquadra)
  if (rc.error) console.warn("Capisquadra non disponibili:", rc.error.message);
  volImpostaCapisquadra(rc.error ? null : (rc.data || []));
  return null;
}

/* ---------- Corsi dati per fatti ----------
   Righe "dedotte" solo nell'app (nulla viene scritto nel DB), se per quel
   corso non c'è nessuna data:
   - chi ha il corso Caposquadra ha fatto il 12 ore, ma non si sa quando:
     stato DATA_IGNOTA (fatto, non in regola finché non si trova la data);
   - chi ha il 12 ore (qualsiasi stato, anche dedotto) ha fatto il 4 ore: VALIDO.
   Conta il corso Caposquadra, non l'incarico (sigla CS). */
function volReqCorso(r, codice, re){
  const c = (_volCatalogoCorsi || []).find(x => x.id === r.corso_formazione_id);
  return (c && String(c.codice).toUpperCase() === codice) || re.test(r.nome || "");
}
function volReqCollegati(){
  const att = _vol.requisiti.filter(r => r.attivo);
  return {
    r4:  att.find(r => volReqCorso(r, "SF01", /(^|\D)4\s*ORE/i)),
    r12: att.find(r => volReqCorso(r, "SF02", /(^|\D)12\s*ORE/i)),
    rCs: att.find(r => /CAP[OI]\s*SQUADRA/i.test(r.nome || ""))
  };
}
function volDeduci(vid, r, stato, perche){
  const k = volChiave(vid, r.id);
  if (_vol.stato.has(k)) return;
  _vol.stato.set(k, { volontario_id:vid, requisito_id:r.id, stato, dedotto:true, perche,
    data_base:null, ultimo_aggiornamento:null, data:null, data_scadenza:null,
    origine:"DEDOTTO", origine_base:"DEDOTTO", origine_aggiornamento:null, documento_path:null, edizione:null });
}
function volApplicaDeduzioni(soloVid){
  const { r4, r12, rCs } = volReqCollegati();
  if (!r12) return;
  const vids = soloVid ? [soloVid] : _vol.volontari.map(v => v.id);
  vids.forEach(vid => {
    // prima il 12 ore dal Caposquadra, poi il 4 ore dal 12 ore
    if (rCs && rCs.id !== r12.id && _vol.stato.has(volChiave(vid, rCs.id))) volDeduci(vid, r12, "DATA_IGNOTA", "ha il Caposquadra");
    const s12 = _vol.stato.get(volChiave(vid, r12.id));
    if (r4 && r4.id !== r12.id && s12) volDeduci(vid, r4, "VALIDO", s12.dedotto ? s12.perche : "ha il 12 ore");
  });
}

/* ---------- Capisquadra (vol_capisquadra) ---------- */
function volCaricaCapisquadra(){
  return volCaricaPaginato(() => sb.from("vol_capisquadra")
    .select("id, volontario_id, dal, nota, created_at, chiuso_at, motivo_chiusura")
    .order("id"));
}
function volImpostaCapisquadra(righe){
  _vol.capiDisponibili = righe !== null;
  _vol.capi = new Map();
  _vol.capiStorico = new Map();
  (righe || []).forEach(c => {
    if (!_vol.capiStorico.has(c.volontario_id)) _vol.capiStorico.set(c.volontario_id, []);
    _vol.capiStorico.get(c.volontario_id).push(c);
    if (!c.chiuso_at) _vol.capi.set(c.volontario_id, c);
  });
}
async function volRicaricaCapisquadra(){
  const { data, error } = await volCaricaCapisquadra();
  if (error){ alert("Salvato, ma non riesco a ricaricare i capisquadra: " + error.message); return; }
  volImpostaCapisquadra(data || []);
}

function volPreparaVolontario(v){
  return { ...v, eta: volEta(v.data_nascita), _cerca: volNorm(`${v.cognome} ${v.nome} ${v.cognome} ${v.cf}`) };
}

function volDisegnaPagina(){
  const content = document.getElementById("page-content");
  if (!content || state.route !== "volontari") return;
  const req = volRequisitiAttivi();
  const nReqFiltri = Object.values(_volFiltro.req).filter(Boolean).length;

  content.innerHTML = `
    <div class="vol-ambiti" role="group" aria-label="Ambito">
      <span class="vol-ambiti-lbl">Ambito</span>
      ${VOL_AMBITI.map(a => `<button type="button" class="vol-ambito" data-ambito="${a.k}" title="${escapeHtml(a.sub)}">${a.label}<small>${escapeHtml(a.sub)}</small></button>`).join("")}
    </div>

    <div class="toolbar">
      <input type="search" id="vol-q" placeholder="Cerca per nome o codice fiscale…" value="${escapeHtml(_volFiltro.q)}">
      <div id="vol-ms-regioni"></div>
      <div id="vol-ms-sezioni"></div>
      <span class="vol-eta">Età <input type="number" id="vol-eta-da" min="0" max="120" placeholder="da" value="${escapeHtml(_volFiltro.etaDa)}">
        <input type="number" id="vol-eta-a" min="0" max="120" placeholder="a" value="${escapeHtml(_volFiltro.etaA)}"></span>
      <select id="vol-stato">
        <option value="">Tutti gli stati</option>
        ${Object.entries(VOL_STATI).map(([k, l]) => `<option value="${k}" ${_volFiltro.stato === k ? "selected" : ""}>${l}</option>`).join("")}
      </select>
      <label class="vol-check"><input type="checkbox" id="vol-dav" ${_volFiltro.daVerificare ? "checked" : ""}> Da verificare</label>
      ${_vol.capiDisponibili ? `<label class="vol-check" title="Solo i volontari segnati come caposquadra"><input type="checkbox" id="vol-capi" ${_volFiltro.soloCapi ? "checked" : ""}> Solo capisquadra${_vol.capi.size ? ` (${_vol.capi.size})` : ""}</label>` : ""}
      <label class="vol-check" title="Volontari con una nota che li esclude (dimessi, deceduti, sospesi…)"><input type="checkbox" id="vol-esclusi" ${_volFiltro.esclusi ? "checked" : ""}> Mostra esclusi${_vol.esclusi.size ? ` (${_vol.esclusi.size})` : ""}</label>
      ${req.length ? `<button type="button" class="btn-add" id="vol-btn-filtri-req" style="background:var(--grigio-800);"><i class="ti ti-filter" aria-hidden="true"></i> Corsi e abilitazioni${nReqFiltri ? ` (${nReqFiltri})` : ""}</button>` : ""}
      <button type="button" class="btn-add" id="vol-azzera" style="background:var(--grigio-600);">Azzera filtri</button>
    </div>
    <div class="vol-req-filtri" id="vol-req-filtri" hidden>
      ${req.map(r => `
        <label>${escapeHtml(r.nome)}
          <select data-filtro-req="${r.id}">
            <option value="">indifferente</option>
            ${[["REGOLA","in regola (valido o in scadenza)"], ["VALIDO","valido"], ["IN_SCADENZA","in scadenza"],
               ...(r.prevede_aggiornamento ? [["DA_AGGIORNARE","da aggiornare"]] : []),
               ["SCADUTO","scaduto"], ...(volReqCollegati().r12?.id === r.id ? [["DATA_IGNOTA","fatto, data da verificare"]] : []), ["MANCANTE","mancante"], ["NON_REGOLA","non in regola"], ["ANOMALIA","anomalia"]]
              .map(([k, l]) => `<option value="${k}" ${_volFiltro.req[r.id] === k ? "selected" : ""}>${l}</option>`).join("")}
          </select>
        </label>`).join("")}
    </div>

    <div class="vol-azioni">
      <div class="modal-tabs vol-tabs">
        <span class="modal-tab ${_vol.vista === "cruscotto" ? "active" : ""}" data-vista="cruscotto"><i class="ti ti-layout-dashboard" aria-hidden="true"></i> Cruscotto</span>
        <span class="modal-tab ${_vol.vista === "elenco" ? "active" : ""}" data-vista="elenco">Elenco</span>
        <span class="modal-tab ${_vol.vista === "riepilogo" ? "active" : ""}" data-vista="riepilogo">Riepilogo</span>
        ${volGestore() ? `
        <span class="modal-tab ${_vol.vista === "richieste" ? "active" : ""}" data-vista="richieste">Richieste alle Sezioni</span>
        <span class="modal-tab ${_vol.vista === "validare" ? "active" : ""}" data-vista="validare">Da validare <span class="vol-tab-badge" id="vol-badge-validare" hidden></span></span>` : ""}
      </div>
      <span class="vol-sp"></span>
      <button type="button" class="btn-add-mini" id="vol-btn-excel"><i class="ti ti-file-spreadsheet" aria-hidden="true"></i> Esporta Excel</button>
      ${volGestore() ? `<button type="button" class="btn-add-mini" id="vol-btn-mail-sez"><i class="ti ti-mail" aria-hidden="true"></i> Mail alle Sezioni</button>` : ""}
      ${volPuoModificare() ? `<button type="button" class="btn-add-mini" id="vol-btn-import"><i class="ti ti-download" aria-hidden="true"></i> Importa da PIA</button>` : ""}
      ${volGestore() ? `<button type="button" class="btn-add-mini" id="vol-btn-requisiti" style="background:var(--grigio-800);"><i class="ti ti-settings" aria-hidden="true"></i> Corsi e abilitazioni</button>` : ""}
    </div>
    <div class="results-count" id="vol-count"></div>
    <div id="vol-vista"></div>
  `;

  volAggiornaFiltriDipendenti();

  content.querySelectorAll("[data-ambito]").forEach(b => b.addEventListener("click", () => {
    const a = VOL_AMBITI.find(x => x.k === b.dataset.ambito);
    _volFiltro.regioni = [...a.regioni];
    volAggiornaFiltriDipendenti();
    volAggiornaVista();
  }));
  const qInput = document.getElementById("vol-q");
  let timer = null;
  qInput.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => { _volFiltro.q = qInput.value; volAggiornaVista(); }, 150);
  });
  document.getElementById("vol-eta-da").addEventListener("input", e => { _volFiltro.etaDa = e.target.value; volAggiornaVista(); });
  document.getElementById("vol-eta-a").addEventListener("input", e => { _volFiltro.etaA = e.target.value; volAggiornaVista(); });
  document.getElementById("vol-stato").addEventListener("change", e => { _volFiltro.stato = e.target.value; volAggiornaVista(); });
  document.getElementById("vol-dav").addEventListener("change", e => { _volFiltro.daVerificare = e.target.checked; volAggiornaVista(); });
  document.getElementById("vol-esclusi").addEventListener("change", e => { _volFiltro.esclusi = e.target.checked; volAggiornaVista(); });
  const capiCb = document.getElementById("vol-capi");
  if (capiCb) capiCb.addEventListener("change", e => { _volFiltro.soloCapi = e.target.checked; volAggiornaVista(); });
  document.getElementById("vol-azzera").addEventListener("click", () => { _volFiltro = volFiltroIniziale(); volDisegnaPagina(); });
  const btnFR = document.getElementById("vol-btn-filtri-req");
  if (btnFR) btnFR.addEventListener("click", () => {
    const p = document.getElementById("vol-req-filtri");
    p.hidden = !p.hidden;
  });
  content.querySelectorAll("[data-filtro-req]").forEach(s => s.addEventListener("change", () => {
    _volFiltro.req[s.dataset.filtroReq] = s.value;
    const n = Object.values(_volFiltro.req).filter(Boolean).length;
    if (btnFR) btnFR.innerHTML = `<i class="ti ti-filter" aria-hidden="true"></i> Corsi e abilitazioni${n ? ` (${n})` : ""}`;
    volAggiornaVista();
  }));
  content.querySelectorAll("[data-vista]").forEach(t => t.addEventListener("click", () => {
    _vol.vista = t.dataset.vista;
    content.querySelectorAll("[data-vista]").forEach(x => x.classList.toggle("active", x === t));
    volAggiornaVista();
  }));
  document.getElementById("vol-btn-excel").addEventListener("click", volEsportaExcel);
  const bi = document.getElementById("vol-btn-import");
  if (bi) bi.addEventListener("click", volApriModalImport);
  const br = document.getElementById("vol-btn-requisiti");
  if (br) br.addEventListener("click", volApriModalRequisiti);
  const bm = document.getElementById("vol-btn-mail-sez");
  if (bm) bm.addEventListener("click", () => volsApriMailSezioni().catch(e => alert("Errore: " + e.message)));

  if (!_volListenerDocumento){
    _volListenerDocumento = true;
    document.addEventListener("click", e => {
      if (!document.contains(e.target)) return; // elemento appena ridisegnato (es. Tutte/Nessuna)
      document.querySelectorAll(".vol-ms-pan").forEach(p => { if (!p.parentElement.contains(e.target)) p.hidden = true; });
      const pop = document.getElementById("vol-popover");
      if (pop && !pop.contains(e.target) && !e.target.closest(".vol-req")) pop.remove();
    });
    document.addEventListener("keydown", e => { if (e.key === "Escape") volChiudiPopover(); });
    window.addEventListener("hashchange", volChiudiPopover);
  }

  volAggiornaVista();
  if (volGestore()) volsAggiornaBadge();
}

// Regione → Sezione → Gruppo: le opzioni si restringono in cascata
function volAggiornaFiltriDipendenti(){
  const f = _volFiltro;
  document.querySelectorAll("[data-ambito]").forEach(b => {
    const a = VOL_AMBITI.find(x => x.k === b.dataset.ambito);
    const uguale = a.regioni.length === f.regioni.length && a.regioni.every(r => f.regioni.includes(r));
    b.classList.toggle("on", uguale);
  });

  volMultiSelect(document.getElementById("vol-ms-regioni"), {
    etichetta:"Regione", tutte:"Tutte",
    opzioni: VOL_REGIONI.map(r => ({ value:r, label:r })),
    scelti: f.regioni,
    onChange: (scelti) => { f.regioni = scelti; volAggiornaFiltriDipendenti(); volAggiornaVista(); }
  });

  const regAttive = f.regioni.length ? f.regioni : VOL_REGIONI;
  const sezDisponibili = _vol.sezioni.filter(s => regAttive.includes(s.regione));
  f.sezioni = f.sezioni.filter(s => sezDisponibili.some(x => x.sezione === s));
  volMultiSelect(document.getElementById("vol-ms-sezioni"), {
    etichetta:"Sezione", tutte:"Tutte",
    opzioni: sezDisponibili.map(s => ({ value:s.sezione, label:s.sezione })),
    scelti: f.sezioni,
    onChange: (scelti) => { f.sezioni = scelti; volAggiornaFiltriDipendenti(); volAggiornaVista(); }
  });
}

// Menu a tendina con caselle. Nessuna scelta = tutte.
function volMultiSelect(wrap, { etichetta, tutte, opzioni, scelti, onChange }){
  if (!wrap) return;
  const aperto = !!wrap.querySelector(".vol-ms-pan:not([hidden])");
  const sel = new Set(scelti);
  const tutteScelte = sel.size === 0 || sel.size === opzioni.length;
  const testo = tutteScelte ? tutte : (sel.size <= 2 ? [...sel].join(", ") : `${sel.size} scelte`);
  wrap.innerHTML = `
    <div class="vol-ms">
      <button type="button" class="vol-ms-btn">${escapeHtml(etichetta)}: <b>${escapeHtml(testo)}</b> ▾</button>
      <div class="vol-ms-pan" ${aperto ? "" : "hidden"}>
        <div class="vol-ms-az"><button type="button" data-ms="tutte">Tutte</button><button type="button" data-ms="nessuna">Nessuna</button></div>
        ${opzioni.map(o => `<label><input type="checkbox" value="${escapeHtml(o.value)}" ${sel.has(o.value) ? "checked" : ""}> ${escapeHtml(o.label)}</label>`).join("")}
      </div>
    </div>`;
  const pan = wrap.querySelector(".vol-ms-pan");
  wrap.querySelector(".vol-ms-btn").addEventListener("click", () => { pan.hidden = !pan.hidden; });
  const leggi = () => [...pan.querySelectorAll("input:checked")].map(i => i.value);
  pan.querySelectorAll("input").forEach(i => i.addEventListener("change", () => onChange(leggi())));
  pan.querySelector('[data-ms="tutte"]').addEventListener("click", () => onChange(opzioni.map(o => o.value)));
  pan.querySelector('[data-ms="nessuna"]').addEventListener("click", () => onChange([]));
}

/* ---------- Filtri e ordinamento ---------- */
function volFiltra(f = _volFiltro){
  const reg = new Set(f.regioni), sez = new Set(f.sezioni);
  const q = volNorm(f.q);
  const da = f.etaDa === "" ? null : Number(f.etaDa);
  const a = f.etaA === "" ? null : Number(f.etaA);
  const attivi = new Set(volRequisitiAttivi().map(r => String(r.id)));
  const reqF = Object.entries(f.req).filter(([rid, modo]) => modo && attivi.has(rid));
  const cruBase = f.cru ? volCruBase() : null;
  return _vol.volontari.filter(v => {
    if (reg.size && !reg.has(v.regione)) return false;
    if (sez.size && !sez.has(v.sezione)) return false;
    if (f.stato && v.stato !== f.stato) return false;
    if (f.daVerificare && !v.da_verificare) return false;
    if (!f.esclusi && _vol.esclusi.has(v.id)) return false;
    if (f.soloCapi && !volCaposquadra(v.id)) return false;
    if (da !== null && (v.eta === null || v.eta < da)) return false;
    if (a !== null && (v.eta === null || v.eta > a)) return false;
    if (q && !v._cerca.includes(q)) return false;
    if (f.cru && !volCruValuta(v, cruBase)[f.cru]) return false;
    for (const [rid, modo] of reqF){
      const st = volStatoReq(v.id, rid);
      const regola = st === "VALIDO" || st === "IN_SCADENZA";
      if (modo === "REGOLA"){ if (!regola) return false; }
      else if (modo === "NON_REGOLA"){ if (regola) return false; }
      else if (st !== modo) return false;
    }
    return true;
  });
}

function volOrdina(lista){
  const { col, dir } = _volOrdine;
  const testo = (a, b) => String(a || "").localeCompare(String(b || ""), "it");
  const base = (a, b) => testo(a.cognome, b.cognome) || testo(a.nome, b.nome);
  const PESI = { MANCANTE:0, ANOMALIA:1, DATA_IGNOTA:2, SCADUTO:3, DA_AGGIORNARE:4, IN_SCADENZA:5, VALIDO:6 };
  const peso = (v, rid) => {
    const s = _vol.stato.get(volChiave(v.id, rid));
    return s ? [PESI[s.stato] ?? 0, s.data_scadenza || s.data || ""] : [0, ""];
  };
  let cmp;
  if (col.startsWith("r")){
    const rid = col.slice(1);
    cmp = (a, b) => { const pa = peso(a, rid), pb = peso(b, rid); return (pa[0] - pb[0]) || testo(pa[1], pb[1]); };
  } else if (col === "eta"){
    cmp = (a, b) => (a.eta ?? 999) - (b.eta ?? 999);
  } else if (col === "data_nascita"){
    cmp = (a, b) => testo(a.data_nascita, b.data_nascita);
  } else if (col === "sezione"){
    cmp = (a, b) => (a.ordine_sezione - b.ordine_sezione);
  } else if (col === "regione"){
    cmp = (a, b) => VOL_REGIONI.indexOf(a.regione) - VOL_REGIONI.indexOf(b.regione);
  } else {
    cmp = (a, b) => testo(a[col], b[col]);
  }
  return [...lista].sort((a, b) => (cmp(a, b) * dir) || base(a, b));
}

function volAggiornaVista(){
  const box = document.getElementById("vol-vista");
  const conta = document.getElementById("vol-count");
  if (!box) return;
  // schede richieste / validazione (volontari-sezioni.js): i filtri dell'elenco non si applicano
  const sezioni = _vol.vista === "richieste" || _vol.vista === "validare";
  document.querySelectorAll(".vol-ambiti, #page-content > .toolbar, #vol-req-filtri").forEach(el => el.classList.toggle("vol-nascosto", sezioni));
  if (sezioni){
    if (conta) conta.textContent = "";
    if (!volGestore()){ _vol.vista = "elenco"; return volAggiornaVista(); }
    if (_vol.vista === "richieste") volsRenderRichieste(box);
    else volsRenderDaValidare(box);
    return;
  }
  const lista = volFiltra();
  if (conta){
    conta.textContent = `${lista.length} volontari visualizzati su ${_vol.volontari.length}` +
      (_vol.esclusi.size && !_volFiltro.esclusi ? ` · ${_vol.esclusi.size} esclusi nascosti` : "");
    if (_volFiltro.cru && _vol.vista !== "cruscotto"){
      conta.insertAdjacentHTML("beforeend", ` <button type="button" class="vol-cru-chip" id="vol-cru-togli">Dal cruscotto: ${VOL_CRU_FILTRI[_volFiltro.cru]} ✕</button>`);
      document.getElementById("vol-cru-togli").addEventListener("click", () => { _volFiltro.cru = ""; volAggiornaVista(); });
    }
  }
  if (_vol.vista === "cruscotto"){
    // il filtro "dal cruscotto" vale solo per l'Elenco e il Riepilogo
    const listaCru = _volFiltro.cru ? volFiltra({ ..._volFiltro, cru:"" }) : lista;
    if (conta) conta.textContent = `Cruscotto su ${listaCru.length} volontari` +
      (_vol.esclusi.size && !_volFiltro.esclusi ? ` · ${_vol.esclusi.size} esclusi nascosti` : "");
    volRenderCruscotto(box, listaCru);
    return;
  }
  if (_vol.vista === "riepilogo") box.innerHTML = volHtmlRiepilogo(lista);
  else volRenderTabella(box, volOrdina(lista));
}

/* ---------- Tabella principale ---------- */
const VOL_COLONNE = [
  { k:"cognome", label:"Cognome", fisso:1 },
  { k:"nome", label:"Nome", fisso:2 },
  { k:"cf", label:"CF" },
  { k:"regione", label:"Regione" },
  { k:"sezione", label:"Sezione" },
  { k:"data_nascita", label:"Data nascita" },
  { k:"eta", label:"Età" },
  { k:"stato", label:"Stato" },
];

function volRenderTabella(box, lista){
  const vecchio = box.querySelector(".vol-wrap");
  const scroll = vecchio ? [vecchio.scrollLeft, vecchio.scrollTop] : [0, 0];
  const req = volRequisitiAttivi();
  if (!_vol.volontari.length){
    box.innerHTML = `<div class="storico-empty">Nessun volontario in anagrafica.${volPuoModificare() ? " Usa <b>Importa da PIA</b> per caricarli." : ""}</div>`;
    return;
  }
  const freccia = k => _volOrdine.col === k ? (_volOrdine.dir === 1 ? " ▲" : " ▼") : "";
  const th = VOL_COLONNE.map(c =>
    `<th data-ord="${c.k}" class="${c.fisso ? "vol-f" + c.fisso : ""}">${c.label}${freccia(c.k)}</th>`).join("") +
    `<th class="vol-th-note" title="Note ed esclusioni${_vol.capiDisponibili ? ", caposquadra" : ""}">Note</th>` +
    req.map(r => `<th data-ord="r${r.id}" class="vol-th-req" title="${escapeHtml(r.nome)}${volTitoloObbl(r)}${r.validita_mesi ? ` – vale ${r.validita_mesi} mesi` : ""}">${escapeHtml(r.nome)}${volSegnoObbl(r)}${freccia("r" + r.id)}</th>`).join("");

  const righe = lista.map(v => `
    <tr data-id="${v.id}" class="${_vol.esclusi.has(v.id) ? "vol-escluso" : ""}">
      <td class="vol-f1">${escapeHtml(v.cognome)}${volCaposquadra(v.id) ? ` <span class="vol-cs" title="Caposquadra dal ${formatDataIt(_vol.capi.get(v.id).dal)} – clic per i dettagli">CS</span>` : ""}${v.da_verificare ? ` <i class="ti ti-alert-circle vol-dav" title="Separazione cognome/nome da verificare" aria-label="da verificare"></i>` : ""}</td>
      <td class="vol-f2">${escapeHtml(v.nome)}</td>
      <td class="vol-cf">${escapeHtml(v.cf)}</td>
      <td>${escapeHtml(v.regione)}</td>
      <td>${escapeHtml(v.sezione)}</td>
      <td>${v.data_nascita ? formatDataIt(v.data_nascita) : ""}</td>
      <td>${v.eta ?? ""}</td>
      <td><span class="vol-stato ${v.stato}">${VOL_STATI[v.stato] || v.stato}</span></td>
      ${volHtmlCellaNote(v)}
      ${req.map(r => volHtmlCella(v, r)).join("")}
    </tr>`).join("");

  box.innerHTML = `
    <div class="vol-wrap">
      <table class="vol-tab">
        <thead><tr>${th}</tr></thead>
        <tbody>${righe || `<tr><td colspan="${VOL_COLONNE.length + 1 + req.length}" class="storico-empty">Nessun volontario con questi filtri.</td></tr>`}</tbody>
      </table>
    </div>
    <p class="vol-legenda">
      <span class="vol-req VALIDO vol-leg">✓</span> valido · <span class="vol-req IN_SCADENZA vol-leg">✓</span> in scadenza ·
      <span class="vol-req DA_AGGIORNARE vol-leg"><i class="ti ti-refresh" aria-hidden="true"></i></span> da aggiornare ·
      <span class="vol-req SCADUTO vol-leg">✓</span> scaduto · <span class="vol-req ANOMALIA vol-leg">!</span> anomalia ·
      <span class="vol-req DATA_IGNOTA vol-leg">?</span> fatto, data da verificare ·
      <span class="vol-req VALIDO vol-leg"><i class="ti ti-school" aria-hidden="true"></i></span> dalla Scuola di Formazione ·
      <i class="ti ti-user-off vol-leg-escl" aria-hidden="true"></i> escluso (nota) ·
      ${_vol.capiDisponibili ? `<span class="vol-cs">CS</span> caposquadra · * obbligatorio per tutti · (CS) obbligatorio per i capisquadra ·` : ""}
      clic su una cella per lo storico${volPuoModificare() ? " o per aggiungere una data" : ""}.
    </p>`;
  const wrap = box.querySelector(".vol-wrap");
  wrap.scrollLeft = scroll[0]; wrap.scrollTop = scroll[1];
  // dopo il ripristino dello scroll (che genera anch'esso un evento "scroll")
  setTimeout(() => wrap.addEventListener("scroll", volChiudiPopover, { passive:true }), 150);

  box.querySelector("thead").addEventListener("click", e => {
    const t = e.target.closest("[data-ord]");
    if (!t) return;
    const k = t.dataset.ord;
    _volOrdine = { col:k, dir: _volOrdine.col === k ? -_volOrdine.dir : 1 };
    volAggiornaVista();
  });
  box.querySelector("tbody").addEventListener("click", e => {
    const tn = e.target.closest("td.vol-note, .vol-cs");
    if (tn){ volApriNote(tn.closest("tr").dataset.id); return; }
    const td = e.target.closest("td.vol-req");
    if (!td) return;
    volApriPopover(td, td.parentElement.dataset.id, Number(td.dataset.r));
  });
}

function volHtmlCella(v, r){
  const s = _vol.stato.get(volChiave(v.id, r.id));
  if (!s) return `<td class="vol-req" data-r="${r.id}"></td>`;
  if (s.dedotto) return `<td class="vol-req ${s.stato} vol-dedotto" data-r="${r.id}" title="Dato per fatto: ${s.perche}${s.stato === "DATA_IGNOTA" ? ". Data da verificare" : ""}">${s.stato === "DATA_IGNOTA" ? "?" : "✓"}</td>`;
  const icona = s.stato === "ANOMALIA" ? "!"
    : s.stato === "DA_AGGIORNARE" ? `<i class="ti ti-refresh" aria-label="da aggiornare"></i>`
    : s.origine === "SCUOLA" ? `<i class="ti ti-school" aria-label="Scuola di Formazione"></i>` : "✓";
  const titolo = [
    VOL_STATI_REQ[s.stato] || s.stato,
    "Base: " + (s.data_base ? formatDataIt(s.data_base) : (s.stato === "ANOMALIA" ? "mancante" : "senza data")),
    s.ultimo_aggiornamento ? "Ultimo aggiornamento: " + formatDataIt(s.ultimo_aggiornamento) : "",
    s.data_scadenza ? "Scadenza: " + formatDataIt(s.data_scadenza) : "Non scade",
    s.origine === "SCUOLA" ? "Dalla Scuola di Formazione" : ""
  ].filter(Boolean).join("\n");
  return `<td class="vol-req ${s.stato}" data-r="${r.id}" title="${escapeHtml(titolo)}">${icona}</td>`;
}

/* ---------- Note ed esclusioni (vol_note_volontario) ---------- */
function volOggiIso(){ return new Date().toLocaleDateString("sv-SE"); }

// stessa regola di vol_escluso() nel database: nota aperta, che esclude, in corso oggi
function volNotaEscludeOggi(n, oggi = volOggiIso()){
  return n.esclude && !n.chiusa_at && n.dal <= oggi && (!n.al || n.al >= oggi);
}

function volImpostaNote(righe){
  const oggi = volOggiIso();
  _vol.note = new Map();
  _vol.esclusi = new Map();
  righe.forEach(n => {
    if (!_vol.note.has(n.volontario_id)) _vol.note.set(n.volontario_id, []);
    _vol.note.get(n.volontario_id).push(n);
    if (volNotaEscludeOggi(n, oggi) && !_vol.esclusi.has(n.volontario_id)) _vol.esclusi.set(n.volontario_id, n);
  });
}

function volNoteAperte(vid){ return (_vol.note.get(vid) || []).filter(n => !n.chiusa_at); }

function volDescriviNota(n){
  const periodo = n.al ? `dal ${formatDataIt(n.dal)} al ${formatDataIt(n.al)}` : `dal ${formatDataIt(n.dal)}`;
  return `${VOL_MOTIVI_NOTA[n.motivo] || n.motivo} ${periodo}${n.nota ? " – " + n.nota : ""}`;
}

function volTestoNoteAperte(vid){ return volNoteAperte(vid).map(volDescriviNota).join(" | "); }

function volHtmlCellaNote(v){
  const aperte = volNoteAperte(v.id);
  const escl = _vol.esclusi.get(v.id);
  let icona = "";
  if (escl) icona = `<i class="ti ti-user-off vol-nota-escl" aria-label="Escluso"></i>`;
  else if (aperte.length) icona = `<i class="ti ti-note vol-nota-ic" aria-label="Note"></i>`;
  else if ((_vol.note.get(v.id) || []).length) icona = `<i class="ti ti-note vol-nota-chiuse" aria-label="Solo note chiuse"></i>`;
  else if (volPuoModificare()) icona = `<i class="ti ti-plus vol-nota-add" aria-label="Aggiungi nota"></i>`;
  const titolo = aperte.length ? aperte.map(volDescriviNota).join("\n")
    : (_vol.note.get(v.id) || []).length ? "Solo note chiuse (storico)" : (volPuoModificare() ? "Aggiungi una nota" : "");
  return `<td class="vol-note" title="${escapeHtml(titolo)}">${icona}</td>`;
}

async function volRicaricaNote(){
  const { data, error } = await sb.rpc("vol_note_f", { p_volontario: null });
  if (error){ alert("Nota salvata, ma non riesco a ricaricare le note: " + error.message); return; }
  volImpostaNote(data || []);
}

function volApriNote(vid){
  const v = _vol.perId.get(vid);
  if (!v) return;
  volChiudiPopover();
  chiudiModal();
  const overlay = document.createElement("div");
  overlay.id = "modal-overlay";
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-box">
      <div class="modal-head">
        <h3>${_vol.capiDisponibili ? "Caposquadra e note" : "Note"} – ${escapeHtml(v.cognome)} ${escapeHtml(v.nome)}</h3>
        <button class="modal-close" id="vol-note-chiudi">✕</button>
      </div>
      <div class="modal-body" id="vol-note-body"></div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector("#vol-note-chiudi").addEventListener("click", () => { chiudiModal(); volDisegnaPagina(); });
  volRenderNote(v);
}

function volRenderNote(v){
  const body = document.getElementById("vol-note-body");
  if (!body) return;
  const note = [...(_vol.note.get(v.id) || [])].sort((a, b) =>
    (a.chiusa_at ? 1 : 0) - (b.chiusa_at ? 1 : 0) || String(b.created_at).localeCompare(String(a.created_at)));
  const puo = volPuoModificare();
  const oggi = volOggiIso();
  const escl = _vol.esclusi.get(v.id);

  body.innerHTML = `
    <p class="vol-note-sub">${escapeHtml(v.sezione)} · ${escapeHtml(v.cf)} · stato PIA: <span class="vol-stato ${v.stato}">${VOL_STATI[v.stato] || v.stato}</span>
      ${escl ? ` · <span class="vol-chip vol-chip-escl"><i class="ti ti-user-off" aria-hidden="true"></i> escluso</span>` : ""}</p>
    ${volHtmlCaposquadra(v, puo, oggi)}
    <h4 class="vol-note-tit">Note</h4>
    ${note.length ? `<ul class="vol-storico vol-note-lista">${note.map(n => {
      const inCorso = volNotaEscludeOggi(n, oggi);
      const futura = n.esclude && !n.chiusa_at && n.dal > oggi;
      const finita = n.esclude && !n.chiusa_at && n.al && n.al < oggi;
      return `
      <li class="${n.chiusa_at ? "annullato" : ""}">
        <div><b>${escapeHtml(VOL_MOTIVI_NOTA[n.motivo] || n.motivo)}</b> · ${n.al ? `dal ${formatDataIt(n.dal)} al ${formatDataIt(n.al)}` : `dal ${formatDataIt(n.dal)}`}
          ${inCorso ? `<span class="vol-chip vol-chip-escl">esclude</span>` : ""}
          ${futura ? `<span class="vol-chip MANCANTE">esclude dal ${formatDataIt(n.dal)}</span>` : ""}
          ${finita ? `<span class="vol-chip MANCANTE">periodo finito</span>` : ""}
          ${!n.esclude ? `<span class="vol-chip MANCANTE">solo nota</span>` : ""}</div>
        ${n.nota ? `<div class="vol-note-testo">${escapeHtml(n.nota)}</div>` : ""}
        <div class="vol-pop-nota">Scritta da ${escapeHtml(n.creato_da || "—")} il ${formatDataIt(String(n.created_at).slice(0, 10))}</div>
        ${n.chiusa_at ? `<div class="vol-pop-nota">Chiusa da ${escapeHtml(n.chiusa_da || "—")} il ${formatDataIt(String(n.chiusa_at).slice(0, 10))}: ${escapeHtml(n.motivo_chiusura || "")}</div>` : ""}
        ${puo && !n.chiusa_at ? `<div class="vol-ev-az"><button type="button" class="row-del" data-chiudi-nota="${n.id}">Chiudi nota</button></div>` : ""}
      </li>`; }).join("")}</ul>` : `<p class="vol-pop-nota">Nessuna nota per questo volontario.</p>`}
    ${puo ? `
      <form id="vol-note-form" class="vol-note-form">
        <h4>Nuova nota</h4>
        <div class="vol-note-griglia">
          <div class="form-field"><label>Motivo *</label>
            <select name="motivo" required>${Object.entries(VOL_MOTIVI_NOTA).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></div>
          <div class="form-field"><label>Dal *</label><input type="date" name="dal" required value="${oggi}" min="1950-01-01"></div>
          <div class="form-field"><label>Al (facoltativo)</label><input type="date" name="al" min="1950-01-01"></div>
        </div>
        <div class="form-field"><label>Nota</label><textarea name="nota" maxlength="1000" rows="3" placeholder="Dettagli (es. dimissioni comunicate dalla Sezione il …)"></textarea></div>
        <label class="vol-check"><input type="checkbox" name="esclude" checked> Escludi il volontario da elenco, riepilogo, Excel e richieste alle Sezioni</label>
        <div class="vol-pop-az">
          <button type="submit" class="btn-save">Salva nota</button>
        </div>
      </form>` : ""}
    <p class="vol-pop-nota">Le note non si cancellano: si chiudono e restano nello storico. Lo stato PIA non cambia: arriva sempre dall'importazione.</p>`;

  body.querySelectorAll("[data-chiudi-nota]").forEach(b => b.addEventListener("click", async () => {
    const motivo = prompt("Motivo della chiusura (la nota resta nello storico come chiusa):");
    if (!motivo || !motivo.trim()) return;
    b.disabled = true;
    const { error } = await sb.rpc("vol_nota_chiudi", { p_id: Number(b.dataset.chiudiNota), p_motivo: motivo.trim() });
    if (error){ b.disabled = false; alert("Errore: " + error.message); return; }
    await volRicaricaNote();
    volRenderNote(v);
  }));

  volAttaccaCaposquadra(body, v);

  const f = body.querySelector("#vol-note-form");
  if (!f) return;
  f.motivo.addEventListener("change", () => { f.esclude.checked = f.motivo.value !== "ALTRO"; });
  f.addEventListener("submit", async ev => {
    ev.preventDefault();
    const dal = f.dal.value, al = f.al.value || null;
    if (!dal){ alert("Indica la data di inizio."); return; }
    if (al && al < dal){ alert("La data di fine non può essere prima di quella di inizio."); return; }
    if (f.motivo.value === "ALTRO" && !f.nota.value.trim()){ alert("Con il motivo \"Altro\" scrivi una nota."); return; }
    const btn = f.querySelector("button[type=submit]");
    btn.disabled = true;
    const { error } = await sb.from("vol_note_volontario").insert({
      volontario_id: v.id, motivo: f.motivo.value, nota: f.nota.value.trim() || null,
      esclude: f.esclude.checked, dal, al
    });
    if (error){ btn.disabled = false; alert("Errore: " + error.message); return; }
    await volRicaricaNote();
    volRenderNote(v);
  });
}

/* ---------- Caposquadra (nella finestra Note del volontario) ---------- */
function volHtmlCaposquadra(v, puo, oggi){
  if (!_vol.capiDisponibili) return "";
  const aperto = _vol.capi.get(v.id);
  const chiusi = (_vol.capiStorico.get(v.id) || []).filter(c => c.chiuso_at)
    .sort((a, b) => String(b.chiuso_at).localeCompare(String(a.chiuso_at)));
  const corsi = volRequisitiAttivi().filter(r => r.solo_capisquadra).map(r => r.nome).join(", ");
  return `
    <div class="vol-cs-box">
      <h4 class="vol-note-tit">Caposquadra</h4>
      ${aperto ? `
        <p><span class="vol-cs">CS</span> <b>Caposquadra</b> dal ${formatDataIt(aperto.dal)}${aperto.nota ? ` – ${escapeHtml(aperto.nota)}` : ""}
          ${puo ? ` <button type="button" class="row-del" data-chiudi-cs="${aperto.id}">Non è più caposquadra</button>` : ""}</p>`
      : `<p class="vol-pop-nota" style="margin-top:0;">Non è caposquadra.</p>
        ${puo ? `
        <form id="vol-cs-form" class="vol-cs-form">
          <div class="form-field"><label>Caposquadra dal *</label><input type="date" name="dal" required value="${oggi}" min="1950-01-01" max="${oggi}"></div>
          <div class="form-field"><label>Nota</label><input name="nota" maxlength="500" placeholder="Facoltativa (es. squadra)"></div>
          <button type="submit" class="btn-save">Segna come caposquadra</button>
        </form>` : ""}`}
      ${corsi ? `<p class="vol-pop-nota">Per i capisquadra è obbligatorio anche: ${escapeHtml(corsi)}.</p>` : ""}
      ${chiusi.length ? `<ul class="vol-storico vol-note-lista">${chiusi.map(c => `
        <li class="annullato"><div>Caposquadra dal ${formatDataIt(c.dal)} · chiuso il ${formatDataIt(String(c.chiuso_at).slice(0, 10))}</div>
          ${c.motivo_chiusura ? `<div class="vol-pop-nota">${escapeHtml(c.motivo_chiusura)}</div>` : ""}</li>`).join("")}</ul>` : ""}
    </div>`;
}

function volAttaccaCaposquadra(body, v){
  const bc = body.querySelector("[data-chiudi-cs]");
  if (bc) bc.addEventListener("click", async () => {
    const motivo = prompt("Motivo (es. lascia l'incarico dal …). L'incarico resta nello storico:");
    if (!motivo || !motivo.trim()) return;
    bc.disabled = true;
    const { error } = await sb.rpc("vol_caposquadra_chiudi", { p_id: Number(bc.dataset.chiudiCs), p_motivo: motivo.trim() });
    if (error){ bc.disabled = false; alert("Errore: " + error.message); return; }
    await volRicaricaCapisquadra();
    volRenderNote(v);
  });
  const f = body.querySelector("#vol-cs-form");
  if (f) f.addEventListener("submit", async ev => {
    ev.preventDefault();
    if (!f.dal.value || f.dal.value > volOggiIso()){ alert("Indica una data valida, non nel futuro."); return; }
    const btn = f.querySelector("button[type=submit]");
    btn.disabled = true;
    const { error } = await sb.from("vol_capisquadra").insert({ volontario_id: v.id, dal: f.dal.value, nota: f.nota.value.trim() || null });
    if (error){ btn.disabled = false; alert(error.code === "23505" ? "È già segnato come caposquadra." : "Errore: " + error.message); return; }
    await volRicaricaCapisquadra();
    volRenderNote(v);
  });
}

/* ---------- Popover spunta ---------- */
function volChiudiPopover(){
  const p = document.getElementById("vol-popover");
  if (p) p.remove();
}

async function volApriPopover(td, vid, rid){
  volChiudiPopover();
  const v = _vol.perId.get(vid);
  const r = _vol.requisiti.find(x => x.id === rid);
  if (!v || !r) return;

  const pop = document.createElement("div");
  pop.id = "vol-popover";
  pop.className = "vol-popover";
  const rect = td.getBoundingClientRect();
  pop.style.top = (rect.bottom + 4) + "px";
  pop.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 340)) + "px";
  pop.innerHTML = `
    <div class="vol-pop-t">${escapeHtml(r.nome)}</div>
    <div class="vol-pop-sub">${escapeHtml(v.cognome)} ${escapeHtml(v.nome)}</div>
    <div class="vol-pop-stato"></div>
    <div id="vol-pop-corpo"><div class="loading-spin" style="padding:10px;">…</div></div>`;
  document.body.appendChild(pop);
  volAggiornaStatoPopover(pop, v, r);
  // vicino al fondo dello schermo: lo apro sopra la cella
  const posiziona = () => {
    const h = pop.offsetHeight;
    pop.style.top = (rect.bottom + 4 + h > window.innerHeight ? Math.max(8, rect.top - 4 - h) : rect.bottom + 4) + "px";
  };
  new ResizeObserver(posiziona).observe(pop);
  await volRenderStoricoPopover(pop, v, r);
}

function volAggiornaStatoPopover(pop, v, r){
  const s = _vol.stato.get(volChiave(v.id, r.id));
  const st = s ? s.stato : "MANCANTE";
  pop.querySelector(".vol-pop-stato").innerHTML = `<span class="vol-chip ${st}">${VOL_STATI_REQ[st]}</span>` +
    (s?.data_base ? ` base <b>${formatDataIt(s.data_base)}</b>` : "") +
    (s?.ultimo_aggiornamento ? ` · agg. <b>${formatDataIt(s.ultimo_aggiornamento)}</b>` : "") +
    (s?.data_scadenza ? ` · scade <b>${formatDataIt(s.data_scadenza)}</b>` : "") +
    (s?.dedotto ? ` dato per fatto: ${s.perche}` : "");
}

// Storico degli eventi (manuali, Scuola, Sezioni) + aggiunta di Base / Aggiornamento
async function volRenderStoricoPopover(pop, v, r){
  const corpo = pop.querySelector("#vol-pop-corpo");
  const { data, error } = await sb.rpc("vol_eventi_f", { p_volontario: v.id });
  if (!document.body.contains(pop)) return;
  if (error){ corpo.innerHTML = `<p>Errore: ${escapeHtml(error.message)}</p>`; return; }
  const eventi = (data || []).filter(e => e.requisito_id === r.id)
    .sort((a, b) => String(b.data || "").localeCompare(String(a.data || "")));
  const puo = volPuoModificare();
  const oggi = new Date().toISOString().slice(0, 10);

  corpo.innerHTML = `
    ${eventi.length ? `<ul class="vol-storico">${eventi.map(e => `
      <li class="${e.annullato ? "annullato" : ""}">
        <div><b>${e.tipo === "BASE" ? "Base" : "Aggiornamento"}</b> · ${e.data ? formatDataIt(e.data) : "senza data"}
          <span class="vol-origine">${e.origine === "SCUOLA" ? `<i class="ti ti-school" aria-hidden="true"></i> ` : ""}${escapeHtml(VOL_ORIGINI[e.origine] || e.origine)}</span></div>
        ${e.edizione ? `<div class="vol-pop-nota">Corso: ${escapeHtml(e.edizione)}</div>` : ""}
        ${e.note ? `<div class="vol-pop-nota">${escapeHtml(e.note)}</div>` : ""}
        ${e.creato_da ? `<div class="vol-pop-nota">${e.origine === "MANUALE" ? "Inserito" : "Approvato"} da ${escapeHtml(e.creato_da)}</div>` : ""}
        ${e.annullato ? `<div class="vol-pop-nota">Annullato: ${escapeHtml(e.motivo_annullamento || "")}</div>` : ""}
        <div class="vol-ev-az">
          ${e.documento_path ? `<a href="#" role="button" data-apri-file="${escapeHtml(e.documento_path)}" data-bucket="${STORAGE_BUCKET_DOC_VOLONTARI}">Apri attestato</a>` : ""}
          ${puo && e.evento_id && !e.annullato ? `<button type="button" class="row-del" data-annulla="${e.evento_id}">Annulla</button>` : ""}
        </div>
      </li>`).join("")}</ul>` : `<p class="vol-pop-nota" style="margin-top:0;">Nessun evento registrato.</p>`}
    ${eventi.some(e => e.origine === "SCUOLA") ? `<p class="vol-pop-nota">Gli eventi della Scuola di Formazione arrivano dagli attestati e non si modificano da qui.</p>` : ""}
    ${puo ? `
      <form class="vol-ev-form" id="vol-ev-form">
        <div class="vol-ev-riga">
          <select name="tipo" aria-label="Tipo">
            <option value="BASE">Base</option>
            ${r.prevede_aggiornamento ? `<option value="AGGIORNAMENTO">Aggiornamento</option>` : ""}
          </select>
          <input type="date" name="data" required max="${oggi}" min="1950-01-01" aria-label="Data">
        </div>
        <input name="note" maxlength="500" placeholder="Note (facoltative)">
        <div class="vol-pop-az">
          <button type="button" class="btn-cancel" id="vol-pop-chiudi">Chiudi</button>
          <button type="submit" class="btn-save">Aggiungi</button>
        </div>
      </form>` : ""}`;
  attaccaListenerApriFile(corpo);

  corpo.querySelectorAll("[data-annulla]").forEach(b => b.addEventListener("click", async () => {
    const motivo = prompt("Motivo dell'annullamento (l'evento resta nello storico come annullato):");
    if (!motivo || !motivo.trim()) return;
    const { error: errA } = await sb.rpc("vol_annulla_evento", { p_id: Number(b.dataset.annulla), p_motivo: motivo.trim() });
    if (errA){ alert("Errore: " + errA.message); return; }
    await volDopoModificaEventi(pop, v, r);
  }));
  const chiudi = corpo.querySelector("#vol-pop-chiudi");
  if (chiudi) chiudi.addEventListener("click", volChiudiPopover);
  const f = corpo.querySelector("#vol-ev-form");
  if (f) f.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const data = f.data.value;
    if (!data || data > oggi){ alert("Indica una data valida, non nel futuro."); return; }
    const btn = f.querySelector("button[type=submit]");
    btn.disabled = true;
    const { error: errI } = await sb.from("vol_eventi_requisito").insert({
      volontario_id: v.id, requisito_id: r.id, tipo: f.tipo.value, data, origine: "MANUALE",
      note: f.note.value.trim() || null
    });
    if (errI){ btn.disabled = false; alert("Errore: " + errI.message); return; }
    await volDopoModificaEventi(pop, v, r);
  });
}

async function volDopoModificaEventi(pop, v, r){
  await volRicaricaStatoVolontario(v.id);
  volAggiornaVista();
  if (!document.body.contains(pop)) return;
  volAggiornaStatoPopover(pop, v, r);
  await volRenderStoricoPopover(pop, v, r);
}

async function volRicaricaStatoVolontario(vid){
  const { data, error } = await sb.from("vol_stato_requisiti").select(VOL_COLONNE_STATO).eq("volontario_id", vid);
  if (error){ alert("Spunta salvata, ma non riesco a ricaricare la riga: " + error.message); return; }
  _vol.requisiti.forEach(r => _vol.stato.delete(volChiave(vid, r.id)));
  (data || []).forEach(s => _vol.stato.set(volChiave(s.volontario_id, s.requisito_id), s));
  volApplicaDeduzioni(vid);
}

/* ---------- Riepilogo Sezione × requisito ---------- */
function volHtmlRiepilogo(lista){
  const req = volRequisitiAttivi();
  if (!req.length) return `<div class="storico-empty">Nessun corso o abilitazione definito.${volGestore() ? " Aggiungili da <b>Corsi e abilitazioni</b>." : ""}</div>`;
  if (!lista.length) return `<div class="storico-empty">Nessun volontario con questi filtri.</div>`;

  const conta = (vols) => {
    const n = {};
    req.forEach(r => { n[r.id] = { regola:0, scad:0, agg:0, tot:0 }; });
    vols.forEach(v => req.forEach(r => {
      if (!volReqVale(v, r)) return; // corso solo per i capisquadra: conta solo loro
      n[r.id].tot++;
      const st = volStatoReq(v.id, r.id);
      if (st === "VALIDO" || st === "IN_SCADENZA") n[r.id].regola++;
      if (st === "IN_SCADENZA") n[r.id].scad++;
      if (st === "DA_AGGIORNARE") n[r.id].agg++;
    }));
    return n;
  };
  const cella = (n, tot) => {
    if (!tot) return `<td class="vol-pct">—</td>`;
    const pct = Math.round(n * 100 / tot);
    const cl = pct >= 90 ? "alto" : pct >= 50 ? "medio" : "basso";
    return `<td class="vol-pct ${cl}"><b>${pct}%</b><small>${n}/${tot}</small></td>`;
  };
  const num = (n, cl) => `<td class="vol-num ${n ? cl : ""}">${n || "—"}</td>`;
  const riga = (nome, vols, classe) => {
    const n = conta(vols);
    return `<tr class="${classe}"><td class="vol-f1">${escapeHtml(nome)}</td><td class="vol-pct-tot">${vols.length}</td>${req.map(r =>
      cella(n[r.id].regola, n[r.id].tot) + num(n[r.id].scad, "IN_SCADENZA") + (r.prevede_aggiornamento ? num(n[r.id].agg, "DA_AGGIORNARE") : "")).join("")}</tr>`;
  };

  let corpo = "";
  VOL_REGIONI.forEach(reg => {
    const volsReg = lista.filter(v => v.regione === reg);
    if (!volsReg.length) return;
    _vol.sezioni.filter(s => s.regione === reg).forEach(s => {
      const vs = volsReg.filter(v => v.sezione === s.sezione);
      if (vs.length) corpo += riga(s.sezione, vs, "");
    });
    corpo += riga("Totale " + reg, volsReg, "vol-rie-reg");
  });
  corpo += riga("Totale generale", lista, "vol-rie-tot");

  return `
    <div class="vol-wrap">
      <table class="vol-tab vol-rie">
        <thead>
          <tr><th class="vol-f1">Sezione</th><th>Volontari</th>${req.map(r =>
            `<th class="vol-th-req vol-th-gruppo" colspan="${r.prevede_aggiornamento ? 3 : 2}">${escapeHtml(r.nome)}${volSegnoObbl(r)}</th>`).join("")}</tr>
          <tr class="vol-th-sotto"><th class="vol-f1"></th><th></th>${req.map(r => `<th>In regola</th><th>In scad.</th>${r.prevede_aggiornamento ? "<th>Da agg.</th>" : ""}`).join("")}</tr>
        </thead>
        <tbody>${corpo}</tbody>
      </table>
    </div>
    <p class="vol-legenda">In regola = valido o in scadenza. Percentuali sui volontari visualizzati con i filtri attivi${req.some(r => r.solo_capisquadra) ? "; per i corsi (CS) solo sui capisquadra" : ""}.</p>`;
}

/* =====================================================================
   CRUSCOTTO (scheda iniziale della pagina e riquadro in Home)
   Tutto calcolato in locale sui dati già caricati: nessuna query in più,
   tranne il conteggio delle proposte da validare (solo gestore).
   "In regola" = VALIDO o IN_SCADENZA sui corsi obbligatori (*) e, per i
   capisquadra, anche sui corsi "solo capisquadra" (CS); se non c'è nessun
   corso obbligatorio vale su tutti i corsi attivi (i CS solo per i capisquadra).
   I corsi CS si contano solo sui capisquadra (barre, scadenze, Sezioni).
   ===================================================================== */
const VOL_CRU_STATI = ["VALIDO", "IN_SCADENZA", "DA_AGGIORNARE", "SCADUTO", "ANOMALIA", "DATA_IGNOTA", "MANCANTE"];
const VOL_CRU_GIORNI = [30, 60, 90, 180];

function volAggiungiGiorni(iso, n){
  const d = new Date(iso + "T12:00:00");
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString("sv-SE");
}

const VOL_CRU_FILTRI = { regola:"in regola", scaduti:"con corsi scaduti", mancanti:"con corsi mancanti" };

// corsi su cui si misura "in regola": obbligatori + solo capisquadra,
// o tutti se nessuno è segnato. I solo capisquadra valgono solo per i capisquadra (volCruValuta).
function volCruBase(){
  const req = volRequisitiAttivi();
  const obbl = req.filter(r => r.obbligatorio || r.solo_capisquadra);
  return obbl.some(r => r.obbligatorio) ? obbl : req;
}
// "mancanti" = senza nessuna data su un corso obbligatorio per tutti (4 ore, 12 ore):
// il Capisquadra e i corsi non obbligatori non contano
function volCruValuta(v, base){
  const e = { regola:true, scaduti:false, mancanti:false };
  const soloObbl = base.some(r => r.obbligatorio);
  base.forEach(r => {
    if (!volReqVale(v, r)) return;
    const st = volStatoReq(v.id, r.id);
    if (st !== "VALIDO" && st !== "IN_SCADENZA") e.regola = false;
    if (st === "MANCANTE" && (!soloObbl || r.obbligatorio)) e.mancanti = true;
    if (st === "SCADUTO" || st === "DA_AGGIORNARE") e.scaduti = true;
  });
  return e;
}

function volCalcolaCruscotto(lista, giorni){
  const req = volRequisitiAttivi();
  const obbl = req.filter(r => r.obbligatorio);
  const baseReq = volCruBase();
  const oggi = volOggiIso(), limite = volAggiungiGiorni(oggi, giorni);
  const perReq = new Map(req.map(r => [r.id, Object.fromEntries(VOL_CRU_STATI.map(k => [k, 0]))]));
  const totReq = new Map(req.map(r => [r.id, 0]));  // volontari per cui il corso conta
  const perSez = new Map();
  const scadenze = [];
  const tot = { volontari:lista.length, regola:0, scaduti:0, mancanti:0, volScadenza:0, capi:0 };
  lista.forEach(v => {
    let inScad = 0;
    if (volCaposquadra(v.id)) tot.capi++;
    req.forEach(r => {
      if (!volReqVale(v, r)) return; // corso solo per i capisquadra e lui non lo è
      totReq.set(r.id, totReq.get(r.id) + 1);
      const s = _vol.stato.get(volChiave(v.id, r.id));
      perReq.get(r.id)[s ? s.stato : "MANCANTE"]++;
      if (s && s.data_scadenza && s.data_scadenza >= oggi && s.data_scadenza <= limite){ scadenze.push({ v, r, s }); inScad++; }
    });
    const { regola:ok, mancanti:manca, scaduti:scad } = volCruValuta(v, baseReq);
    if (ok) tot.regola++;
    if (manca) tot.mancanti++;
    if (scad) tot.scaduti++;
    if (inScad) tot.volScadenza++;
    let z = perSez.get(v.sezione);
    if (!z){ z = { sezione:v.sezione, regione:v.regione, ordine:v.ordine_sezione, tot:0, regola:0, scadenze:0, scaduti:0, mancanti:0 }; perSez.set(v.sezione, z); }
    z.tot++; if (ok) z.regola++; if (manca) z.mancanti++; if (scad) z.scaduti++; z.scadenze += inScad;
  });
  scadenze.sort((a, b) => a.s.data_scadenza.localeCompare(b.s.data_scadenza) ||
    String(a.v.cognome).localeCompare(String(b.v.cognome), "it"));
  const sezioni = [...perSez.values()].sort((a, b) => (a.regola / a.tot - b.regola / b.tot) || (a.ordine - b.ordine));
  return { req, soloObbligatori: obbl.length > 0, perReq, totReq, scadenze, sezioni, tot };
}

function volCruPct(n, tot){ return tot ? Math.round(n * 100 / tot) : 0; }
function volCruClasse(pct){ return pct >= 90 ? "alto" : pct >= 50 ? "medio" : "basso"; }

function volRenderCruscotto(box, lista){
  const req = volRequisitiAttivi();
  if (!req.length){
    box.innerHTML = `<div class="storico-empty">Nessun corso o abilitazione definito.${volGestore() ? " Aggiungili da <b>Corsi e abilitazioni</b>." : ""}</div>`;
    return;
  }
  if (!lista.length){ box.innerHTML = `<div class="storico-empty">Nessun volontario con questi filtri.</div>`; return; }
  const g = _vol.cruGiorni;
  const c = volCalcolaCruscotto(lista, g);
  const t = c.tot;
  const pReg = volCruPct(t.regola, t.volontari);
  const conCs = c.req.some(r => r.solo_capisquadra);
  const quali = (c.soloObbligatori ? "corsi obbligatori (*)" : "tutti i corsi") + (conCs ? " + (CS) per i capisquadra" : "");

  const tessera = (num, titolo, sotto, classe, azione) => `
    <button type="button" class="vol-cru-kpi ${classe}" ${azione ? `data-cru="${azione}"` : "disabled"}>
      <span class="vol-cru-num">${num}</span><span class="vol-cru-tit">${titolo}</span><small>${sotto}</small>
    </button>`;

  const barre = c.req.map(r => {
    const n = c.perReq.get(r.id);
    const den = c.totReq.get(r.id);
    const regola = n.VALIDO + n.IN_SCADENZA;
    const pct = volCruPct(regola, den);
    const seg = VOL_CRU_STATI.filter(k => n[k]).map(k =>
      `<button type="button" class="vol-cru-seg ${k}" style="flex:${n[k]}" data-req="${r.id}" data-st="${k}"
        title="${escapeHtml(r.nome)} – ${VOL_STATI_REQ[k]}: ${n[k]} (clic per vederli)">${volCruPct(n[k], den) >= 6 ? n[k] : ""}</button>`).join("");
    return `<div class="vol-cru-barra-riga">
      <div class="vol-cru-barra-nome" title="${escapeHtml(r.nome)}${volTitoloObbl(r)}">${escapeHtml(r.nome)}${volSegnoObbl(r)}${r.solo_capisquadra ? `<small>su ${den} capisquadra</small>` : ""}</div>
      <div class="vol-cru-barra">${seg || (r.solo_capisquadra ? `<span class="vol-cru-vuota">nessun caposquadra segnato</span>` : "")}</div>
      <div class="vol-cru-barra-pct ${volCruClasse(pct)}">${pct}%</div>
    </div>`;
  }).join("");

  const MAX = 300;
  const righeScad = c.scadenze.slice(0, MAX).map(({ v, r, s }) => {
    const gg = giorniDaOggi(s.data_scadenza);
    return `<tr data-cf="${escapeHtml(v.cf)}">
      <td><b>${formatDataIt(s.data_scadenza)}</b></td>
      <td class="vol-cru-gg ${gg <= 30 ? "vicino" : ""}">${gg === 0 ? "oggi" : `tra ${gg} gg`}</td>
      <td>${escapeHtml(v.cognome)} ${escapeHtml(v.nome)}</td>
      <td>${escapeHtml(v.sezione)}</td>
      <td>${escapeHtml(r.nome)}</td>
    </tr>`;
  }).join("");

  const righeSez = c.sezioni.map(z => {
    const pct = volCruPct(z.regola, z.tot);
    return `<tr data-sez="${escapeHtml(z.sezione)}">
      <td class="vol-cru-sez">${escapeHtml(z.sezione)}<small>${escapeHtml(z.regione || "")}</small></td>
      <td>${z.tot}</td>
      <td><div class="vol-cru-mini"><span class="${volCruClasse(pct)}" style="width:${pct}%"></span></div><b class="${volCruClasse(pct)}">${pct}%</b></td>
      <td>${z.scadenze || "—"}</td>
      <td class="${z.scaduti ? "vol-cru-rosso" : ""}">${z.scaduti || "—"}</td>
      <td class="${z.mancanti ? "vol-cru-grigio" : ""}">${z.mancanti || "—"}</td>
    </tr>`;
  }).join("");

  box.innerHTML = `
    <div class="vol-cru-kpis">
      ${tessera(t.volontari, "Volontari", `con i filtri attivi${_vol.capiDisponibili ? ` · ${t.capi} capisquadra` : ""}`, "", "")}
      ${tessera(`${pReg}%`, "In regola", `${t.regola} su ${t.volontari} · ${quali}`, "kpi-" + volCruClasse(pReg), "regola")}
      ${tessera(c.scadenze.length, `In scadenza entro ${g} gg`, `${t.volScadenza} volontari · tutti i corsi`, c.scadenze.length ? "kpi-giallo" : "", "scadenze")}
      ${tessera(t.scaduti, "Con corsi scaduti", `volontari · ${quali}`, t.scaduti ? "kpi-rosso" : "", "scaduti")}
      ${c.soloObbligatori
        // un riquadro per ogni corso obbligatorio per tutti: chi non ha nessuna data
        ? c.req.filter(r => r.obbligatorio).map(r => {
            const n = c.perReq.get(r.id).MANCANTE;
            return tessera(n, `Senza ${escapeHtml(r.nome)}`, "volontari senza nessuna data", n ? "kpi-grigio" : "", "manca-" + r.id);
          }).join("")
        : tessera(t.mancanti, "Con corsi mancanti", `volontari · ${quali}`, t.mancanti ? "kpi-grigio" : "", "mancanti")}
      ${volGestore() ? tessera(`<span id="vol-cru-validare">…</span>`, "Da validare", "date inviate dalle Sezioni", "", "validare") : ""}
    </div>

    <div class="vol-cru-griglia">
      <section class="vol-cru-box">
        <h3><i class="ti ti-chart-bar" aria-hidden="true"></i> Situazione per corso</h3>
        <div class="vol-cru-barre">${barre}</div>
        <p class="vol-legenda">${VOL_CRU_STATI.map(k => `<span class="vol-cru-leg ${k}"></span>${k === "ANOMALIA" ? "Anomalia" : VOL_STATI_REQ[k]}`).join(" · ")}<br>
          Percentuale = in regola (valido o in scadenza)${conCs ? "; per i corsi (CS) solo sui capisquadra" : ""}. Clic su un colore per aprire l'elenco di quei volontari.</p>
      </section>

      <section class="vol-cru-box">
        <h3><i class="ti ti-calendar-due" aria-hidden="true"></i> Prossime scadenze
          <select id="vol-cru-giorni" aria-label="Periodo">${VOL_CRU_GIORNI.map(n => `<option value="${n}" ${n === g ? "selected" : ""}>entro ${n} giorni</option>`).join("")}</select>
          <span class="vol-sp"></span>
          ${c.scadenze.length ? `<button type="button" class="btn-add-mini" id="vol-cru-excel"><i class="ti ti-file-spreadsheet" aria-hidden="true"></i> Excel</button>` : ""}
        </h3>
        ${c.scadenze.length ? `
        <div class="vol-cru-scroll">
          <table class="vol-cru-tab vol-cru-click">
            <thead><tr><th>Scadenza</th><th></th><th>Volontario</th><th>Sezione</th><th>Corso</th></tr></thead>
            <tbody id="vol-cru-scad">${righeScad}</tbody>
          </table>
        </div>
        ${c.scadenze.length > MAX ? `<p class="vol-legenda">Mostrate le prime ${MAX} su ${c.scadenze.length}: l'Excel le contiene tutte.</p>` : ""}
        <p class="vol-legenda">Clic su una riga per aprire il volontario nell'Elenco.</p>`
        : `<div class="storico-empty">Nessuna scadenza nei prossimi ${g} giorni.</div>`}
      </section>
    </div>

    <section class="vol-cru-box">
      <h3><i class="ti ti-building-community" aria-hidden="true"></i> Sezioni <small>dalla meno in regola</small></h3>
      <div class="vol-cru-scroll vol-cru-scroll-alto">
        <table class="vol-cru-tab vol-cru-click vol-cru-tsez">
          <thead><tr><th>Sezione</th><th>Volontari</th><th>In regola</th><th>Scadenze ${g} gg</th><th>Con scaduti</th><th>Con mancanti</th></tr></thead>
          <tbody id="vol-cru-sez">${righeSez}</tbody>
        </table>
      </div>
      <p class="vol-legenda">"In regola" e i conteggi dei volontari valgono su ${quali}.${c.soloObbligatori ? ` "Con mancanti" = senza nessuna data su ${escapeHtml(c.req.filter(r => r.obbligatorio).map(r => r.nome).join(" o "))}.` : ""} Clic su una Sezione per aprire il suo elenco.</p>
    </section>

    ${volGestore() ? `
    <div class="vol-cru-rapide">
      <button type="button" class="btn-add-mini" id="vol-cru-richiesta"><i class="ti ti-send" aria-hidden="true"></i> Nuova richiesta a una Sezione</button>
      <button type="button" class="btn-add-mini" id="vol-cru-riepilogo" style="background:var(--grigio-800);"><i class="ti ti-table" aria-hidden="true"></i> Riepilogo per Sezione</button>
    </div>` : ""}`;

  // ---- azioni
  box.querySelectorAll("[data-cru]").forEach(b => b.addEventListener("click", () => {
    const a = b.dataset.cru;
    if (a === "validare") return volCruVaiVista("validare");
    if (a === "scadenze") return document.getElementById("vol-cru-giorni")?.scrollIntoView({ behavior:"smooth", block:"center" });
    if (a.startsWith("manca-")) return volCruApriElenco({ req:{ [a.slice(6)]: "MANCANTE" } });
    volCruApriElenco({ cru:a });
  }));
  box.querySelectorAll(".vol-cru-seg").forEach(b => b.addEventListener("click", () => {
    const r = _vol.requisiti.find(x => String(x.id) === b.dataset.req);
    volCruApriElenco({ req:{ [b.dataset.req]: b.dataset.st }, soloCapi: !!r?.solo_capisquadra });
  }));
  document.getElementById("vol-cru-giorni").addEventListener("change", e => {
    _vol.cruGiorni = Number(e.target.value);
    volAggiornaVista();
  });
  const bx = document.getElementById("vol-cru-excel");
  if (bx) bx.addEventListener("click", () => volCruEsportaScadenze(c.scadenze, g));
  const ts = document.getElementById("vol-cru-scad");
  if (ts) ts.addEventListener("click", e => {
    const tr = e.target.closest("tr[data-cf]");
    if (tr) volCruApriElenco({ q: tr.dataset.cf });
  });
  document.getElementById("vol-cru-sez").addEventListener("click", e => {
    const tr = e.target.closest("tr[data-sez]");
    if (tr) volCruApriElenco({ sezioni:[tr.dataset.sez] });
  });
  const brq = document.getElementById("vol-cru-richiesta");
  if (brq) brq.addEventListener("click", volsApriNuovaRichiesta);
  const brp = document.getElementById("vol-cru-riepilogo");
  if (brp) brp.addEventListener("click", () => volCruVaiVista("riepilogo"));
  if (volGestore()) volCruContaDaValidare();
}

async function volCruContaDaValidare(){
  const { count, error } = await sb.from("vol_proposte").select("id", { count:"exact", head:true }).eq("stato", "IN_ATTESA");
  const el = document.getElementById("vol-cru-validare");
  if (!el) return;
  el.textContent = error ? "—" : (count || 0);
  const kpi = el.closest(".vol-cru-kpi");
  if (kpi && count) kpi.classList.add("kpi-blu");
}

// Passa dal cruscotto all'Elenco con alcuni filtri in più (gli altri restano)
function volCruApriElenco({ q, sezioni, req, cru, soloCapi }){
  if (q !== undefined) _volFiltro.q = q;
  if (soloCapi) _volFiltro.soloCapi = true;
  if (cru) _volFiltro.cru = cru;
  if (sezioni) _volFiltro.sezioni = sezioni;
  if (req) _volFiltro.req = { ...req };
  _vol.vista = "elenco";
  volDisegnaPagina();
  if (req){ const p = document.getElementById("vol-req-filtri"); if (p) p.hidden = false; }
  document.getElementById("vol-vista")?.scrollIntoView({ behavior:"smooth", block:"start" });
}
function volCruVaiVista(vista){
  _vol.vista = vista;
  volDisegnaPagina();
}

function volCruEsportaScadenze(scadenze, giorni){
  const intest = ["Scadenza", "Giorni", "Cognome", "Nome", "Codice fiscale", "Regione", "Sezione", "Corso", "Stato"];
  const righe = scadenze.map(({ v, r, s }) => [formatDataIt(s.data_scadenza), giorniDaOggi(s.data_scadenza),
    v.cognome, v.nome, v.cf, v.regione, v.sezione, r.nome, VOL_STATI_REQ[s.stato] || s.stato]);
  const ws = XLSX.utils.aoa_to_sheet([intest, ...righe]);
  ws["!cols"] = [12, 8, 18, 18, 18, 14, 18, 28, 14].map(wch => ({ wch }));
  ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s:{ r:0, c:0 }, e:{ r:righe.length, c:intest.length - 1 } }) };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Scadenze");
  XLSX.writeFile(wb, `Scadenze_corsi_${giorni}gg_${volOggiIso()}.xlsx`);
}

/* ---------- Riquadro in Home (index.html → renderHome) ---------- */
async function caricaBloccoFormazioneVolontari(){
  const body = document.getElementById("body-formazione-volontari");
  const badge = document.getElementById("badge-formazione-volontari");
  if (!body) return;
  attivaToggleCollapse("toggle-formazione-volontari", "body-formazione-volontari");
  body.style.display = "block";
  body.innerHTML = `<p class="vol-legenda">Caricamento…</p>`;
  const errore = await volCaricaDati();
  if (!document.getElementById("body-formazione-volontari")) return; // si è cambiata pagina
  if (errore){ body.innerHTML = `<p style="color:var(--rosso);font-size:13px;">Errore: ${escapeHtml(errore)}</p>`; return; }
  if (!volRequisitiAttivi().length || !_vol.volontari.length){
    body.innerHTML = `<div class="empty-state">Nessun dato di formazione da mostrare.</div>`;
    return;
  }
  // stessi criteri dell'apertura della pagina: volontari attivi, esclusi nascosti, tutte le Regioni
  const lista = volFiltra(volFiltroIniziale());
  const c = volCalcolaCruscotto(lista, 90);
  const t = c.tot, pReg = volCruPct(t.regola, t.volontari);
  if (badge){ badge.textContent = c.scadenze.length || ""; badge.style.display = c.scadenze.length ? "inline-block" : "none"; }
  const quali = c.soloObbligatori ? "corsi obbligatori" : "tutti i corsi";
  body.innerHTML = `
    <div class="vol-cru-kpis vol-cru-home">
      <div class="vol-cru-kpi"><span class="vol-cru-num">${t.volontari}</span><span class="vol-cru-tit">Volontari attivi</span></div>
      <div class="vol-cru-kpi kpi-${volCruClasse(pReg)}"><span class="vol-cru-num">${pReg}%</span><span class="vol-cru-tit">In regola</span><small>${quali}</small></div>
      <div class="vol-cru-kpi ${c.scadenze.length ? "kpi-giallo" : ""}"><span class="vol-cru-num">${c.scadenze.length}</span><span class="vol-cru-tit">In scadenza entro 90 gg</span><small>${t.volScadenza} volontari</small></div>
      <div class="vol-cru-kpi ${t.scaduti ? "kpi-rosso" : ""}"><span class="vol-cru-num">${t.scaduti}</span><span class="vol-cru-tit">Con corsi scaduti</span><small>${quali}</small></div>
    </div>
    ${c.scadenze.length ? `<div class="section-title">Prime scadenze</div>
    <div class="alert-list">${c.scadenze.slice(0, 5).map(({ v, r, s }) => {
      const gg = giorniDaOggi(s.data_scadenza);
      return `<div class="alert-row avvicinamento"><span class="dot"></span>
        <span class="desc">${escapeHtml(v.cognome)} ${escapeHtml(v.nome)} (${escapeHtml(v.sezione)})</span>
        <span class="tag">${escapeHtml(r.nome)}</span>
        <span class="data">${formatDataIt(s.data_scadenza)} (${gg === 0 ? "oggi" : `in ${gg}gg`})</span></div>`;
    }).join("")}</div>` : ""}
    <div class="toolbar" style="justify-content:flex-end;margin-top:12px;">
      <button class="btn-add" id="btn-apri-cruscotto-vol"><i class="ti ti-layout-dashboard" aria-hidden="true"></i> Apri il cruscotto</button>
    </div>`;
  document.getElementById("btn-apri-cruscotto-vol").addEventListener("click", () => {
    _vol.vista = "cruscotto";
    _volFiltro = volFiltroIniziale();
    location.hash = "#/volontari";
  });
}

/* ---------- Export Excel (vista filtrata) ---------- */
function volEsportaExcel(){
  const lista = volOrdina(volFiltra());
  if (!lista.length){ alert("Nessun volontario da esportare con questi filtri."); return; }
  const req = volRequisitiAttivi();
  const intest = ["Cognome","Nome","Codice fiscale","Regione","Sezione","Squadra","Data nascita","Età","Stato","Note",
    ...(_vol.capiDisponibili ? ["Caposquadra dal"] : [])];
  req.forEach(r => {
    if (r.prevede_aggiornamento) intest.push(`${r.nome} – Base`, `${r.nome} – Ult. aggiornamento`, `${r.nome} – Scadenza`, `${r.nome} – Stato`);
    else intest.push(r.nome);
  });
  const d = x => x ? formatDataIt(x) : "";
  const righe = lista.map(v => {
    const riga = [v.cognome, v.nome, v.cf, v.regione, v.sezione, v.squadra || "",
      d(v.data_nascita), v.eta ?? "", VOL_STATI[v.stato] || v.stato, volTestoNoteAperte(v.id)];
    if (_vol.capiDisponibili) riga.push(volCaposquadra(v.id) ? d(_vol.capi.get(v.id).dal) : "");
    req.forEach(r => {
      const s = _vol.stato.get(volChiave(v.id, r.id));
      if (r.prevede_aggiornamento){
        riga.push(d(s?.data_base), d(s?.ultimo_aggiornamento), d(s?.data_scadenza), VOL_STATI_REQ[s ? s.stato : "MANCANTE"]);
      } else {
        riga.push(s?.dedotto ? `SI (${s.perche})` : s && s.stato !== "ANOMALIA" ? (s.data ? formatDataIt(s.data) : "SI") : "");
      }
    });
    return riga;
  });
  const ws = XLSX.utils.aoa_to_sheet([intest, ...righe]);
  ws["!cols"] = intest.map((h, i) => ({ wch: i < 3 ? 18 : Math.max(10, Math.min(28, String(h).length + 2)) }));
  ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s:{ r:0, c:0 }, e:{ r:righe.length, c:intest.length - 1 } }) };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Volontari");
  const ambito = VOL_AMBITI.find(a => a.regioni.length === _volFiltro.regioni.length && a.regioni.every(r => _volFiltro.regioni.includes(r)));
  XLSX.writeFile(wb, `Volontari_${ambito ? ambito.label.replace(/\W+/g, "") : "filtro"}_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

/* =====================================================================
   CORSI E ABILITAZIONI (vol_requisiti)
   ===================================================================== */
async function volApriModalRequisiti(){
  chiudiModal();
  const overlay = document.createElement("div");
  overlay.id = "modal-overlay";
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-box modal-box-lg">
      <div class="modal-head">
        <h3>Corsi e abilitazioni</h3>
        <button class="modal-close" id="vol-req-chiudi">✕</button>
      </div>
      <div class="modal-body" id="vol-req-body"><div class="loading-spin">Caricamento…</div></div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector("#vol-req-chiudi").addEventListener("click", () => { chiudiModal(); volDisegnaPagina(); });
  if (!_volCatalogoCorsi){
    const { data, error } = await sb.from("catalogo_corsi").select("id, codice, descrizione").order("codice");
    _volCatalogoCorsi = error ? [] : (data || []);
  }
  volRenderListaRequisiti(null);
}

function volRenderListaRequisiti(inModifica){
  const body = document.getElementById("vol-req-body");
  if (!body) return;
  const lista = _vol.requisiti;
  const corso = id => {
    const c = (_volCatalogoCorsi || []).find(x => x.id === id);
    return c ? `${c.codice}${c.descrizione ? " – " + c.descrizione : ""}` : (id ? `corso n. ${id}` : "");
  };
  const form = inModifica !== null ? volHtmlFormRequisito(inModifica === "nuovo" ? null : lista.find(r => r.id === inModifica)) : "";
  body.innerHTML = `
    <p style="font-size:12.5px;color:var(--grigio-600);margin-top:0;">
      Le colonne da spuntare nella pagina Formazione Volontari. Collegando un corso della Scuola di Formazione, chi ha l'attestato risulta spuntato in automatico.
      Le voci non si cancellano: si disattivano (le spunte restano salvate).
    </p>
    ${form}
    ${inModifica === null ? `<div class="storico-toolbar"><button class="btn-add-mini" id="vol-req-nuovo">+ Nuovo corso o abilitazione</button></div>` : ""}
    ${lista.length ? `
    <table class="storico-table">
      <thead><tr><th>Ordine</th><th>Nome</th><th>Tipo</th><th>Obbl.</th><th>Validità</th><th>Aggiornamento</th><th>Corso Scuola collegato</th><th>Attivo</th><th></th></tr></thead>
      <tbody>${lista.map((r, i) => `
        <tr style="${r.attivo ? "" : "opacity:.55;"}">
          <td style="white-space:nowrap;">
            <button class="row-del" style="color:var(--blu-500);" data-su="${i}" ${i === 0 ? "disabled" : ""} aria-label="Sposta su">▲</button>
            <button class="row-del" style="color:var(--blu-500);" data-giu="${i}" ${i === lista.length - 1 ? "disabled" : ""} aria-label="Sposta giù">▼</button>
          </td>
          <td>${escapeHtml(r.nome)}</td>
          <td>${r.tipo === "CORSO" ? "Corso" : "Abilitazione"}</td>
          <td>${r.solo_capisquadra ? "Solo capisquadra" : r.obbligatorio ? "Sì" : "—"}</td>
          <td>${r.validita_mesi ? r.validita_mesi + " mesi" : "non scade"}<br><small style="color:var(--grigio-600);">preavviso ${r.preavviso_giorni ?? 90} gg</small></td>
          <td>${r.prevede_aggiornamento ? `Sì${r.validita_aggiornamento_mesi ? ` · ${r.validita_aggiornamento_mesi} mesi` : ""}${r.corso_aggiornamento_id ? `<br><small style="color:var(--grigio-600);">${escapeHtml(corso(r.corso_aggiornamento_id))}</small>` : ""}` : "—"}</td>
          <td>${escapeHtml(corso(r.corso_formazione_id)) || "—"}</td>
          <td><input type="checkbox" data-attivo="${r.id}" ${r.attivo ? "checked" : ""}></td>
          <td><button class="row-del" style="color:var(--blu-500);" data-modifica="${r.id}">Modifica</button></td>
        </tr>`).join("")}
      </tbody>
    </table>` : `<div class="storico-empty">Nessun corso o abilitazione definito.</div>`}`;

  const nuovo = body.querySelector("#vol-req-nuovo");
  if (nuovo) nuovo.addEventListener("click", () => volRenderListaRequisiti("nuovo"));
  body.querySelectorAll("[data-modifica]").forEach(b => b.addEventListener("click", () => volRenderListaRequisiti(Number(b.dataset.modifica))));
  body.querySelectorAll("[data-su]").forEach(b => b.addEventListener("click", () => volSpostaRequisito(Number(b.dataset.su), -1)));
  body.querySelectorAll("[data-giu]").forEach(b => b.addEventListener("click", () => volSpostaRequisito(Number(b.dataset.giu), 1)));
  body.querySelectorAll("[data-attivo]").forEach(cb => cb.addEventListener("change", async () => {
    const { error } = await sb.from("vol_requisiti").update({ attivo: cb.checked }).eq("id", Number(cb.dataset.attivo));
    if (error){ alert("Errore: " + error.message); cb.checked = !cb.checked; return; }
    await volRicaricaRequisiti();
    volRenderListaRequisiti(null);
  }));
  const f = body.querySelector("#vol-req-form");
  if (f){
    const mostraAgg = () => f.querySelectorAll(".vol-campo-agg").forEach(x => { x.style.display = f.prevede_aggiornamento.checked ? "" : "none"; });
    f.prevede_aggiornamento.addEventListener("change", mostraAgg);
    mostraAgg();
    f.addEventListener("submit", e => { e.preventDefault(); volSalvaRequisito(f, inModifica === "nuovo" ? null : inModifica); });
    f.querySelector("#vol-req-annulla").addEventListener("click", () => volRenderListaRequisiti(null));
  }
}

function volOpzioniCorsi(scelto){
  return `<option value="">— nessun collegamento —</option>` +
    (_volCatalogoCorsi || []).map(c => `<option value="${c.id}" ${scelto === c.id ? "selected" : ""}>${escapeHtml(c.codice)}${c.descrizione ? " – " + escapeHtml(c.descrizione) : ""}</option>`).join("");
}

function volHtmlFormRequisito(r){
  return `
    <form class="mini-form" id="vol-req-form">
      <div class="form-grid">
        <div class="form-field"><label>Nome *</label><input name="nome" required maxlength="80" value="${escapeHtml(r?.nome || "")}"></div>
        <div class="form-field"><label>Tipo</label>
          <select name="tipo">
            <option value="CORSO" ${r?.tipo !== "ABILITAZIONE" ? "selected" : ""}>Corso</option>
            <option value="ABILITAZIONE" ${r?.tipo === "ABILITAZIONE" ? "selected" : ""}>Abilitazione</option>
          </select></div>
        <div class="form-field"><label>Validità in mesi (vuoto = non scade)</label><input name="validita_mesi" type="number" min="1" max="600" value="${r?.validita_mesi ?? ""}"></div>
        <div class="form-field"><label>Obbligatorio</label>
          ${_vol.requisiti.some(x => "solo_capisquadra" in x) ? `
          <select name="obbligo">
            <option value="NO" ${!r?.obbligatorio && !r?.solo_capisquadra ? "selected" : ""}>No</option>
            <option value="TUTTI" ${r?.obbligatorio && !r?.solo_capisquadra ? "selected" : ""}>Sì, per tutti i volontari</option>
            <option value="CAPI" ${r?.solo_capisquadra ? "selected" : ""}>Solo per i capisquadra</option>
          </select>` : `
          <div class="form-checkbox"><input type="checkbox" name="obbligatorio" ${r?.obbligatorio ? "checked" : ""}><label style="margin:0;">Requisito obbligatorio</label></div>`}</div>
        <div class="form-field"><label>Preavviso "in scadenza" (giorni)</label><input name="preavviso_giorni" type="number" min="0" max="730" value="${r?.preavviso_giorni ?? 90}"></div>
        <div class="form-field full"><label>Corso della Scuola di Formazione (evento Base automatico dagli attestati)</label>
          <select name="corso_formazione_id">${volOpzioniCorsi(r?.corso_formazione_id)}</select></div>
        <div class="form-field full"><label>Aggiornamento</label>
          <div class="form-checkbox"><input type="checkbox" name="prevede_aggiornamento" id="vol-req-prevede" ${r?.prevede_aggiornamento ? "checked" : ""}><label for="vol-req-prevede" style="margin:0;">Quando scade si rinnova con un corso di aggiornamento (non si rifà da capo)</label></div></div>
        <div class="form-field vol-campo-agg"><label>Validità dell'aggiornamento in mesi (vuoto = come sopra)</label><input name="validita_aggiornamento_mesi" type="number" min="1" max="600" value="${r?.validita_aggiornamento_mesi ?? ""}"></div>
        <div class="form-field vol-campo-agg"><label>Corso di aggiornamento della Scuola (evento Aggiornamento automatico)</label>
          <select name="corso_aggiornamento_id">${volOpzioniCorsi(r?.corso_aggiornamento_id)}</select></div>
      </div>
      <div class="form-actions">
        <button type="button" class="btn-cancel" id="vol-req-annulla">Annulla</button>
        <button type="submit" class="btn-save">Salva</button>
      </div>
    </form>`;
}

async function volSalvaRequisito(f, id){
  const payload = {
    nome: f.nome.value.trim(),
    tipo: f.tipo.value,
    validita_mesi: f.validita_mesi.value ? Number(f.validita_mesi.value) : null,
    // con lo SQL v5: tendina No / per tutti / solo capisquadra; senza: casella
    ...(f.obbligo
      ? { obbligatorio: f.obbligo.value === "TUTTI", solo_capisquadra: f.obbligo.value === "CAPI" }
      : { obbligatorio: f.obbligatorio.checked }),
    corso_formazione_id: f.corso_formazione_id.value ? Number(f.corso_formazione_id.value) : null,
    preavviso_giorni: f.preavviso_giorni.value === "" ? 90 : Number(f.preavviso_giorni.value),
    prevede_aggiornamento: f.prevede_aggiornamento.checked,
    validita_aggiornamento_mesi: f.prevede_aggiornamento.checked && f.validita_aggiornamento_mesi.value ? Number(f.validita_aggiornamento_mesi.value) : null,
    corso_aggiornamento_id: f.prevede_aggiornamento.checked && f.corso_aggiornamento_id.value ? Number(f.corso_aggiornamento_id.value) : null,
  };
  if (!payload.nome){ alert("Inserisci il nome."); return; }
  let error;
  if (id){
    ({ error } = await sb.from("vol_requisiti").update(payload).eq("id", id));
  } else {
    payload.ordine = _vol.requisiti.reduce((m, r) => Math.max(m, r.ordine || 0), 0) + 1;
    ({ error } = await sb.from("vol_requisiti").insert(payload));
  }
  if (error){ alert(error.code === "23505" ? "Esiste già una voce con questo nome." : "Errore: " + error.message); return; }
  // il collegamento al corso o la validità cambiano le spunte: ricarico tutto
  const err = await volCaricaDati();
  if (err) alert("Salvato, ma errore nel ricaricare i dati: " + err);
  volRenderListaRequisiti(null);
}

async function volSpostaRequisito(i, delta){
  const lista = [..._vol.requisiti];
  const j = i + delta;
  if (j < 0 || j >= lista.length) return;
  [lista[i], lista[j]] = [lista[j], lista[i]];
  const cambi = lista.map((r, k) => ({ id:r.id, ordine:k + 1, prima:r.ordine })).filter(x => x.ordine !== x.prima);
  const esiti = await Promise.all(cambi.map(c => sb.from("vol_requisiti").update({ ordine:c.ordine }).eq("id", c.id)));
  const err = esiti.find(e => e.error);
  if (err) alert("Errore: " + err.error.message);
  await volRicaricaRequisiti();
  volRenderListaRequisiti(null);
}

async function volRicaricaRequisiti(){
  const { data, error } = await sb.from("vol_requisiti").select("*").order("ordine").order("id");
  if (error){ alert("Errore: " + error.message); return; }
  _vol.requisiti = data || [];
}

/* =====================================================================
   IMPORTA DA PIA
   ===================================================================== */
function volApriModalImport(){
  chiudiModal();
  _volImport = null;
  const overlay = document.createElement("div");
  overlay.id = "modal-overlay";
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-box modal-box-lg">
      <div class="modal-head">
        <h3>Importa da PIA</h3>
        <button class="modal-close" onclick="chiudiModal()">✕</button>
      </div>
      <div class="modal-body" id="vol-imp-body"></div>
    </div>`;
  document.body.appendChild(overlay);
  volImportPasso1();
}

function volImportPasso1(){
  const body = document.getElementById("vol-imp-body");
  if (!body) return;
  body.innerHTML = `
    <details class="vol-istr" open>
      <summary>Come copiare i volontari dal PIA</summary>
      <ol>
        <li>Nel PIA apri <b>Volontari ANA &gt; Schede Volontari</b>.</li>
        <li>Imposta Raggruppamento <b>1Rgpt</b>, <b>NON Obsoleti</b>, Righe = <b>TUTTE</b>, poi premi <b>Filtra</b>.</li>
        <li>Clicca il preferito <b>Copia da PIA</b>.</li>
        <li>Torna qui e incolla nel riquadro sotto.</li>
      </ol>
      <div class="vol-bm-box">
        <a class="vol-bm" id="vol-bm" href="${escapeHtml(VOL_BOOKMARKLET)}" draggable="true" title="Trascinami nella barra dei preferiti"><i class="ti ti-clipboard-copy" aria-hidden="true"></i> Copia da PIA</a>
        <span>← trascina questo pulsante nella barra dei preferiti del browser (una volta sola)</span>
        <button type="button" class="btn-add-mini" id="vol-bm-copia" style="background:var(--grigio-800);"><i class="ti ti-copy" aria-hidden="true"></i> <span>Copia codice</span></button>
      </div>
      <p class="vol-pop-nota">Si può importare anche una Sezione alla volta: i volontari che non compaiono passano a "Non in PIA" solo nelle Sezioni presenti nell'import. Nessuno viene cancellato.</p>
    </details>
    <div class="form-field full">
      <label>Incolla da PIA</label>
      <textarea id="vol-imp-testo" rows="8" placeholder="SEZIONE&#9;MAT_GISA&#9;MAT_VOLA&#9;COGNOME_NOME&#9;CF&#9;GRUPPO&#9;SQUADRA&#9;OBSOLETO" style="font-family:monospace;font-size:12px;width:100%;"></textarea>
    </div>
    <div class="vol-imp-file">oppure carica un file Excel o CSV: <input type="file" id="vol-imp-file" accept=".xlsx,.xls,.csv,.txt"></div>
    <div class="form-actions">
      <button type="button" class="btn-cancel" onclick="chiudiModal()">Annulla</button>
      <button type="button" class="btn-save" id="vol-imp-analizza">Analizza</button>
    </div>
    <div id="vol-imp-storico"></div>`;

  body.querySelector("#vol-bm").addEventListener("click", e => {
    e.preventDefault();
    alert("Questo pulsante va trascinato nella barra dei preferiti e usato dentro il PIA, non qui.");
  });
  body.querySelector("#vol-bm-copia").addEventListener("click", async (ev) => {
    const lbl = ev.currentTarget.querySelector("span");
    try { await navigator.clipboard.writeText(VOL_BOOKMARKLET); lbl.textContent = "Copiato!"; }
    catch(e){ prompt("Copia il codice:", VOL_BOOKMARKLET); }
    setTimeout(() => { lbl.textContent = "Copia codice"; }, 2000);
  });
  body.querySelector("#vol-imp-analizza").addEventListener("click", async () => {
    const file = body.querySelector("#vol-imp-file").files[0];
    let righe;
    try {
      righe = file ? await volLeggiFile(file) : volLeggiTesto(body.querySelector("#vol-imp-testo").value);
    } catch(e){ alert("Non riesco a leggere i dati: " + e.message); return; }
    if (!righe.length){ alert("Incolla i dati dal PIA oppure scegli un file."); return; }
    volImportPreparaMappa(righe);
  });
  volRenderStoricoImport();
}

async function volRenderStoricoImport(){
  const box = document.getElementById("vol-imp-storico");
  if (!box) return;
  const { data, error } = await sb.from("vol_import_log").select("*").order("data", { ascending:false }).limit(10);
  if (error || !data || !data.length) return;
  box.innerHTML = `
    <div class="section-title" style="margin-top:22px;">Ultimi import</div>
    <table class="storico-table">
      <thead><tr><th>Data</th><th>Utente</th><th>Sezioni</th><th>Nuovi</th><th>Agg.</th><th>Invar.</th><th>Non in PIA</th><th>Dimessi</th><th>Da verif.</th><th>Scartati</th></tr></thead>
      <tbody>${data.map(l => `<tr>
        <td>${new Date(l.data).toLocaleString("it-IT", { dateStyle:"short", timeStyle:"short" })}</td>
        <td>${escapeHtml(l.utente_email || "")}</td>
        <td title="${escapeHtml((l.sezioni || []).join(", "))}">${(l.sezioni || []).length > 2 ? l.sezioni.length + " Sezioni" : escapeHtml((l.sezioni || []).join(", "))}</td>
        <td>${l.nuovi}</td><td>${l.aggiornati}</td><td>${l.invariati}</td><td>${l.non_in_pia}</td><td>${l.dimessi}</td><td>${l.da_verificare}</td><td>${l.scartati}</td>
      </tr>`).join("")}</tbody>
    </table>`;
}

function volLeggiTesto(testo){
  const righe = String(testo || "").replace(/\r/g, "").split("\n").filter(l => l.trim());
  if (!righe.length) return [];
  const prima = righe[0];
  const sep = prima.includes("\t") ? "\t" : (prima.split(";").length > prima.split(",").length ? ";" : ",");
  return righe.map(l => l.split(sep).map(c => c.trim().replace(/^"(.*)"$/, "$1").trim()));
}

async function volLeggiFile(file){
  if (/\.(csv|txt)$/i.test(file.name)) return volLeggiTesto(await file.text());
  const wb = XLSX.read(await file.arrayBuffer(), { type:"array" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json(ws, { header:1, raw:false, defval:"" })
    .map(r => r.map(c => String(c ?? "").trim()))
    .filter(r => r.some(c => c));
}

function volNormIntestazione(c){ return volNorm(c).replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, ""); }

function volImportPreparaMappa(righe){
  // se la prima riga contiene un CF valido non c'è intestazione
  const haIntestazione = !righe[0].some(c => cfValido(String(c).replace(/\s/g, "").toUpperCase()));
  const intest = haIntestazione ? righe[0].map(volNormIntestazione) : [];
  const dati = haIntestazione ? righe.slice(1) : righe;
  const nCol = Math.max(...righe.map(r => r.length));

  const standard = VOL_INTESTAZIONE_PIA.every((h, i) => intest[i] === h);
  const mappa = {};
  if (standard){
    VOL_INTESTAZIONE_PIA.forEach((h, i) => { mappa[h] = i; });
    volImportAnteprima(dati, mappa);
    return;
  }
  VOL_CAMPI_IMPORT.forEach(c => {
    const i = intest.findIndex((h, idx) => c.re.test(h) && !Object.values(mappa).includes(idx));
    if (i >= 0) mappa[c.k] = i;
  });
  if (mappa.COGNOME_NOME != null){ delete mappa.COGNOME; delete mappa.NOME; }
  volImportPassoMappa(righe, haIntestazione, dati, nCol, mappa);
}

function volImportPassoMappa(righe, haIntestazione, dati, nCol, mappa){
  const body = document.getElementById("vol-imp-body");
  const esempio = dati[0] || [];
  const nomeCol = i => `Colonna ${i + 1}${haIntestazione && righe[0][i] ? ": " + righe[0][i] : ""}${esempio[i] ? ` (es. ${esempio[i]})` : ""}`;
  body.innerHTML = `
    <p style="font-size:13px;margin-top:0;">L'intestazione non è quella standard del bookmarklet: indica quale colonna contiene ogni dato. Obbligatori: <b>Sezione</b>, <b>Codice fiscale</b> e <b>Cognome e nome</b> (insieme, oppure Cognome e Nome separati).</p>
    <div class="form-grid">
      ${VOL_CAMPI_IMPORT.map(c => `
        <div class="form-field"><label>${c.label}</label>
          <select data-campo="${c.k}">
            <option value="">— non presente —</option>
            ${Array.from({ length:nCol }, (_, i) => `<option value="${i}" ${mappa[c.k] === i ? "selected" : ""}>${escapeHtml(nomeCol(i))}</option>`).join("")}
          </select></div>`).join("")}
    </div>
    <div class="form-actions">
      <button type="button" class="btn-cancel" id="vol-imp-indietro">Indietro</button>
      <button type="button" class="btn-save" id="vol-imp-avanti">Avanti</button>
    </div>`;
  body.querySelector("#vol-imp-indietro").addEventListener("click", volImportPasso1);
  body.querySelector("#vol-imp-avanti").addEventListener("click", () => {
    const m = {};
    body.querySelectorAll("[data-campo]").forEach(s => { if (s.value !== "") m[s.dataset.campo] = Number(s.value); });
    if (m.SEZIONE == null || m.CF == null || (m.COGNOME_NOME == null && m.COGNOME == null)){
      alert("Servono almeno Sezione, Codice fiscale e Cognome e nome (oppure Cognome).");
      return;
    }
    volImportAnteprima(dati, m);
  });
}

function volCostruisciRecord(riga, mappa, n){
  const g = k => mappa[k] != null ? String(riga[mappa[k]] ?? "").replace(/\s+/g, " ").trim() : "";
  const cf = g("CF").replace(/\s/g, "").toUpperCase();
  let cognome, nome, certo = true, grezzo;
  if (mappa.COGNOME_NOME != null){
    grezzo = volNorm(g("COGNOME_NOME"));
    ({ cognome, nome, certo } = volSeparaNome(grezzo, cf));
  } else {
    cognome = volNorm(g("COGNOME")); nome = volNorm(g("NOME"));
    grezzo = `${cognome} ${nome}`.trim();
  }
  return {
    n, cf, cognome, nome, grezzo, da_verificare: !certo,
    sezione: g("SEZIONE").toUpperCase().replace(/[’`]/g, "'"),
    gruppo: g("GRUPPO"), squadra: g("SQUADRA"),
    matricola_gisa: g("MAT_GISA"), matricola_vola: g("MAT_VOLA"),
    obsoleto: /^(SI|SÌ|S|X|1|TRUE|VERO|YES)$/i.test(g("OBSOLETO")),
  };
}

const VOL_CAMPI_DIFF = [
  ["sezione","Sezione"], ["cognome","Cognome"], ["nome","Nome"], ["gruppo","Gruppo"], ["squadra","Squadra"],
  ["matricola_gisa","Mat. GISA"], ["matricola_vola","Mat. VOLA"], ["stato","Stato"], ["da_verificare","Da verificare"],
];
function volDifferenze(e, r){
  const val = (k, x) => k === "da_verificare" ? (x ? "sì" : "no") : k === "stato" ? (VOL_STATI[x] || x || "") : String(x ?? "");
  return VOL_CAMPI_DIFF
    .filter(([k]) => val(k, e[k]) !== val(k, r[k]))
    .map(([k, l]) => ({ campo:l, prima:val(k, e[k]), dopo:val(k, r[k]) }));
}

function volImportAnteprima(dati, mappa){
  const record = dati.map((riga, i) => volCostruisciRecord(riga, mappa, i + 1)).filter(r => r.cf || r.grezzo);
  const sezNote = new Set(_vol.sezioni.map(s => s.sezione));
  // nome Sezione scritto in modo diverso (es. MONDOVI o MONDOVÌ invece di MONDOVI'): lo riconduco a quello del PIA
  const sezPerLettere = new Map(_vol.sezioni.map(s => [volLettere(s.sezione), s.sezione]));
  record.forEach(r => { if (!sezNote.has(r.sezione) && sezPerLettere.has(volLettere(r.sezione))) r.sezione = sezPerLettere.get(volLettere(r.sezione)); });
  const esistenti = new Map(_vol.volontari.map(v => [v.cf, v]));
  const g = { nuovi:[], aggiornati:[], invariati:[], non_in_pia:[], dimessi:[], cf_non_validi:[], sezioni_ignote:[], altre:[], da_verificare:[] };
  const visti = new Set();
  const valide = [];

  record.forEach(r => {
    if (!cfValido(r.cf)){ g.cf_non_validi.push(r); return; }
    if (!sezNote.has(r.sezione)){ g.sezioni_ignote.push(r); return; }
    if (!r.cognome){ g.altre.push({ ...r, motivo:"cognome mancante" }); return; }
    if (visti.has(r.cf)){ g.altre.push({ ...r, motivo:"CF ripetuto nell'import" }); return; }
    visti.add(r.cf);
    const e = esistenti.get(r.cf);
    // separazione incerta ma il nome completo è lo stesso già salvato: tengo quella salvata
    if (r.da_verificare && e && !e.da_verificare && volNorm(`${e.cognome} ${e.nome}`) === r.grezzo){
      r.cognome = e.cognome; r.nome = e.nome; r.da_verificare = false;
    }
    r.stato = r.obsoleto ? "DIMESSO" : "ATTIVO";
    valide.push(r);
    if (r.da_verificare) g.da_verificare.push(r);
    if (r.obsoleto && (!e || e.stato !== "DIMESSO")){ g.dimessi.push({ ...r, e }); return; }
    if (!e){ g.nuovi.push(r); return; }
    const diff = volDifferenze(e, r);
    (diff.length ? g.aggiornati : g.invariati).push({ ...r, e, diff });
  });

  const sezImport = [...new Set(valide.map(r => r.sezione))];
  _vol.volontari.forEach(v => {
    if (v.stato === "ATTIVO" && sezImport.includes(v.sezione) && !visti.has(v.cf)) g.non_in_pia.push(v);
  });
  const scartati = g.cf_non_validi.length + g.sezioni_ignote.length + g.altre.length;
  _volImport = { valide, sezioni:sezImport, scartati };

  // avviso se in una Sezione sparisce una parte grossa dei volontari (copia incompleta?)
  const avvisi = sezImport.map(s => {
    const attivi = _vol.volontari.filter(v => v.sezione === s && v.stato === "ATTIVO").length;
    const spariti = g.non_in_pia.filter(v => v.sezione === s).length;
    return attivi >= 10 && spariti / attivi > 0.3 ? `${s}: ${spariti} volontari attivi su ${attivi} passerebbero a "Non in PIA"` : null;
  }).filter(Boolean);

  const persona = r => `${escapeHtml(r.cognome)} ${escapeHtml(r.nome)}`;
  const gruppo = (titolo, lista, colonne, riga, apri = false, classe = "") => {
    if (!lista.length) return "";
    const MAX = 300;
    return `
      <details class="vol-imp-gruppo ${classe}" ${apri ? "open" : ""}>
        <summary><b>${lista.length}</b> ${titolo}</summary>
        <table class="storico-table">
          <thead><tr>${colonne.map(c => `<th>${c}</th>`).join("")}</tr></thead>
          <tbody>${lista.slice(0, MAX).map(riga).join("")}</tbody>
        </table>
        ${lista.length > MAX ? `<p class="vol-pop-nota">… e altri ${lista.length - MAX}.</p>` : ""}
      </details>`;
  };

  const body = document.getElementById("vol-imp-body");
  body.innerHTML = `
    <div class="vol-imp-riep">
      <span><b>${g.nuovi.length}</b> nuovi</span><span><b>${g.aggiornati.length}</b> aggiornati</span>
      <span><b>${g.invariati.length}</b> invariati</span><span><b>${g.non_in_pia.length}</b> diventano "Non in PIA"</span>
      <span><b>${g.dimessi.length}</b> dimessi</span><span><b>${g.da_verificare.length}</b> da verificare</span>
      <span><b>${scartati}</b> scartati</span>
    </div>
    <p style="font-size:12.5px;color:var(--grigio-600);">Sezioni nell'import (${sezImport.length}): ${escapeHtml(sezImport.join(", ") || "nessuna")}</p>
    ${avvisi.length ? `<div class="vol-avviso"><b>Attenzione:</b> ${avvisi.map(escapeHtml).join("<br>")}<br>Hai copiato tutte le righe (Righe = TUTTE nel PIA)?</div>` : ""}
    ${gruppo("nuovi", g.nuovi, ["Cognome e nome","CF","Sezione","Gruppo"], r => `<tr><td>${persona(r)}</td><td class="vol-cf">${r.cf}</td><td>${escapeHtml(r.sezione)}</td><td>${escapeHtml(r.gruppo)}</td></tr>`)}
    ${gruppo("aggiornati", g.aggiornati, ["Cognome e nome","CF","Differenze"], r => `<tr><td>${persona(r)}</td><td class="vol-cf">${r.cf}</td><td>${r.diff.map(d => `${escapeHtml(d.campo)}: <s>${escapeHtml(d.prima) || "—"}</s> → <b>${escapeHtml(d.dopo) || "—"}</b>`).join("<br>")}</td></tr>`, true)}
    ${gruppo("invariati", g.invariati, ["Cognome e nome","CF","Sezione"], r => `<tr><td>${persona(r)}</td><td class="vol-cf">${r.cf}</td><td>${escapeHtml(r.sezione)}</td></tr>`)}
    ${gruppo('diventeranno "Non in PIA"', g.non_in_pia, ["Cognome e nome","CF","Sezione","Gruppo"], v => `<tr><td>${persona(v)}</td><td class="vol-cf">${v.cf}</td><td>${escapeHtml(v.sezione)}</td><td>${escapeHtml(v.gruppo || "")}</td></tr>`, true, "attenzione")}
    ${gruppo("dimessi (OBSOLETO = SI)", g.dimessi, ["Cognome e nome","CF","Sezione"], r => `<tr><td>${persona(r)}</td><td class="vol-cf">${r.cf}</td><td>${escapeHtml(r.sezione)}</td></tr>`)}
    ${gruppo("CF non validi (scartati)", g.cf_non_validi, ["Riga","Cognome e nome","CF","Sezione"], r => `<tr><td>${r.n}</td><td>${escapeHtml(r.grezzo)}</td><td class="vol-cf">${escapeHtml(r.cf)}</td><td>${escapeHtml(r.sezione)}</td></tr>`, true, "errore")}
    ${gruppo("con Sezione non riconosciuta (scartati)", g.sezioni_ignote, ["Riga","Cognome e nome","CF","Sezione"], r => `<tr><td>${r.n}</td><td>${escapeHtml(r.grezzo)}</td><td class="vol-cf">${r.cf}</td><td><b>${escapeHtml(r.sezione) || "(vuota)"}</b></td></tr>`, true, "errore")}
    ${gruppo("altre righe scartate", g.altre, ["Riga","Cognome e nome","CF","Motivo"], r => `<tr><td>${r.n}</td><td>${escapeHtml(r.grezzo)}</td><td class="vol-cf">${r.cf}</td><td>${escapeHtml(r.motivo)}</td></tr>`, true, "errore")}
    ${gruppo("da verificare (separazione cognome/nome incerta)", g.da_verificare, ["Dal PIA","Cognome","Nome","CF"], r => `<tr><td>${escapeHtml(r.grezzo)}</td><td><b>${escapeHtml(r.cognome)}</b></td><td>${escapeHtml(r.nome)}</td><td class="vol-cf">${r.cf}</td></tr>`)}
    <div class="form-actions">
      <button type="button" class="btn-cancel" id="vol-imp-indietro">Indietro</button>
      <button type="button" class="btn-save" id="vol-imp-conferma" ${valide.length ? "" : "disabled"}>Conferma import (${valide.length})</button>
    </div>`;
  body.querySelector("#vol-imp-indietro").addEventListener("click", volImportPasso1);
  body.querySelector("#vol-imp-conferma").addEventListener("click", volImportConferma);
}

async function volImportConferma(ev){
  if (!_volImport || !_volImport.valide.length) return;
  const btn = ev.currentTarget;
  btn.disabled = true;
  btn.textContent = "Import in corso…";
  const p_righe = _volImport.valide.map(r => ({
    cf:r.cf, cognome:r.cognome, nome:r.nome, sezione:r.sezione, gruppo:r.gruppo, squadra:r.squadra,
    matricola_gisa:r.matricola_gisa, matricola_vola:r.matricola_vola, obsoleto:r.obsoleto, da_verificare:r.da_verificare
  }));
  const { data, error } = await sb.rpc("vol_importa", { p_righe, p_sezioni:_volImport.sezioni, p_scartati:_volImport.scartati });
  if (error){
    btn.disabled = false;
    btn.textContent = "Conferma import";
    alert("Import non riuscito, nessun dato modificato.\n\n" + error.message);
    return;
  }
  _volImport = null;
  const errCarica = await volCaricaDati();
  const body = document.getElementById("vol-imp-body");
  if (body) body.innerHTML = `
    <div class="vol-imp-riep">
      <span><b>${data.nuovi}</b> nuovi</span><span><b>${data.aggiornati}</b> aggiornati</span><span><b>${data.invariati}</b> invariati</span>
      <span><b>${data.non_in_pia}</b> Non in PIA</span><span><b>${data.dimessi}</b> dimessi</span>
      <span><b>${data.da_verificare}</b> da verificare</span><span><b>${data.scartati}</b> scartati</span>
    </div>
    <p>Import completato e registrato.${errCarica ? " Errore nel ricaricare la pagina: " + escapeHtml(errCarica) : ""}</p>
    <div class="form-actions"><button type="button" class="btn-save" onclick="chiudiModal()">Chiudi</button></div>`;
  volDisegnaPagina();
}
