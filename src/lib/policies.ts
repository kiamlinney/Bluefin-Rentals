// The legal pages and the order they appear in the /policies sidebar.
//
// One list, read by both the sidebar (src/routes/policies.tsx) and the footer,
// so adding a policy is a route file plus one line here.

/**
 * Which version of the terms of service and cancellation policy a renter agreed
 * to. Recorded on every signed rental agreement (rental_agreements.terms_version)
 * and printed in its section 10 and signature page. **Change it whenever either page's wording
 * changes**, so each signed agreement points at the words it was signed under
 * (git history holds every version). Still a draft until the owners and their
 * lawyer finish the terms (ImportantFiles/policy-review.md).
 */
export const TERMS_VERSION = 'draft-2026-12-08'

export type PolicyPage = {
    /** Route path — also the file name under src/routes/policies/. */
    path: string
    /** Sidebar and footer label. */
    label: string
    /** Page heading and <title>. Same as label today; separate because a
     *  heading and a nav label don't have to stay the same thing. */
    title: string
    description: string
}

export const POLICY_PAGES: PolicyPage[] = [
    {
        path: '/policies/terms',
        label: 'Terms of service',
        title: 'Terms of service',
        description: 'The terms governing your use of Bluefin Rentals.',
    },
    {
        path: '/policies/cancellation',
        label: 'Cancellation policy',
        title: 'Cancellation policy',
        description:
            'When a Bluefin Rentals trip can be canceled, and what refund applies.',
    },
    {
        path: '/policies/privacy',
        label: 'Privacy policy',
        title: 'Privacy policy',
        description: 'What data Bluefin Rentals collects and how it is used.',
    },
]