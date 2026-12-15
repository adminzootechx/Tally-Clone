-- Where a group sits in the cash flow statement. Null inherits from the parent; a root with null is operating.
alter table groups add column cash_flow text check (cash_flow in ('operating', 'investing', 'financing'));
update groups set cash_flow = 'financing' where is_system and parent_id is null and name in ('Capital Account', 'Loans (Liability)');
update groups set cash_flow = 'investing' where is_system and parent_id is null and name in ('Fixed Assets', 'Investments');
