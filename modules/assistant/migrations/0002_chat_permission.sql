-- Every existing role may use the assistant: it only reads what the role can already read (each tool checks the
-- role's permissions). Managing the knowledge base stays with the administrators.
insert into core.role_permission (role_id, company_id, permission_code)
select r.id, r.company_id, 'assistant.chat.use' from core.role r
on conflict do nothing;
