import { LoginOrSignUp } from "@/components/LoginOrSignUp";
import { getUser } from "@/lib/auth";
import { createFileRoute, Outlet, useLocation, useMatches } from "@tanstack/react-router";

export const Route = createFileRoute("/_authed")({
    component: RouteComponent,
    beforeLoad: async () => {
        try {
            const user  = await getUser();
            return {
                isLoggedIn: !!user?.email,
                user
            };
        } catch (_) {
            return { isLoggedIn: false, user: null };
        }
    },
});

function RouteComponent() {
    const { isLoggedIn } = Route.useRouteContext();
    // The router's href is path + search ("/checkout/11?startDate=…"), never
    // the absolute URL. window.location.href used to be passed here, and
    // SignUpForm only follows redirects starting with "/", so signing up
    // mid-checkout dropped the customer on /fleet and lost their trip. It's
    // also available during SSR, where window isn't.
    const current = useLocation({ select: (location) => location.href });
    // Checkout shows its own sign-in, beside the trip being booked
    // (CheckoutSignIn in _authed.checkout.$carId.tsx), so it renders signed out.
    // Read off the rendered matches, not the location, which changes the
    // moment a navigation starts, before the page it leads to has loaded.
    const isCheckout = useMatches({
        select: (matches) => matches.some((match) => match.routeId === "/_authed/checkout/$carId"),
    });

    if (!isLoggedIn && !isCheckout) {
        return <LoginOrSignUp redirect={current} />;
    }

    return <Outlet />;
}
