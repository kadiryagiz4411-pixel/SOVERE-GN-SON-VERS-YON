import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function loadBackground(fetchImpl, session) {
  const store = { 'sovereign.session.v1': session || null };
  const listeners = [];
  const chrome = {
    runtime: {
      id: 'sovereign-test-extension',
      lastError: null,
      onMessage: { addListener(fn) { listeners.push(fn); } },
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
      sendMessage() {},
    },
    action: { onClicked: { addListener() {} } },
    sidePanel: { open: async () => {} },
    tabs: { onUpdated: { addListener() {} } },
    alarms: { create() {}, onAlarm: { addListener() {} } },
    storage: {
      local: {
        get(keys, callback) {
          const names = Array.isArray(keys) ? keys : [keys];
          const bag = {};
          for (const key of names) bag[key] = store[key];
          if (typeof callback === 'function') {
            callback(bag);
            return undefined;
          }
          return Promise.resolve(bag);
        },
        set(values, callback) {
          Object.assign(store, values);
          callback?.();
        },
        remove() {},
      },
    },
  };
  const context = {
    chrome,
    console: { error() {}, log() {} },
    fetch: fetchImpl,
    setTimeout,
    clearTimeout,
    AbortController,
    URL,
    importScripts() {},
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read('public/extension/config.js'), context);
  vm.runInContext(read('public/extension/page-state.js'), context);
  vm.runInContext(read('public/extension/background.js'), context);
  return {
    send(message) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('background response timed out')), 2000);
        const keepAlive = listeners[0](message, { id: 'sovereign-test-extension' }, (reply) => {
          clearTimeout(timer);
          resolve(reply);
        });
        if (keepAlive !== true) {
          clearTimeout(timer);
          resolve(undefined);
        }
      });
    },
  };
}

describe('extension generation contract', () => {
  test('CV generation forwards the signed-in token and existing payload fields', async () => {
    const calls = [];
    const background = loadBackground(async (url, init) => {
      calls.push({ url: String(url), init });
      return jsonResponse(200, { success: true, cv: 'C'.repeat(48) });
    }, { accessToken: 'session-token', email: 'owner@example.test' });
    const reply = await background.send({
      type: 'GENERATE_CV',
      payload: {
        mode: 'optimize',
        existingCvText: 'Northwind Labs engineer with Node.js experience.',
        targetRole: 'Backend Engineer',
        targetCompany: 'Northwind Labs',
        jobDescription: 'Build APIs.',
      },
    });
    assert.equal(reply.success, true);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /^https:\/\/sovereignapp\.pro\/api\/generate-cv\?/);
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer session-token');
    assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
    assert.equal(calls[0].init.headers['x-extension-id'], 'sovereign-test-extension');
    assert.equal(JSON.parse(calls[0].init.body).existingCvText.includes('Northwind Labs'), true);
  });

  test('proposal generation uses the existing proposal route and payload', async () => {
    const calls = [];
    const background = loadBackground(async (url, init) => {
      calls.push({ url: String(url), init });
      return jsonResponse(200, { success: true, proposal: 'P'.repeat(48), proposalText: 'P'.repeat(48) });
    }, { accessToken: 'session-token' });
    const reply = await background.send({
      type: 'GENERATE_PROPOSAL',
      payload: {
        jobDescription: 'Connect the billing API and document the handoff.',
        cvText: 'Built Node.js services for billing.',
        pageUrl: 'https://jobs.example.test/project',
        userProfile: { skills: ['Node.js'], experience: 'Built Node.js services.', hourly_rate: '40' },
        deliverables: ['Document the handoff for the client team.'],
      },
    });
    assert.equal(reply.success, true);
    assert.match(calls[0].url, /^https:\/\/sovereignapp\.pro\/api\/proposal\?/);
    assert.equal(JSON.parse(calls[0].init.body).cvText.includes('Node.js'), true);
  });

  test('expired sessions and entitlement failures stay failed and do not invent a document', async () => {
    const expired = loadBackground(async () => jsonResponse(401, { error: 'unauthorized' }), { accessToken: 'expired' });
    const expiredReply = await expired.send({ type: 'GENERATE_CV', payload: { mode: 'optimize', existingCvText: 'Northwind Labs engineer.' } });
    assert.equal(expiredReply.success, false);
    assert.match(expiredReply.error, /Session expired/);

    const denied = loadBackground(async () => jsonResponse(402, { error: 'Insufficient credits' }), { accessToken: 'session-token' });
    const deniedReply = await denied.send({ type: 'GENERATE_PROPOSAL', payload: { jobDescription: 'Connect the billing API for the client team.' } });
    assert.equal(deniedReply.success, false);
    assert.match(deniedReply.error, /Insufficient credits/);
  });

  test('malformed success responses and network failures do not become documents', async () => {
    const malformed = loadBackground(async () => ({
      ok: true,
      status: 200,
      json: async () => { throw new Error('bad json'); },
    }), { accessToken: 'session-token' });
    const malformedReply = await malformed.send({ type: 'GENERATE_CV', payload: { mode: 'optimize' } });
    assert.equal(malformedReply.success, true);
    assert.equal(Object.keys(malformedReply.data || {}).length, 0);

    const offline = loadBackground(async () => { throw new Error('network down'); }, { accessToken: 'session-token' });
    const offlineReply = await offline.send({ type: 'GENERATE_CV', payload: { mode: 'optimize' } });
    assert.equal(offlineReply.success, false);
    assert.match(offlineReply.error, /network down/);
  });

  test('download authorization fails closed to a watermarked file', async () => {
    const calls = [];
    const background = loadBackground(async (url, init) => {
      calls.push({ url: String(url), init });
      return jsonResponse(401, { error: 'unauthorized', watermarkFree: false });
    }, { accessToken: 'expired' });
    const reply = await background.send({ type: 'AUTHORIZE_DOWNLOAD' });
    assert.equal(reply.success, true);
    assert.equal(reply.data.watermarkFree, false);
    assert.match(calls[0].url, /^https:\/\/sovereignapp\.pro\/api\/downloads\/authorize\?/);
    assert.equal(calls[0].init.headers.Authorization, 'Bearer expired');
  });
});
