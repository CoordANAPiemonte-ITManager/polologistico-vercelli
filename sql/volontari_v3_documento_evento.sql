-- =====================================================================
-- Volontari v3: PDF allegato agli eventi manuali (attestati esterni)
-- Idempotente, rieseguibile. Non cancella né modifica dati.
-- Il file sta nel bucket privato volontari-documenti (stesse regole di
-- lettura degli attestati della Scuola); l'app mostra già "Apri attestato"
-- quando vol_eventi_f restituisce documento_path.
-- =====================================================================

alter table public.vol_eventi_requisito
  add column if not exists documento_path text;

comment on column public.vol_eventi_requisito.documento_path is
  'Percorso nel bucket volontari-documenti del PDF dell''attestato (eventi MANUALE, es. corsi esterni).';

create or replace function public.vol_eventi_calcola(p_volontario uuid default null, p_sezione text default null)
returns table(evento_id bigint, volontario_id uuid, requisito_id bigint, tipo text, data date, origine text,
              documento_path text, edizione text, note text, creato_da text, created_at timestamptz,
              approvato_da text, annullato boolean, motivo_annullamento text)
language sql stable security definer set search_path = public as $$
  select e.id, e.volontario_id, e.requisito_id, e.tipo, e.data, e.origine,
         e.documento_path, null::text, e.note, uc.nome, e.created_at, ua.nome,
         e.annullato_at is not null, e.motivo_annullamento
  from vol_eventi_requisito e
  join vol_volontari v on v.id = e.volontario_id
  left join app_users uc on uc.id = e.created_by
  left join app_users ua on ua.id = e.approvato_da
  where (p_volontario is null or e.volontario_id = p_volontario)
    and (p_sezione is null or v.sezione = p_sezione)
  union all
  -- eventi automatici dagli attestati della Scuola di Formazione
  select null::bigint, v.id, r.id,
         case when ed.catalogo_corso_id = r.corso_formazione_id then 'BASE' else 'AGGIORNAMENTO' end,
         coalesce(i.data_completamento, ed.data_corso), 'SCUOLA',
         d.storage_path, ed.label, null::text, null::text, null::timestamptz, null::text, false, null::text
  from vol_requisiti r
  join edizioni_corso ed       on ed.catalogo_corso_id = r.corso_formazione_id
                               or ed.catalogo_corso_id = r.corso_aggiornamento_id
  join iscrizioni_corsi i      on i.edizione_corso_id = ed.id
  join volontari_formazione vf on vf.id = i.volontario_id
  join vol_volontari v         on v.cf = upper(btrim(vf.codice_fiscale))
  left join lateral (
    select dv.storage_path from documenti_volontario dv
    where dv.iscrizione_id = i.id and dv.tipo = 'attestato'
    order by dv.id desc limit 1
  ) d on true
  where (d.storage_path is not null or i.attestato_rilasciato)
    and (p_volontario is null or v.id = p_volontario)
    and (p_sezione is null or v.sezione = p_sezione);
$$;
