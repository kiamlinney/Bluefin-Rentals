import { Link } from "@tanstack/react-router";
import type { CSSProperties, ReactNode } from "react";
import { CONTACT_PHONE, CONTACT_SMS_HREF } from "@/lib/business.ts";

// The page shown when a page can't load: a link that goes nowhere (404), or
// something that broke while loading (500). Both share the rear-view mirror,
// which draws itself in as the page opens (the error-draw and error-pop
// classes in index.css). Never show a guest the raw error message.

// The mirror's outline, which also clips the road scene inside it.
const MIRROR =
    "M100 73.5 C 124 73.5, 148 75, 166 78 C 180 80, 186 92, 184 104 C 182 120, 172 132, 156 132 H44 C 28 132, 18 120, 16 104 C 14 92, 20 80, 34 78 C 52 75, 76 73.5, 100 73.5 Z";

// A line that draws itself, starting after `delay` seconds and taking `duration`.
function timing(delay: number, duration?: number): CSSProperties {
    return { "--delay": `${delay}s`, ...(duration ? { "--dur": `${duration}s` } : {}) } as CSSProperties;
}

function RearViewMirror() {
    return (
        <svg
            viewBox="10 34 180 104"
            className="w-56 text-brand sm:w-64"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
        >
            <defs>
                <clipPath id="error-mirror-glass"><path d={MIRROR} /></clipPath>
            </defs>
            {/* windscreen mount and stalk */}
            <rect className="error-draw" x="86" y="40" width="28" height="8" rx="3" strokeWidth="2.25" pathLength={1} style={timing(0, 0.4)} />
            <path className="error-draw" d="M100 48 V73" strokeWidth="3" pathLength={1} style={timing(0.3, 0.3)} />
            {/* the mirror */}
            <path className="error-draw" d={MIRROR} strokeWidth="3" pathLength={1} style={timing(0.55, 1.1)} />
            {/* the road behind you */}
            <g clipPath="url(#error-mirror-glass)" strokeWidth="2.25">
                <path className="error-draw" d="M24 104 H176" pathLength={1} style={timing(1.6, 0.45)} />
                <path className="error-draw" d="M62 130 C 82 117, 98 112, 97 104" pathLength={1} style={timing(1.85, 0.5)} />
                <path className="error-draw" d="M138 130 C 124 117, 108 110, 103 104" pathLength={1} style={timing(1.85, 0.5)} />
                <path className="error-draw" d="M100 125 L100 120 M100 115 L100 112 M100 109 L100 107" strokeWidth="1.5" pathLength={1} style={timing(2.2, 0.3)} />
                <path className="error-pop" d="M56 104 V90 M51 96 L56 91 L61 96 M51 101 L56 96 L61 101" style={timing(2.35)} />
                <path className="error-pop" d="M72 104 V86 M67 92 L72 87 L77 92 M67 99 L72 94 L77 99" style={timing(2.45)} />
                <path className="error-pop" d="M126 104 V87 M121 93 L126 88 L131 93 M121 100 L126 95 L131 100" style={timing(2.55)} />
                <path className="error-pop" d="M142 104 V92 M137 98 L142 93 L147 98" style={timing(2.65)} />
            </g>
        </svg>
    );
}

function ErrorLayout({ title, children }: { title: string; children: ReactNode }) {
    return (
        <div className="flex min-h-[70svh] items-center justify-center px-4 py-16 sm:py-24">
            <div className="flex max-w-md flex-col items-center text-center">
                <RearViewMirror />
                <h1 className="mt-10 text-4xl font-normal tracking-tight text-balance text-ink sm:text-5xl">
                    {title}
                </h1>
                {children}
            </div>
        </div>
    );
}

export function NotFoundPage() {
    return (
        <ErrorLayout title="Let’s head back">
            <p className="mt-4 text-pretty text-muted">
                The link may have been mistyped, or the page has moved.
            </p>
            <Link to="/" className="secondary-button m-0 mt-8 font-semibold">
                Back to the homepage
            </Link>
        </ErrorLayout>
    );
}

// /403: a signed-in guest who opened an owners' page (admin.tsx sends them here).
export function ForbiddenPage() {
    return (
        <ErrorLayout title="This page is for our team">
            <p className="mt-4 text-pretty text-muted">
                You’re signed in, but only the Bluefin owners can open this page.
            </p>
            <Link to="/" className="secondary-button m-0 mt-8 font-semibold">
                Back to the homepage
            </Link>
            <Link to="/trips" className="mt-4 text-sm text-ink underline underline-offset-2">
                Your trips
            </Link>
        </ErrorLayout>
    );
}

export function RouteErrorPage({ error }: { error: unknown }) {
    // For us, in the browser console; the guest sees our wording only.
    console.error(error);
    return (
        <ErrorLayout title="Something went wrong on our end">
            <p className="mt-4 text-pretty text-muted">
                Try again in a moment. If it keeps happening, text us at{" "}
                <a href={CONTACT_SMS_HREF} className="whitespace-nowrap text-ink underline underline-offset-2">
                    {CONTACT_PHONE}
                </a>
                .
            </p>
            {/* A full reload rather than a router retry: it re-runs the server
                render, and works even when the router itself is what failed. */}
            <button type="button" onClick={() => window.location.reload()} className="secondary-button m-0 mt-8 font-semibold">
                Try again
            </button>
            <a href="/" className="mt-4 text-sm text-ink underline underline-offset-2">
                Back to the homepage
            </a>
            {import.meta.env.DEV && error instanceof Error && (
                <pre className="mt-8 max-w-full overflow-x-auto rounded-lg bg-subtle p-3 text-left text-xs text-muted">
                    {error.message}
                </pre>
            )}
        </ErrorLayout>
    );
}
