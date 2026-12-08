// Who sent the current request, for the electronic signature record
// (rental-agreement.server.ts). Railway sits behind a proxy, so the address
// comes from X-Forwarded-For. Never throws: a signature isn't refused for want
// of an IP.

import { getRequestHeader, getRequestIP } from '@tanstack/react-start/server'

export function requestMeta(): { ip: string | null; userAgent: string | null } {
    try {
        return {
            ip: getRequestIP({ xForwardedFor: true }) ?? null,
            userAgent: getRequestHeader('user-agent')?.slice(0, 500) ?? null,
        }
    } catch {
        return { ip: null, userAgent: null }
    }
}
