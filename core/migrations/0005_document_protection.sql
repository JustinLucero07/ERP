-- =====================================================================================
-- Posted documents are immutable at database level. Modules attach these triggers to their document tables.
-- A posted document can only move to `voided` (reversal is done with inverse documents/moves).
-- =====================================================================================

-- Header tables: needs a `status` column. Arg 0: comma-separated columns that may still change after posting
-- (e.g. invoice balance). Status/void columns and bookkeeping columns are always allowed.
create or replace function core.protect_posted() returns trigger
  language plpgsql as $$
  declare
    allowed text[] := (case when tg_nargs > 0 and tg_argv[0] <> '' then string_to_array(tg_argv[0], ',') else '{}' end)
                      || array['status', 'voided_at', 'voided_by', 'void_reason', 'updated_at', 'updated_by', 'version'];
  begin
    if old.status not in ('posted', 'voided') then
      return case when tg_op = 'DELETE' then old else new end;
    end if;
    if tg_op = 'DELETE' then
      raise exception 'Documento % contabilizado: no se puede eliminar, anúlelo', old.id using errcode = '55000';
    end if;
    if old.status = 'voided' or new.status not in ('posted', 'voided') then
      raise exception 'Documento % contabilizado: estado no modificable', old.id using errcode = '55000';
    end if;
    if (to_jsonb(old) - allowed) is distinct from (to_jsonb(new) - allowed) then
      raise exception 'Documento % contabilizado: no se puede modificar', old.id using errcode = '55000';
    end if;
    return new;
  end $$;

-- Line tables. Arg 0: parent table, arg 1: FK column to the parent, arg 2: columns that may change after posting.
create or replace function core.protect_posted_lines() returns trigger
  language plpgsql as $$
  declare
    parent_status text;
    row_j jsonb := coalesce(to_jsonb(new), to_jsonb(old));
    allowed text[] := case when tg_nargs > 2 and tg_argv[2] <> '' then string_to_array(tg_argv[2], ',') else '{}' end;
  begin
    execute format('select status from %s where id = $1', tg_argv[0]) into parent_status using (row_j ->> tg_argv[1])::uuid;
    if parent_status in ('posted', 'voided') then
      if tg_op = 'UPDATE' and (to_jsonb(old) - allowed) is not distinct from (to_jsonb(new) - allowed) then
        return new;
      end if;
      raise exception 'Las líneas de un documento contabilizado no se pueden modificar' using errcode = '55000';
    end if;
    return case when tg_op = 'DELETE' then old else new end;
  end $$;

create or replace function core.enable_document_protection(header regclass, lines regclass default null, fk text default null,
                                                           header_allowed text default '', lines_allowed text default '') returns void
  language plpgsql as $$
  begin
    execute format('drop trigger if exists protect_posted on %s', header);
    execute format('create trigger protect_posted before update or delete on %s for each row execute function core.protect_posted(%L)', header, header_allowed);
    if lines is not null then
      execute format('drop trigger if exists protect_posted_lines on %s', lines);
      execute format('create trigger protect_posted_lines before insert or update or delete on %s for each row execute function core.protect_posted_lines(%L, %L, %L)',
                     lines, header::text, fk, lines_allowed);
    end if;
  end $$;
