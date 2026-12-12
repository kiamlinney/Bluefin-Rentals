import {
    createRootRouteWithContext,
    Outlet,
    HeadContent,
    Scripts,
    useMatches
} from '@tanstack/react-router'
import Navbar from "../components/Navbar.tsx";
import Footer from "../components/Footer.tsx";
import type { ReactNode } from "react";
import { getUserWithProfile } from "../lib/auth.ts";
import { ALLOW_INDEXING } from "../lib/site.ts";
import { NotFoundPage, RouteErrorPage } from "../components/ErrorPage.tsx";
import { NavigationProgress } from "../components/NavigationProgress.tsx";
import { MONA_SANS_LATIN_URL } from "../lib/fonts.ts";
import '../index.css'

interface MyRouterContext {
    user: any | null
}

export const Route = createRootRouteWithContext<MyRouterContext>()({
    head: () => ({
        meta: [
            { charSet: 'utf-8' },
            { name: 'viewport', content: 'width=device-width, initial-scale=1' },
            { title: 'Bluefin Rentals | Local Car Renting Saint Paul' },
            { name: 'description', content: 'Rent premium vehicles in Minneapolis-Saint Paul with Bluefin Rentals. Avoid unnecessary fees.'},
            // Sitewide until Stripe is live — see ALLOW_INDEXING in lib/site.ts for
            // why this, and not a robots.txt Disallow, is what keeps the site out
            // of search results. Spread so that nothing is emitted once indexing is
            // switched on; an empty `content` would still be a directive.
            ...(ALLOW_INDEXING ? [] : [{ name: 'robots', content: 'noindex, nofollow' }]),
        ],
        
        links: [
            // Mona Sans, from our own storage (src/lib/fonts.ts). Preloaded so it
            // arrives with the stylesheet, not after it. crossOrigin is required:
            // fonts are always fetched in CORS mode, and a preload without it
            // isn't reused, so the font would download twice.
            { rel: 'preload', href: MONA_SANS_LATIN_URL, as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' },
            // The simplified car on a cream tile (chosen 2026-12-10), the same
            // icon as Stripe, Google and the business Gmail. The SVG for
            // browsers that take one, the .ico for the rest (and for anything
            // that asks for /favicon.ico on its own), the PNGs for phones'
            // home screens. All in public/.
            { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
            { rel: 'icon', href: '/favicon.ico', sizes: '48x48' },
            { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
            { rel: 'manifest', href: '/site.webmanifest' },
        ],
    }),
    loader: async () => {
        const user = await getUserWithProfile();
        return { user };
    },
    // The <html> document lives in the shell, not in RootComponent, so that the
    // error page below still gets the stylesheet and scripts when the root
    // itself fails (its loader throws), which replaces RootComponent entirely.
    shellComponent: RootDocument,
    component: RootComponent,
    // Pages below the root use the router's defaults (src/router.tsx), the
    // same two components, rendered inside the navbar and footer.
    errorComponent: RouteErrorPage,
    notFoundComponent: NotFoundPage,
})

function RootComponent() {
    const { user } = Route.useLoaderData();
    // The rendered route's path, not useLocation(): the location changes as
    // soon as a navigation starts, before the new page has loaded, so the
    // navbar would vanish from the old page early.
    const pathname = useMatches({ select: (matches) => matches.at(-1)?.pathname ?? "" });
    // Routes that supply their own chrome and must not get the site Navbar on
    // top of it. /admin has the sidebar shell; /checkout has its own header
    const isBareShell =
        pathname.startsWith("/admin") || pathname.startsWith("/checkout");

    return (
        <>
            <NavigationProgress />
            <div className="flex min-h-svh flex-col">
                {!isBareShell && <Navbar user={user}/>}
                <main className="flex-1">
                    <Outlet />
                </main>
                {!isBareShell && <Footer />}
            </div>
            {/* Devtools disabled to prevent potential overlay intercepting clicks */}
            {null}
        </>
    )
}

function RootDocument({ children }: { children: ReactNode }) {
    return (
        <html lang="en">
            <head><HeadContent /></head>
            <body>
                {children}
                <Scripts />
            </body>
        </html>
    )
}