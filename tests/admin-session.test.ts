import { afterEach, describe, expect, it, vi } from 'vitest'
import { adminLayoutShown, forgetAdmin, rememberAdmin, rememberedAdmin } from '../src/lib/admin-session'

// The admin layout reuses its "is this an owner?" answer in the browser on a
// page change inside /admin and on a preload (which the click re-checks).
// Entering /admin, the server and a sign-out must all check afresh.

const owner = { id: 'u1', email: 'o@example.com', full_name: 'Owner', is_admin: true }

afterEach(() => {
    forgetAdmin()
    adminLayoutShown(false)
    vi.unstubAllGlobals()
})

describe('admin session check', () => {
    it('is reused on a page change inside /admin and on a hover preload, never on entering', () => {
        vi.stubGlobal('window', {})
        rememberAdmin(owner)
        expect(rememberedAdmin('stay')).toEqual(owner)
        expect(rememberedAdmin('preload')).toEqual(owner)
        expect(rememberedAdmin('enter')).toBeNull()
    })

    it('is reused while the admin layout is on screen, where a preload can say "enter"', () => {
        vi.stubGlobal('window', {})
        rememberAdmin(owner)
        adminLayoutShown(true)
        expect(rememberedAdmin('enter')).toEqual(owner)
        adminLayoutShown(false)
        expect(rememberedAdmin('enter')).toBeNull()
    })

    it('is forgotten on sign-out', () => {
        vi.stubGlobal('window', {})
        rememberAdmin(owner)
        forgetAdmin()
        expect(rememberedAdmin('stay')).toBeNull()
    })

    it('is never kept on the server, where one process serves everyone', () => {
        rememberAdmin(owner)
        expect(rememberedAdmin('stay')).toBeNull()
    })
})
