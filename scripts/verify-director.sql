-- Run in the linked Supabase project's SQL Editor. No changes or estate records are returned.
select
  count(s.id) = 1 as estate_configured,
  count(u.id) = 1 as director_identity_found,
  count(u.email_confirmed_at) = 1 as director_email_confirmed,
  count(u.last_sign_in_at) = 1 as has_signed_in_to_supabase
from horte.estate_state s
left join auth.users u on u.id::text = s.owner_id and u.deleted_at is null
where s.id = 'horte';
