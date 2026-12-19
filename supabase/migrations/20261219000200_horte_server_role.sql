-- Server-side database role. Enable login only after provisioning a unique credential.
create role horte_app nologin noinherit;
grant usage on schema horte to horte_app;
grant select, insert, update on horte.estate_state, horte.estate_policy to horte_app;
grant select, insert, update, delete on horte.estate_records to horte_app;
grant select, insert on horte.audit_log, horte.attachments to horte_app;

-- Only the trusted server authenticates as horte_app. It checks each user's estate role.
create policy horte_server on horte.estate_state for all to horte_app using (true) with check (true);
create policy horte_server on horte.estate_policy for all to horte_app using (true) with check (true);
create policy horte_server on horte.estate_records for all to horte_app using (true) with check (true);
create policy horte_server on horte.audit_log for all to horte_app using (true) with check (true);
create policy horte_server on horte.attachments for all to horte_app using (true) with check (true);
