// TanStack Start's own setup file, found by name. Its only job here: time every
// server function and log the slow ones (src/lib/slow-requests.ts). The
// timing runs on the server only, so it measures the work, not the network.

import { createMiddleware, createStart } from '@tanstack/react-start'
import { timed } from './lib/slow-requests'

const logSlowServerFns = createMiddleware({ type: 'function' })
    .server(({ next, serverFnMeta }) => timed(serverFnMeta, () => next()))

export const startInstance = createStart(() => ({
    functionMiddleware: [logSlowServerFns],
}))
