import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  loadOwnerAlertsDocFromR2,
  mergeOwnerFcmRecords,
  normalizeOwnerAlertsDoc,
  OWNER_ALERTS_R2_SHARD,
  removeOwnerWebPushFromList,
  sanitizeCloudErrorMessage,
  saveOwnerAlertsDocToR2,
  type StoredOwnerFcmToken,
  upsertOwnerWebPushInList,
} from '../server/ownerAlertsStore.ts';
import { R2_REGISTRY_TENANT } from '../server/r2PartitionStore.ts';
import type { StoredPushSubscription } from '../server/seedData.ts';
import { doesPushKeyMatchVapidKey } from '../src/services/notifications.ts';

describe('ownerAlertsStore', () => {
  it('merges owner FCM records preferring newer updates while preserving lastNotifiedAt', () => {
    const older: StoredOwnerFcmToken = {
      id: 'fcm_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      token: 'tok_old_12345678901234567890',
      ownerEmail: 'asmatullah9327@gmail.com',
      ownerUid: 'uid_1',
      platform: 'android',
      deviceLabel: 'Pixel',
      active: true,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
      lastNotifiedAt: '2026-12-05T00:00:00.000Z',
    };
    const newer: StoredOwnerFcmToken = {
      ...older,
      active: false,
      updatedAt: '2026-12-06T00:00:00.000Z',
      lastFailureCode: 'messaging/registration-token-not-registered',
      lastNotifiedAt: undefined,
    };
    const firestoreOnly: StoredOwnerFcmToken = {
      id: 'fcm_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      token: 'tok_fs_123456789012345678901',
      ownerEmail: 'asmatullah9327@gmail.com',
      ownerUid: 'uid_1',
      platform: 'web',
      active: true,
      createdAt: '2026-12-03T00:00:00.000Z',
      updatedAt: '2026-12-03T00:00:00.000Z',
    };

    const merged = mergeOwnerFcmRecords([newer], [older, firestoreOnly]);
    assert.equal(merged.length, 2);
    assert.equal(merged[0].id, newer.id);
    assert.equal(merged[0].active, false);
    assert.equal(merged[0].lastNotifiedAt, '2026-12-05T00:00:00.000Z');
    assert.equal(merged[1].id, firestoreOnly.id);
    assert.equal(merged[1].active, true);
  });

  it('upserts and removes owner Web Push subscriptions without duplicates', () => {
    const first = upsertOwnerWebPushInList([], {
      instituteId: '__platform_owner__',
      userId: 'owner-1',
      role: 'admin',
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
      keys: { p256dh: 'p256dh_key_value_1234567890', auth: 'auth_key_123456' },
      nowIso: '2026-12-24T01:00:00.000Z',
    });
    assert.equal(first.length, 1);

    const updated = upsertOwnerWebPushInList(first, {
      instituteId: '__platform_owner__',
      userId: 'owner-1',
      role: 'admin',
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
      keys: { p256dh: 'p256dh_key_value_9999999999', auth: 'auth_key_999999' },
      nowIso: '2026-12-24T02:00:00.000Z',
    });
    assert.equal(updated.length, 1);
    assert.equal(updated[0].id, first[0].id);
    assert.equal(updated[0].createdAt, '2026-12-24T01:00:00.000Z');
    assert.equal(updated[0].updatedAt, '2026-12-24T02:00:00.000Z');
    assert.equal(updated[0].keys.auth, 'auth_key_999999');

    const { nextSubs, removed } = removeOwnerWebPushFromList(updated, [
      'https://fcm.googleapis.com/fcm/send/abc',
    ]);
    assert.equal(removed, 1);
    assert.equal(nextSubs.length, 0);
  });

  it('reads and writes owner alerts strictly to R2_REGISTRY_TENANT notices shard', async () => {
    const calls: Array<{ op: string; instituteId: string; shardName: string }> = [];
    let stored: unknown = null;
    const mockIo = {
      fetchShard: async <T>(params: { instituteId: string; shardName: string }) => {
        calls.push({ op: 'fetch', instituteId: params.instituteId, shardName: params.shardName });
        return (stored as T) ?? null;
      },
      putShard: async (params: { instituteId: string; shardName: string; data: unknown }) => {
        calls.push({ op: 'put', instituteId: params.instituteId, shardName: params.shardName });
        stored = params.data;
        return { storedInR2: true, key: `${params.instituteId}/${params.shardName}.json` };
      },
    };

    const initial = await loadOwnerAlertsDocFromR2(mockIo);
    assert.deepEqual(initial.fcm, []);
    assert.deepEqual(initial.webPush, []);

    const sub: StoredPushSubscription = {
      id: 'ops-1',
      instituteId: '__platform_owner__',
      userId: 'owner-1',
      role: 'admin',
      endpoint: 'https://push.example.com/sub/1',
      keys: { p256dh: 'p256dh_key_value_1234567890', auth: 'auth_key_123456' },
      createdAt: '2026-12-24T00:00:00.000Z',
      updatedAt: '2026-12-24T00:00:00.000Z',
    };
    const token: StoredOwnerFcmToken = {
      id: 'fcm_cccccccccccccccccccccccccccccccc',
      token: 'tok_r2_123456789012345678901',
      ownerEmail: 'asmatullah9327@gmail.com',
      ownerUid: 'owner-1',
      platform: 'android',
      active: true,
      createdAt: '2026-12-24T00:00:00.000Z',
      updatedAt: '2026-12-24T00:00:00.000Z',
    };

    await saveOwnerAlertsDocToR2({ v: 1, updatedAt: '', fcm: [token], webPush: [sub] }, mockIo);
    const reloaded = await loadOwnerAlertsDocFromR2(mockIo);
    assert.equal(reloaded.fcm.length, 1);
    assert.equal(reloaded.webPush.length, 1);
    assert.equal(reloaded.fcm[0].id, token.id);
    assert.equal(reloaded.webPush[0].endpoint, sub.endpoint);

    for (const c of calls) {
      assert.equal(c.instituteId, R2_REGISTRY_TENANT);
      assert.equal(c.shardName, OWNER_ALERTS_R2_SHARD);
    }
  });

  it('throws when R2 putShard does not confirm durable storage', async () => {
    const failingIo = {
      fetchShard: async <T>() => null as T | null,
      putShard: async () => ({ storedInR2: false }),
    };
    await assert.rejects(
      () => saveOwnerAlertsDocToR2(normalizeOwnerAlertsDoc(null), failingIo),
      /did not confirm saving/
    );
  });

  it('respects deletion tombstones and allows newer re-registration', () => {
    const staleDeleted: StoredOwnerFcmToken = {
      id: 'fcm_dddddddddddddddddddddddddddddddd',
      token: 'tok_del_12345678901234567890',
      ownerEmail: 'asmatullah9327@gmail.com',
      ownerUid: 'uid_1',
      platform: 'android',
      active: true,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
    };
    const tombstones = { [staleDeleted.id]: '2026-12-05T00:00:00.000Z' };

    // Older Firestore copy must NOT resurrect after deletion
    assert.equal(mergeOwnerFcmRecords([], [staleDeleted], tombstones).length, 0);

    // Newer explicit re-registration overrides tombstone cleanly
    const reregistered: StoredOwnerFcmToken = {
      ...staleDeleted,
      updatedAt: '2026-12-06T00:00:00.000Z',
    };
    const merged = mergeOwnerFcmRecords([reregistered], [staleDeleted], tombstones);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].updatedAt, '2026-12-06T00:00:00.000Z');
  });

  it('drops non-https Web Push endpoints when normalizing persisted docs', () => {
    const normalized = normalizeOwnerAlertsDoc({
      v: 1,
      webPush: [
        {
          id: 'bad',
          endpoint: 'http://insecure.example.com/push',
          keys: { p256dh: 'p256dh_key_value_1234567890', auth: 'auth_key_123456' },
        },
        {
          id: 'good',
          endpoint: 'https://push.example.com/sub/ok',
          keys: { p256dh: 'p256dh_key_value_1234567890', auth: 'auth_key_123456' },
        },
      ],
    });
    assert.equal(normalized.webPush.length, 1);
    assert.equal(normalized.webPush[0].id, 'good');
  });

  it('redacts sensitive tokens in error diagnostics', () => {
    const msg = sanitizeCloudErrorMessage(
      new Error(
        'Failed with Bearer abc.def.ghi X-R2-Sync-Token=supersecret123 whsec_secret987654 re_apikey987654 AIzaSyFakeKey123456\nline2'
      )
    );
    assert.equal(msg.includes('abc.def.ghi'), false);
    assert.equal(msg.includes('supersecret123'), false);
    assert.equal(msg.includes('secret987654'), false);
    assert.equal(msg.includes('apikey987654'), false);
    assert.equal(msg.includes('AIzaSyFakeKey123456'), false);
    assert.equal(msg.includes('\n'), false);
  });

  it('detects matching and rotated VAPID public keys accurately', () => {
    const sampleBytes = new Uint8Array([4, 10, 20, 30, 40, 50, 60, 70]);
    const otherBytes = new Uint8Array([4, 10, 20, 30, 40, 50, 60, 99]);
    const sampleB64 = Buffer.from(sampleBytes).toString('base64url');
    assert.equal(doesPushKeyMatchVapidKey(sampleBytes.buffer, sampleB64), true);
    assert.equal(doesPushKeyMatchVapidKey(otherBytes.buffer, sampleB64), false);
    assert.equal(doesPushKeyMatchVapidKey(null, sampleB64), true);
  });
});
