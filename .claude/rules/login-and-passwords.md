---
paths:
  - "src/lib/login.server.ts"
  - "src/lib/password-reset*.ts"
  - "src/lib/auth-messages.ts"
  - "src/lib/auth.ts"
  - "src/routes/login.tsx"
  - "src/routes/reset-password.tsx"
  - "src/components/LoginForm.tsx"
  - "src/components/LoginOrSignUp.tsx"
  - "src/components/SignUpForm.tsx"
  - "src/components/ForgotPasswordForm.tsx"
  - "tests/login.test.ts"
  - "tests/password-reset.test.ts"
  - "supabase/migrations/*login_usernames*"
---

### Sign-in: forgotten passwords and owner usernames

- **Forgotten passwords** (since 2026-10-26; `password-reset.server.ts`, `/reset-password`).
  - The link is made with `auth.admin.generateLink({ type: 'recovery' })`, which sends nothing,
    and emailed through our Gmail (`password-reset-email.ts`). **Not Supabase's mailer**: its
    built-in email only reaches the Supabase project's own team, so guests would never get it.
  - `/reset-password?token=…&next=…` spends the token (`verifyOtp`) only when the new password is
    submitted, after the length check, so a mail scanner opening the link uses nothing up.
  - The same answer whether or not the account exists. One email a minute per address
    (`RESET_COOLDOWN_MS`, in memory). `next` must be a path on this site (`safeRedirectPath`).
  - Auth error wording for guests is `friendlyAuthError` (`auth-messages.ts`). The server still
    throws Supabase's own words (`tests/login.test.ts` pins them).
  - Tests: `tests/password-reset.test.ts`.
- **Owners sign in with a username** (`jade`, `nick`, `liam`; since 2026-10-15). `loginUser`
  takes an `identifier`: with an `@` it's an email, otherwise `emailForLogin`
  (`src/lib/login.server.ts`) lowercases it, looks it up in `login_usernames` and signs in
  with that account's email. An unknown username throws Supabase's own "Invalid login
  credentials", so the form can't reveal which names exist. `login_usernames` is service-role
  only, with rows added by hand (`20261015120000_login_usernames.sql`), so guests can't get
  one. Its own table, not a `profiles` column, because a guest updates their own profile.
  - **Jade and Nick each have their own account on one inbox** through Gmail
    plus-addressing: `bluefinbiz+jade@gmail.com` and `bluefinbiz+nick@gmail.com` both
    deliver to `bluefinbiz@gmail.com`. Supabase requires a unique email per account, and
    separate accounts are what make `admin_changes`, CRM notes and blocks say who did it.
    The old shared "Jade&Nick" account (`bluefinbiz@gmail.com`) was deleted 2026-10-15; nothing
    referenced it. Both new accounts were verified live the same day (confirmed, admin,
    usernames set, signed in).
  - The login field is `type="text"` with `inputMode="email"`: `type="email"` rejects "Jade".
    Its label still says "Email" so guests don't go looking for a username.
