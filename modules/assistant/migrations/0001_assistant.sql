-- AI assistant (Fase 9c): knowledge base (shared manuals + company notes), conversations and messages.
create schema if not exists assistant;
grant usage on schema assistant to erp_app;

-- Chunks of the user manuals (company_id null, shared by every company) and of each company's own notes.
-- Search is hybrid: Spanish full-text (always available) plus cosine similarity over embeddings when a model is configured.
create table assistant.knowledge_chunk (
  id            uuid primary key default uuidv7(),
  company_id    uuid references core.company (id),
  source        text        not null,              -- manual:04-ventas.md · note:<uuid>
  title         text        not null,
  heading       text,
  content       text        not null,
  content_hash  text        not null,
  embedding     real[],
  embed_model   text,
  tsv           tsvector generated always as (to_tsvector('spanish', coalesce(title, '') || ' ' || coalesce(heading, '') || ' ' || content)) stored,
  created_at    timestamptz not null default now()
);
create index knowledge_chunk_tsv_idx on assistant.knowledge_chunk using gin (tsv);
create index knowledge_chunk_source_idx on assistant.knowledge_chunk (company_id, source);
alter table assistant.knowledge_chunk enable row level security;
create policy knowledge_visibility on assistant.knowledge_chunk
  using (company_id is null or company_id = any(core.current_company_ids()) or core.is_system())
  with check (company_id = any(core.current_company_ids()) or core.is_system());

create table assistant.note (
  id         uuid primary key default uuidv7(),
  company_id uuid        not null references core.company (id),
  title      text        not null,
  content    text        not null,
  is_active  boolean     not null default true,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version    int         not null default 1
);

create table assistant.conversation (
  id          uuid primary key default uuidv7(),
  company_id  uuid        not null references core.company (id),
  user_id     uuid        not null,
  title       text        not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  archived_at timestamptz
);
create index conversation_user_idx on assistant.conversation (company_id, user_id, updated_at desc) where archived_at is null;

create table assistant.message (
  id              uuid primary key default uuidv7(),
  company_id      uuid        not null references core.company (id),
  conversation_id uuid        not null references assistant.conversation (id),
  role            text        not null check (role in ('user', 'assistant', 'tool')),
  content         text        not null default '',
  tool_calls      jsonb,                          -- [{name, args}] requested by the model
  tool_name       text,                           -- for role = tool
  sources         jsonb,                          -- manual sections / datasets used for the answer
  model           text,
  duration_ms     int,
  created_at      timestamptz not null default now()
);
create index message_conversation_idx on assistant.message (conversation_id, created_at);

do $$
declare t text;
begin
  foreach t in array array['note', 'conversation', 'message'] loop
    perform core.enable_company_rls(('assistant.' || t)::regclass);
  end loop;
end $$;
select core.enable_audit('assistant.note');
grant select, insert, update, delete on assistant.knowledge_chunk to erp_app;
grant select, insert, update on assistant.note, assistant.conversation, assistant.message to erp_app;
