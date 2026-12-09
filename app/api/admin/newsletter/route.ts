import { handle, requireRole } from '@/lib/server/staff';
import { addAllMembers } from '@/lib/server/newsletter';

export const dynamic = 'force-dynamic';

// "Add all members" to "Soul Wisdom Video of the Week" (Tom, 2026-12-09; lib/server/newsletter.ts addAllMembers).
// Admins only. Members with a confirmed address who are not on the list yet; nobody who unsubscribed.
export const POST = handle(async request => {
    await requireRole(request, ['admin']);
    return Response.json(await addAllMembers());
});
