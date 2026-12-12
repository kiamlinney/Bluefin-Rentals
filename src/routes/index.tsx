import { createFileRoute, Link } from '@tanstack/react-router'
import { ArrowDown, MapPin, MessageCircle, MoveUpRight, ReceiptText } from "lucide-react"
import { SearchBar } from '@/components/SearchBar'
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CarCard from "@/components/CarCard.tsx";
import { Stars } from '@/components/reviews/Stars'
import { getFeaturedCars, getReviews } from "@/lib/db.ts";
import { absoluteUrl } from '@/lib/site'
import { businessJsonLd, CONTACT_PHONE, CONTACT_SMS_HREF, DAILY_HOURS, HOSTS, seoMeta } from '@/lib/business'
import { DELIVERY_FEE, DELIVERY_RADIUS_MILES, HOME_BASE, LISTED_PICKUP_FEE } from '@/lib/pickup'
import { formatDepositAmount } from '@/lib/deposit'
import { MIN_DRIVER_AGE_YEARS } from '@/lib/additional-drivers'
import { formatAverage, ratingsByCar, summarizeRatings } from '@/lib/reviews'
import {
    DEPOSIT_PLACED_PHRASE,
    DEPOSIT_RELEASED_PHRASE,
    discountSummary,
    EXAMPLE_TRIP_DAYS,
    FEATURED_WINDOW_DAYS,
    featuredReviews,
    LEAD_TIME_PHRASE,
    lowerFirst,
    SAME_DAY_PERCENT,
} from '@/lib/homepage'
import type { PublicReview } from '@/types'
import { cn } from '@/lib/utils'
import { NAV_HEIGHT } from '@/lib/layout'

export const Route = createFileRoute('/')({
    head: () => ({
        meta: seoMeta({
            title: 'Bluefin Rentals | Car Rental in Saint Paul & Minneapolis, MN',
            description:
                'Rent a car in Saint Paul and Minneapolis without the middleman. Book online in minutes, pick up locally or get it delivered. No booking fees.',
            path: '/',
        }),
        links: [{ rel: 'canonical', href: absoluteUrl('/') }],
        scripts: [
            {
                type: 'application/ld+json',
                children: JSON.stringify(businessJsonLd()),
            },
        ],
    }),
    loader: async () => {
        // Reviews only feed the hosts section, so a failed read hides them
        // rather than taking the homepage down.
        const [featuredCars, reviews] = await Promise.all([
            getFeaturedCars(),
            getReviews({ data: {} }).catch(() => [] as PublicReview[]),
        ])
        return { featuredCars, reviews }
    },
    component: Home,
})

// The sheet's top corners: rounded-t-3xl while it rides over the video, flat
// once docked under the navbar (see the scroll effect in Home).
const SHEET_RADIUS_PX = 22
const SHEET_DOCK_PX = 160
// How long the search bar takes to slide up for its calendar. Quick, because
// the calendar waits for it.
const LIFT_MS = 200

// The hero video. Phones get their own (v3 is v2-mobile with 46px cropped off
// the right, which puts the road down the middle; object-position would have
// moved the landscape desktop still too). PHONE_HERO is the one breakpoint for
// the phone video and its still, so they always agree.
const HERO_VIDEO_BASE = 'https://fmueikfpthimanfrituz.supabase.co/storage/v1/object/public/background-videos'
const PHONE_HERO_VIDEO = `${HERO_VIDEO_BASE}/background-v3-mobile.mp4`
const DESKTOP_HERO_VIDEO = `${HERO_VIDEO_BASE}/background-v2.mp4`
const PHONE_HERO = '(max-width: 640px)'

// The "How it works" link. scrollIntoView rather than a bare #hash jump so it
// can animate, and so the sheet's scroll-mt-16 keeps it clear of the navbar.
function scrollToContent(event: React.MouseEvent<HTMLAnchorElement>) {
    const target = document.getElementById('home-content')
    if (!target) return
    event.preventDefault()
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' })
}

function Home() {
    const { featuredCars, reviews } = Route.useLoaderData()
    const [showBar, setShowBar] = useState(false)
    const videoRef = useRef<HTMLVideoElement>(null)

    // The closing "Pick your dates": back up to the hero, then the search bar
    // opens there, so the visitor sees it grow out of "Book Now". It waits for
    // the scroll to arrive rather than opening at the start. Watched frame by
    // frame because Safari has no scrollend event; the timeout opens it anyway
    // if the scroll is interrupted (a finger on the screen) and never lands.
    const pickDatesFrame = useRef(0)
    useEffect(() => () => cancelAnimationFrame(pickDatesFrame.current), [])
    const pickDates = useCallback(() => {
        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        cancelAnimationFrame(pickDatesFrame.current)
        if (reduceMotion || window.scrollY <= 1) {
            window.scrollTo({ top: 0 })
            setShowBar(true)
            return
        }
        const giveUpAt = performance.now() + 2000
        const waitForTop = () => {
            if (window.scrollY <= 1 || performance.now() > giveUpAt) {
                setShowBar(true)
                return
            }
            pickDatesFrame.current = requestAnimationFrame(waitForTop)
        }
        window.scrollTo({ top: 0, behavior: 'smooth' })
        pickDatesFrame.current = requestAnimationFrame(waitForTop)
    }, [])

    // The hero centres its copy, which leaves the search bar mid-screen, and
    // the two-month calendar under it needs ~440px, more than a laptop has
    // left below. So when the calendar wouldn't fit, the bar slides up first,
    // by just what's missing (at most to just under the navbar), and the
    // calendar appears under it once it stops. A screen with room doesn't move.
    // The headline fades only if the slide would take it under the navbar.
    // Phones skip this: their calendar is a bottom sheet.
    const [lift, setLift] = useState(0)
    const [copyHidden, setCopyHidden] = useState(false)
    const liftRef = useRef<HTMLDivElement>(null)
    const barWrapRef = useRef<HTMLDivElement>(null)
    const makeRoomForCalendar = useCallback((roomNeeded: number): Promise<void> | void => {
        const bar = barWrapRef.current
        const lifted = liftRef.current
        if (!bar || !lifted) return
        // Where things rest, even if they're still sliding back from a moment
        // ago: the current offset is read off the transform and added back.
        const transform = getComputedStyle(lifted).transform
        const offset = transform && transform !== 'none' ? new DOMMatrixReadOnly(transform).m42 : 0
        const barRect = bar.getBoundingClientRect()
        const shortfall = roomNeeded - (window.innerHeight - (barRect.bottom - offset))
        const most = Math.max(0, barRect.top - offset - NAV_HEIGHT - 24)
        const next = shortfall > 0 ? Math.round(Math.min(shortfall, most)) : 0
        setLift(next)
        setCopyHidden(next > 0 && lifted.getBoundingClientRect().top - offset - next < NAV_HEIGHT + 16)

        // Already there: show it now.
        if (Math.abs(next + offset) < 1) return
        // No slide to wait for, but the jump only lands on React's next
        // render, which comes before this microtask (and before paint).
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve()
        return new Promise(resolve => {
            const done = () => {
                lifted.removeEventListener('transitionend', onEnd)
                clearTimeout(fallback)
                resolve()
            }
            const onEnd = (e: TransitionEvent) => {
                if (e.target === lifted && e.propertyName === 'transform') done()
            }
            lifted.addEventListener('transitionend', onEnd)
            // In case the transition is interrupted and never ends.
            const fallback = setTimeout(done, LIFT_MS + 100)
        })
    }, [])
    const dropAfterCalendar = useCallback(() => {
        setLift(0)
        setCopyHidden(false)
    }, [])

    // Keeps the hero video matched to the screen, and still for reduced motion.
    // A browser picks between <source>s once, at load, and never again, while
    // the <picture> still re-checks on every resize. So a page loaded wide and
    // then narrowed (Chrome's phone view, a rotated tablet) played the desktop
    // video, off centre, over the phone still. The <source>s stay for the first
    // pick before this runs; this corrects it and follows the width after.
    // CSS can't pause a video, so prefers-reduced-motion is read here too. The
    // still stays painted underneath, so pausing leaves an image, not a hole.
    useEffect(() => {
        const phone = window.matchMedia(PHONE_HERO)
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
        const apply = () => {
            const video = videoRef.current
            if (!video) return
            const want = phone.matches ? PHONE_HERO_VIDEO : DESKTOP_HERO_VIDEO
            // An empty currentSrc means nothing is picked yet; setting src then
            // just makes the pick, with nothing fetched twice.
            if (video.currentSrc !== want) {
                video.src = want
                video.load()
            }
            if (reduced.matches) video.pause()
            else void video.play().catch(() => {})
        }
        apply()
        phone.addEventListener('change', apply)
        reduced.addEventListener('change', apply)
        return () => {
            phone.removeEventListener('change', apply)
            reduced.removeEventListener('change', apply)
        }
    }, [])

    // Fades the hero copy out as the sheet rises toward it, so the sheet's edge
    // never slices through a half-visible headline. Opacity is written straight
    // to the DOM rather than through state: this runs every scroll frame, and a
    // React re-render per frame would be the very jank the sticky layout avoids.
    const copyRef = useRef<HTMLDivElement>(null)
    const sheetRef = useRef<HTMLDivElement>(null)
    useEffect(() => {
        let frame = 0
        const update = () => {
            frame = 0
            const copy = copyRef.current
            const sheet = sheetRef.current
            if (!copy || !sheet) return
            const box = copy.getBoundingClientRect()
            const sheetTop = sheet.getBoundingClientRect().top
            // Fully visible until the sheet reaches the bottom of the copy block
            // (its pb-24 is the lead-in), fully gone by the time the sheet is 40%
            // of the way up it — before the edge reaches the headline.
            const start = box.bottom
            const end = box.top + box.height * 0.4
            const progress = Math.min(Math.max((start - sheetTop) / (start - end), 0), 1)
            copy.style.opacity = String(1 - progress)

            // The sheet's rounded corners flatten over its last SHEET_DOCK_PX
            // before it docks under the navbar. Left round, they showed the dark
            // video through two notches at the top of the page whenever it sat
            // there, which is exactly where "Learn more" leaves it.
            const dock = Math.min(Math.max((sheetTop - NAV_HEIGHT) / SHEET_DOCK_PX, 0), 1)
            const radius = `${Math.round(SHEET_RADIUS_PX * dock)}px`
            sheet.style.borderTopLeftRadius = radius
            sheet.style.borderTopRightRadius = radius
        }
        const onScroll = () => {
            if (!frame) frame = requestAnimationFrame(update)
        }
        // Run once on mount too: a reload restores the scroll position mid-page.
        update()
        window.addEventListener('scroll', onScroll, { passive: true })
        window.addEventListener('resize', onScroll)
        return () => {
            cancelAnimationFrame(frame)
            window.removeEventListener('scroll', onScroll)
            window.removeEventListener('resize', onScroll)
        }
    }, [])

    return (
        <div>
            {/* -mt-14 pulls the hero up behind the sticky navbar so the video runs
                edge to edge. sticky keeps it pinned while the content sheet below
                scrolls up over it. No overflow-hidden: the video can't overflow
                (object-cover), and clipping here would cut off the SearchBar's
                date popover.
                h-lvh, not h-svh: svh is the height with Safari's toolbars
                showing, and iOS 26's tab bar floats see-through over the page,
                so a sheet starting at svh showed through it. lvh puts the
                sheet's top past the toolbar. On desktop they're the same. */}
            <section className="sticky top-0 h-lvh -mt-16">
                {/* The still behind the video, shown until its first frame and for
                    good when autoplay is off (iPhone Low Power Mode). Not the
                    video's `poster`, which can't change with the screen: phones
                    get the first frame of their own video, so the road is centred
                    and the switch to the video can't be seen. */}
                <picture>
                    <source media={PHONE_HERO} srcSet="/background-poster-mobile.webp" />
                    <img
                        src="/background-poster.webp"
                        alt=""
                        fetchPriority="high"
                        className="absolute inset-0 h-full w-full object-cover object-center"
                    />
                </picture>
                <video
                    ref={videoRef}
                    autoPlay
                    muted
                    loop
                    playsInline
                    /* scaleX(-1) mirrors the footage; translateZ(0) puts the video on
                       its own compositing layer so scrolling doesn't re-rasterize it.
                       Both must live in one transform — a second `transform`
                       declaration would drop the first.  [transform:scaleX(-1)_translateZ(0)]*/
                    className="absolute inset-0 h-full w-full object-cover object-center"
                >
                    {/* The first pick only: the effect above keeps it right. */}
                    <source src={PHONE_HERO_VIDEO} type="video/mp4" media={PHONE_HERO} />
                    <source src={DESKTOP_HERO_VIDEO} type="video/mp4" />
                    Your browser does not support the video tag.
                </video>

                {/* Scrim, purely for copy legibility. Wide screens get a
                    left-weighted gradient: the copy sits on the left, so the
                    right side can stay bright. On a phone the copy spans the
                    full width and would run onto the transparent end, so it
                    gets an even tint instead. */}
                <div className="absolute inset-0 bg-black/40 sm:bg-transparent sm:bg-gradient-to-r sm:from-black/60 sm:via-black/25 sm:to-transparent"></div>

                {/* Phones: the copy sits near the top (pt-20 clears the navbar)
                    instead of being vertically centred, so the stacked search
                    bar stays well clear of the bottom of the screen. The date
                    picker itself opens as a bottom sheet there, so it no longer
                    depends on room below the bar. From sm up the bar is a
                    single row, so centring works fine. */}
                <div className="relative z-10 h-full flex items-start pt-20 sm:items-center sm:pt-0">
                    {/* px-6 on phones lines the headline up with the logo and
                        with every section below, which all use px-6.
                        Used to be pb-24.*/}
                    {/* text-center on phones: a short, stacked hero reads as a
                        single centred block on a narrow screen. From sm up it
                        goes back to left-aligned, matching the left-weighted
                        scrim. */}
                    <div ref={copyRef} className="w-full px-6 pt-8 sm:pt-0 sm:px-12 lg:px-20 pb-42 text-center sm:text-left will-change-[opacity]">
                        {/* Slides up when the search calendar needs the room (see
                            makeRoomForCalendar). Its own element, not copyRef: the
                            scroll fade measures copyRef's box, and a transform
                            there would move the box it measures. */}
                        <div
                            ref={liftRef}
                            style={{
                                transform: lift ? `translateY(-${lift}px)` : undefined,
                                transitionDuration: `${LIFT_MS}ms`,
                            }}
                            className="transition-transform ease-out motion-reduce:transition-none"
                        >
                        {/* One h1 per page; the line break is presentation, not structure. */}
                        {/* Preflight resets h1 to font-size:inherit, so the base size
                            has to be stated or mobile renders this at body size. */}
                        <h1 className={cn('text-white text-4xl sm:text-4xl md:text-5xl font-semibold mb-4 tracking-tight transition-opacity duration-200', copyHidden && 'opacity-0')}>
                            <span className="block mb-4">Less Hassle,</span>
                            <span className="block">More Driving</span>
                        </h1>
                        <p className={cn('text-base md:text-xl text-white transition-opacity duration-200', copyHidden && 'opacity-0')}>
                            {/* On phones the city is always its own line. Left to
                                wrap, it sat on one line in the phone's own font,
                                then jumped to two when Mona Sans (wider) loaded. */}
                            Rent from trusted locals in <span className="block sm:inline whitespace-nowrap">Minneapolis-St.Paul</span>
                        </p>


                        <div
                            className={cn(
                                'mt-6 sm:mt-8 mx-auto sm:mx-0 flex flex-col items-center gap-4 sm:flex-row sm:flex-wrap sm:gap-x-8',
                                !showBar && 'max-w-[240px] sm:max-w-none',
                            )}
                        >
                        <div
                            ref={barWrapRef}
                            className={`w-full transition-[max-width] duration-500 ease-out ${
                                showBar ? 'max-w-3xl' : 'max-w-[240px]'
                            }`}
                        >
                            {/* max-sm:pl-[22px] balances the arrow and its gap
                                (8 + 14), so the words sit on the centre line on
                                phones. "Learn more" below does the same. */}
                            {!showBar ? (
                                <button
                                    onClick={() => setShowBar(true)}
                                    className="h-14 sm:h-16 w-full max-sm:pl-[22px] rounded-full bg-white shadow-lg border border-line text-ink font-semibold flex items-center justify-center gap-2 hover:bg-cream-100 transition-colors cursor-pointer"
                                >
                                    Book Now <MoveUpRight size={14}/>
                                </button>
                            ) : (
                                <SearchBar makeRoomForCalendar={makeRoomForCalendar} onCalendarClose={dropAfterCalendar} />
                            )}
                        </div>

                        {/* The scroll signal: a way down that's worth taking, the arrow
                            itself falling and fading to say "there's more".
                            Hidden once the search bar opens — it would wrap under the
                            expanding bar mid-animation, and by then the visitor is
                            already booking. */}
                        {!showBar && (
                            <a
                                href="#home-content"
                                onClick={scrollToContent}
                                className="group inline-flex items-center gap-3 max-sm:pl-[30px] text-lg font-medium text-white"
                            >
                                <span className="underline underline-offset-[6px] decoration-white/50 transition-colors group-hover:decoration-white">
                                    Learn more
                                </span>
                                <ArrowDown
                                    size={18}
                                    className="motion-safe:animate-[scroll-cue_2.2s_cubic-bezier(0.65,0,0.35,1)_infinite]"
                                />
                            </a>
                        )}
                        </div>
                        </div>
                    </div>
                </div>
            </section>

            {/* The sheet that rises over the pinned video. Its solid background is
                what keeps the text readable: the video is hidden behind it, never
                showing through. The shadow above the rounded top edge makes it read
                as a layer sliding over the video rather than the video ending.
                data-nav-solid-from tells the Navbar to switch from its transparent
                over-video style to solid once this reaches the top of the screen.
                It starts below the fold on every screen: the hero is the whole
                first view, and "Learn more" is the way down. Phones used to pull
                it 96px up into the hero to show the first heading, which read
                as content stuck to the bottom of the video. */}
            {/* text-pretty is inherited by every block in the sheet, so no
                paragraph or step ends on one stranded word. */}
            <div
                ref={sheetRef}
                id="home-content"
                data-nav-solid-from
                className="relative z-10 scroll-mt-16 rounded-t-3xl bg-page text-pretty shadow-[0_-40px_40px_-10px_rgba(0,0,0,0.45)]"
            >
                <KeyFacts />
                <FeaturedCars cars={featuredCars} reviews={reviews} />
                <Hosts reviews={reviews} />
                <HowItWorks />
                <WhatYouPay />
                <PickYourDates onPickDates={pickDates} />
            </div>
        </div>
    )
}

// The first thing on the sheet as it rises: the three reasons to book direct
// (PRODUCT.md), one line each, so the edge of the sheet carries something
// rather than a blank band of cream. Each is said in full further down; this
// is the summary, not a section of its own.
function KeyFacts() {
    const facts = [
        { icon: MapPin, title: 'Free pickup at our home base', body: HOME_BASE.fromAirport },
        { icon: ReceiptText, title: 'No booking fees', body: 'Every total includes tax' },
        { icon: MessageCircle, title: `Text ${HOSTS}`, body: 'The owners, not a call center' },
    ]
    return (
        <div className="max-w-6xl mx-auto px-6">
            <ul className="grid gap-4 py-7 sm:grid-cols-3 sm:gap-6 sm:py-10 border-b border-line">
                {facts.map(({ icon: Icon, title, body }) => (
                    <li key={title} className="flex items-center gap-3">
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-subtle">
                            <Icon aria-hidden size={20} />
                        </span>
                        <span>
                            <span className="block font-semibold">{title}</span>
                            <span className="block text-sm text-muted">{body}</span>
                        </span>
                    </li>
                ))}
            </ul>
        </div>
    )
}

// Chosen and ordered by getFeaturedCars: each car with a real
// EXAMPLE_TRIP_DAYS trip it can take this week, priced in full. Renders nothing
// if no car has one, rather than an empty heading.
//
// Phones get a sideways row instead of three cards stacked ~900px deep, with
// the next card peeking in from the right so it reads as scrollable.
function FeaturedCars({ cars, reviews }: { cars: Awaited<ReturnType<typeof getFeaturedCars>>; reviews: PublicReview[] }) {
    const ratings = useMemo(() => ratingsByCar(reviews), [reviews])
    if (cars.length === 0) return null

    return (
        <section className="max-w-6xl mx-auto px-6 pt-12 md:pt-16">
            <div className="flex items-end justify-between gap-4">
                <h2 className="text-3xl md:text-4xl tracking-tight">Available this week</h2>
                <Link to="/fleet" className="shrink-0 inline-flex min-h-11 items-center text-sm text-muted underline underline-offset-4 hover:text-ink">
                    See all cars
                </Link>
            </div>
            {/* Short enough for one line from md up. */}
            <p className="mt-2 text-muted">
                Real {EXAMPLE_TRIP_DAYS}-day trips in the next {FEATURED_WINDOW_DAYS} days, priced in full.
                Open one to pick your own dates.
            </p>
            <div className="mt-6 -mx-6 px-6 scroll-px-6 flex gap-4 overflow-x-auto snap-x snap-mandatory pb-2 md:mx-0 md:px-0 md:grid md:grid-cols-3 md:gap-6 md:overflow-visible md:pb-0">
                {cars.map(({ car, trip }) => (
                    <CarCard
                        key={car.id}
                        car={car}
                        trip={trip}
                        rating={ratings.get(car.id)}
                        className="w-[82%] max-w-sm shrink-0 snap-start md:w-auto md:max-w-none"
                    />
                ))}
            </div>
        </section>
    )
}

// Who you're renting from, and what guests said. The about page tells the
// story (the big photo, how Bluefin started, why book direct); this only shows
// that there are two real people here, how to reach them, and the reviews,
// which no other page leads with. It also carries the "car rental saint paul"
// heading: the homepage is the page that has to rank for it.
function Hosts({ reviews }: { reviews: PublicReview[] }) {
    const summary = summarizeRatings(reviews.map(r => r.rating))
    const quotes = featuredReviews(reviews)

    return (
        <section className="max-w-6xl mx-auto px-6 py-16 md:py-24 grid gap-12 md:grid-cols-2 md:gap-16">
            <div>
                <h2 className="text-3xl md:text-4xl tracking-tight text-balance">
                    {/* Non-breaking space: "Saint / Paul" split across lines reads as two words. */}
                    Car rental in Saint{' '}Paul and Minneapolis, straight from the owners
                </h2>
                <div className="mt-8 flex items-center gap-4">
                    {/* The car page's thumbnail crop of /owners.jpg: 11KB. The
                        full photo belongs to the about page. */}
                    <img
                        src="/owners-thumb.jpg"
                        alt="Jed and Nick, the owners of Bluefin Rentals."
                        width={240}
                        height={178}
                        loading="lazy"
                        className="w-24 h-18 shrink-0 rounded-xl object-cover"
                    />
                    <div>
                        <p className="text-lg font-semibold">{HOSTS}</p>
                        <p className="text-sm text-muted">Your hosts, based in Saint Paul</p>
                    </div>
                </div>
                <div className="mt-6 space-y-4 text-lg text-muted leading-relaxed max-w-prose">
                    <p>
                        Every car on this site is ours. When you book, you deal with us, not a
                        rental counter or a call center. No queue, and no booking fee.
                    </p>
                    <p>
                        Questions come straight to us, before and during your trip. Text us
                        at{' '}
                        <a href={CONTACT_SMS_HREF} className="font-semibold text-ink underline underline-offset-4 whitespace-nowrap">
                            {CONTACT_PHONE}
                        </a>.
                    </p>
                </div>
                <Link to="/about" className="mt-4 inline-flex min-h-11 items-center font-semibold text-ink underline underline-offset-4 hover:opacity-70">
                    Our story →
                </Link>
            </div>

            {summary.count > 0 && (
                <div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <Stars rating={summary.average ?? 0} size={20} />
                        <p className="text-lg font-semibold">{formatAverage(summary.average)}</p>
                        <p className="text-muted">from {summary.count} {summary.count === 1 ? 'rating' : 'ratings'}</p>
                    </div>
                    {quotes.length > 0 && (
                        <ul className="mt-6 divide-y divide-line border-y border-line">
                            {quotes.map(review => (
                                <li key={review.id} className="py-5">
                                    <blockquote className="text-lg text-ink break-words">“{review.body.trim()}”</blockquote>
                                    <p className="mt-2 text-sm text-muted flex flex-wrap items-center gap-x-1.5">
                                        <span>{review.reviewer_name}</span>
                                        <span aria-hidden>·</span>
                                        <span>{review.cars.make} {review.cars.model}</span>
                                        {review.source === 'turo' && (
                                            <span className="ml-1 rounded-full border border-line bg-subtle font-medium px-2 py-0.5 text-xs">From Turo</span>
                                        )}
                                    </p>
                                </li>
                            ))}
                        </ul>
                    )}
                    <Link to="/reviews" className="mt-4 inline-flex min-h-11 items-center font-semibold text-ink underline underline-offset-4 hover:opacity-70">
                        Read all {summary.count} reviews →
                    </Link>
                </div>
            )}
        </section>
    )
}

// The trip from a first-timer's side, in order. Each fact here is a rule in
// code (age, deposit timing and amount, release window), read from it.
function HowItWorks() {
    const steps = [
        {
            title: 'Choose a car and your dates',
            body: `Pick it up free at our home base, ${lowerFirst(HOME_BASE.fromAirport)}, at another of our pickup spots, or have it delivered. You see the full total before you pay.`,
        },
        {
            title: 'Verify your license and pay',
            body: `Sign in, verify your driver's license online and pay by card. It takes a few minutes. Every driver must be ${MIN_DRIVER_AGE_YEARS} or older.`,
        },
        {
            title: 'Get your pickup details',
            body: `After booking, add your auto insurance and sign the rental agreement on your trip page. About ${DEPOSIT_PLACED_PHRASE} before your trip we place a ${formatDepositAmount()} hold on your card. Once we've verified your insurance, we send your lockbox code.`,
        },
        {
            title: 'Drive, then bring it back',
            body: `No counter and no line. Once the car is back and we've inspected it, we release the hold, no later than ${DEPOSIT_RELEASED_PHRASE} after return.`,
        },
    ]

    return (
        <RuledSection>
            <h2 className="text-3xl md:text-4xl tracking-tight">How it works</h2>
            <ol className="mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
                {steps.map((step, i) => (
                    <li key={step.title} className="flex gap-4 lg:block">
                        <span
                            aria-hidden
                            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand text-on-brand font-semibold"
                        >
                            {i + 1}
                        </span>
                        <div className="lg:mt-5">
                            <h3 className="text-lg font-semibold text-balance">{step.title}</h3>
                            <p className="mt-2 text-muted leading-relaxed">{step.body}</p>
                        </div>
                    </li>
                ))}
            </ol>
        </RuledSection>
    )
}

// Every cost a trip can carry, stated before anyone gets to a car page. Each
// figure is interpolated from the constant checkout charges with; none of this
// may be typed as prose, or it stops being true the day a constant changes.
function WhatYouPay() {
    const facts = [
        {
            title: 'Tax included',
            body: "Every total we show, on a car's page and at checkout, includes sales tax and Minnesota's rental tax. There's no booking fee.",
        },
        {
            title: 'Pickup and delivery',
            body: `Free at our home base. $${LISTED_PICKUP_FEE} at the airport and our other pickup spots, or $${DELIVERY_FEE} to deliver within ${DELIVERY_RADIUS_MILES} miles of our home base.`,
        },
        {
            title: 'Longer trips cost less',
            body: `Discounts apply on their own: ${discountSummary()}`,
        },
        {
            title: 'Priced day by day',
            body: "Weekends and busy dates can cost more, and quiet ones less. A car's page lists each day's price before you book.",
        },
        {
            title: 'Starting soon',
            body: `Trips can start as soon as ${LEAD_TIME_PHRASE} from now, any day from ${DAILY_HOURS}. A trip that starts today adds ${SAME_DAY_PERCENT} to its daily rates.`,
        },
        {
            title: 'Deposit',
            body: `A ${formatDepositAmount()} hold on your card, placed about ${DEPOSIT_PLACED_PHRASE} before pickup. It's a hold, not a charge, released once we've inspected the car and no later than ${DEPOSIT_RELEASED_PHRASE} after return.`,
        },
    ]

    return (
        <RuledSection>
            <h2 className="text-3xl md:text-4xl tracking-tight">What you'll pay</h2>
            <p className="mt-3 text-lg text-muted max-w-prose">
                The price you see is the price you pay. Here's everything that goes into it.
            </p>
            <dl className="mt-10 grid gap-x-12 gap-y-8 md:grid-cols-2 lg:grid-cols-3">
                {facts.map(fact => (
                    <div key={fact.title}>
                        <dt className="font-semibold">{fact.title}</dt>
                        <dd className="mt-1.5 text-muted leading-relaxed">{fact.body}</dd>
                    </div>
                ))}
            </dl>
            <p className="mt-10 flex flex-wrap gap-x-6">
                <Link to="/policies/cancellation" className="inline-flex min-h-11 items-center font-semibold text-ink underline underline-offset-4 hover:opacity-70">
                    Cancellation policy
                </Link>
                <Link to="/faq" className="inline-flex min-h-11 items-center font-semibold text-ink underline underline-offset-4 hover:opacity-70">
                    Questions? Read the FAQ
                </Link>
            </p>
        </RuledSection>
    )
}

// A section with a rule across its top. The rule is on the inner block so it
// spans the content, not the side gutters. md:py-20 rather than the usual 24:
// with a rule in the middle, two 96px paddings read as a gap, not a break.
function RuledSection({ children }: { children: React.ReactNode }) {
    return (
        <section className="max-w-6xl mx-auto px-6">
            <div className="py-16 md:py-20 border-t border-line">{children}</div>
        </section>
    )
}

// The page ends on the one thing to do next. "Pick your dates" goes back up to
// the hero's search bar rather than to a bare /fleet: dates first is what gets
// every card on /fleet a real price. No bottom padding: the footer's own top
// margin is the gap, and both together left a dead stretch of cream.
function PickYourDates({ onPickDates }: { onPickDates: () => void }) {
    return (
        <section className="max-w-6xl mx-auto px-6">
            <div className="rounded-3xl bg-brand text-on-brand px-6 py-10 md:px-12 md:py-14 md:flex md:items-center md:justify-between md:gap-10">
                <div>
                    <h2 className="text-3xl md:text-4xl tracking-tight text-balance">Pick your dates, see every car that's free</h2>
                    <p className="mt-3 text-lg text-on-brand/75 max-w-prose">
                        Each one shows its full price for your trip, tax included.
                    </p>
                </div>
                <div className="mt-8 md:mt-0 flex flex-col gap-3 sm:flex-row sm:items-center md:shrink-0">
                    <button
                        type="button"
                        onClick={onPickDates}
                        className="min-h-12 rounded-full bg-page px-6 font-semibold text-ink transition hover:bg-subtle hover:scale-103 cursor-pointer"
                    >
                        Pick your dates
                    </button>
                    <Link to="/fleet" className="inline-flex min-h-12 items-center justify-center px-4 font-semibold underline underline-offset-4 decoration-on-brand/50 hover:decoration-on-brand">
                        Browse all cars
                    </Link>
                </div>
            </div>
        </section>
    )
}