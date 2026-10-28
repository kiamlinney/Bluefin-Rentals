// A car link someone edited or that has gone stale (/fleet/jeep-cherokee-2018-99)
// is a missing page, so it gets the 404 page ("Let's head back"), not "Something
// went wrong on our end" with a 500. getCarById used to throw a plain Error for
// a car that doesn't exist. e2e/smoke.spec.ts checks the page itself.

import { describe, expect, it } from 'vitest'
import { isNotFound } from '@tanstack/react-router'
import { world, CAR } from './fixtures'
import { getCarById } from '../src/lib/db'

const NOW = '2026-10-10T17:00:00Z'

describe('getCarById', () => {
    it('returns a car that exists', async () => {
        world(NOW)
        const car = await getCarById({ data: String(CAR) })
        expect(car.id).toBe(CAR)
    })

    it('throws notFound for a car that does not exist', async () => {
        world(NOW)
        const error = await getCarById({ data: '99' }).catch(e => e)
        expect(isNotFound(error)).toBe(true)
    })
})
