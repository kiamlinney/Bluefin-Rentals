import * as React from 'react'
import {Link, useLocation, useRouter} from '@tanstack/react-router'
import { adminNav } from './nav'
import { ChevronDown, ChevronUp, ChevronFirst, ChevronLast, Menu, X } from 'lucide-react'
import { logoutUser } from "@/lib/auth.ts";
import { forgetAdmin } from "@/lib/admin-session.ts";
import { Busy } from "@/components/Spinner";
import { ScriptWordmark } from "@/components/Wordmark";

// Menu (phone bar) and Close (drawer header) share one fixed width, so the
// logo after each starts at the same spot.
const PHONE_BAR_BUTTON = 'inline-flex w-24 shrink-0 items-center justify-center gap-2 rounded px-3 py-2 border'

/**
 * The script logo with a small "admin" tag on its baseline, linking to the
 * owners' home page. In the sidebar header and the phone bar.
 */
function AdminLogo() {
    return (
        <Link to="/admin" className="flex items-end gap-2 text-black hover:opacity-70">
            <ScriptWordmark className="block h-7 w-auto" label="Bluefin admin" />
            <span aria-hidden="true" className="pb-0.5 text-xs font-semibold uppercase tracking-wider text-gray-500">
                admin
            </span>
        </Link>
    )
}

/**
 * A sidebar preference kept in the browser's localStorage.
 *
 * The first render uses `initial`, on the server and in the browser alike, and
 * the saved value is read only after the page has mounted. Until 2026-12-08 the
 * browser read it during its first render instead. The server can't see
 * localStorage, so whenever a preference was saved (a section left open, the
 * sidebar collapsed) the browser's first render differed from the server's
 * HTML: React reported "Hydration failed", discarded the server's HTML and
 * rebuilt the whole page in the browser, on every owners' page load.
 */
function useLocalStorage<T>(key: string, initial: T) {
    const [value, setValue] = React.useState<T>(initial)
    const [loaded, setLoaded] = React.useState(false)

    React.useEffect(() => {
        try {
            const raw = localStorage.getItem(key)
            if (raw) setValue(JSON.parse(raw) as T)
        } catch {}
        setLoaded(true)
    }, [key])

    // Only after the saved value has been read, so mounting never overwrites
    // it with `initial`.
    React.useEffect(() => {
        if (!loaded) return
        try { localStorage.setItem(key, JSON.stringify(value)) } catch {}
    }, [key, value, loaded])

    return [value, setValue, loaded] as const
}

/** The section holding the current page, open: what the server draws. */
function sectionsOpenFor(pathname: string): Record<string, boolean> {
    const here = (path: string) => pathname === path || pathname.startsWith(path + '/')
    const item = adminNav.find(i =>
        !!i.children?.length && ((!!i.path && here(i.path)) || i.children.some(c => here(c.path))))
    return item ? { [item.label]: true } : {}
}

function SidebarContent({
    collapsed,
    setCollapsed,
    setMobileOpen,
    openSections,
    toggleSection,
    pathname,
    user,
    onLogout,
}: {
    collapsed: boolean
    setCollapsed: (fn: (c: boolean) => boolean) => void
    setMobileOpen: (open: boolean) => void
    openSections: Record<string, boolean>
    toggleSection: (label: string) => void
    pathname: string
    user: any | null
    onLogout: () => Promise<void> | void
}) {
    const [loggingOut, setLoggingOut] = React.useState(false)
    const logout = async () => {
        setLoggingOut(true)
        try { await onLogout() } finally { setLoggingOut(false) }
    }
    return (
        <aside
            className={[
                'h-full border-r bg-gray-100 transition-all duration-200',
                collapsed ? 'w-16' : 'w-64',
                'flex flex-col'
            ].join(' ')}
            aria-label="Admin Navigation"
            // Any link tapped in the phone drawer closes it, the page you're
            // already on included. Section toggles are buttons, so they don't.
            // Harmless on desktop, where the drawer is never open.
            onClick={(e) => {
                if ((e.target as HTMLElement).closest('a')) setMobileOpen(false)
            }}
        >
            {/* Header with collapse toggle. On a phone this is the drawer's top
                row, laid out exactly like the bar under it (same padding, gap
                and button size), so opening the menu leaves the logo where it
                was and only Menu turns into Close. */}
            <div className="flex items-center gap-2 p-2 md:p-3 border-b">
                <button
                    className={`md:hidden ${PHONE_BAR_BUTTON}`}
                    onClick={() => setMobileOpen(false)}
                    aria-label="Close sidebar"
                >
                    <X size={16} /> <span className="text-sm">Close</span>
                </button>
                {/* When collapsed, hide title element entirely to avoid empty inline box */}
                {!collapsed && <AdminLogo />}
                <button
                    className={`hidden md:inline-flex items-center gap-2 rounded px-2 py-1 cursor-pointer ${collapsed ? '' : 'ml-auto'}`}
                    onClick={() => setCollapsed((c) => !c)}
                    aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                >
                    {collapsed ? <ChevronLast size={16} /> : <ChevronFirst size={16} />}
                </button>
            </div>

            {/* Nav list */}
            <nav className={[
                'flex-1 py-2',
                collapsed ? 'overflow-visible' : 'overflow-y-auto'
            ].join(' ')}>
                <ul className="space-y-1">
                    {adminNav.map((item) => {
                        const hasChildren = !!item.children?.length
                        const sectionActive =
                            (!!item.path && (pathname === item.path || pathname.startsWith(item.path + '/'))) ||
                            item.children?.some((c) => pathname === c.path || pathname.startsWith(c.path + '/'))
                        const open = openSections[item.label] ?? false
                        const Icon = item.icon

                        if (!hasChildren) {
                            // Single-link item, calendar
                            return (
                                <li key={item.label} className="group relative">
                                    <Link
                                        to={item.path!}
                                        className={[
                                            'w-full flex rounded-md text-left text-sm hover:bg-neutral-50 hover:underline',
                                            collapsed
                                                ? 'flex-col items-center justify-center gap-0.5 px-1 py-2'
                                                : 'flex-row items-center gap-3 px-3 py-2',
                                        ].join(' ')}
                                        activeProps={{ className: 'text-emerald-700' }}
                                        inactiveProps={{}}
                                    >
                                        <span className={collapsed ? 'flex flex-col items-center gap-0.5' : 'flex items-center gap-3'}>
                                            {Icon ? <Icon className="shrink-0" size={18} /> : null}
                                                {collapsed
                                                    ? <span className="text-[10px] text-center leading-tight w-full truncate">{item.label}</span>
                                                    : <span className="truncate">{item.label}</span>
                                                }
                                        </span>
                                    </Link>
                                </li>
                            )
                        }

                        // Section with children
                        return (
                            <li key={item.label} className="group relative">
                                <button
                                    className={[
                                        'w-full flex rounded-md text-left text-sm cursor-pointer hover:underline',
                                        collapsed
                                            ? 'flex-col items-center justify-center gap-0.5 px-1 py-2'
                                            : 'flex-row items-center justify-between px-3 py-2',
                                        sectionActive ? 'text-emerald-700' : 'hover:bg-neutral-50', // activeProps for trips/business
                                    ].join(' ')}
                                    onClick={() => !collapsed && toggleSection(item.label)}
                                    aria-expanded={open}
                                    aria-controls={`section-${item.label}`}
                                >
                                    <span className={collapsed ? 'flex flex-col items-center gap-0.5' : 'flex items-center gap-3'}>
                                        {Icon ? <Icon className="shrink-0" size={18} /> : null}
                                            {collapsed
                                                ? <span className="text-[10px] text-center leading-tight w-full truncate">{item.label}</span> // The text of trips/business collapsed
                                                : <span className="truncate">{item.label}</span>
                                            }
                                    </span>
                                    {!collapsed && (open ? <ChevronUp size={16} /> : <ChevronDown size={16} />)}
                                </button>

                                {/* Expanded mode children list */}
                                {!collapsed && open && (
                                    <ul id={`section-${item.label}`} className="mt-1 ml-8 space-y-1">
                                        {item.children!.map((child) => {
                                            const CIcon = child.icon
                                            return (
                                                <li key={child.path}>
                                                    <Link
                                                        to={child.path}
                                                        className="flex items-center gap-2 px-2 py-1.5 rounded-md text-sm hover:bg-emerald-600/40"
                                                        activeProps={{ className: 'bg-[#b2e0d1] text-emerald-800' }} // For the children
                                                        inactiveProps={{}}
                                                    >
                                                        {CIcon ? <CIcon className="shrink-0" size={16} /> : null}
                                                        <span className="truncate">{child.label}</span>
                                                    </Link>
                                                </li>
                                            )
                                        })}
                                    </ul>
                                )}

                                {/* Collapsed-mode flyout submenu: appears on hover to access children */}
                                {collapsed && hasChildren && (
                                    <div className="absolute left-full top-0 hidden group-hover:block z-50 pl-2 ">
                                        <div className="min-w-44 rounded-xl border bg-white shadow-lg p-2">
                                            <div className="px-2 py-1 text-xs font-semibold text-neutral-500">{item.label}</div>
                                            <ul className="mt-1 space-y-1">
                                                {item.children!.map((child) => {
                                                    const CIcon = child.icon
                                                    return (
                                                        <li key={child.path}>
                                                            <Link
                                                                to={child.path}
                                                                className="flex items-center gap-2 px-3 py-2 rounded-md text-sm hover:bg-neutral-50 whitespace-nowrap"
                                                                activeProps={{ className: 'bg-neutral-100 text-[#6a9455] font-semibold' }}
                                                                inactiveProps={{}}
                                                            >
                                                                {CIcon ? <CIcon className="shrink-0" size={16} /> : null}
                                                                <span className="truncate">{child.label}</span>
                                                            </Link>
                                                        </li>
                                                    )
                                                })}
                                            </ul>
                                        </div>
                                    </div>
                                )}
                            </li>
                        )
                    })}
                </ul>
            </nav>

            {/* Account footer */}
            <div className="border-t p-3">
                {!collapsed ? (
                    <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                            <div className="text-[11px] text-neutral-500">Signed in as</div>
                            <div className="text-sm font-medium truncate">{user?.email}</div>
                        </div>
                        <div className="flex items-center gap-2">
                            <Link to="/" className="text-xs px-2 py-1 rounded border hover:bg-neutral-50">Guest</Link>
                            <button onClick={logout} disabled={loggingOut} className="text-xs px-2 py-1 rounded border text-red-600 hover:bg-red-50 cursor-pointer">
                                <Busy on={loggingOut} size={12}>{loggingOut ? 'Logging out…' : 'Logout'}</Busy>
                            </button>
                        </div>
                    </div>
                ) : (
                    <div className="flex items-center justify-center">
                        <button
                            //onClick={() => onLogout()}
                            //title="Log out"
                            className="w-8 h-8 rounded-full bg-neutral-200 text-neutral-700 font-semibold"
                        >
                            {(user?.email?.[0] || 'U').toUpperCase()}
                        </button>
                    </div>
                )}
            </div>
        </aside>
    )
}

/**
 * AdminSidebar
 *
 * High-level responsibilities:
 * - Render the left admin navigation with collapse/expand and mobile drawer.
 * - Keep UI preferences (collapsed state and open sections) in localStorage.
 * - Use TanStack Router primitives for active styling and reactive location.
 * - Provide accessible behavior in both expanded and collapsed modes.
 * - In collapsed mode, show tooltips and flyout submenus to reach children.
 */
export function AdminSidebar({ user }: { user: any }) {
    const { pathname } = useLocation()
    const router = useRouter()

    // Sidebar states persisted in localStorage
    const [collapsed, setCollapsed] = useLocalStorage<boolean>('admin:sidebar:collapsed', false)
    const [mobileOpen, setMobileOpen] = React.useState(false)

    // Control section dropdowns in expanded mode
    // Starts with the current page's section open (the same on the server and
    // in the browser), then switches to whatever was saved.
    const [openSections, setOpenSections, sectionsLoaded] =
        useLocalStorage<Record<string, boolean>>('admin:sidebar:sections', sectionsOpenFor(pathname))

    // Nothing saved yet: open the section holding the page we've moved to.
    React.useEffect(() => {
        if (!sectionsLoaded || Object.keys(openSections).length > 0) return
        const open = sectionsOpenFor(pathname)
        if (Object.keys(open).length > 0) setOpenSections(open)
    }, [pathname, sectionsLoaded])

    const toggleSection = (label: string) =>
        setOpenSections((s) => ({ ...s, [label]: !s[label] }))

    // Logout handler to use in sidebar footer controls
    const handleLogout = async () => {
        try {
            await logoutUser();
            forgetAdmin();
            await router.invalidate();
            await router.navigate({ to: '/' });
        } catch (err) {
            console.error('Logout failed:', err);
        }
    }

    return (
        <div className="md:h-full flex flex-col shrink-0">
            {/* Mobile trigger - a full-width bar above the page, not a column
                beside it. Menu, then the logo, in the same places as Close and
                the logo in the drawer's header. */}
            <div className="md:hidden p-2 border-b border-gray-200 bg-white flex items-center gap-2">
                <button
                    className={PHONE_BAR_BUTTON}
                    onClick={() => setMobileOpen(true)}
                    aria-label="Open sidebar"
                >
                    <Menu size={16} /> <span className="text-sm">Menu</span>
                </button>
                <AdminLogo />
            </div>

            {/* Desktop sidebar */}
            <div className="hidden md:block sticky top-0 z-40 h-screen">
                <SidebarContent
                    collapsed={collapsed}
                    setCollapsed={setCollapsed}
                    setMobileOpen={setMobileOpen}
                    openSections={openSections}
                    toggleSection={toggleSection}
                    pathname={pathname}
                    user={user}
                    onLogout={handleLogout}
                />
            </div>

            {/* Mobile drawer */}
            {mobileOpen && (
                <div className="fixed inset-0 z-50 md:hidden">
                    <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
                    <div className="absolute inset-y-0 left-0 max-w-[80%] w-64 h-full bg-white shadow-xl">
                        <SidebarContent
                            collapsed={false}
                            setCollapsed={setCollapsed}
                            setMobileOpen={setMobileOpen}
                            openSections={openSections}
                            toggleSection={toggleSection}
                            pathname={pathname}
                            user={user}
                            onLogout={handleLogout}
                        />
                    </div>
                </div>
            )}

        </div>
    )
}