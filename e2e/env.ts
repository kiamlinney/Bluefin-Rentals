// The environment the browser tests run the site with. Shared by the server
// script (e2e/server.ts), the Playwright config and the specs, so all three
// agree on which database and which Stripe account they're talking to.
//
// Nothing here comes from `.env`. That file holds the dev setup (shared
// database, real Gmail), and a test run must never reach either.
//
// - Supabase: the local stack in e2e/supabase, read from `supabase status`.
//   Its keys are the CLI's public demo keys, the same on every machine.
// - Stripe: `.env.e2e` (git-ignored), holding the e2e sandbox's test keys.
//   Without it, placeholders stand in: the smoke suite never reaches Stripe,
//   and the checkout suite refuses to run.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse } from 'dotenv'
import ts from 'typescript'

export const ROOT = fileURLToPath(new URL('..', import.meta.url))
export const E2E_PORT = 4173
export const E2E_ORIGIN = `http://localhost:${E2E_PORT}`

const PLACEHOLDER_SECRET = 'sk_test_placeholder'
const PLACEHOLDER_PUBLISHABLE = 'pk_test_placeholder'

export type LocalSupabase = { url: string; anonKey: string; serviceRoleKey: string }

export function localSupabase(): LocalSupabase {
    let out: string
    try {
        out = execFileSync('npx', ['supabase', 'status', '--workdir', 'e2e', '-o', 'env'], {
            cwd: ROOT,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        })
    } catch {
        throw new Error(
            'The local test database is not running. Start Docker, then run: npx supabase start --workdir e2e',
        )
    }
    const status = parse(out)
    const url = status.API_URL
    const anonKey = status.ANON_KEY
    const serviceRoleKey = status.SERVICE_ROLE_KEY
    if (!url || !anonKey || !serviceRoleKey) {
        throw new Error('`supabase status` gave no API_URL / ANON_KEY / SERVICE_ROLE_KEY')
    }
    return { url, anonKey, serviceRoleKey }
}

export type E2eStripe = { secretKey: string; publishableKey: string; real: boolean }

export function e2eStripe(): E2eStripe {
    const file = `${ROOT}.env.e2e`
    const values = existsSync(file) ? parse(readFileSync(file)) : {}
    const secretKey = values.E2E_STRIPE_SECRET_KEY || PLACEHOLDER_SECRET
    const publishableKey = values.E2E_STRIPE_PUBLISHABLE_KEY || PLACEHOLDER_PUBLISHABLE
    return {
        secretKey,
        publishableKey,
        real: secretKey !== PLACEHOLDER_SECRET && publishableKey !== PLACEHOLDER_PUBLISHABLE,
    }
}

// The local database must have the live schema. It's built from
// e2e/supabase/migrations, and src/lib/database.types.ts is generated from the
// live database, so comparing the two catches a migration that was run on live
// but never added here.
//
// It compares every table and view column with its type and whether it can be
// null, every enum value, and every function the API exposes with its arguments
// and return type: the parts of a schema the generated types describe. (Triggers,
// policies, constraints and function bodies aren't in the types, so no check
// built on them can see those.) It asks the running database container
// directly rather than running `supabase gen types`, which starts one more
// container (postgres-meta) and so one more image download. GitHub's runners
// share IP addresses, the image registry refuses them when they've downloaded
// too much ("toomanyrequests"), and `gen types` doesn't retry.
const DB_CONTAINER = 'supabase_db_bluefin-e2e' // supabase_db_<project_id in config.toml>

export function assertSchemaMatchesTypes() {
    const live = typesFileSchema(readFileSync(`${ROOT}src/lib/database.types.ts`, 'utf8'))
    const local = localDatabaseSchema()
    const missing = [...live].filter(name => !local.has(name))
    const extra = [...local].filter(name => !live.has(name))
    if (missing.length || extra.length) {
        throw new Error([
            'The local test database no longer matches src/lib/database.types.ts.',
            ...missing.map(name => `  in the types, not the test database: ${name}`),
            ...extra.map(name => `  in the test database, not the types: ${name}`),
            'Copy the new migration into e2e/supabase/migrations, then run:',
            '  npx supabase db reset --local --workdir e2e',
        ].join('\n'))
    }
}

function psql(sql: string): string[][] {
    const out = execFileSync(
        'docker', ['exec', DB_CONTAINER, 'psql', '-U', 'postgres', '-At', '-F', '\t', '-c', sql],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    )
    return out.split('\n').filter(Boolean).map(line => line.split('\t'))
}

// How `supabase gen types` writes a Postgres type in TypeScript. A type not
// listed comes out as `unknown` there too.
const TS_TYPE: Record<string, string> = {
    bool: 'boolean',
    int2: 'number', int4: 'number', int8: 'number', float4: 'number', float8: 'number', numeric: 'number',
    text: 'string', varchar: 'string', bpchar: 'string', citext: 'string', uuid: 'string', bytea: 'string',
    date: 'string', time: 'string', timetz: 'string', timestamp: 'string', timestamptz: 'string',
    json: 'Json', jsonb: 'Json',
    void: 'undefined',
}

// typname is pg_type's name (`int8`, `_text` for text[]); isEnum when it's one
// of our enums, which the types refer to by name.
function tsTypeFor(typname: string, isEnum: boolean): string {
    if (isEnum) return `Database["public"]["Enums"]["${typname}"]`
    if (typname.startsWith('_')) return `${tsTypeFor(typname.slice(1), false)}[]`
    return TS_TYPE[typname] ?? 'unknown'
}

function localDatabaseSchema(): Set<string> {
    const columns = psql(`
        select c.table_name, c.column_name, c.udt_name, c.data_type = 'USER-DEFINED', c.is_nullable = 'YES'
        from information_schema.columns c
        where c.table_schema = 'public'`)
    const enums = psql(`
        select t.typname, e.enumlabel
        from pg_type t
        join pg_enum e on e.enumtypid = t.oid
        join pg_namespace n on n.oid = t.typnamespace
        where n.nspname = 'public'`)
    // Trigger functions aren't callable through the API, so the types leave
    // them out. A function returning rows (setof / table) is described as
    // "rows": its row shape is checked by the tables it reads, not here.
    const functions = psql(`
        select p.proname,
               coalesce((
                   select string_agg(a.name || ': ' || t.typname || ':' || (t.typtype = 'e'), ',' order by a.name)
                   from unnest(p.proargtypes::oid[], p.proargnames[1:p.pronargs]) as a(type_oid, name)
                   join pg_type t on t.oid = a.type_oid
               ), ''),
               case when p.proretset or r.typname = 'record' then 'rows' else r.typname end,
               r.typtype = 'e'
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        join pg_type r on r.oid = p.prorettype
        where n.nspname = 'public' and r.typname <> 'trigger'`)
    return new Set([
        ...columns.map(([table, column, udt, isEnum, nullable]) => {
            const type = tsTypeFor(udt!, isEnum === 't')
            // `Json` includes null, so the generator (since the 2026-12-03
            // regeneration) writes a NOT NULL json column as NonNullable<Json>.
            if (nullable !== 't' && type === 'Json') return `column ${table}.${column}: NonNullable<Json>`
            return `column ${table}.${column}: ${type}${nullable === 't' ? ' | null' : ''}`
        }),
        ...enums.map(([type, value]) => `enum ${type}.${value}`),
        ...functions.map(([name, args, returns, returnsEnum]) => {
            const argList = args!.split(',').filter(Boolean).map(arg => {
                const [argName, typname, isEnum] = arg.split(':').map(part => part.trim())
                return `${argName}: ${tsTypeFor(typname!, isEnum === 'true')}`
            })
            const returnType = returns === 'rows' ? 'rows' : tsTypeFor(returns!, returnsEnum === 't')
            return `function ${name}(${argList.join(', ')}): ${returnType}`
        }),
    ])
}

// The same descriptions, read out of the generated types: Database.public
// .Tables and .Views (each one's Row), .Enums (each one's string literals) and
// .Functions (each one's Args and Returns).
function typesFileSchema(source: string): Set<string> {
    const file = ts.createSourceFile('database.types.ts', source, ts.ScriptTarget.Latest)
    const database = file.statements.find(
        (s): s is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(s) && s.name.text === 'Database',
    )
    if (!database) throw new Error('No `Database` type in src/lib/database.types.ts')
    // A type as written, whitespace and a leading `|` dropped, so the
    // generator's line breaks don't matter.
    const text = (node: ts.TypeNode | undefined) =>
        (node?.getText(file) ?? 'unknown').replace(/\s+/g, ' ').replace(/^\| /, '').trim()
    const pub = members(members(database.type).get('public'))
    const names = new Set<string>()
    for (const section of ['Tables', 'Views']) {
        for (const [table, shape] of members(pub.get(section))) {
            for (const [column, type] of members(members(shape).get('Row'))) {
                names.add(`column ${table}.${column}: ${text(type)}`)
            }
        }
    }
    for (const [type, union] of members(pub.get('Enums'))) {
        const literals = union && ts.isUnionTypeNode(union) ? union.types : union ? [union] : []
        for (const literal of literals) {
            if (ts.isLiteralTypeNode(literal) && ts.isStringLiteral(literal.literal)) {
                names.add(`enum ${type}.${literal.literal.text}`)
            }
        }
    }
    for (const [name, shape] of members(pub.get('Functions'))) {
        const fn = members(shape)
        const args = [...members(fn.get('Args'))]
            .map(([argName, type]) => `${argName}: ${text(type)}`)
            .sort()
        const returns = fn.get('Returns')
        const returnType = returns && ts.isArrayTypeNode(returns) && ts.isTypeLiteralNode(returns.elementType)
            ? 'rows'
            : text(returns)
        names.add(`function ${name}(${args.join(', ')}): ${returnType}`)
    }
    return names
}

// A type literal's properties by name. Anything else (`[_ in never]: never` for
// an empty section) has none.
function members(node: ts.TypeNode | undefined): Map<string, ts.TypeNode | undefined> {
    const result = new Map<string, ts.TypeNode | undefined>()
    if (!node || !ts.isTypeLiteralNode(node)) return result
    for (const member of node.members) {
        if (ts.isPropertySignature(member) && member.name && (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name))) {
            result.set(member.name.text, member.type)
        }
    }
    return result
}

// Refuses anything that could touch production: a database that isn't on this
// machine, or a Stripe key that isn't a test key.
export function assertSafe(supabase: LocalSupabase, stripe: E2eStripe) {
    const host = new URL(supabase.url).hostname
    if (host !== '127.0.0.1' && host !== 'localhost') {
        throw new Error(`Refusing to run browser tests against a non-local database: ${supabase.url}`)
    }
    if (!stripe.secretKey.startsWith('sk_test_') && !stripe.secretKey.startsWith('rk_test_')) {
        throw new Error('Refusing to run browser tests: E2E_STRIPE_SECRET_KEY is not a test key')
    }
    if (!stripe.publishableKey.startsWith('pk_test_')) {
        throw new Error('Refusing to run browser tests: E2E_STRIPE_PUBLISHABLE_KEY is not a test key')
    }
}

// Every variable the app reads (CLAUDE.md, "Environment variables"), set
// explicitly. Real environment variables beat both Vite's `.env` loading at
// build time and srvx's at run time, so nothing from `.env` leaks in.
export function serverEnv(
    supabase: LocalSupabase,
    stripe: E2eStripe,
    webhookSecret: string,
): Record<string, string> {
    return {
        VITE_SUPABASE_URL: supabase.url,
        VITE_SUPABASE_ANON_KEY: supabase.anonKey,
        SUPABASE_URL: supabase.url,
        SUPABASE_SERVICE_ROLE_KEY: supabase.serviceRoleKey,
        VITE_STRIPE_PUBLISHABLE_KEY: stripe.publishableKey,
        STRIPE_SECRET_KEY: stripe.secretKey,
        STRIPE_WEBHOOK_SECRET: webhookSecret,
        STRIPE_IDENTITY_RESTRICTED_KEY: '',
        // Empty, so sendEmail throws and every email is skipped. The notify
        // functions never throw, so a checkout carries on without them.
        GMAIL_CLIENT_ID: '',
        GMAIL_CLIENT_SECRET: '',
        GMAIL_REFRESH_TOKEN: '',
        MAPBOX_TOKEN: '',
        ADMIN_NOTIFICATION_EMAIL: 'owners@e2e.invalid',
        SITE_URL: E2E_ORIGIN,
        VITE_SITE_URL: E2E_ORIGIN,
        CRON_SECRET: 'e2e-cron-secret',
        VITE_ALLOW_INDEXING: 'false',
        VITE_BOOKINGS_PAUSED: 'false',
        PORT: String(E2E_PORT),
    }
}
