// The spec line on a car card (carSpecs), against the features the way they're
// stored on our listings.

import { describe, expect, it } from 'vitest'
import { carSpecs } from '../src/lib/car-specs'

const car = (over: Partial<Parameters<typeof carSpecs>[0]> = {}) => ({
    num_seats: 5,
    fuel_type: 'Gas',
    mpg: 28,
    features: { Safety: ['Backup camera', 'Brake assist'] },
    ...over,
})

describe('carSpecs', () => {
    it('gives seats and mileage for an everyday car', () => {
        expect(carSpecs(car())).toEqual(['5 seats', '28 MPG'])
    })

    it('calls out all-wheel drive, a hybrid and snow tires', () => {
        expect(carSpecs(car({ features: { Safety: ['All-wheel drive', 'Backup camera'] } }))).toEqual(['5 seats', 'AWD', '28 MPG'])
        expect(carSpecs(car({ fuel_type: 'Hybrid', mpg: 50 }))).toEqual(['5 seats', 'Hybrid', '50 MPG'])
        expect(carSpecs(car({ features: { Safety: ['Snow tires'], 'Additional features': ['Heated seats'] } })))
            .toEqual(['5 seats', 'Snow tires', '28 MPG'])
    })

    it('leaves off what the listing doesn’t say', () => {
        expect(carSpecs(car({ num_seats: null, mpg: null, features: null }))).toEqual([])
        expect(carSpecs(car({ features: ['All-wheel drive'] }))).toEqual(['5 seats', '28 MPG'])
    })
})
