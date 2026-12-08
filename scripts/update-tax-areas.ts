// Refreshes the local sales tax areas the site taxes by, from the Minnesota
// Department of Revenue's own map data.
//
//   npm run tax-areas
//
// Run it when the Department publishes a new quarter (about a month before it
// starts: the 2027 Q1 layer was out on 2026-11-30) and commit the two files it
// writes. `npm test` fails once the newest quarter in them has ended
// (tests/tax-areas.test.ts), so a stale snapshot can't be deployed unnoticed.
//
// ── Where the data comes from ────────────────────────────────────────────────
// The Department publishes each quarter's "Local General Sales and Use Tax
// Areas" as an ArcGIS layer, owned by its own account (karl.hahn_mdor), named
// locgnrl_sales_usetax_areas_<YYYY>Q<n>. Each area is a polygon carrying every
// local rate that applies inside it (city, county, transit, Metro Area), and the
// state rate. It's the data behind the Department's Sales Tax Rate Map, and the
// layer the Minnesota Geospatial Commons lists for these boundaries.
//
// Only the areas around the home base are kept: a box covering the delivery
// radius plus a margin, which also holds every listed pickup (MSP, the Grand
// Hotel). Polygons are clipped to the box. tests/tax-areas.test.ts checks the box
// still covers the delivery radius.
//
// It writes:
//   src/lib/tax-areas.generated.ts               the rates, per quarter (browser and server)
//   src/lib/tax-area-shapes.generated.server.ts  the polygons (server only: ~60 KB a quarter)

import { writeFileSync } from 'node:fs'
import { DELIVERY_RADIUS_MILES, HOME_BASE } from '../src/lib/pickup.ts'

const SERVICES = 'https://services9.arcgis.com/LLh6i97mwBitl1k5/arcgis/rest/services'
const MARGIN_MILES = 1

// Degrees per mile at the home base's latitude.
const LAT_PER_MILE = 1 / 69.05
const LNG_PER_MILE = 1 / (69.17 * Math.cos(HOME_BASE.lat * Math.PI / 180))
const reach = DELIVERY_RADIUS_MILES + MARGIN_MILES
const BOX = {
    west: round6(HOME_BASE.lng - reach * LNG_PER_MILE),
    south: round6(HOME_BASE.lat - reach * LAT_PER_MILE),
    east: round6(HOME_BASE.lng + reach * LNG_PER_MILE),
    north: round6(HOME_BASE.lat + reach * LAT_PER_MILE),
}

function round6(n: number) {
    return Math.round(n * 1e6) / 1e6
}

type Quarter = { quarter: string; startsOn: string; endsOn: string }

function quarterOf(date: Date): Quarter {
    const year = date.getUTCFullYear()
    const q = Math.floor(date.getUTCMonth() / 3) + 1
    return quarterFrom(year, q)
}

function quarterFrom(year: number, q: number): Quarter {
    const startMonth = (q - 1) * 3 + 1
    const endMonth = startMonth + 2
    const lastDay = new Date(Date.UTC(year, endMonth, 0)).getUTCDate()
    const pad = (n: number) => String(n).padStart(2, '0')
    return {
        quarter: `${year}Q${q}`,
        startsOn: `${year}-${pad(startMonth)}-01`,
        endsOn: `${year}-${pad(endMonth)}-${pad(lastDay)}`,
    }
}

function nextQuarter(q: Quarter): Quarter {
    const [year, n] = q.quarter.split('Q').map(Number) as [number, number]
    return n === 4 ? quarterFrom(year + 1, 1) : quarterFrom(year, n + 1)
}

async function getJson(url: string): Promise<any> {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`${response.status} from ${url}`)
    return response.json()
}

// "0.5%" → 0.005, exactly to six places.
function percent(value: unknown): number {
    const match = /^([\d.]+)%$/.exec(String(value ?? '').trim())
    if (!match) throw new Error(`Not a percentage: ${JSON.stringify(value)}`)
    return round6(Number(match[1]) / 100)
}

function slug(text: string): string {
    return text.toLowerCase().replace(/\./g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

type Point = [number, number]

// Sutherland–Hodgman against the box. A ring clipped this way can pick up
// edges along the box's sides, which is harmless for point-in-polygon inside it.
function clipRing(ring: Point[]): Point[] {
    const edges: [(p: Point) => boolean, (a: Point, b: Point) => Point][] = [
        [p => p[0] >= BOX.west, (a, b) => atX(a, b, BOX.west)],
        [p => p[0] <= BOX.east, (a, b) => atX(a, b, BOX.east)],
        [p => p[1] >= BOX.south, (a, b) => atY(a, b, BOX.south)],
        [p => p[1] <= BOX.north, (a, b) => atY(a, b, BOX.north)],
    ]
    let out = ring
    for (const [inside, cross] of edges) {
        const input = out
        out = []
        for (let i = 0; i < input.length; i++) {
            const current = input[i]!
            const previous = input[(i + input.length - 1) % input.length]!
            if (inside(current)) {
                if (!inside(previous)) out.push(cross(previous, current))
                out.push(current)
            } else if (inside(previous)) {
                out.push(cross(previous, current))
            }
        }
        if (out.length === 0) break
    }
    return out.map(([x, y]) => [round6(x), round6(y)])
}

function atX(a: Point, b: Point, x: number): Point {
    return [x, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])]
}

function atY(a: Point, b: Point, y: number): Point {
    return [a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]), y]
}

type LocalRate = { id: string; label: string; rate: number }
type Area = { id: string; name: string; county: string; local: LocalRate[]; rings: number[][] }

const RATE_FIELDS = [
    ['CityFrmal', 'LabelCity'],
    ['CtyFrmal', 'LabelCty'],
    ['Spec01Frmal', 'LabelSpec01'],
    ['Spec02Frmal', 'LabelSpec02'],
    ['Spec03Frmal', 'LabelSpec03'],
    ['Spec04Frmal', 'LabelSpec04'],
] as const

async function fetchQuarter(q: Quarter): Promise<{ service: string; stateRate: number; areas: Area[] } | null> {
    const service = `${SERVICES}/locgnrl_sales_usetax_areas_${q.quarter}/FeatureServer`
    const info = await getJson(`${service}?f=json`)
    if (info.error || !Array.isArray(info.layers) || info.layers.length === 0) return null
    const layer = `${service}/${info.layers[0].id}`

    const params = new URLSearchParams({
        geometry: `${BOX.west},${BOX.south},${BOX.east},${BOX.north}`,
        geometryType: 'esriGeometryEnvelope',
        inSR: '4326',
        spatialRel: 'esriSpatialRelIntersects',
        outFields: '*',
        returnGeometry: 'true',
        outSR: '4326',
        geometryPrecision: '6',
        // About a metre. Fine enough that an address on a boundary street lands
        // on the right side; the clipped result is ~60 KB.
        maxAllowableOffset: '0.00001',
        f: 'json',
    })
    const data = await getJson(`${layer}/query?${params}`)
    if (data.error) throw new Error(`${q.quarter}: ${JSON.stringify(data.error)}`)
    if (data.exceededTransferLimit) throw new Error(`${q.quarter}: more areas than one page holds`)

    let stateRate: number | null = null
    const byId = new Map<string, Area>()
    for (const feature of data.features as any[]) {
        const a = feature.attributes
        const state = percent(a.StFrmal)
        if (stateRate !== null && state !== stateRate) throw new Error(`${q.quarter}: two state rates`)
        stateRate = state

        const name = String(a.NameLabel)
        const local: LocalRate[] = []
        for (const [rateField, labelField] of RATE_FIELDS) {
            if (!a[rateField]) continue
            // Bloomington's city row has no label in 2026 Q4.
            const label = a[labelField] ? String(a[labelField]) : `${name} City`
            local.push({ id: slug(label), label, rate: percent(a[rateField]) })
        }
        const total = round6(state + local.reduce((sum, r) => sum + r.rate, 0))
        if (total !== percent(a.TotalFrmal)) {
            throw new Error(`${q.quarter} ${name}: rates add to ${total}, the layer says ${a.TotalFrmal}`)
        }

        const rings = (feature.geometry?.rings ?? [])
            .map((ring: Point[]) => clipRing(ring))
            .filter((ring: Point[]) => ring.length >= 3)
            .map((ring: Point[]) => ring.flat())
        if (rings.length === 0) continue

        // One area can come as several features; the same name with different
        // rates (a city split across counties) gets the county in its id.
        let id = slug(name)
        const existing = byId.get(id)
        if (existing && JSON.stringify(existing.local) !== JSON.stringify(local)) id = slug(`${name} ${a.CountyName}`)
        const area = byId.get(id) ?? { id, name, county: String(a.CountyName), local, rings: [] }
        area.rings.push(...rings)
        byId.set(id, area)
    }
    if (stateRate === null) throw new Error(`${q.quarter}: no areas in the box`)
    const areas = [...byId.values()].sort((x, y) => x.id.localeCompare(y.id))
    return { service: layer, stateRate, areas }
}

const today = new Date()
const wanted = [quarterOf(today), nextQuarter(quarterOf(today))]
const quarters: (Quarter & { service: string; stateRate: number; areas: Area[] })[] = []
for (const q of wanted) {
    const result = await fetchQuarter(q)
    if (!result) {
        console.log(`${q.quarter}: not published yet`)
        continue
    }
    console.log(`${q.quarter}: ${result.areas.length} areas, ${result.areas.reduce((n, a) => n + a.rings.reduce((m, r) => m + r.length / 2, 0), 0)} points`)
    quarters.push({ ...q, ...result })
}
if (quarters.length === 0) throw new Error('No quarter found; has the layer name changed?')

const fetchedOn = today.toISOString().slice(0, 10)
const header = (what: string) => `// GENERATED by scripts/update-tax-areas.ts on ${fetchedOn}. Don't edit: run
// \`npm run tax-areas\` again. ${what}
// Source: the Minnesota Department of Revenue's Local General Sales and Use Tax
// Areas, one ArcGIS layer per quarter (listed below).
`

const rates = quarters.map(q => ({
    quarter: q.quarter,
    startsOn: q.startsOn,
    endsOn: q.endsOn,
    source: q.service,
    stateRate: q.stateRate,
    areas: q.areas.map(({ rings: _rings, ...area }) => area),
}))

writeFileSync('src/lib/tax-areas.generated.ts', `${header('The rates of every local sales tax area within reach of the home base.')}
export type TaxAreaRates = {
    id: string
    name: string
    county: string
    /** Local rates only; the state rate is the quarter's stateRate. */
    local: { id: string; label: string; rate: number }[]
}

export type TaxAreaQuarter = {
    quarter: string
    startsOn: string
    endsOn: string
    source: string
    stateRate: number
    areas: TaxAreaRates[]
}

/** The box the areas were clipped to (deliveries reach ${DELIVERY_RADIUS_MILES} miles; ${MARGIN_MILES} mile margin). */
export const TAX_AREA_BOX = ${JSON.stringify(BOX)}

export const TAX_AREA_QUARTERS: TaxAreaQuarter[] = [
${rates.map(({ areas, ...q }) => `    {
        ...${JSON.stringify(q)},
        areas: [
${areas.map(a => `            ${JSON.stringify(a)},`).join('\n')}
        ],
    },`).join('\n')}
]
`)

const shapes = Object.fromEntries(quarters.map(q => [q.quarter, Object.fromEntries(q.areas.map(a => [a.id, a.rings]))]))
writeFileSync('src/lib/tax-area-shapes.generated.server.ts', `${header('Each area\'s polygons, as flat [lng, lat, lng, lat, …] rings.')}
export const TAX_AREA_SHAPES: Record<string, Record<string, number[][]>> = ${JSON.stringify(shapes)}
`)

console.log('Wrote src/lib/tax-areas.generated.ts and src/lib/tax-area-shapes.generated.server.ts')
