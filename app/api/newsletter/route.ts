import { HttpError, MEMBER_ROLES, handle, requireRole } from '@/lib/server/staff';
import { memberStatus, setMemberSubscribed } from '@/lib/server/newsletter';

export const dynamic = 'force-dynamic';

// The signed-in member's own place on "Soul Wisdom Video of the Week" (lib/server/newsletter.ts), for their sign-in
// address: GET their status, PUT { subscribed } to join or leave. Every member, any role.
export const GET = handle(async request => {
    const { uid } = await requireRole(request, MEMBER_ROLES);
    return Response.json({ status: await memberStatus(uid) });
});

export const PUT = handle(async request => {
    const { uid } = await requireRole(request, MEMBER_ROLES);
    const { subscribed } = (await request.json().catch(() => ({}))) as { subscribed?: unknown };
    if (typeof subscribed !== 'boolean') throw new HttpError(400, 'subscribed must be true or false');
    return Response.json({ status: await setMemberSubscribed(uid, subscribed) });
});
