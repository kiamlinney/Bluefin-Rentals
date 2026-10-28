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