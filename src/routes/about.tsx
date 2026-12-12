import { createFileRoute, Link } from '@tanstack/react-router'
import { absoluteUrl } from '@/lib/site'
import { CONTACT_PHONE, CONTACT_SMS_HREF, HOSTS, seoMeta } from '@/lib/business'
import { DELIVERY_FEE, DELIVERY_RADIUS_MILES, HOME_BASE, LISTED_PICKUP_FEE } from '@/lib/pickup'
import { lowerFirst } from '@/lib/homepage'
import { carMainImageUrl, siteImageUrl } from '@/lib/car-images'
import { carSlug } from '@/lib/slug'
import { TESTIMONIALS } from '@/lib/testimonials'
import { TestimonialQuote } from '@/components/TestimonialQuote'

export const Route = createFileRoute('/about')({
    head: () => ({
        meta: seoMeta({
            title: 'About Bluefin Rentals | Locally Owned Car Rental in Saint Paul',
            description:
                'Bluefin Rentals is a locally owned car rental company serving Saint Paul and Minneapolis with a hand-picked fleet and no booking fees.',
            path: '/about',
        }),
        links: [{ rel: 'canonical', href: absoluteUrl('/about') }],
    }),
    component: About,
})

// Our first car, which the story ends on. It's still in the fleet, so the
// caption links to its page.
const FIRST_CAR = { id: 4, year: 2012, make: 'Ford', model: 'Fusion Hybrid' }

function About() {
    // The first in the list is the one we lead with; undefined while there are none.
    const featured = TESTIMONIALS[0]

    return (
        <>
            {/* One cream surface for the whole page. The story used to sit on a
                Birch Shade band, which split the page into a dark half and a
                light half; the shade is now kept for the reasons panel alone. */}
            {/* lg:pt-8 puts the owners' photo exactly where it sticks: the 64px
                navbar plus 32px is 96px, its lg:top-24. So on desktop the photo
                never slides up before sticking; it stays put while the story
                scrolls past, until the end of the story carries it away. Change
                one of the three (navbar height, this padding, top-24) and
                change the others with it. */}
            <section className="max-w-6xl mx-auto px-6 pt-8 pb-16 md:pt-16 lg:pt-8 lg:pb-24 grid gap-8 lg:grid-cols-2 lg:gap-16 lg:items-start">
                <div>
                    <h1 className="text-4xl md:text-5xl tracking-tight mb-6">How we got here</h1>
                    <div className="space-y-4 text-lg text-muted leading-relaxed max-w-prose text-pretty">
                        <p>
                            Honestly, we got into this because we were tired of renting cars.
                            You probably know the drill. You wait in line at the counter after
                            a long flight, get upsold on things you don't need, and then the car
                            you booked isn't even there and they hand you whatever's left. A week later
                            there's a charge on your card you don't recognize. And good luck getting
                            someone on the phone about it. We knew there was a better way.
                        </p>
                        <p>
                            In 2018, Jed was traveling in California
                            and needed a car last minute. On a whim he tried Turo instead. The host
                            texted him, they figured out pickup, he got the car, and that was it.
                            No line, no counter, no drama. He remembers thinking, “Why isn't every
                            rental like this?” That idea was stuck in his head for a while. Eventually Jed
                            and Nick bought their first car and here we are today.
                        </p>
                    </div>

                    <FirstCarPhoto />
                </div>

                <OwnersPhoto />
            </section>

            <WhyBookDirect />

            {featured && (
                <section className="max-w-6xl mx-auto px-6 pt-16 md:pt-20">
                    {/* The rule spans the container, not just the quote, so it
                        reads as a break before the page's ending. */}
                    <div className="pb-16 md:pb-20 border-b border-line">
                        <TestimonialQuote
                            testimonial={featured}
                            className="max-w-3xl"
                            quoteClassName="text-xl md:text-2xl"
                        />
                        <Link
                            to="/testimonials"
                            className="mt-6 inline-flex min-h-11 items-center font-semibold text-ink underline underline-offset-4 hover:opacity-70"
                        >
                            Read more from our guests →
                        </Link>
                    </div>
                </section>
            )}

            <AllSet />
        </>
    )
}

// The three reasons to book here rather than anywhere else, each a separate
// claim so none is buried in the others. The pickup line reads its figures
// from the constants checkout charges with, never typed prose.
function WhyBookDirect() {
    const reasons = [
        {
            title: 'You deal with us',
            body: `Every car here is ours. Questions before or during your trip come straight to ${HOSTS}. Not a call center. Not a bot. Us.`,
        },
        {
            title: 'No fee on top',
            body: "If you've rented from us on Turo, its fees came on top of our price. Booking here, there aren't any, and every total includes tax. The price you see is the price you pay.",
        },
        {
            title: 'Pick up your way',
            body: `Free at our home base in ${HOME_BASE.area}, ${lowerFirst(HOME_BASE.fromAirport)}. $${LISTED_PICKUP_FEE} at the airport and our other pickup spots, or $${DELIVERY_FEE} to have it delivered within ${DELIVERY_RADIUS_MILES} miles.`,
        },
    ]

    return (
        <section className="max-w-6xl mx-auto px-6">
            <div className="rounded-2xl bg-subtle px-6 py-10 md:px-12 md:py-14">
                <h2 className="text-3xl md:text-4xl tracking-tight">Why book direct</h2>
                <dl className="mt-8 grid gap-8 lg:grid-cols-3 lg:gap-10">
                    {reasons.map(reason => (
                        <div key={reason.title}>
                            <dt className="text-lg font-semibold">{reason.title}</dt>
                            <dd className="mt-2 text-muted leading-relaxed text-pretty">{reason.body}</dd>
                        </div>
                    ))}
                </dl>
            </div>
        </section>
    )
}

// The page ends on the next step, a way to reach the people it has just
// introduced, and the BLUEFIN plate. No bottom padding: the footer's own top
// margin is the gap.
function AllSet() {
    return (
        <section className="max-w-6xl mx-auto px-6 pt-16 md:pt-20 grid gap-12 lg:grid-cols-2 lg:gap-16 lg:items-center">
            <div>
                <h2 className="text-3xl md:text-4xl tracking-tight">All set?</h2>
                <p className="mt-3 text-lg text-muted leading-relaxed max-w-prose text-pretty">
                    Browse the fleet and pick your dates. Questions first? Text {HOSTS} at{' '}
                    <a href={CONTACT_SMS_HREF} className="font-semibold text-ink underline underline-offset-4 whitespace-nowrap">
                        {CONTACT_PHONE}
                    </a>{' '}
                    or send us a message.
                </p>
                <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                    <Link
                        to="/fleet"
                        className="inline-flex min-h-12 items-center justify-center rounded-full border border-brand bg-brand px-6 font-semibold text-on-brand transition hover:bg-pine-950 hover:scale-103"
                    >
                        Browse the fleet
                    </Link>
                    <Link
                        to="/contact"
                        className="inline-flex min-h-12 items-center justify-center rounded-full border border-ink px-6 font-semibold text-ink transition hover:bg-subtle hover:scale-103"
                    >
                        Contact us
                    </Link>
                </div>
            </div>

            <MR2Photo />
        </section>
    )
}

// The source is portrait (1198×1380). Phones get a short 4:3 crop so the
// heading still shows below it, tablets a wide one, and the two-column desktop
// layout nearly the whole photo. object-[center_30%] keeps the faces in frame
// in every crop. Above the heading on phones (order-first), where it's the
// first thing a guest sees; beside the story, and sticky, from lg up. The
// caption says who is who, since guests text one or the other.
// It's the page's largest image in the opening view at every width, so it's
// the one photo here fetched at high priority; the two below stay lazy.
function OwnersPhoto() {
    return (
        <figure className="order-first lg:order-none lg:sticky lg:top-24">
            {/* AVIF, 42KB, encoded from public/owners.jpg (394KB) with the car
                photos' settings, in the `site` bucket. The JPEG stays as the
                master copy. */}
            <img
                src={siteImageUrl('owners.avif')}
                alt="Jed, on the left, and Nick, on the right, the owners of Bluefin Rentals."
                width={1198}
                height={1380}
                fetchPriority="high"
                className="aspect-[4/3] md:aspect-[16/10] lg:aspect-[4/5] w-full rounded-2xl object-cover object-[center_30%]"
            />
            <figcaption className="mt-3 text-sm text-center text-muted">Jed (left) and Nick (right)</figcaption>
        </figure>
    )
}

// The car the story ends on, in its 5:3 listing photo.
function FirstCarPhoto() {
    return (
        <figure className="mt-10 max-w-prose">
            <img
                src={carMainImageUrl(FIRST_CAR.id)}
                alt={`Our first car, the ${FIRST_CAR.make} ${FIRST_CAR.model}.`}
                width={1242}
                height={745}
                loading="lazy"
                className="aspect-[5/3] w-full rounded-2xl object-cover bg-subtle"
            />
            <figcaption className="mt-3 text-sm text-center text-muted">
                Our first car, the{' '}
                <Link
                    to="/fleet/$carSlug"
                    params={{ carSlug: carSlug(FIRST_CAR) }}
                    className="text-ink underline underline-offset-4 hover:opacity-70"
                >
                    {FIRST_CAR.make} {FIRST_CAR.model}
                </Link>
                , and still with us today.
            </figcaption>
        </figure>
    )
}

// Shown no wider than max-w-md: the file is only 851px wide, so any larger
// and it goes soft on a high-density screen.
function MR2Photo() {
    return (
        <figure className="w-full max-w-md lg:justify-self-end">
            <img
                src="/mr2.jpg"
                alt="The back of a teal Toyota MR2 with a Minnesota collector plate reading BLUEFIN."
                width={851}
                height={555}
                loading="lazy"
                className="aspect-[851/555] w-full rounded-2xl object-cover"
            />
            <figcaption className="mt-3 text-sm text-center text-muted">Our project car. A Toyota MR2.</figcaption>
        </figure>
    )
}
