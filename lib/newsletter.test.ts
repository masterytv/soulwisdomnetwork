// The weekly email sign-up's request and messages (lib/newsletter.ts).
// Run: npx tsx --test lib/newsletter.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { membersToAdd, signupBody, signupEmail, signupMessage, unsubscribePageUrl, unsubscribeParams, unsubscribeRouteUrl } from './newsletter';

test('signupBody: the address and the hidden field, for a real-looking address only', () => {
    assert.deepEqual(signupBody(' ann@example.com '), { email: 'ann@example.com', website: '' });
    assert.deepEqual(signupBody('ann@example.com', 'spam.biz'), { email: 'ann@example.com', website: 'spam.biz' });
    assert.equal(signupBody('ann@'), null);
    assert.equal(signupEmail(''), null);
    assert.equal(signupEmail(`${'a'.repeat(320)}@x.co`), null);
});

test('signupMessage: thanks, too many tries, a bad address, anything else', () => {
    assert.equal(signupMessage(200).ok, true);
    assert.match(signupMessage(429).text, /wait/);
    assert.match(signupMessage(400).text, /doesn’t look right/);
    assert.equal(signupMessage(500).ok, false);
});

test('membersToAdd: confirmed, not banned, not on the list already (unsubscribed stays off), each address once', () => {
    const m = (email: string | null, emailVerified = true, banned = false) => ({ email, emailVerified, banned });
    const onList = new Set(['tom@example.com', 'left@example.com']);
    const r = membersToAdd([
        m('new@example.com'), m('NEW@example.com'), m('tom@example.com'), m('left@example.com'),
        m('typo@example.con', false), m('bad@example.com', true, true), m(null),
    ], e => onList.has(e.toLowerCase()));
    assert.deepEqual(r.add.map(x => x.email), ['new@example.com']);
    assert.equal(r.already, 2);
    assert.equal(r.unconfirmed, 1);
});

test('unsubscribe links: the page and the one-click route, and only a well-formed id and token are read', () => {
    const id = 'a'.repeat(64), t = 'b'.repeat(48);
    assert.equal(unsubscribePageUrl(id, t), `https://soulwisdomcollective.com/newsletter/unsubscribe?id=${id}&t=${t}`);
    assert.equal(unsubscribeRouteUrl(id, t), `https://soulwisdomcollective.com/newsletter/unsubscribe/confirm?id=${id}&t=${t}`);
    assert.deepEqual(unsubscribeParams(id, t), { id, token: t });
    assert.equal(unsubscribeParams(id, 'short'), null);
    assert.equal(unsubscribeParams(null, t), null);
    assert.equal(unsubscribeParams('../x', t), null);
});
