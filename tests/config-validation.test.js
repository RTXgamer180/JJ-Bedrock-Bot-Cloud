'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

// Keep these pure checks in sync with backend/server.js input rules.
function normalizeHost(host) {
  const value = String(host || '').trim().toLowerCase().replace(/\.$/, '');
  if (!value || value.length > 253 || value.includes('/') || value.includes('@') || value.includes(':')) return '';
  if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value)) return '';
  return value;
}

test('normalizes valid server host names', () => {
  assert.equal(normalizeHost(' Play.Example.NET. '), 'play.example.net');
});
test('rejects URL paths, ports, credentials and malformed host names', () => {
  for (const host of ['https://play.example.net', 'play.example.net:19132', 'user@host.net', 'bad host', '']) {
    assert.equal(normalizeHost(host), '');
  }
});
test('accepts a dotted IPv4 address as a host', () => {
  assert.equal(normalizeHost('203.0.113.10'), '203.0.113.10');
});
