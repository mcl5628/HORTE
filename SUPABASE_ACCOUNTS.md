# HORTE online accounts

HORTE recognises the existing estate owner by Supabase user ID. Only this director can manage access. One manager and one clerk may be active at a time. Keep supervisor and other staff records for the paper registers. They do not create sign-ins.

## Verify the director first

1. In Supabase SQL Editor, run [the read-only account check](scripts/verify-director.sql). The first three values should be true. The last value reports any prior Supabase sign-in. It does not prove that the director can open the estate.
2. Have the director sign in to HORTE and open **Estate settings**. Check that the email belongs to the intended owner and that **User accounts** shows the director as **Estate owner**. If the identity or email is wrong, stop before assigning staff. Do not delete the owner or reset the database.
3. In [Supabase Auth settings](https://supabase.com/docs/guides/auth/general-configuration), disable public sign-ups and anonymous sign-ins. Keep email and password sign-in and email confirmation enabled. Keep access to the director’s mailbox for recovery.

## Configure invitation and password emails

- In Netlify, keep the existing production database URL and publishable key. Add **HORTE_SUPABASE_SECRET_KEY** with a dedicated [Supabase secret key](https://supabase.com/docs/guides/getting-started/api-keys) starting with `sb_secret_`. Restrict it to the production server functions and mark it as a secret. Never put it in client code, a public environment variable, Git or chat. This credential is used only for the director’s invitation request.
- In Supabase Auth set the [Site URL](https://supabase.com/docs/guides/auth/redirect-urls) to `https://horte-management-system.netlify.app` with no trailing slash. Configure [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) for recipients outside the Supabase project team. A staff member does not need project administrator access.
- Deploy the account page and API before changing the templates. In [Email templates](https://supabase.com/docs/guides/auth/auth-email-templates), use the following links in **Invite user** and **Reset password** respectively. Preserve the double braces. Leave email link tracking off so the URL fragment reaches HORTE.

**Invite user**

```html
<p>The estate director has invited you to HORTE.</p>
<p><a href="{{ .SiteURL }}/account#invite={{ .TokenHash }}">Accept invitation and set password</a></p>
<p>If you did not expect this invitation, contact the director.</p>
```

**Reset password**

```html
<p><a href="{{ .SiteURL }}/account#recovery={{ .TokenHash }}">Choose a new HORTE password</a></p>
<p>If you did not request a reset, ignore this email.</p>
```

## Activate and verify each staff login

1. The director selects **Estate settings → User accounts → Assign account** and checks the name, personal email and role. Saving authorises the confirmed owner of that email. An existing Supabase user can sign in immediately. A new employee needs **Send invitation** and confirmation of the recipient.
2. The employee opens the email privately and sets a personal password. The link is checked when they submit the password. They then sign in from the home page. For an expired link request another invitation or use **Forgot password** for an existing account.
3. The director chooses **Refresh**. The first successful HORTE sign-in establishes verified status, binds the user ID to that email and starts recent sign-in history. An accepted invitation also binds the recipient ID, but email delivery alone does not confirm sign-in. The table keeps the ten most recent successful online HORTE logins per email in Uganda time.
4. Confirm the manager can review submissions and the clerk can record them. Neither should be able to assign access. Test a five-minute idle sign-out. Only use test transactions in an isolated test database.
5. To replace someone, review unresolved receipts and money in their custody. Suspend their account and assign the replacement's own email. Keep historical records. If old assignments conflict, suspend the extra accounts first. Legacy supervisor, non-owner director and combined-role logins are blocked.

HORTE stores this history in the existing private estate table. No database migration is required. The local SQLite version keeps its separate password panel. The first deployment of the account changes requires online users to sign in again.
