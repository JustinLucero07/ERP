-- Sales debit notes (Fase 9a): new account role "other_income" and its default rule, for companies created before.
-- New companies get both from ChartService.seed (DEFAULT_RULES / chart template defaults).
insert into accounting.account_role (company_id, code, name, description, is_system)
select distinct r.company_id, 'other_income', 'Otros ingresos', 'Cargos a clientes por notas de débito (intereses de mora, gastos de cobranza).', true
  from accounting.account_role r
on conflict do nothing;

insert into accounting.posting_rule (company_id, event_type, code, name, description, definition, sort_order)
select distinct r.company_id, 'sales.debit_note.issued', 'SALES_DEBIT_NOTE', 'Nota de débito en ventas', 'Clientes al debe; otros ingresos e impuestos al haber.',
  '{"description": "Nota de débito {number} · {partyName}", "lines": [
     {"side": "debit", "account": "receivable", "amount": "total", "party": true},
     {"side": "credit", "account": "other_income", "amount": "item.subtotal", "per": "lines"},
     {"side": "credit", "account": "tax_sales", "amount": "item.amount", "per": "taxes", "description": "{code} · nota de débito {number}"}]}'::jsonb, 25
  from accounting.account_role r
on conflict do nothing;

-- default account: "Otras rentas" (Ecuador 4.3.02) or the generic "Otros ingresos" (4.3)
insert into accounting.account_mapping (company_id, role, scope_type, scope_id, account_id)
select a.company_id, 'other_income', 'default', '', a.id
  from accounting.account a
 where a.code = (select coalesce(max(code) filter (where code = '4.3.02'), max(code) filter (where code = '4.3')) from accounting.account x where x.company_id = a.company_id)
on conflict do nothing;
