#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const assert = require('assert');

require('sucrase/register');

global.__DEV__ = true;

const reporter = {
  log: console.log.bind(console),
  error: console.error.bind(console)
};
const mocks = new Set();
let passed = 0;
let failed = 0;
let beforeEachHooks = [];
let afterEachHooks = [];

function createMockFunction() {
  const fn = (...args) => {
    fn.mock.calls.push(args);
    return fn.mock.impl ? fn.mock.impl(...args) : undefined;
  };
  fn.mock = { calls: [], impl: null };
  fn.mockImplementation = (impl) => {
    fn.mock.impl = impl;
    return fn;
  };
  fn.mockClear = () => {
    fn.mock.calls = [];
  };
  mocks.add(fn);
  return fn;
}

global.jest = {
  fn: createMockFunction,
  clearAllMocks: () => {
    mocks.forEach((mock) => mock.mockClear());
  }
};

global.beforeEach = (fn) => {
  beforeEachHooks.push(fn);
};

global.afterEach = (fn) => {
  afterEachHooks.push(fn);
};

global.describe = (name, fn) => {
  reporter.log(`\n${name}`);
  fn();
};

global.it = (name, fn) => {
  try {
    beforeEachHooks.forEach((hook) => hook());
    fn();
    passed += 1;
    reporter.log(`  ok ${name}`);
  } catch (error) {
    failed += 1;
    reporter.error(`  fail ${name}`);
    reporter.error(`    ${error.message}`);
  } finally {
    afterEachHooks.forEach((hook) => hook());
  }
};

function expect(actual) {
  return {
    toBe: (expected) => assert.strictEqual(actual, expected),
    toBeNull: () => assert.strictEqual(actual, null),
    toContain: (expected) => assert.ok(String(actual).includes(expected)),
    toMatch: (expected) => assert.match(String(actual), expected),
    toHaveBeenCalled: () => assert.ok(actual?.mock?.calls?.length > 0, 'Expected mock to have been called'),
    toThrow: (ExpectedError) => {
      assert.strictEqual(typeof actual, 'function', 'toThrow expects a function');
      let thrown = null;
      try {
        actual();
      } catch (error) {
        thrown = error;
      }
      assert.ok(thrown, 'Expected function to throw');
      if (ExpectedError) {
        assert.ok(thrown instanceof ExpectedError, `Expected ${thrown.name} to be ${ExpectedError.name}`);
      }
    }
  };
}

global.expect = expect;

const testDir = path.join(__dirname, '..', 'src', 'utils', '__tests__');
const testFiles = fs.readdirSync(testDir)
  .filter((file) => file.endsWith('.test.js'))
  .sort();

testFiles.forEach((file) => {
  beforeEachHooks = [];
  afterEachHooks = [];
  require(path.join(testDir, file));
});

reporter.log(`\nMobile unit tests: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
