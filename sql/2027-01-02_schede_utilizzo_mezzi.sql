-- =====================================================================
-- Automezzi: scheda utilizzo mezzi (moduli CAP e 1° RGPT) e scansioni
-- Idempotente, rieseguibile. Aggiunge solo colonne: nessun dato esistente
-- viene modificato o cancellato. Permessi: valgono le policy RLS già
-- presenti su automezzi e movimenti_automezzi (permesso "automezzi") e
-- quelle del bucket privato mezzi-documenti, dove finiscono le scansioni.
-- Da eseguire PRIMA di pubblicare la nuova versione dell'app.
-- =====================================================================

-- 1. ID Colonna del mezzo (stampato sul modulo accanto alla targa)
alter table public.automezzi
  add column if not exists id_colonna text;

-- 2. Campi del modulo che mancavano nelle movimentazioni
--    (già presenti: data_uscita, data_rientro, autista = conducente,
--     destinazione = località intervento, motivo = descrizione intervento,
--     km_partenza, km_arrivo, note)
alter table public.movimenti_automezzi
  add column if not exists modulo text,
  add column if not exists attivita text,
  add column if not exists evento text,
  add column if not exists sezione text,
  add column if not exists equipaggio text,
  add column if not exists rimorchio_targa text,
  add column if not exists luogo_partenza text,
  add column if not exists luogo_rientro text,
  add column if not exists carburante_partenza text,
  add column if not exists carburante_rientro text,
  add column if not exists danni boolean,
  add column if not exists danni_descrizione text,
  add column if not exists scansione_path text;

comment on column public.movimenti_automezzi.danni is
  'null = non indicato, false = nessun danno, true = danni o anomalie';
comment on column public.movimenti_automezzi.scansione_path is
  'Scansione del modulo cartaceo nel bucket mezzi-documenti';

-- 3. Valori ammessi (vuoto sempre consentito)
alter table public.movimenti_automezzi
  drop constraint if exists movimenti_automezzi_modulo_check,
  drop constraint if exists movimenti_automezzi_attivita_check,
  drop constraint if exists movimenti_automezzi_carb_partenza_check,
  drop constraint if exists movimenti_automezzi_carb_rientro_check;

alter table public.movimenti_automezzi
  add constraint movimenti_automezzi_modulo_check
    check (modulo in ('CAP','RGPT')),
  add constraint movimenti_automezzi_attivita_check
    check (attivita in ('ordinaria','emergenza')),
  add constraint movimenti_automezzi_carb_partenza_check
    check (carburante_partenza in ('riserva','1/4','1/2','3/4','pieno')),
  add constraint movimenti_automezzi_carb_rientro_check
    check (carburante_rientro in ('riserva','1/4','1/2','3/4','pieno'));

-- 4. Aggiorna subito l'elenco delle colonne per l'app
notify pgrst, 'reload schema';

-- 5. Controllo: devono comparire 14 righe
select table_name, column_name, data_type
from information_schema.columns
where table_schema = 'public'
  and ((table_name = 'automezzi' and column_name = 'id_colonna')
    or (table_name = 'movimenti_automezzi' and column_name in
        ('modulo','attivita','evento','sezione','equipaggio','rimorchio_targa',
         'luogo_partenza','luogo_rientro','carburante_partenza','carburante_rientro',
         'danni','danni_descrizione','scansione_path')))
order by 1, 2;
