import { createFileRoute } from '@tanstack/react-router'
import { ForbiddenPage } from '@/components/ErrorPage'

export const Route = createFileRoute('/403')({
    head: () => ({ meta: [{ title: 'Owners only | Bluefin Rentals' }] }),
    component: ForbiddenPage,
})
