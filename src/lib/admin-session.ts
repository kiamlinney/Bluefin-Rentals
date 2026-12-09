// The admin layout's "is this an owner?" answer, kept in the browser between
// page changes inside /admin so each one doesn't wait ~150ms on it before its
// data starts loading. It's a convenience only: every admin server function
// checks `is_admin` again itself (requireAdmin), so a stale answer can show
// the admin frame but never admin data.
//
// Reused while staying inside /admin (`cause === 'stay'`) and for a preload
// (hovering a link). Entering /admin from anywhere else, a full page load and
// anything on the server always check afresh. Signing out forgets it before
// the router reloads.
//
// Preloads were left out at first, so hovering a sidebar link asked who you
// were and only then loaded the page: two rounds where one does (the speed
// check caught it). A preload decides nothing: the click that follows runs
// the check again as `stay`, or as `enter` from outside /admin.
//
// Also reused while the admin layout is on screen, whatever the cause says:
// a preload from inside /admin hands the layout the cause of its last real
// load, which right after arriving is still `enter`.

export type AdminUser = { id: string; email: string | null; full_name: string | null; is_admin: boolean }

let confirmed: AdminUser | null = null
let layoutShown = false

export function rememberAdmin(user: AdminUser) {
    if (typeof window !== 'undefined') confirmed = user
}

/** The admin layout calls this as it mounts (true) and unmounts (false). */
export function adminLayoutShown(shown: boolean) {
    layoutShown = shown
}

export function rememberedAdmin(cause: 'preload' | 'enter' | 'stay'): AdminUser | null {
    if (typeof window === 'undefined') return null
    if (cause === 'enter' && !layoutShown) return null
    return confirmed
}

export function forgetAdmin() {
    confirmed = null
}
