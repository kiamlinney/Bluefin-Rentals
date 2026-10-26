// The short spec line on a car card ("5 seats · AWD · 28 MPG"): the few facts
// that tell our cars apart when choosing one. Seats first, then what matters
// for a Minnesota trip (all-wheel drive, snow tires) or for the fuel bill
// (hybrid), then mileage. Read from the car's own row, so a fact missing there
// is simply left off. Spelled the way the car page's spec chips spell them.

import type { Car } from '../types'

// `cars.features` is { [group]: string[] }, as entered for each listing.
function hasFeature(car: Pick<Car, 'features'>, name: string): boolean {
    const features = car.features
    if (!features || typeof features !== 'object' || Array.isArray(features)) return false
    return Object.values(features).some(list => Array.isArray(list) && list.includes(name))
}

export function carSpecs(car: Pick<Car, 'num_seats' | 'fuel_type' | 'mpg' | 'features'>): string[] {
    const specs: string[] = []
    if (car.num_seats) specs.push(`${car.num_seats} seats`)
    if (hasFeature(car, 'All-wheel drive')) specs.push('AWD')
    if (car.fuel_type === 'Hybrid') specs.push('Hybrid')
    if (hasFeature(car, 'Snow tires')) specs.push('Snow tires')
    if (car.mpg) specs.push(`${car.mpg} MPG`)
    return specs
}
