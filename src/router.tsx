import { createRouter as createTanStackRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'
import { NotFoundPage, RouteErrorPage } from './components/ErrorPage'

export function getRouter() {
    return createTanStackRouter({
        routeTree,
        defaultPreload: 'intent',
        // Every route without its own: a page that throws shows ours, inside the
        // site's layout, rather than TanStack's bare "Something went wrong!"
        // with the raw message.
        defaultErrorComponent: RouteErrorPage,
        defaultNotFoundComponent: NotFoundPage,
        // `await router.invalidate()` waits for the fresh data. The default
        // ('background') resolves at once and reloads behind it, so a form that
        // reset itself after awaiting showed the old state for a moment, then
        // the new one (Liam saw it on Approve, 2026-12-04, even after the
        // reset had been moved after the await). It also means a return to a
        // cached page waits for its loader rather than flashing stale data.
        defaultStaleReloadMode: 'blocking',
        // A page loaded in the last 5 seconds counts as fresh. This is what
        // lets a click use the data its hover just preloaded. With the default
        // (0) a click counted the preload as stale, and with 'blocking' above
        // it loaded the whole page again and waited: every hovered link
        // loaded twice, and the preload saved nothing (found by the speed
        // check, 2026-12-09). Changes still show at once: every action calls
        // router.invalidate(), which reloads whatever its age.
        defaultStaleTime: 5_000,
        context: {
            user: null,
        },
        scrollRestoration: true,
    })
}

declare module '@tanstack/react-router' {
    interface Register {
        router: ReturnType<typeof getRouter>
    }
}