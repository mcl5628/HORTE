# HORTE online accounts

HORTE recognises the existing estate owner by Supabase user ID. Only this director can manage access. One manager and one clerk may be active at a time. Keep supervisor and other staff records for the paper registers. They do not create sign-ins.

## Verify the director first

1. In Supabase SQL Editor, run [the read-only account check](scripts/verify-director.sql). The first three values should be true. The last value reports any prior Supabase sign-in. It does not prove that the director can open the estate.
2. Have the director sign in to HORTE and open **Estate settings**. Check that the email belongs to the intended owner and that **User accounts** shows the director as **Estate owner**. If the identity or email is wrong, stop before assigning staff. Do not delete the owner or reset the database.
3. In [Supabase Auth settings](https://supabase.com/docs/guides/auth/general-configuration), disable public sign-ups and anonymous sign-ins. Keep email and password sign-in and email confirmation enabled. Keep access to the director’s mailbox for recovery.

## Manage permanent estate logins

Keep three distinct mailboxes under estate control. The existing owner stays linked to the director’s Supabase user ID. Only the director manages online logins. In **Estate settings → User accounts**, choose **Assign manager** or **Assign clerk**. Check the mailbox carefully and enter the employee’s full name. HORTE creates a Supabase login. It does not create the Gmail mailbox.

Create or generate a temporary HORTE password of 12–128 characters. Pass it privately to the employee. Keep the mailbox password and recovery details with the director. No invitation email or SMTP is required for this step. A temporary password expires after 24 hours. The employee must choose a different personal password before signing in to the estate.

- **Force logout** invalidates current HORTE sessions. The employee can sign back in.
- **Suspend** blocks further access. Use this immediately on departure. Review pending work and outstanding cash before reassigning responsibilities.
- **Reset password** keeps the same employee identity. Reactivation requires a temporary password.
- **Replace employee** preserves the role email and assigns a new internal ID. Old receipts, approvals and money remain attributed to the former employee. Reconcile open transfers and cash separately. Keep the former employee’s staff record for payroll history.
- **Account history** shows changes and the latest ten successful sign-ins for the mailbox in Uganda time.

If provisioning fails during a password change, HORTE keeps the account suspended. Refresh and wait one minute before retrying with a fresh password. Do not delete the owner or reset the estate. Login controls use the existing private estate tables. Local SQLite accounts keep their separate password panel.

## Director protection and recovery

Select **Set up two-factor sign-in**. Confirm the director’s HORTE password, add the private setup key to a time-based authenticator and verify a six-digit code. Protect the authenticator backup. The director must complete this personally. Staff resets are handled in HORTE by the director. Email recovery in HORTE is restricted to the director.

Keep the production database URL, publishable key and server-only Supabase secret in Netlify. The secret is used for administrative Auth operations and private Storage. Do not put the secret in browser code, Git or chat.

For director recovery set the Supabase Site URL to `https://horte-management-system.netlify.app` without a trailing slash. Configure mail delivery for the director’s address. Set the Reset password template link to `{{ .SiteURL }}/account#recovery={{ .TokenHash }}` and disable link tracking. Preserve the double braces. A password reset does not replace the authenticator.
