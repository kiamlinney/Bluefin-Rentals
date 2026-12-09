import { useEffect } from 'react'
import { createFileRoute, Outlet, redirect, useRouter } from '@tanstack/react-router'
import { getUserWithProfile } from '@/lib/auth.ts'
import { adminLayoutShown, rememberAdmin, rememberedAdmin } from '@/lib/admin-session.ts'
import { AdminSidebar } from "@/components/admin/AdminSidebar.tsx";

export const Route = createFileRoute('/admin')({
    beforeLoad: async ({ location, cause }) => {
        const user = rememberedAdmin(cause) ?? await getUserWithProfile()

        if (!user) {
            throw redirect({ to: '/login', search: { redirect: '/admin/trips/booked' } })
        }
        if (!user.is_admin) {
            throw redirect({ to: '/403' })
        }
        rememberAdmin(user)

        if (location.pathname === '/admin/trips') {
            throw redirect({ to: '/admin/trips/booked' })
        }
        if (location.pathname === '/admin/business') {
            throw redirect({ to: '/admin/business/ratings-reviews' })
        }
        return { user }
    },
    component: AdminLayout,
})

function AdminLayout() {
    const { user } = Route.useRouteContext();
    useAdminScrollReset()
    // A full page load checks on the server, so the browser's copy starts
    // empty; take the server's answer so the first page change skips it too.
    useEffect(() => { rememberAdmin(user) }, [user])
    useEffect(() => {
        adminLayoutShown(true)
        return () => adminLayoutShown(false)
    }, [])
    return (
        // Column on phones (menu bar on top), row from md up (sidebar on the left).
        // h-dvh rather than h-screen so iOS Safari's address bar doesn't cover the bottom.
        <div className="flex flex-col md:flex-row h-dvh w-full overflow-hidden admin-shell">
            <AdminSidebar user={user}/>

            {/* The owners' pages scroll in here, not in the window. The
                restoration id lets the router put Back and Forward where they
                were; useAdminScrollReset starts a new page at the top. */}
            <main id="admin-main" data-scroll-restoration-id="admin-main" className="flex-1 min-h-0 overflow-y-auto">
                <Outlet />
            </main>
        </div>
    )
}
/**
 * Starts the owners' panel at the top on a new page. The router resets only
 * the window, and these pages scroll inside <main>, so a trip opened from
 * halfway down Booked opened halfway down (Liam, 2026-12-08).
 *
 * Only on a PUSH to another path: Back and Forward are left to the router,
 * which restores <main> through its data-scroll-restoration-id, and a REPLACE
 * (the calendar's filters writing the URL) keeps its place. Not the router's
 * own scrollToTopSelectors: in router-core 1.171 that resets the element even
 * on Back whenever the window wasn't scrolled, which here is always.
 *
 * Runs after the router's own onRendered handler (subscribed first), which on
 * a push copies the old page's position onto the new one.
 */
function useAdminScrollReset() {
    const router = useRouter()
    useEffect(() => {
        let lastAction = ''
        const unHistory = router.history.subscribe(({ action }) => { lastAction = action.type })
        const unRendered = router.subscribe('onRendered', (e) => {
            if (lastAction !== 'PUSH' || e.fromLocation?.pathname === e.toLocation.pathname) return
            document.getElementById('admin-main')?.scrollTo({ top: 0, left: 0 })
        })
        return () => { unHistory(); unRendered() }
    }, [router])
}
